import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QuizPlayer } from '@/features/learning-player/components/QuizPlayer';
import { groupsApi } from '@/features/groups/services/groupsApi';
import { permissionsApi } from '@/features/permissions/services/permissionsApi';
import type { EnrichedChapterItem } from '@/features/learning-player/types';

describe('Sprint 2 Contract & Quiz Player Frontend Verification', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('BUG-008: groupsApi.joinGroupByQR sends canonical `token` field to /api/groups/join', async () => {
    let capturedBody: Record<string, unknown> | null = null;
    global.fetch = vi.fn(async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          status: 'OK',
          data: {
            isPendingApproval: true,
            message: 'تم إرسال طلب الانضمام بنجاح',
            group: { id: '5', name: 'مجموعة 1' },
          },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const res = await groupsApi.joinGroupByQR({ enrollmentCode: 'QR-TOKEN-XYZ', note: 'مرحباً' });
    expect(capturedBody).toEqual({
      token: 'QR-TOKEN-XYZ',
      enrollmentCode: 'QR-TOKEN-XYZ',
      note: 'مرحباً',
    });
    expect(res.isPendingApproval).toBe(true);
  });

  it('BUG-009: permissionsApi.setDelegatedAuthority supports bulk `{ enabled }` and `{ capabilityKey, enabled }`', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    global.fetch = vi.fn(async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response(
        JSON.stringify({ status: 'OK', data: { userId: '9', enabled: true } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await permissionsApi.setDelegatedAuthority('9', true);
    await permissionsApi.setDelegatedAuthority('9', false, { capabilityKey: 'groups.edit_config' });

    expect(bodies[0]).toEqual({ enabled: true });
    expect(bodies[1]).toEqual({ capabilityKey: 'groups.edit_config', enabled: false });
  });

  it('BUG-010/BUG-012: QuizPlayer submits answers to /quiz/submit and triggers onQuizPassed only when backend passes', async () => {
    const onQuizPassed = vi.fn();
    let callCount = 0;
    global.fetch = vi.fn(async (input) => {
      callCount += 1;
      expect(String(input)).toContain('/api/courses/10/lessons/22/quiz/submit');
      const passed = callCount >= 2;
      return new Response(
        JSON.stringify({
          status: 'OK',
          data: {
            lessonItemId: '22',
            scorePercent: passed ? 100 : 50,
            passingScore: 70,
            passed,
            progress: { progressPercent: passed ? 100 : 50 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const quizItem: EnrichedChapterItem = {
      id: '22',
      chapterId: '1',
      chapterTitle: 'الوحدة 1',
      globalIndex: 1,
      type: 'quiz',
      title: 'اختبار السلامة',
      isCompleted: false,
      isLocked: false,
      isActive: true,
      quiz: {
        passingScore: 70,
        questions: [
          { id: 'q1', text: 'السؤال الأول', options: ['خيار أ', 'خيار ب'], points: 1 },
        ],
      },
    };

    render(
      <QuizPlayer
        courseId="10"
        item={quizItem}
        isCompleted={false}
        onQuizPassed={onQuizPassed}
      />
    );

    // First attempt fails (50% < 70%) -> onQuizPassed NOT called
    fireEvent.click(screen.getByLabelText('خيار أ'));
    fireEvent.click(screen.getByTestId('quiz-submit-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('quiz-result-banner')).toHaveTextContent('50%');
    });
    expect(onQuizPassed).not.toHaveBeenCalled();

    // Second attempt passes (100% >= 70%) -> onQuizPassed called with 100
    fireEvent.click(screen.getByLabelText('خيار ب'));
    fireEvent.click(screen.getByTestId('quiz-submit-btn'));
    await waitFor(() => {
      expect(onQuizPassed).toHaveBeenCalledWith(100);
    });
  });
});
