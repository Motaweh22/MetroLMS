import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EditUserModal } from '@/features/user-management/components/EditUserModal';
import {
  parsePrimaryQualification,
  validatePrimaryQualification,
} from '@/features/user-management/components/PostgraduateDegreesEditor';
import { sanitizeEgyptMobile11 } from '@/core/utils/numericInput';
import { ToastProvider } from '@/shared/ui/Toast';
import { apiClient } from '@/core/api/apiClient';
import { userManagementApi } from '@/features/user-management/services/userManagementApi';
import type { ManagedUserDTO } from '@/core/user-management/types';

vi.mock('@/core/api/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/api/apiClient')>();
  return {
    ...actual,
    apiClient: vi.fn(),
  };
});

vi.mock('@/features/user-management/services/userManagementApi', () => ({
  userManagementApi: {
    updateUser: vi.fn(),
  },
}));

describe('EditUserModal phone update & legacy imported employee regression suite', () => {
  const mockedApi = vi.mocked(apiClient);
  const mockedUserApi = vi.mocked(userManagementApi);

  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.mockImplementation(async (endpoint: string) => {
      if (endpoint.startsWith('/api/admin/organization/marital-statuses')) {
        return { maritalStatuses: [{ id: 1, code: 'married', nameAr: 'متزوج' }] };
      }
      if (endpoint.startsWith('/api/admin/organization/military-statuses')) {
        return { militaryStatuses: [{ id: 1, code: 'completed', nameAr: 'أنهى الخدمة' }] };
      }
      if (endpoint.startsWith('/api/admin/organization/metro-lines')) {
        return {
          metroLines: [
            { id: 1, nameAr: 'الخط الأول', isActive: true },
            { id: 2, nameAr: 'الخط الثاني', isActive: true },
          ],
        };
      }
      if (endpoint.startsWith('/api/admin/organization/sectors')) {
        return {
          sectors: [{ id: 100, nameAr: 'يتبع العضو المنتدب', isOfficialSector: true, isActive: true }],
        };
      }
      if (endpoint.startsWith('/api/admin/organization/departments')) {
        return {
          departments: [{ id: 200, nameAr: 'غير محدد', sectorId: 100, isActive: true }],
        };
      }
      if (endpoint.startsWith('/api/admin/organization/job-titles')) {
        return {
          jobTitles: [{ id: 300, nameAr: 'مهندس', departmentId: 999, isActive: true }],
        };
      }
      if (endpoint.startsWith('/api/admin/organization/leadership-titles')) {
        return { leadershipTitles: [] };
      }
      if (endpoint.startsWith('/api/admin/organization/retirement-settings')) {
        return { retirementAge: 60 };
      }
      return {};
    });
  });

  it('sanitizes international and spaced Egyptian mobile formats without truncation', () => {
    expect(sanitizeEgyptMobile11('+201122334455')).toBe('01122334455');
    expect(sanitizeEgyptMobile11('00201555667788')).toBe('01555667788');
    expect(sanitizeEgyptMobile11('+20 010-1234-5678')).toBe('01012345678');
    expect(sanitizeEgyptMobile11('0020 012 3456 7890')).toBe('01234567890');
  });

  it('parses legacy imported qualifications cleanly and allows partial legacy details in edit mode', () => {
    expect(parsePrimaryQualification('بكالوريوس - هندسة')).toEqual({
      degreeType: 'بكالوريوس',
      specialization: 'هندسة',
      institution: '',
      year: '',
    });
    expect(parsePrimaryQualification('معهد فني - صناعي')).toEqual({
      degreeType: 'دبلوم فوق متوسط / معهد فني',
      specialization: 'صناعي',
      institution: '',
      year: '',
    });
    expect(parsePrimaryQualification('دبلوم - تجارة')).toEqual({
      degreeType: 'دبلوم فني / متوسط',
      specialization: 'تجارة',
      institution: '',
      year: '',
    });
    expect(parsePrimaryQualification('ثانوية عامة')).toEqual({
      degreeType: 'ثانوية عامة / أزهرية',
      specialization: '',
      institution: '',
      year: '',
    });
    expect(parsePrimaryQualification('إعدادية')).toEqual({
      degreeType: 'أخرى',
      specialization: 'إعدادية',
      institution: '',
      year: '',
    });

    const parsed = parsePrimaryQualification('بكالوريوس - هندسة');
    expect(validatePrimaryQualification(parsed)).not.toBeNull();
    expect(validatePrimaryQualification(parsed, { allowPartialLegacy: true })).toBeNull();
    expect(
      validatePrimaryQualification({ ...parsed, year: '20' }, { allowPartialLegacy: true })
    ).not.toBeNull();
  });

  it('updates phone number for an imported employee without blocking on legacy qualification or corrupting metroLine/jobTitle', async () => {
    const importedUser: ManagedUserDTO = {
      id: '427',
      name: 'علي محمد زكريا',
      username: '+201012345678',
      phone: '+201012345678',
      phoneE164: '+201012345678',
      email: '+201012345678',
      role: 'user',
      status: 'active',
      sectorId: 100,
      departmentId: 200,
      department: 'غير محدد',
      jobTitleId: 300,
      jobTitle: 'مهندس',
      metroLineId: null,
      metroLine: '',
      nationalId: '28001010101234',
      dateOfBirth: '1980-01-01',
      appointmentDate: '2005-01-01',
      address: 'مترو الأنفاق',
      educationalQualification: 'بكالوريوس - هندسة',
    };

    mockedUserApi.updateUser.mockResolvedValue({
      ...importedUser,
      phone: '+201122334455',
      phoneE164: '+201122334455',
    });

    const onSuccess = vi.fn();
    const onClose = vi.fn();

    render(
      <MemoryRouter>
        <ToastProvider>
          <EditUserModal isOpen user={importedUser} onClose={onClose} onSuccess={onSuccess} />
        </ToastProvider>
      </MemoryRouter>
    );

    const submitBtn = screen.getByTestId('edit-user-submit-btn');
    await waitFor(() => {
      expect(submitBtn).not.toBeDisabled();
    });

    // Paste full international E.164 mobile number
    const phoneInput = screen.getByTestId('edit-user-phone-input') as HTMLInputElement;
    expect(phoneInput.maxLength).toBeGreaterThanOrEqual(16);
    fireEvent.change(phoneInput, { target: { value: '+201122334455' } });
    expect(phoneInput.value).toBe('01122334455');

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockedUserApi.updateUser).toHaveBeenCalledWith(
        '427',
        expect.objectContaining({
          phone: '01122334455',
          email: '',
          metroLineId: null,
          departmentId: 200,
          department: 'غير محدد',
          jobTitleId: 300,
          jobTitle: 'مهندس',
        })
      );
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('surfaces validation errors near the footer submit button so they are never hidden off-screen', async () => {
    const user: ManagedUserDTO = {
      id: '55',
      name: 'أحمد سامي',
      username: '+201022223333',
      phone: '+201022223333',
      role: 'user',
      status: 'active',
      nationalId: '29501010101234',
      dateOfBirth: '1995-01-01',
      appointmentDate: '2021-01-01',
      address: 'القاهرة',
      educationalQualification: 'بكالوريوس هندسة',
    };

    render(
      <MemoryRouter>
        <ToastProvider>
          <EditUserModal isOpen user={user} onClose={vi.fn()} onSuccess={vi.fn()} />
        </ToastProvider>
      </MemoryRouter>
    );

    const submitBtn = screen.getByTestId('edit-user-submit-btn');
    await waitFor(() => {
      expect(submitBtn).not.toBeDisabled();
    });

    const phoneInput = screen.getByTestId('edit-user-phone-input');
    fireEvent.change(phoneInput, { target: { value: '01912345678' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId('edit-user-error-popout')).toBeInTheDocument();
      expect(screen.getByText('يرجى استكمال البيانات')).toBeInTheDocument();
      expect(screen.getByTestId('edit-user-error-popout-message')).toHaveTextContent('كود الشبكة غير صحيح');
    });

    fireEvent.click(screen.getByTestId('edit-user-error-popout-continue-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('edit-user-error-popout')).not.toBeInTheDocument();
      expect(screen.getByTestId('edit-user-footer-error')).toHaveTextContent('كود الشبكة غير صحيح');
    });
    expect(mockedUserApi.updateUser).not.toHaveBeenCalled();
  });
});
