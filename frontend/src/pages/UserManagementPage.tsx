import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { ManagedUserDTO, UserRole, UserStatus } from '@/core/user-management/types';
import { mergeManagedUserUpdate } from '@/core/user-management/types';
import { apiClient } from '@/core/api/apiClient';
import { userManagementApi } from '@/features/user-management/services/userManagementApi';
import { UserFilterBar } from '@/features/user-management/components/UserFilterBar';
import { UserTable } from '@/features/user-management/components/UserTable';
import { SuspendUserModal } from '@/features/user-management/components/SuspendUserModal';
import { UserPermissionsModal } from '@/features/permissions/components/UserPermissionsModal';
import { Badge } from '@/shared/ui/Badge';
import { Icon } from '@/shared/ui/Icon';
import { Alert } from '@/shared/ui/Alert';
import { Button } from '@/shared/ui/Button';
import { useToast } from '@/shared/ui/Toast';

let cachedOrgSectors: string[] | null = null;
let cachedOrgDepartments: string[] | null = null;

/**
 * Centrally Managed Administrator User Directory Page (/admin/users)
 *
 * Implemented in Phase 1 & 2:
 * - Read-only view & live search of centralized user directory.
 * - Multi-criteria filters: role, status, department.
 * - AddUserModal for administrative user creation.
 * - In-place role mutation with authoritative API integration.
 * - SuspendUserModal for account suspension and reactivation.
 * - Dynamic synchronization with candidate trainee eligibility.
 * - RBAC protection for administrators only.
 */
