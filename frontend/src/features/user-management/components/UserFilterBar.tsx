import React from 'react';
import type { UserRole, UserStatus } from '@/core/user-management/types';
import { USER_ROLE_LABELS_AR, USER_STATUS_LABELS_AR } from '@/core/user-management/types';
import { Icon } from '@/shared/ui/Icon';
import { Button } from '@/shared/ui/Button';
import { StyledSelect } from '@/shared/ui/StyledSelect';

export interface UserFilterBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedRole: UserRole | 'all';
  onRoleChange: (r: UserRole | 'all') => void;
  selectedStatus: UserStatus | 'all';
  onStatusChange: (s: UserStatus | 'all') => void;
  selectedDepartment: string | 'all';
  onDepartmentChange: (d: string | 'all') => void;
  availableDepartments: string[];
  selectedSector?: string | 'all';
  onSectorChange?: (s: string | 'all') => void;
  availableSectors?: string[];
  selectedTemporary?: 'all' | 'temporary' | 'permanent';
  onTemporaryChange?: (t: 'all' | 'temporary' | 'permanent') => void;
  onReset: () => void;
  hasActiveFilters: boolean;
}

export const UserFilterBar: React.FC<UserFilterBarProps> = ({
  searchQuery,
  onSearchChange,
  selectedRole,
  onRoleChange,
  selectedStatus,
  onStatusChange,
  selectedDepartment,
  onDepartmentChange,
  availableDepartments,
  selectedSector = 'all',
  onSectorChange,
  availableSectors = [],
  selectedTemporary = 'all',
  onTemporaryChange,
  onReset,
  hasActiveFilters,
}) => {
  return (
    <div
      data-testid="user-filter-bar"
      className="bg-surface border border-border rounded-2xl p-4 sm:p-5 shadow-sm space-y-4"
    >
      {/* Search Input Row */}
      <div className="relative">
        <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-text-muted">
          <Icon name="search" size="md" />
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="ابحث بالاسم (عربي/إنجليزي)، الرقم الوظيفي، المعرف، المسمى الوظيفي، أو القطاع..."
          aria-label="البحث في دليل المستخدمين"
          data-testid="user-search-input"
          className="w-full pr-10 pl-10 py-2.5 text-sm bg-bg-alt/50 border border-border rounded-xl text-text placeholder:text-text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange('')}
            aria-label="مسح نص البحث"
            data-testid="clear-search-btn"
            className="absolute inset-y-0 left-0 pl-3 flex items-center text-text-muted hover:text-text transition-colors"
          >
            <Icon name="close" size="sm" />
          </button>
        )}
      </div>

      {/* Filter Selects & Controls Row */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${onSectorChange ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3 pt-1`}>
        {/* Role Filter */}
        <div>
          <label
            htmlFor="user-role-filter"
            className="block text-xs font-semibold text-text-muted mb-1.5"
          >
            الدور الوظيفي
          </label>
          <StyledSelect
            id="user-role-filter"
            dataTestId="role-filter-select"
            size="sm"
            buttonClassName="bg-bg-alt/50"
            value={selectedRole}
            onChange={(val) => onRoleChange(val as UserRole | 'all')}
            options={[
              { value: 'all', label: 'كافة الأدوار (الكل)' },
              { value: 'super_admin', label: USER_ROLE_LABELS_AR.super_admin },
              { value: 'admin', label: USER_ROLE_LABELS_AR.admin },
              { value: 'assistant_admin', label: USER_ROLE_LABELS_AR.assistant_admin },
              { value: 'lecturer', label: USER_ROLE_LABELS_AR.lecturer },
              { value: 'user', label: USER_ROLE_LABELS_AR.user },
            ]}
          />
        </div>

        {/* Status Filter */}
        <div>
          <label
            htmlFor="user-status-filter"
            className="block text-xs font-semibold text-text-muted mb-1.5"
          >
            حالة الحساب
          </label>
          <StyledSelect
            id="user-status-filter"
            dataTestId="status-filter-select"
            size="sm"
            buttonClassName="bg-bg-alt/50"
            value={selectedStatus}
            onChange={(val) => onStatusChange(val as UserStatus | 'all')}
            options={[
              { value: 'all', label: 'كافة الحالات (الكل)' },
              { value: 'active', label: USER_STATUS_LABELS_AR.active },
              { value: 'suspended', label: USER_STATUS_LABELS_AR.suspended },
            ]}
          />
        </div>

        {/* Sector Filter */}
        {onSectorChange && (
          <div>
            <label
              htmlFor="user-sector-filter"
              className="block text-xs font-semibold text-text-muted mb-1.5"
            >
              القطاع / نوع التسجيل
            </label>
            <StyledSelect
              id="user-sector-filter"
              dataTestId="sector-filter-select"
              size="sm"
              buttonClassName="bg-bg-alt/50"
              value={selectedSector}
              onChange={(val) => onSectorChange(val)}
              options={[
                { value: 'all', label: 'كافة القطاعات' },
                { value: '__external__', label: 'متدرب خارجي' },
                { value: '__unassigned__', label: 'بدون قطاع (غير محدد)' },
                ...availableSectors
                  .filter((s) => s !== 'متدرب خارجي')
                  .map((sec) => ({ value: sec, label: sec })),
              ]}
            />
          </div>
        )}

        {/* Department Filter */}
        <div>
          <label
            htmlFor="user-dept-filter"
            className="block text-xs font-semibold text-text-muted mb-1.5"
          >
            الإدارة
          </label>
          <StyledSelect
            id="user-dept-filter"
            dataTestId="dept-filter-select"
            size="sm"
            buttonClassName="bg-bg-alt/50"
            value={selectedDepartment}
            onChange={(val) => onDepartmentChange(val)}
            options={[
              { value: 'all', label: 'كافة الإدارات' },
              { value: '__unassigned__', label: 'بدون إدارة (غير محدد)' },
              ...availableDepartments.map((dept) => ({ value: dept, label: dept })),
            ]}
          />
        </div>

        {/* Temporary Contract Filter */}
        {onTemporaryChange && (
          <div>
            <label
              htmlFor="user-temporary-filter"
              className="block text-xs font-semibold text-text-muted mb-1.5"
            >
              نوع التعاقد
            </label>
            <StyledSelect
              id="user-temporary-filter"
              dataTestId="temporary-filter-select"
              size="sm"
              buttonClassName="bg-bg-alt/50"
              value={selectedTemporary}
              onChange={(val) => onTemporaryChange(val as 'all' | 'temporary' | 'permanent')}
              options={[
                { value: 'all', label: 'الكل' },
                { value: 'temporary', label: 'مؤقت' },
                { value: 'permanent', label: 'دائم' },
              ]}
            />
          </div>
        )}

        {/* Reset Filters Action */}
        <div className="flex items-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onReset}
            disabled={!hasActiveFilters}
            data-testid="reset-filters-btn"
            className="w-full justify-center text-xs text-text-muted hover:text-text hover:bg-neutral-light border border-dashed border-border"
          >
            <Icon name="refresh" size="sm" className="ml-1.5" />
            إعادة تعيين الفلاتر
          </Button>
        </div>
      </div>
    </div>
  );
};
