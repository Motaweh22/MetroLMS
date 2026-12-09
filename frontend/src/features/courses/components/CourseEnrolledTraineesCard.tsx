import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { performanceApi } from '@/features/performance/services/performanceApi';
import type { CoursePerformanceReportDTO } from '@/core/performance/types';
import { Icon } from '@/shared/ui/Icon';
import { Badge } from '@/shared/ui/Badge';
import { TemporaryBadge } from '@/shared/ui/TemporaryBadge';
import { Button } from '@/shared/ui/Button';

export interface CourseEnrolledTraineesModalProps {
  isOpen: boolean;
  onClose: () => void;
  courseId: string;
  courseTitle?: string;
  userRole: string;
  canLinkToUserProfile?: boolean;
  onTotalEnrolledResolved?: (count: number) => void;
}

type StatusFilter = 'all' | 'completed' | 'active' | 'late' | 'not_started';

export const CourseEnrolledTraineesModal: React.FC<CourseEnrolledTraineesModalProps> = ({
  isOpen,
  onClose,
  courseId,
  courseTitle,
  userRole,
  canLinkToUserProfile = false,
  onTotalEnrolledResolved,
}) => {
  const [report, setReport] = useState<CoursePerformanceReportDTO | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isForbidden, setIsForbidden] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const load = async () => {
      try {
        setIsLoading(true);
        setError(null);
        setIsForbidden(false);
        const data = await performanceApi.getCoursePerformanceReport(courseId);
        if (!active) return;
        setReport(data);
        if (onTotalEnrolledResolved && typeof data.totalEnrolled === 'number') {
          onTotalEnrolledResolved(data.totalEnrolled);
        }
      } catch (err: unknown) {
        if (!active) return;
        const status = (err as { status?: number })?.status;
        if (status === 403 || status === 401) {
          setIsForbidden(true);
        } else {
          setError(err instanceof Error ? err.message : 'تعذر تحميل قائمة المتدربين المسجلين.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [isOpen, courseId, onTotalEnrolledResolved]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const trainees = useMemo(() => report?.trainees || [], [report]);

  const filteredTrainees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trainees.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      const sector = (t as { sector?: string }).sector || '';
      return (
        (t.name || '').toLowerCase().includes(q) ||
        (t.jobTitle || '').toLowerCase().includes(q) ||
        (t.department || '').toLowerCase().includes(q) ||
        sector.toLowerCase().includes(q) ||
        (t.phone || '').includes(q)
      );
    });
  }, [trainees, search, statusFilter]);

  if (!isOpen) {
    return null;
  }

  const getStatusBadge = (status: string, labelAr?: string) => {
    switch (status) {
      case 'completed':
        return <Badge variant="success" size="sm">{labelAr || 'مكتمل'}</Badge>;
      case 'late':
        return <Badge variant="danger" size="sm">{labelAr || 'متأخر'}</Badge>;
      case 'active':
        return <Badge variant="info" size="sm">{labelAr || 'قيد التدريب'}</Badge>;
      default:
        return <Badge variant="neutral" size="sm">{labelAr || 'لم يبدأ'}</Badge>;
    }
  };

  const getProgressBarColor = (pct: number, status: string) => {
    if (status === 'completed' || pct >= 100) return 'bg-success';
    if (status === 'late') return 'bg-danger';
    if (pct > 0) return 'bg-primary';
    return 'bg-border';
  };

  const canOpenFullReport = userRole !== 'user';

  return createPortal(
    <div
      className="fixed inset-0 z-[70] m-0 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="enrolled-trainees-modal-title"
      data-testid="course-enrolled-trainees-modal"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[85vh] bg-surface rounded-2xl border border-border shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border bg-neutral-light/40 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-primary/10 text-primary-dark flex items-center justify-center shrink-0">
              <Icon name="users" size="md" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="enrolled-trainees-modal-title"
                  className="text-base font-bold text-text-heading"
                >
                  المتدربون المسجلون ونسب الإنجاز
                </h2>
                {report && (
                  <Badge variant="primary" size="sm" data-testid="enrolled-trainees-count-badge">
                    {report.totalEnrolled} مسجل
                  </Badge>
                )}
                {report && report.totalEnrolled > 0 && (
                  <Badge variant="info" size="sm">
                    متوسط الإنجاز {report.averageProgressPercent}%
                  </Badge>
                )}
              </div>
              {courseTitle && (
                <p className="text-xs text-text-muted truncate mt-0.5">{courseTitle}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canOpenFullReport && !isForbidden && (
              <Link to={`/lecturer/courses/${courseId}/performance`} onClick={onClose}>
                <Button variant="outline" size="sm" leftIcon="barChart">
                  تقرير الأداء الكامل
                </Button>
              </Link>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-text-muted hover:text-text-heading hover:bg-neutral-light transition-colors"
              aria-label="إغلاق"
              data-testid="close-enrolled-trainees-modal"
            >
              <Icon name="close" size="sm" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {isLoading ? (
            <div className="space-y-2.5 py-4 animate-pulse" data-testid="enrolled-trainees-loading">
              <div className="h-9 bg-neutral-light rounded-lg w-full" />
              <div className="h-12 bg-neutral-light/70 rounded-lg w-full" />
              <div className="h-12 bg-neutral-light/70 rounded-lg w-full" />
              <div className="h-12 bg-neutral-light/70 rounded-lg w-full" />
            </div>
          ) : isForbidden ? (
            <div className="rounded-xl border border-warning/30 bg-warning/5 p-6 text-center space-y-2">
              <div className="w-11 h-11 rounded-full bg-warning/15 text-warning-dark flex items-center justify-center mx-auto">
                <Icon name="shield" size="md" />
              </div>
              <p className="text-sm font-bold text-text-heading">ليس لديك صلاحية استعراض تفاصيل المسجلين</p>
              <p className="text-xs text-text-muted">
                استعراض أسماء المتدربين ونسب إنجازهم مقتصر على محاضر المقرر ومديري النظام.
              </p>
            </div>
          ) : error ? (
            <div className="rounded-lg border border-danger/30 bg-danger/5 p-4 text-xs text-danger-dark flex items-center gap-2">
              <Icon name="alertCircle" size="sm" />
              <span>{error}</span>
            </div>
          ) : !report || report.totalEnrolled === 0 ? (
            <div
              className="rounded-xl border border-dashed border-border bg-neutral-light/40 py-10 px-4 text-center space-y-2"
              data-testid="enrolled-trainees-empty"
            >
              <div className="w-12 h-12 rounded-full bg-surface border border-border text-text-muted flex items-center justify-center mx-auto">
                <Icon name="users" size="md" />
              </div>
              <p className="text-sm font-bold text-text-heading">لا يوجد مسجلون في هذه الدورة حتى الآن</p>
              <p className="text-xs text-text-muted">
                بمجرد تسجيل المتدربين في المقرر، ستظهر هنا أسماؤهم ونسب إنجازهم فورياً.
              </p>
            </div>
          ) : (
            <>
              {/* Filter Chips + Search */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      { key: 'all', label: `الكل (${report.totalEnrolled})` },
                      { key: 'completed', label: `مكتمل (${report.completedCount})` },
                      { key: 'active', label: `قيد التدريب (${report.activeCount})` },
                      { key: 'late', label: `متأخر (${report.lateCount || 0})` },
                      { key: 'not_started', label: `لم يبدأ (${report.notStartedCount})` },
                    ] as Array<{ key: StatusFilter; label: string }>
                  ).map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      onClick={() => setStatusFilter(chip.key)}
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
                        statusFilter === chip.key
                          ? 'bg-primary text-white border-primary'
                          : 'bg-neutral-light/60 text-text-muted border-border hover:text-text-heading hover:bg-neutral-light'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full md:w-64">
                  <Icon
                    name="search"
                    size="sm"
                    className="text-text-muted absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="بحث بالاسم أو الإدارة أو القطاع..."
                    className="w-full pr-9 pl-3 py-1.5 text-xs rounded-lg border border-border bg-surface text-text-heading placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                  />
                </div>
              </div>

              {/* Trainees Table */}
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-right border-collapse text-xs">
                  <thead>
                    <tr className="bg-neutral-light/70 text-text-muted border-b border-border">
                      <th className="py-2.5 px-3 font-bold">المتدرب</th>
                      <th className="py-2.5 px-3 font-bold hidden sm:table-cell">القطاع / الإدارة</th>
                      <th className="py-2.5 px-3 font-bold w-44">نسبة الإنجاز</th>
                      <th className="py-2.5 px-3 font-bold text-center w-28">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {filteredTrainees.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-text-muted">
                          لا توجد نتائج مطابقة لخيارات البحث أو التصفية الحالية.
                        </td>
                      </tr>
                    ) : (
                      filteredTrainees.map((trainee) => {
                        const pct = Math.max(0, Math.min(100, Number(trainee.progressPercent || 0)));
                        const sector = (trainee as { sector?: string }).sector || '';
                        const orgParts = [sector, trainee.department].filter(Boolean).join(' — ');
                        return (
                          <tr
                            key={trainee.userId}
                            className="hover:bg-neutral-light/40 transition-colors"
                            data-testid={`enrolled-trainee-row-${trainee.userId}`}
                          >
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-full bg-primary/10 text-primary-dark font-bold flex items-center justify-center shrink-0 text-[11px]">
                                  {(trainee.name || 'م').trim().slice(0, 2)}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {canLinkToUserProfile ? (
                                      <Link
                                        to={`/users/${trainee.userId}`}
                                        onClick={onClose}
                                        className="font-bold text-text-heading hover:text-primary transition-colors block truncate"
                                      >
                                        {trainee.name}
                                      </Link>
                                    ) : (
                                      <span className="font-bold text-text-heading block truncate">
                                        {trainee.name}
                                      </span>
                                    )}
                                    <TemporaryBadge isTemporary={trainee.isTemporary} />
                                  </div>
                                  {trainee.jobTitle && (
                                    <span className="text-[11px] text-text-muted block truncate">
                                      {trainee.jobTitle}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-text-muted hidden sm:table-cell">
                              {orgParts || '—'}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2">
                                <div className="flex-1 h-2 bg-neutral-light rounded-full overflow-hidden border border-border/50">
                                  <div
                                    className={`h-full rounded-full transition-all ${getProgressBarColor(pct, trainee.status)}`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <span className="font-bold text-text-heading tabular-nums w-9 text-left">
                                  {pct}%
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              {getStatusBadge(trainee.status, trainee.statusLabelAr)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3 border-t border-border bg-neutral-light/30 flex items-center justify-end shrink-0">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            إغلاق
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
};