export const UserManagementPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const toast = useToast();
  const [users, setUsers] = useState<ManagedUserDTO[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Filter states
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [selectedRole, setSelectedRole] = useState<UserRole | 'all'>('all');
  const [selectedStatus, setSelectedStatus] = useState<UserStatus | 'all'>('all');
  const [selectedSector, setSelectedSector] = useState<string | 'all'>('all');
  const [selectedTemporary, setSelectedTemporary] = useState<'all' | 'temporary' | 'permanent'>('all');
  const [selectedDepartment, setSelectedDepartment] = useState<string | 'all'>(
    () => searchParams.get('department') || 'all'
  );
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [availableSectors, setAvailableSectors] = useState<string[]>(() => cachedOrgSectors ?? []);
  const [availableDepartments, setAvailableDepartments] = useState<string[]>(() => cachedOrgDepartments ?? []);

  // Modal & Mutation states
  const [statusModalUser, setStatusModalUser] = useState<ManagedUserDTO | null>(null);
  const [statusModalTarget, setStatusModalTarget] = useState<UserStatus>('suspended');
  const [permissionsModalUser, setPermissionsModalUser] = useState<ManagedUserDTO | null>(null);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    if (cachedOrgSectors && cachedOrgDepartments) return;
    let active = true;
    Promise.allSettled([
      apiClient<{ sectors?: Array<{ nameAr?: string; name?: string }> }>('/api/admin/organization/sectors'),
      apiClient<{ departments?: Array<{ nameAr?: string; name?: string }> }>('/api/admin/organization/departments'),
    ]).then(([secRes, deptRes]) => {
      if (!active) return;
      if (secRes.status === 'fulfilled') {
        const secs = Array.from(
          new Set((secRes.value.sectors || []).map((s) => (s.nameAr || s.name || '').trim()).filter(Boolean))
        ).sort((a, b) => a.localeCompare(b, 'ar'));
        cachedOrgSectors = secs;
        setAvailableSectors(secs);
      }
      if (deptRes.status === 'fulfilled') {
        const depts = Array.from(
          new Set(
            (deptRes.value.departments || [])
              .map((d) => (d.nameAr || d.name || '').trim())
              .filter((name) => name && name !== 'غير محدد')
          )
        ).sort((a, b) => a.localeCompare(b, 'ar'));
        cachedOrgDepartments = depts;
        setAvailableDepartments(depts);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Load paginated directory users from central API
  const fetchUsers = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await userManagementApi.getManagedUsersPage({
        page,
        pageSize,
        query: debouncedSearch,
        role: selectedRole,
        status: selectedStatus,
        sector: selectedSector,
        department: selectedDepartment,
        isTemporary: selectedTemporary,
      });
      const safeUsers = Array.isArray(res) ? res : (res?.users ?? []);
      setUsers(safeUsers);
      setTotalCount(res?.pagination?.total ?? safeUsers.length);
      setTotalPages(res?.pagination?.totalPages ?? 1);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'تعذر تحميل دليل المستخدمين من الخادم';
      setError(message);
    } finally {
      setIsLoading(false);
    }
  }, [page, pageSize, debouncedSearch, selectedRole, selectedStatus, selectedSector, selectedDepartment, selectedTemporary]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    selectedRole !== 'all' ||
    selectedStatus !== 'all' ||
    selectedSector !== 'all' ||
    selectedDepartment !== 'all' ||
    selectedTemporary !== 'all';

  const handleResetFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setSelectedRole('all');
    setSelectedStatus('all');
    setSelectedSector('all');
    setSelectedDepartment('all');
    setSelectedTemporary('all');
    setPage(1);
  };

  const handleRoleChange = async (user: ManagedUserDTO, newRole: UserRole) => {
    if (user.role === newRole) return;

    setUpdatingUserId(user.id);
    const previousRole = user.role;

    // Optimistically update
    setUsers((prev) =>
      prev.map((u) => (u.id === user.id ? { ...u, role: newRole } : u))
    );

    try {
      const updated = await userManagementApi.updateUserRole(user.id, newRole);
      if ((updated as unknown as { approvalRequired?: boolean; message?: string }).approvalRequired) {
        // Revert optimistic role change since mutation requires approval
        setUsers((prev) =>
          prev.map((u) => (u.id === user.id ? { ...u, role: previousRole } : u))
        );
        toast.info(
          (updated as unknown as { message?: string }).message ||
          `تم تقديم طلب تعديل دور "${user.name}" للاعتماد؛ بانتظار موافقة مدير النظام.`
        );
      } else {
        setUsers((prev) =>
          prev.map((u) => (u.id === user.id ? mergeManagedUserUpdate(u, updated) : u))
        );
        toast.success(`تم تغيير دور "${user.name}" بنجاح.`);
      }
    } catch (err: unknown) {
      // Revert to authoritative on error
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, role: previousRole } : u))
      );
      const msg = err instanceof Error ? err.message : 'تعذر تغيير الدور الوظيفي للمستخدم.';
      toast.error(msg);
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleOpenStatusModal = (user: ManagedUserDTO, targetStatus: UserStatus) => {
    setStatusModalUser(user);
    setStatusModalTarget(targetStatus);
  };

  const handleStatusSuccess = (updatedUser: ManagedUserDTO) => {
    setUsers((prev) =>
      prev.map((u) => (u.id === updatedUser.id ? mergeManagedUserUpdate(u, updatedUser) : u))
    );
  };

  return (
    <div
      role="main"
      data-testid="user-management-page"
      className="container mx-auto px-4 py-6 sm:py-8 max-w-7xl space-y-6"
    >
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-border">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-xl sm:text-2xl font-bold text-text-heading flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                <Icon name="users" size="lg" />
              </span>
              دليل المستخدمين الموحد
            </h1>
            <Badge variant="primary" size="sm" data-testid="user-count-badge">
              {isLoading ? '...' : `${totalCount.toLocaleString('en-US')} مستخدم`}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-text-muted">
            إدارة واستعراض كافة الحسابات والتحقق من الهويات وتعديل الأدوار وحالات التنشيط عبر المنصة
          </p>
        </div>

        {/* Action Buttons: Organization Catalog & Add User */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate('/admin/organization')}
            data-testid="open-org-catalog-btn"
            className="w-full sm:w-auto"
          >
            <Icon name="settings" size="sm" className="ml-1.5" />
            إدارة البيانات الوظيفية
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => navigate('/admin/users/new')}
            data-testid="open-add-user-modal-btn"
            className="w-full sm:w-auto"
          >
            <Icon name="plus" size="sm" className="ml-1.5" />
            إضافة مستخدم جديد
          </Button>
        </div>
      </div>

      {/* Error Alert with Safe Retry */}
      {error && (
        <Alert
          variant="danger"
          title="خطأ في تحميل البيانات"
          data-testid="user-directory-error"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span>{error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={fetchUsers}
              data-testid="retry-fetch-btn"
              className="text-xs self-start sm:self-auto"
            >
              <Icon name="refresh" size="sm" className="ml-1.5" />
              إعادة المحاولة
            </Button>
          </div>
        </Alert>
      )}

      {/* Search and Filter Controls */}
      <UserFilterBar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        selectedRole={selectedRole}
        onRoleChange={(r) => {
          setSelectedRole(r);
          setPage(1);
        }}
        selectedStatus={selectedStatus}
        onStatusChange={(s) => {
          setSelectedStatus(s);
          setPage(1);
        }}
        selectedDepartment={selectedDepartment}
        onDepartmentChange={(d) => {
          setSelectedDepartment(d);
          setPage(1);
        }}
        availableDepartments={availableDepartments}
        selectedSector={selectedSector}
        onSectorChange={(s) => {
          setSelectedSector(s);
          setPage(1);
        }}
        availableSectors={availableSectors}
        selectedTemporary={selectedTemporary}
        onTemporaryChange={(t) => {
          setSelectedTemporary(t);
          setPage(1);
        }}
        onReset={handleResetFilters}
        hasActiveFilters={hasActiveFilters}
      />

      {/* Users Directory Table */}
      {isLoading && users.length > 0 && (
        <div className="px-4 py-1.5 rounded-xl bg-primary-light/40 border border-primary/20 text-xs font-semibold text-primary-dark flex items-center gap-2">
          <span className="inline-block w-2 h-2 rounded-full bg-primary animate-ping" />
          <span>جاري تحديث القائمة...</span>
        </div>
      )}
      <UserTable
        users={users}
        isLoading={isLoading && users.length === 0}
        emptyStateMessage="لا توجد نتائج مطابقة لبحثك"
        onResetFilters={handleResetFilters}
        onRoleChange={handleRoleChange}
        onOpenStatusModal={handleOpenStatusModal}
        onManagePermissions={(u) => setPermissionsModalUser(u)}
        updatingUserId={updatingUserId}
      />

      {/* Server-side Pagination Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-surface rounded-xl border border-border text-xs">
        <div className="text-text-muted">
          إجمالي النتائج: <strong className="text-text-heading">{totalCount.toLocaleString('en-US')}</strong> مستخدم
          {' '}— صفحة <strong>{page}</strong> من <strong>{totalPages}</strong>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="um-page-size" className="text-text-muted">صفوف/صفحة:</label>
          <select
            id="um-page-size"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="px-2 py-1 rounded border border-border bg-bg text-xs"
          >
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page <= 1 || isLoading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            السابق
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page >= totalPages || isLoading}
            onClick={() => setPage((p) => p + 1)}
          >
            التالي
          </Button>
        </div>
      </div>

      {/* Suspend / Reactivate Status Modal */}
      <SuspendUserModal
        isOpen={Boolean(statusModalUser)}
        user={statusModalUser}
        targetStatus={statusModalTarget}
        onClose={() => setStatusModalUser(null)}
        onSuccess={handleStatusSuccess}
      />

      {/* Individual User Permissions Modal */}
      <UserPermissionsModal
        isOpen={Boolean(permissionsModalUser)}
        user={permissionsModalUser}
        onClose={() => setPermissionsModalUser(null)}
        onSuccess={() => {
          setPermissionsModalUser(null);
          fetchUsers();
        }}
      />
    </div>
  );
};

export default UserManagementPage;
