import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { AddUserForm } from '@/features/user-management/components/AddUserForm';
import { MetadataEditor } from '@/features/course-builder/components/MetadataEditor';
import type { Course } from '@/core/courses/types';

const mockApiClient = vi.fn();

vi.mock('@/core/api/apiClient', () => ({
  apiClient: (...args: unknown[]) => mockApiClient(...args),
  ApiError: class extends Error {
    status = 400;
  },
}));

vi.mock('@/features/auth/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: '1', name: 'مدير النظام', role: 'super_admin' },
  }),
}));

vi.mock('@/shared/ui/Toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  }),
}));

describe('Organizational Structure Hierarchy & External Training', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiClient.mockImplementation((url: string) => {
      if (url.includes('/marital-statuses')) {
        return Promise.resolve({ maritalStatuses: [{ id: 1, nameAr: 'أعزب', code: 'single' }] });
      }
      if (url.includes('/military-statuses')) {
        return Promise.resolve({ militaryStatuses: [{ id: 1, nameAr: 'أدى الخدمة', code: 'completed' }] });
      }
      if (url.includes('/metro-lines')) {
        return Promise.resolve({ metroLines: [{ id: 1, nameAr: 'الخط الأول', isActive: true }] });
      }
      if (url.includes('/sectors')) {
        return Promise.resolve({
          sectors: [
            { id: 1, nameAr: 'قطاع تشغيل خط أول', isOfficialSector: true, isActive: true },
            { id: 11, nameAr: 'يتبع العضو المنتدب', isOfficialSector: false, isActive: true },
          ],
        });
      }
      if (url.includes('/departments')) {
        return Promise.resolve({
          departments: [
            { id: 10, nameAr: 'إدارة التشغيل', sectorId: 1, sectorNameAr: 'قطاع تشغيل خط أول', isActive: true },
            { id: 20, nameAr: 'إدارة الأمن', sectorId: 11, sectorNameAr: 'يتبع العضو المنتدب', isActive: true },
          ],
        });
      }
      if (url.includes('/job-titles')) {
        return Promise.resolve({
          jobTitles: [
            { id: 100, nameAr: 'سائق قطار', departmentId: 10, isActive: true },
            { id: 200, nameAr: 'ضابط أمن', departmentId: 20, isActive: true },
          ],
        });
      }
      if (url.includes('/leadership-titles')) {
        return Promise.resolve({
          leadershipTitles: [{ id: 1, nameAr: 'مدير إدارة', isActive: true }],
        });
      }
      return Promise.resolve({});
    });
  });

  it('loads sectors from API, cascades Sector -> Department -> JobTitle, and switches cleanly to external training', async () => {
    render(
      <MemoryRouter>
        <AddUserForm onUserCreated={vi.fn()} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockApiClient).toHaveBeenCalledWith('/api/admin/organization/sectors?activeOnly=true');
    });

    // Initially all org fields start empty (no pre-selected sector/dept/job)
    expect(screen.getByTestId('add-user-dept-input')).toBeDisabled();
    expect(screen.getByTestId('add-user-job-input')).toBeDisabled();

    // Select Managing Director grouping (sector 11) -> department dropdown unlocks with scoped departments
    fireEvent.click(screen.getByTestId('add-user-sector-input'));
    fireEvent.click(screen.getByText(/يتبع العضو المنتدب/));

    await waitFor(() => {
      expect(screen.getByTestId('add-user-dept-input')).not.toBeDisabled();
    });
    expect(screen.getByTestId('add-user-job-input')).toBeDisabled();

    fireEvent.click(screen.getByTestId('add-user-dept-input'));
    fireEvent.click(screen.getByText('إدارة الأمن'));

    // Job title dropdown unlocks and offers scoped job title 'ضابط أمن'
    await waitFor(() => {
      expect(screen.getByTestId('add-user-job-input')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('add-user-job-input'));
    fireEvent.click(screen.getByText('ضابط أمن'));
    expect(screen.getByTestId('add-user-job-input')).toHaveTextContent('ضابط أمن');

    // Switch to External Training -> hides internal dept/job/metro-line fields and shows notice
    fireEvent.click(screen.getByTestId('add-user-sector-input'));
    fireEvent.click(screen.getByText(/متدرب خارجي/));

    expect(screen.getByTestId('add-user-external-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('add-user-dept-input')).not.toBeInTheDocument();
    expect(screen.queryByTestId('add-user-metro-line-input')).not.toBeInTheDocument();
  });

  it('supports sector targeting in MetadataEditor without hardcoded leadership fallback', async () => {
    const course: Course = {
      id: '1',
      title: 'دورة تجريبية',
      description: 'وصف',
      level: 'مبتدئ',
      estimatedHours: 2,
      rating: 0,
      ratingCount: 0,
      enrollmentCount: 0,
      status: 'draft',
      lecturerId: '2',
      lecturerName: 'محاضر',
      targetSectorIds: [1],
      chapters: [],
    };

    render(<MetadataEditor course={course} onChange={vi.fn()} isAdmin={true} />);

    await waitFor(() => {
      expect(mockApiClient).toHaveBeenCalledWith('/api/admin/organization/sectors?activeOnly=true');
    });

    expect(screen.getByTestId('edit-audience-sectors-btn')).toBeInTheDocument();
  });
});
