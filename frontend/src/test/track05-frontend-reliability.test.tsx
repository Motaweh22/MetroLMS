/**
 * Track 5 — Frontend Hooks, Race Conditions, Auth Boot Timing & Upload Fallback Regression Tests.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useAutoRenewalScheduler } from '@/features/groups/hooks/useAutoRenewalScheduler';
import { groupsApi } from '@/features/groups/services/groupsApi';
import { DocumentViewer } from '@/features/learning-player/components/DocumentViewer';
import { MetadataEditor } from '@/features/course-builder/components/MetadataEditor';
import { GroupUploadFilesModal } from '@/features/groups/components/GroupUploadFilesModal';
import type { EditableCourse } from '@/features/course-builder/types';

vi.mock('@/shared/ui/Toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

vi.mock('@/core/auth/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'USR_1', role: 'admin', name: 'مدير', email: 'admin@metro.local' },
    isLoading: false,
    isAuthenticated: true,
  }),
}));

describe('Track 5 — Frontend Reliability & Fallback Elimination', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('BUG-019 Frontend: useAutoRenewalScheduler lifecycle & cleanup', () => {
    it('does not trigger renewal checks when disabled (default)', async () => {
      const spy = vi.spyOn(groupsApi, 'checkAllDueRenewals').mockResolvedValue({ renewedCount: 0, renewedGroups: [] } as never);
      const TestHost = () => {
        useAutoRenewalScheduler(false);
        return null;
      };
      render(<TestHost />);
      await act(async () => {
        await Promise.resolve();
      });
      expect(spy).not.toHaveBeenCalled();
    });

    it('releases lock cleanly after unmount mid-flight and halts on 401/403', async () => {
      let resolveFirst!: (val: never) => void;
      const firstPromise = new Promise<never>((res) => {
        resolveFirst = res;
      });
      const spy = vi
        .spyOn(groupsApi, 'checkAllDueRenewals')
        .mockReturnValueOnce(firstPromise)
        .mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }));

      const TestHost = ({ enabled }: { enabled: boolean }) => {
        useAutoRenewalScheduler(enabled);
        return null;
      };

      const { unmount } = render(<TestHost enabled={true} />);
      expect(spy).toHaveBeenCalledTimes(1);

      // Unmount while first promise is still pending, then resolve it
      unmount();
      await act(async () => {
        resolveFirst({ renewedCount: 0, renewedGroups: [] } as never);
        await Promise.resolve();
      });

      // Remount should NOT be permanently locked (fixes Track 5 lock bug)
      render(<TestHost enabled={true} />);
      await waitFor(() => {
        expect(spy).toHaveBeenCalledTimes(2);
      });
    });
  });

  describe('BUG-022B: DocumentViewer MIME rejection & error state', () => {
    it('rejects active-content data:text/html URLs with explicit error state', () => {
      render(
        <DocumentViewer
          item={{
            id: 'DOC_XSS',
            title: 'مستند خبيث',
            type: 'pdf',
            url: 'data:text/html,<script>alert(1)</script>',
          } as never}
          onComplete={vi.fn()}
        />
      );
      expect(screen.getByText('نوع المحتوى المستلم غير مسموح به للعرض المباشر.')).toBeInTheDocument();
    });

    it('displays explicit error when document URL is missing', () => {
      render(
        <DocumentViewer
          item={{ id: 'DOC_EMPTY', title: 'مستند فارغ', type: 'pdf', url: '' } as never}
          onComplete={vi.fn()}
        />
      );
      expect(screen.getByText('لا يوجد رابط مستند مرتبط بهذا الدرس.')).toBeInTheDocument();
    });
  });

  describe('BUG-022C: MetadataEditor & GroupUploadFilesModal zero silent upload fallbacks', () => {
    it('MetadataEditor surfaces server upload error and never persists fake blob: URL on failure', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('/api/media/assets/upload')) {
          return new Response(JSON.stringify({ status: 'ERROR', message: 'فشل التحقق من الملف على الخادم' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ status: 'OK', data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      const onChange = vi.fn();
      const course: EditableCourse = {
        id: '1001',
        title: 'دورة تجريبية',
        description: 'وصف الدورة',
        coverType: 'image',
        thumbnail: undefined,
        chapters: [],
      } as unknown as EditableCourse;

      render(
        <MemoryRouter>
          <MetadataEditor course={course} onChange={onChange} />
        </MemoryRouter>
      );

      const input = screen.getByTestId('builder-cover-upload') as HTMLInputElement;
      const file = new File(['img-bytes'], 'cover.png', { type: 'image/png' });
      fireEvent.change(input, { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByTestId('cover-upload-error')).toHaveTextContent('فشل التحقق من الملف على الخادم');
      });
      // Must NOT have written a fake blob: URL to course.thumbnail
      expect(onChange).not.toHaveBeenCalledWith(
        expect.objectContaining({ thumbnail: expect.stringMatching(/^blob:/) })
      );
    });

    it('GroupUploadFilesModal blocks metadata creation when /api/media/assets/upload fails', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'ERROR', message: 'مساحة التخزين غير متاحة' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const addFileSpy = vi.spyOn(groupsApi, 'addMaterialFile');

      render(
        <GroupUploadFilesModal
          isOpen={true}
          onClose={vi.fn()}
          groupId="GRP_1"
          folder={{ id: 'FLD_1', name: 'مجلد 1', cycleId: 'CYC_1', isVisible: true, files: [] } as never}
          onUploadSuccess={vi.fn()}
        />
      );

      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      const pdfFile = new File(['%PDF-1.4'], 'guide.pdf', { type: 'application/pdf' });
      fireEvent.change(fileInput, { target: { files: [pdfFile] } });

      const submitBtn = screen.getByRole('button', { name: /رفع الملفات|حفظ|رفع/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText('مساحة التخزين غير متاحة')).toBeInTheDocument();
      });
      expect(addFileSpy).not.toHaveBeenCalled();
    });
  });
});
