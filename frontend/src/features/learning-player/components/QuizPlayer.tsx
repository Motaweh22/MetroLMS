import React, { useState, useEffect } from 'react';
import { Icon } from '@/shared/ui/Icon/Icon';
import { Button } from '@/shared/ui/Button/Button';
import { Alert } from '@/shared/ui/Alert/Alert';
import { Badge } from '@/shared/ui/Badge/Badge';
import { learningApi } from '../services/learningApi';
import type { EnrichedChapterItem } from '../types';

export interface QuizPlayerProps {
  courseId: string;
  item: EnrichedChapterItem;
  isCompleted: boolean;
  isReadOnly?: boolean;
  onQuizPassed: (progressPercent?: number) => Promise<void> | void;
}

export const QuizPlayer: React.FC<QuizPlayerProps> = ({
  courseId,
  item,
  isCompleted,
  isReadOnly = false,
  onQuizPassed,
}) => {
  const questions = item.quiz?.questions || [];
  const passingScore = item.quiz?.passingScore;

  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    scorePercent: number;
    passingScore: number;
    passed: boolean;
  } | null>(null);

  useEffect(() => {
    setAnswers({});
    setSubmitError(null);
    setResult(null);
  }, [item.id]);

  const handleSelectOption = (qId: string, optIdx: number) => {
    if (isReadOnly || isSubmitting) return;
    setAnswers((prev) => ({ ...prev, [qId]: optIdx }));
    setSubmitError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly || isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const res = await learningApi.submitQuiz(courseId, item.id, answers);
      setResult({
        scorePercent: res.scorePercent,
        passingScore: res.passingScore,
        passed: res.passed,
      });
      if (res.passed) {
        await onQuizPassed(res.progress?.progressPercent);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر تصحيح الاختبار حالياً. يرجى المحاولة لاحقاً.';
      setSubmitError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="bg-surface border border-border rounded-2xl p-6 space-y-5 text-right"
      dir="rtl"
      data-testid="quiz-player"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Icon name="checkCircle" size="md" />
          </span>
          <div>
            <h2 className="text-base font-bold text-text-heading">{item.title}</h2>
            {typeof passingScore === 'number' && (
              <p className="text-xs text-text-muted mt-0.5">
                نسبة النجاح المطلوبة: <strong className="text-text">{passingScore}%</strong>
              </p>
            )}
          </div>
        </div>
        {isCompleted && (
          <Badge variant="success" size="sm">
            تم اجتياز الاختبار
          </Badge>
        )}
      </div>

      {submitError && <Alert variant="danger">{submitError}</Alert>}

      {result && (
        <Alert variant={result.passed ? 'success' : 'warning'} data-testid="quiz-result-banner">
          {result.passed ? (
            <span>
              أحسنت! تم اجتياز الاختبار بنسبة <strong>{result.scorePercent}%</strong> (المطلوب{' '}
              {result.passingScore}%).
            </span>
          ) : (
            <span>
              لم تجتز الاختبار بعد؛ نتيجتك الحالية <strong>{result.scorePercent}%</strong> والحد الأدنى
              للنجاح هو <strong>{result.passingScore}%</strong>.
            </span>
          )}
        </Alert>
      )}

      {questions.length === 0 ? (
        <div className="p-6 text-center text-sm text-text-muted bg-bg-alt/40 rounded-xl border border-border">
          لا توجد أسئلة متاحة حالياً لهذا الاختبار.
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {questions.map((q, qIdx) => {
            const qId = String(q.id ?? qIdx);
            const qText = q.text || q.question || `سؤال ${qIdx + 1}`;
            const options = Array.isArray(q.options) ? q.options : [];
            return (
              <div
                key={qId}
                className="p-4 rounded-xl border border-border bg-bg-alt/30 space-y-3"
                data-testid={`quiz-question-${qId}`}
              >
                <div className="font-semibold text-sm text-text-heading">
                  {qIdx + 1}. {qText}
                </div>
                <div className="space-y-2">
                  {options.map((opt, optIdx) => {
                    const checked = answers[qId] === optIdx;
                    return (
                      <label
                        key={`${qId}-${optIdx}`}
                        className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer text-sm transition-colors ${
                          checked
                            ? 'border-primary bg-primary/10 text-text font-semibold'
                            : 'border-border bg-surface text-text hover:bg-bg'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`quiz-q-${qId}`}
                          value={optIdx}
                          checked={checked}
                          disabled={isReadOnly || isSubmitting}
                          onChange={() => handleSelectOption(qId, optIdx)}
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {!isReadOnly && (
            <div className="flex justify-end pt-2">
              <Button
                type="submit"
                variant="primary"
                disabled={isSubmitting}
                data-testid="quiz-submit-btn"
              >
                {isSubmitting ? 'جاري التصحيح...' : 'إرسال الإجابات وتصحيح الاختبار'}
              </Button>
            </div>
          )}
        </form>
      )}
    </div>
  );
};
