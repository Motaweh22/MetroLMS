import React, { useState, useEffect, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/hooks/useAuth';
import type { UserTranscriptDTO, ManagedUserDTO, UserStatus } from '@/core/user-management/types';
import {
  USER_ROLE_LABELS_AR,
  USER_STATUS_LABELS_AR,
  POSTGRADUATE_DEGREE_LABELS_AR,
  formatRemainingRetirementAr,
  getUserInitials,
  mergeManagedUserUpdate,
} from '@/core/user-management/types';
import { userManagementApi } from '@/features/user-management/services/userManagementApi';
import { profileApi, type UserOverviewData } from '@/features/profile/services/profileApi';
import { UserCoursesAndGroupsPanel } from '@/features/user-management/components/UserCoursesAndGroupsPanel';
import { UserTranscriptCard } from '@/features/user-management/components/UserTranscriptCard';
import { UserCoursesHistoryList } from '@/features/user-management/components/UserCoursesHistoryList';
import { SuspendUserModal } from '@/features/user-management/components/SuspendUserModal';
import { EditUserModal } from '@/features/user-management/components/EditUserModal';
import { DeleteUserModal } from '@/features/user-management/components/DeleteUserModal';
import { Badge, type BadgeVariant } from '@/shared/ui/Badge';
import { TemporaryBadge } from '@/shared/ui/TemporaryBadge';
import { Button } from '@/shared/ui/Button';
import { Icon } from '@/shared/ui/Icon';
import { Alert } from '@/shared/ui/Alert';
import { SectionSkeleton } from '@/shared/ui/Loading';

function getRoleBadgeVariant(role: string): BadgeVariant {
  switch (role) {
    case 'admin':
      return 'danger';
    case 'lecturer':
      return 'primary';
    case 'user':
    default:
      return 'neutral';
  }
}

function getStatusBadgeVariant(status: UserStatus): BadgeVariant {
  return status === 'active' ? 'success' : 'danger';
}

function formatDate(dateStr?: string | null): string {
  if (!dateStr || !dateStr.trim()) return '—';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('ar-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export const UserDetailsPage: React.FC = () => {
  const { userId } = useParams<{ userId: string }>();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const canDeleteUsers =
    currentUser?.role === 'developer' ||
    currentUser?.role === 'super_admin' ||
    currentUser?.role === 'admin';

  const [transcript, setTranscript] = useState<UserTranscriptDTO | null>(null);
  const [overview, setOverview] = useState<UserOverviewData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState<boolean>(false);

  // Quick Account-Status Action state
  const [statusModalUser, setStatusModalUser] = useState<ManagedUserDTO | null>(null);
  const [statusModalTarget, setStatusModalTarget] = useState<UserStatus>('suspended');
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState<boolean>(false);
  const [saveSuccessUserName, setSaveSuccessUserName] = useState<string | null>(null);

  const fetchTranscript = useCallback(async (options?: { silent?: boolean }) => {
    if (!userId) {
      setNotFound(true);
      setIsLoading(false);
      return;
    }

    if (!options?.silent) {
      setIsLoading(true);
    }
    setError(null);
    setNotFound(false);

    try {
      const [data, ov] = await Promise.all([
        userManagementApi.getUserTranscript(userId),
        profileApi.getPublicUserOverview(userId).catch(() => null),
      ]);
      setTranscript(data);
      setOverview(ov?.overview ?? null);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 404) {
        setNotFound(true);
      } else {
        const msg = err instanceof Error ? err.message : 'تعذر تحميل السجل التدريبي للمستخدم';
        setError(msg);
      }
    } finally {
      if (!options?.silent) {
        setIsLoading(false);
      }
    }
  }, [userId]);

  useEffect(() => {
    fetchTranscript();
  }, [fetchTranscript]);

  const handleOpenStatusModal = (user: ManagedUserDTO, targetStatus: UserStatus) => {
    setStatusModalUser(user);
    setStatusModalTarget(targetStatus);
  };

  const handleStatusSuccess = (updatedUser: ManagedUserDTO) => {
    setTranscript((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        user: mergeManagedUserUpdate(prev.user, updatedUser),
      };
    });
  };

  // 1. Loading State
  if (isLoading) {
    return (
      <div
        role="main"
        data-testid="transcript-loading"
        className="container mx-auto px-4 py-6 sm:py-8 max-w-7xl space-y-6"
      >
        <SectionSkeleton variant="card" count={1} ariaLabel="جارٍ تحميل السجل التدريبي للمستخدم..." />
        <SectionSkeleton variant="metric" count={4} ariaLabel="جارٍ تحميل مؤشرات السجل التدريبي..." />
        <SectionSkeleton variant="card" count={2} ariaLabel="جارٍ تحميل قائمة المقررات والمحاولات..." />
      </div>
    );
  }

  // 2. 404 Not Found State
  if (notFound || !transcript) {
    return (
      <div
        role="main"
        data-testid="user-not-found-state"
        className="container mx-auto px-4 py-12 max-w-3xl text-center space-y-6"
      >
        <div className="w-16 h-16 rounded-2xl bg-danger/10 text-danger mx-auto flex items-center justify-center">
          <Icon name="alertCircle" size="xl" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl sm:text-2xl font-bold text-text-heading">
            المستخدم المطلوب غير موجود
          </h1>
          <p className="text-xs sm:text-sm text-text-muted max-w-md mx-auto">
            لم نتمكن من العثور على أي حساب يطابق المعرف ({userId}). ربما تم حذفه أو أن المعرف المدخل غير صحيح.
          </p>
        </div>
        <div>
          <Link to="/admin/users">
            <Button variant="primary" size="sm" data-testid="back-to-users-btn">
              <Icon name="arrowRight" size="sm" className="ml-1.5" />
              العودة إلى دليل المستخدمين
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const { user, metrics, courses } = transcript;
  const isSuspended = user.status === 'suspended';

  return (
    <div
      role="main"
      data-testid="user-details-page"
      className="container mx-auto px-4 py-6 sm:py-8 max-w-7xl space-y-6"
    >
      {/* Breadcrumbs Navigation */}
      <nav aria-label="مسار التنقل" className="flex items-center gap-2 text-xs text-text-muted">
        <Link
          to="/admin/users"
          data-testid="back-to-users-btn"
          className="hover:text-primary transition-colors flex items-center gap-1 font-medium"
        >
          <Icon name="users" size="sm" />
          <span>إدارة دليل المستخدمين</span>
        </Link>
        <span className="text-text-muted/60">←</span>
        <span className="text-text font-bold">تفاصيل المستخدم والسجل التدريبي</span>
      </nav>

      {/* Error Alert */}
      {error && (
        <Alert variant="danger" title="خطأ أثناء جلب البيانات" data-testid="transcript-error">
          <div className="flex items-center justify-between gap-3">
            <span>{error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void fetchTranscript()}
              data-testid="retry-transcript-btn"
            >
              <Icon name="refresh" size="sm" className="ml-1" />
              إعادة المحاولة
            </Button>
          </div>
        </Alert>
      )}

      {/* User Profile Header Card */}
      <div
        data-testid="user-profile-header"
        className="bg-surface border border-border rounded-2xl p-5 sm:p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-primary/10 text-primary font-bold text-base sm:text-lg flex items-center justify-center shrink-0 border border-primary/20">
              {getUserInitials(user.name)}
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-2xl font-extrabold text-text-heading">
                  {user.name}
                </h1>
                <span className="font-mono text-xs bg-bg-alt text-text-muted px-2 py-0.5 rounded border border-border">
                  {user.id}
                </span>
                <TemporaryBadge isTemporary={user.isTemporary} />
                {user.nameEn && (
                  <span className="text-xs text-text-muted" dir="ltr">
                    {user.nameEn}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs sm:text-sm text-text-muted flex-wrap">
                {user.registrationType === 'external_training' ? (
                  <Badge variant="info" size="sm">متدرب خارجي</Badge>
                ) : (
                  <>
                    <span className="font-semibold text-text">{user.jobTitle || 'غير محدد'}</span>
                    <span>•</span>
                    <span>{user.department || 'غير محدد'}</span>
                    {(user.sector || user.sectorNameAr) && (
                      <>
                        <span>•</span>
                        <span>{user.sector || user.sectorNameAr}</span>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Role, Status & Quick Action Button */}
          <div className="flex items-center gap-2.5 sm:self-center shrink-0 flex-wrap">
            <Badge variant={getRoleBadgeVariant(user.role)} size="md">
              {USER_ROLE_LABELS_AR[user.role] || user.role}
            </Badge>
            <Badge variant={getStatusBadgeVariant(user.status)} size="md" dot>
              {USER_STATUS_LABELS_AR[user.status] || user.status}
            </Badge>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsEditModalOpen(true)}
              data-testid="header-edit-user-btn"
              className="text-xs"
            >
              <Icon name="edit" size="sm" className="ml-1" />
              تعديل البيانات
            </Button>

            {/* Quick Status Toggle Button (reusing Phase 2 SuspendUserModal) */}
            {isSuspended ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleOpenStatusModal(user, 'active')}
                data-testid="header-activate-user-btn"
                className="text-xs text-success hover:text-success-dark border-success/30 hover:border-success/60 hover:bg-success/5"
              >
                <Icon name="check" size="sm" className="ml-1" />
                إعادة التنشيط
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleOpenStatusModal(user, 'suspended')}
                data-testid="header-suspend-user-btn"
                className="text-xs text-danger hover:text-danger-dark border-danger/30 hover:border-danger/60 hover:bg-danger/5"
              >
                <Icon name="alertCircle" size="sm" className="ml-1" />
                إيقاف الحساب
              </Button>
            )}

            {canDeleteUsers && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsDeleteModalOpen(true)}
                data-testid="header-delete-user-btn"
                className="text-xs text-danger hover:text-danger-dark border-danger/40 hover:bg-danger/10"
              >
                حذف نهائي
              </Button>
            )}
          </div>
        </div>

        {/* Detailed Metadata Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-border/60 text-xs">
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">الاسم بالإنجليزية</span>
            <span className="font-medium text-text" dir="ltr">
              {user.nameEn || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">البريد الإلكتروني الوظيفي</span>
            <span className="font-medium text-text font-mono" dir="ltr">
              {user.email && user.email !== user.phone && user.email !== user.phoneE164 && user.email.includes('@')
                ? user.email
                : '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">الرقم الوظيفي</span>
            <span className="font-medium text-text font-mono" dir="ltr">
              {user.employeeNumber || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">رقم الهاتف</span>
            <span className="font-medium text-text" dir="ltr">
              {user.phone || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">الرقم القومي</span>
            <span className="font-medium text-text font-mono" dir="ltr">
              {user.nationalId || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">تاريخ الميلاد</span>
            <span className="font-medium text-text" dir="ltr">
              {user.dateOfBirth || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">العمر</span>
            <span className="font-medium text-text tabular-nums">
              {user.age != null ? `${user.age} سنة` : '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">النوع</span>
            <span className="font-medium text-text">
              {user.genderLabel || (user.gender === 'female' ? 'أنثى' : 'ذكر')}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">الحالة الاجتماعية</span>
            <span className="font-medium text-text">{user.maritalStatus || '—'}</span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">الموقف من التجنيد</span>
            <span className="font-medium text-text">{user.militaryServiceStatus || '—'}</span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">القطاع / نوع التسجيل</span>
            <span className="font-medium text-text">
              {user.registrationType === 'external_training'
                ? 'متدرب خارجي'
                : user.sector || user.sectorNameAr || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">الإدارة</span>
            <span className="font-medium text-text" data-testid="user-details-department">
              {user.registrationType === 'external_training' ? '—' : user.department || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">المسمى الوظيفي</span>
            <span className="font-medium text-text" data-testid="user-details-job-title">
              {user.registrationType === 'external_training' ? '—' : user.jobTitle || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">الصفة القيادية</span>
            <span className="font-medium text-text" data-testid="user-details-leadership-title">
              {user.registrationType === 'external_training' ? '—' : user.leadershipTitle || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">خط المترو</span>
            <span className="font-medium text-text">{user.metroLine || '—'}</span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">المؤهل الدراسي</span>
            <span className="font-medium text-text">{user.educationalQualification || '—'}</span>
            {user.postgraduateDegrees && user.postgraduateDegrees.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-1.5" data-testid="user-details-postgraduate-degrees">
                {user.postgraduateDegrees.map((deg, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-primary/10 text-primary border border-primary/20"
                  >
                    <span>{POSTGRADUATE_DEGREE_LABELS_AR[deg.degreeType]}:</span>
                    <span>{deg.title}</span>
                    {deg.institution && <span className="text-text-muted">({deg.institution})</span>}
                    {deg.year && <span className="font-mono text-text-muted">[{deg.year}]</span>}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">تاريخ التعيين</span>
            <span className="font-medium text-text" dir="ltr">
              {user.appointmentDate || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">تاريخ انتهاء الخدمة</span>
            <span className="font-medium text-text" dir="ltr">
              {user.serviceEndDate || 'على رأس العمل'}
            </span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">تاريخ التقاعد المحتمل</span>
            {(() => {
              const remInfo = formatRemainingRetirementAr(user.expectedRetirementDate);
              return (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-text font-mono" dir="ltr">
                    {user.expectedRetirementDate || '—'}
                  </span>
                  {remInfo && (
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                        remInfo.isReached
                          ? 'bg-danger-light text-danger border-danger/20'
                          : 'bg-primary/10 text-primary border-primary/20'
                      }`}
                    >
                      {remInfo.label}
                    </span>
                  )}
                </div>
              );
            })()}
          </div>
          <div className="sm:col-span-2">
            <span className="text-text-muted block text-[11px] mb-0.5">العنوان</span>
            <span className="font-medium text-text">{user.address || '—'}</span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">تاريخ التسجيل بالمنظومة</span>
            <span className="font-medium text-text">{formatDate(user.createdAt)}</span>
          </div>
          <div>
            <span className="text-text-muted block text-[11px] mb-0.5">آخر تسجيل دخول</span>
            <span className="font-medium text-text">{formatDate(user.lastLogin)}</span>
          </div>
        </div>

        {/* Aliases Note if present */}
        {user.legacyAliases && user.legacyAliases.length > 0 && (
          <div className="pt-2 text-[11px] text-text-muted flex items-center gap-1.5 flex-wrap">
            <span className="font-semibold text-text">المعرفات والأسماء المستعارة المعتمدة:</span>
            <span className="font-mono bg-bg-alt px-1.5 py-0.5 rounded border border-border text-text-muted">
              {user.legacyAliases.join(', ')}
            </span>
          </div>
        )}
      </div>

      {/* Transcript Key Metric Summary Cards */}
      <UserTranscriptCard metrics={metrics} />

      {/* Anti-clutter Enrolled, Assigned/Created & Supervised Groups Summary + Modal */}
      {overview && <UserCoursesAndGroupsPanel overview={overview} memberName={user.name} />}

      {/* Course History List with expandable attempts */}
      <UserCoursesHistoryList courses={courses} />

      {/* Reused Phase 2 SuspendUserModal */}
      <SuspendUserModal
        isOpen={Boolean(statusModalUser)}
        user={statusModalUser}
        targetStatus={statusModalTarget}
        onClose={() => setStatusModalUser(null)}
        onSuccess={handleStatusSuccess}
      />

      {/* Edit User HR & Organizational Data Modal */}
      <EditUserModal
        isOpen={isEditModalOpen}
        user={user}
        onClose={() => setIsEditModalOpen(false)}
        onSuccess={(updatedName) => {
          setSaveSuccessUserName(updatedName || user.name);
          void fetchTranscript({ silent: true });
        }}
      />

      {/* Save Success Popout Confirmation */}
      {saveSuccessUserName && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-user-success-popout-title"
          data-testid="edit-user-success-popout"
        >
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setSaveSuccessUserName(null)}
            aria-hidden="true"
          />
          <div
            className="relative z-10 w-full max-w-md rounded-2xl border border-success/30 bg-bg p-6 shadow-2xl text-center space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-2xl bg-success/10 text-success mx-auto flex items-center justify-center border border-success/20">
              <Icon name="checkCircle" size="lg" />
            </div>
            <div className="space-y-1.5">
              <h3
                id="edit-user-success-popout-title"
                className="text-base font-bold text-text-heading"
              >
                تم حفظ التعديلات بنجاح
              </h3>
              <p className="text-xs sm:text-sm text-text-muted leading-relaxed">
                تم تحديث بيانات «{saveSuccessUserName}» بنجاح.
              </p>
            </div>
            <div className="pt-1 flex justify-center">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setSaveSuccessUserName(null)}
                data-testid="edit-user-success-popout-btn"
                className="min-w-28"
              >
                متابعة
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Safe D-01 Delete User Modal with Clear Blocker Reasons */}
      <DeleteUserModal
        isOpen={isDeleteModalOpen}
        user={user}
        overview={overview}
        onClose={() => setIsDeleteModalOpen(false)}
        onDeleted={() => navigate('/admin/users')}
      />
    </div>
  );
};

export default UserDetailsPage;
