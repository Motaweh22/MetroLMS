import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import { groupsApi, type EnrichedTrainingGroup } from '@/features/groups/services/groupsApi';
import { GroupMaterialsTab, ManageGroupAssistantsModal } from '@/features/groups/components';
import { useAuth } from '@/features/auth';
import { useRolePreview } from '@/core/auth/useRolePreview';
import { Card, CardContent } from '@/shared/ui/Card';
import { Button } from '@/shared/ui/Button';
import { Badge } from '@/shared/ui/Badge';
import { TemporaryBadge } from '@/shared/ui/TemporaryBadge';
import { Icon } from '@/shared/ui/Icon';
import { ProgressBar } from '@/shared/ui/ProgressBar';
import { Alert } from '@/shared/ui/Alert';
import { Modal } from '@/shared/ui/Modal';
import { useToast } from '@/shared/ui/Toast';
import {
  isMeetingResource,
  detectMeetingPlatform,
  MEETING_PLATFORMS,
} from '@/features/groups/utils/meetingUtils';
import {
  WhatsAppFloatingFab,
  buildWhatsAppUrl,
  buildContextMessage,
} from '@/features/whatsapp';
import { sanitizeSafeUrl } from '@/core/utils/safeUrl';

export const GroupDetailPage: React.FC = () => {
  const toast = useToast();
  const { groupId } = useParams<{ groupId: string }>();
  const { user } = useAuth();
  const { previewRole, scopedAssignmentPreview } = useRolePreview();
  const [group, setGroup] = useState<EnrichedTrainingGroup | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isForbidden, setIsForbidden] = useState(false);
  const [isInstructorsModalOpen, setIsInstructorsModalOpen] = useState(false);
  const [isMembersModalOpen, setIsMembersModalOpen] = useState(false);
  const [membersSearchQuery, setMembersSearchQuery] = useState('');
  const [visibleMembersCount, setVisibleMembersCount] = useState(25);
  const [isManageAssistantsOpen, setIsManageAssistantsOpen] = useState(false);

  useEffect(() => {
    setVisibleMembersCount(25);
  }, [isMembersModalOpen, membersSearchQuery]);

  const isOutOfScope = Boolean(
    previewRole === 'assistant_lecturer' &&
    scopedAssignmentPreview?.groupId &&
    groupId &&
    groupId.toLowerCase() !== scopedAssignmentPreview.groupId.toLowerCase()
  );

  const isOperationalStaff = Boolean(
    user &&
    (user.role === 'admin' ||
      user.role === 'super_admin' ||
      user.role === 'assistant_admin' ||
      user.role === 'developer')
  );

  const canManageAssistants = useMemo(() => {
    if (!user || !group) return false;
    // Assistant Lecturer cannot manage assistant assignments
    if (previewRole === 'assistant_lecturer') return false;
    if (isOperationalStaff) return true;
    if (user.role === 'lecturer') {
      const uid = user.id.toLowerCase();
      if (group.primaryInstructorId !== undefined) {
        return Boolean(group.primaryInstructorId && group.primaryInstructorId.toLowerCase() === uid);
      }
      return Boolean(group.supervisorIds?.[0]?.toLowerCase() === uid);
    }
    return false;
  }, [user, group, previewRole, isOperationalStaff]);

  const loadGroupDetails = useCallback(async () => {
    if (!groupId) return;
    try {
      setIsLoading(true);
      setError(null);
      setIsForbidden(false);
      const data = await groupsApi.getGroupById(groupId);
      setGroup(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'تعذر تحميل بيانات المجموعة';
      if (
        message.includes('403') ||
        message.includes('غير مصرح') ||
        message.includes('أنت لست عضواً')
      ) {
        setIsForbidden(true);
      }
      setError(message);
    } finally {
      setIsLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    if (isOutOfScope) {
      setIsLoading(false);
      return;
    }
    loadGroupDetails();
  }, [loadGroupDetails, isOutOfScope]);

  // Scoped Assistant Lecturer Out-of-Scope Protection
  if (isOutOfScope) {
    return (
      <div className="p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto space-y-6" data-testid="group-out-of-scope">
        <Link to="/my-groups">
          <Button variant="ghost" size="sm" leftIcon="arrowRight" className="text-text-muted hover:text-text">
            ← العودة إلى مجموعات التدريب المعتمدة
          </Button>
        </Link>
        <Card variant="default" className="text-center py-12 px-6 border-warning/40 bg-warning/5">
          <div className="w-16 h-16 rounded-full bg-warning/10 text-warning flex items-center justify-center mx-auto mb-4">
            <Icon name="alertTriangle" size="xl" />
          </div>
          <h1 className="text-2xl font-bold text-text-heading mb-2">المجموعة خارج نطاق المعاينة المحدد</h1>
          <p className="text-sm text-text-muted max-w-md mx-auto leading-relaxed mb-6">
            المجموعة التدريبية المطلوبة تقع خارج نطاق تكليف المحاضر المساعد المحدد للمعاينة الحالية ({scopedAssignmentPreview?.groupName || scopedAssignmentPreview?.groupId}).
          </p>
          <Link to="/my-groups">
            <Button variant="primary" size="md">
              الرجوع إلى المجموعة المحددة للمعاينة
            </Button>
          </Link>
        </Card>
      </div>
    );
  }

  // 403 Forbidden State
  if (isForbidden) {
    return (
      <div className="p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto space-y-6" data-testid="group-forbidden">
        <Link to="/my-groups">
          <Button variant="ghost" size="sm" leftIcon="arrowRight" className="text-text-muted hover:text-text">
            ← العودة إلى قائمة المجموعات
          </Button>
        </Link>
        <Card variant="default" className="text-center py-12 px-6 border-danger/30 bg-danger-light/10">
          <div className="w-16 h-16 rounded-full bg-danger/10 text-danger flex items-center justify-center mx-auto mb-4">
            <Icon name="lock" size="xl" />
          </div>
          <h1 className="text-2xl font-bold text-text-heading mb-2">غير مصرح لك بالوصول إلى هذه المجموعة</h1>
          <p className="text-sm text-text-muted max-w-md mx-auto leading-relaxed mb-6">
            عذراً، المجموعة التدريبية المطلوبة مخصصة لدفعات أخرى أو فنيين محددين، ولا تملك صلاحية الاطلاع على بياناتها أو مواردها الخاصة.
          </p>
          <Link to="/my-groups">
            <Button variant="primary" size="md">
              الرجوع إلى مجموعاتي المخصصة
            </Button>
          </Link>
        </Card>
      </div>
    );
  }

  // Loading Skeleton
  if (isLoading) {
    return (
      <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-6xl mx-auto" aria-busy="true">
        <div className="h-6 bg-neutral-light rounded w-1/4 animate-pulse" />
        <Card variant="elevated" className="p-6 space-y-4 animate-pulse">
          <div className="h-8 bg-neutral-light rounded w-1/2" />
          <div className="h-4 bg-neutral-light rounded w-3/4" />
          <div className="h-20 bg-neutral-light rounded w-full" />
        </Card>
      </div>
    );
  }

  // Error State (non-403)
  if (error || !group) {
    return (
      <div className="p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto space-y-6">
        <Link to="/my-groups">
          <Button variant="ghost" size="sm" leftIcon="arrowRight">
            ← العودة إلى قائمة المجموعات
          </Button>
        </Link>
        <Alert variant="danger" title="خطأ في تحميل تفاصيل المجموعة">
          <div className="flex items-center justify-between gap-4">
            <span>{error || 'المجموعة غير موجودة'}</span>
            <Button variant="outline" size="sm" onClick={loadGroupDetails}>
              إعادة المحاولة
            </Button>
          </div>
        </Alert>
      </div>
    );
  }

  const metrics = group.metrics;
  const statusKey = metrics?.status || 'active';
  const statusBadgeVariant =
    statusKey === 'active' ? 'primary' : statusKey === 'scheduled' ? 'neutral' : 'danger';
  const statusLabel =
    statusKey === 'active'
      ? 'نشطة — قيد التدريب'
      : statusKey === 'scheduled'
      ? 'مجدولة'
      : 'منتهية الصلاحية';

  // Find current trainee's specific metrics
  const myMetrics = metrics?.traineeMetricsList?.find(
    (tm) => tm.userId.toLowerCase() === (user?.id || '').toLowerCase()
  );

  const programPercent = myMetrics?.programPercent ?? 0;
  const completedLessonsTotal = myMetrics?.completedLessonsTotal ?? 0;
  const totalRequiredLessons = myMetrics?.totalRequiredLessons ?? 0;
  const attention = myMetrics?.worstAttention;

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-6xl mx-auto" data-testid="group-detail-page">
      {/* Breadcrumb / Back button */}
      <div>
        <Link to="/my-groups">
          <Button variant="ghost" size="sm" className="text-text-muted hover:text-text font-medium text-xs">
            ← العودة إلى قائمة المجموعات التدريبية
          </Button>
        </Link>
      </div>

      {/* Header Card */}
      <Card variant="elevated" className="border-border">
        <CardContent className="p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Badge variant={statusBadgeVariant} className="text-xs font-bold gap-1 px-3 py-1">
                <Icon
                  name={statusKey === 'active' ? 'activity' : statusKey === 'scheduled' ? 'calendar' : 'clock'}
                  size="sm"
                />
                <span>{statusLabel}</span>
              </Badge>
              <Badge variant="neutral" className="text-xs font-mono">
                {group.id}
              </Badge>
            </div>

            {metrics && (
              <span className="text-xs text-text-muted font-bold flex items-center gap-1.5 bg-neutral-light px-3 py-1.5 rounded-md">
                <Icon name="clock" size="sm" />
                <span>المهلة المتبقية: {metrics.timeRemainingText}</span>
              </span>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-text-heading leading-tight">
                {group.name}
              </h1>
              <p className="text-sm text-text-muted mt-2 leading-relaxed max-w-3xl">
                {group.description}
              </p>
            </div>

            <div className="flex items-center flex-wrap gap-2 shrink-0 self-start">
              <Button
                type="button"
                variant="outline"
                size="sm"
                leftIcon="users"
                onClick={() => setIsInstructorsModalOpen(true)}
                data-testid="open-group-instructors-modal-btn"
                className="font-bold text-xs shrink-0"
              >
                مشرفين المجموعة
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                leftIcon="users"
                onClick={() => {
                  setMembersSearchQuery('');
                  setIsMembersModalOpen(true);
                }}
                data-testid="open-group-members-modal-btn"
                className="font-bold text-xs shrink-0"
              >
                أعضاء المجموعة ({metrics?.traineeMetricsList?.length ?? group.traineeIds?.length ?? 0})
              </Button>
              {canManageAssistants && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  leftIcon="user"
                  onClick={() => setIsManageAssistantsOpen(true)}
                  data-testid="manage-group-assistants-btn"
                  className="font-bold text-xs shrink-0"
                >
                  إدارة المحاضرين المساعدين
                </Button>
              )}
              {(previewRole === 'assistant_lecturer' || isOperationalStaff) && (
                <Link to={`/admin/groups/${group.id}/monitoring`}>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    leftIcon="dashboard"
                    className="font-bold text-xs shrink-0"
                    data-testid="assistant-group-monitoring-btn"
                  >
                    لوحة متابعة المجموعة
                  </Button>
                </Link>
              )}
            </div>
          </div>

          {/* Attention Notice if any */}
          {attention && attention.needsAttention && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-danger-light/60 border border-danger/40 text-danger-dark text-xs sm:text-sm font-semibold">
              <Icon name="alert" size="md" className="shrink-0" />
              <span>{attention.reasonAr || attention.reason}</span>
            </div>
          )}

          {/* Overall Program Progress Bar (Trainees only) */}
          {previewRole !== 'assistant_lecturer' && !isOperationalStaff && (
            <div className="pt-2 border-t border-border/60 space-y-2">
              <div className="flex items-center justify-between text-xs sm:text-sm font-semibold text-text-heading">
                <span className="flex items-center gap-2">
                  <Icon name="checkmark" size="sm" className="text-success" />
                  <span>إجمالي تقدمك في مقررات المجموعة</span>
                </span>
                <span className="font-bold text-primary">
                  {programPercent}% ({completedLessonsTotal} من أصل {totalRequiredLessons} درساً)
                </span>
              </div>
              <ProgressBar
                value={programPercent}
                variant={programPercent === 100 ? 'success' : 'primary'}
                size="lg"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Resources Sections: المواد المرفقة واللقاءات التفاعلية (Side-by-Side with Interactive Meetings First) */}
      {(() => {
        const allResources = group.resources || [];
        const meetings = allResources.filter((r) => isMeetingResource(r));
        const attachments = allResources.filter((r) => !isMeetingResource(r));
        const showMeetingsSection = meetings.length > 0 || attachments.length === 0;
        const showAttachmentsSection = attachments.length > 0 || meetings.length === 0;
        const isTwoColumn = showMeetingsSection && showAttachmentsSection;

        return (
          <div className="space-y-5 pt-2" data-testid="group-resources-section">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/80 pb-3">
              <div>
                <h2 className="text-xl font-bold text-text-heading flex items-center gap-2">
                  <Icon name="attachment" size="md" className="text-primary" />
                  <span>المواد المرفقة واللقاءات التفاعلية</span>
                </h2>
                <p className="text-xs text-text-muted mt-1">
                  اللقاءات التفاعلية المباشرة والمستندات الإرشادية المخصصة لأعضاء هذه المجموعة.
                </p>
              </div>
              <span className="text-xs text-text-muted font-medium">
                {allResources.length} عنصر
              </span>
            </div>

            <div
              className={`grid grid-cols-1 ${
                isTwoColumn ? 'lg:grid-cols-2' : ''
              } gap-6 items-start`}
              data-testid="group-resources-columns"
            >
              {/* Column 1 (Right in RTL / First on Mobile): اللقاءات التفاعلية */}
              {showMeetingsSection && (
                <div
                  className="space-y-3.5 bg-surface/40 border border-border/70 rounded-2xl p-4 sm:p-5"
                  data-testid="group-meetings-section"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-text flex items-center gap-2">
                      <Icon name="video" size="sm" className="text-primary" />
                      <span>اللقاءات التفاعلية</span>
                    </h3>
                    <Badge variant="neutral" size="sm" className="text-[11px] font-mono">
                      {meetings.length}
                    </Badge>
                  </div>
                  {meetings.length === 0 ? (
                    <Card
                      variant="default"
                      className="p-6 text-center text-text-muted text-xs border-dashed"
                      data-testid="meetings-empty-state"
                    >
                      لا توجد لقاءات تفاعلية مجدولة لهذه المجموعة حالياً.
                    </Card>
                  ) : (
                    <div
                      className={`grid grid-cols-1 ${
                        isTwoColumn ? '' : 'md:grid-cols-2'
                      } gap-4`}
                    >
                      {meetings.map((res) => {
                        const platform = detectMeetingPlatform(res.url, res.type);
                        const meta = MEETING_PLATFORMS[platform];
                        const platformLabel =
                          platform === 'teams'
                            ? 'Teams'
                            : platform === 'zoom'
                            ? 'Zoom'
                            : platform === 'meet'
                            ? 'Google Meet'
                            : meta.shortLabel;

                        return (
                          <Card
                            key={res.id}
                            variant="default"
                            className="p-5 flex flex-col justify-between space-y-4 bg-surface hover:border-primary/40 transition-colors"
                            data-testid={`meeting-card-${res.id}`}
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <Badge variant={meta.badgeVariant} className="text-xs gap-1">
                                  <Icon name="video" size="sm" />
                                  <span>لقاء تفاعلي {platformLabel}</span>
                                </Badge>
                              </div>
                              <h4 className="text-base font-bold text-text-heading">{res.title}</h4>
                              {res.description && (
                                <p className="text-xs text-text-muted leading-relaxed">
                                  {res.description}
                                </p>
                              )}
                            </div>
                            <div className="pt-2 border-t border-border/40">
                              {(() => {
                                const safeHref = sanitizeSafeUrl(res.url);
                                const isInvalidHref = !safeHref || safeHref === '#';
                                const handleJoinClick = (e: React.MouseEvent) => {
                                  if (isInvalidHref) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    toast.error('رابط اللقاء غير صالح أو غير مكتمل.');
                                  }
                                };

                                return (
                                  <a
                                    href={safeHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-block"
                                    onClick={handleJoinClick}
                                  >
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      className="text-xs font-bold gap-1.5"
                                      leftIcon="video"
                                      data-testid={`join-meeting-btn-${res.id}`}
                                    >
                                      الانضمام للقاء
                                    </Button>
                                  </a>
                                );
                              })()}
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Column 2 (Left in RTL / Second on Mobile): المواد المرفقة */}
              {showAttachmentsSection && (
                <div
                  className="space-y-3.5 bg-surface/40 border border-border/70 rounded-2xl p-4 sm:p-5"
                  data-testid="group-attachments-section"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-text flex items-center gap-2">
                      <Icon name="file" size="sm" className="text-primary" />
                      <span>المواد المرفقة</span>
                    </h3>
                    <Badge variant="neutral" size="sm" className="text-[11px] font-mono">
                      {attachments.length}
                    </Badge>
                  </div>
                  {attachments.length === 0 ? (
                    <Card
                      variant="default"
                      className="p-6 text-center text-text-muted text-xs border-dashed"
                      data-testid="attachments-empty-state"
                    >
                      لا توجد مواد تدريبية أو ملفات مرفقة بهذه المجموعة حالياً.
                    </Card>
                  ) : (
                    <div
                      className={`grid grid-cols-1 ${
                        isTwoColumn ? '' : 'md:grid-cols-2'
                      } gap-4`}
                    >
                      {attachments.map((res) => {
                        const isPdf = res.type === 'pdf' || res.url.endsWith('.pdf');
                        return (
                          <Card
                            key={res.id}
                            variant="default"
                            className="p-5 flex flex-col justify-between space-y-4 bg-surface hover:border-primary/40 transition-colors"
                            data-testid={`attachment-card-${res.id}`}
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <Badge variant="neutral" className="text-xs gap-1">
                                  <Icon name="attachment" size="sm" />
                                  <span>{isPdf ? 'مستند PDF تدريبي' : 'دليل ومستند تدريبي'}</span>
                                </Badge>
                              </div>
                              <h4 className="text-base font-bold text-text-heading">{res.title}</h4>
                              {res.description && (
                                <p className="text-xs text-text-muted leading-relaxed">
                                  {res.description}
                                </p>
                              )}
                            </div>
                            <div className="pt-2 border-t border-border/40">
                              <a
                                href={sanitizeSafeUrl(res.url)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-block"
                              >
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="text-xs font-bold gap-1.5"
                                  leftIcon="download"
                                  data-testid={`download-attachment-btn-${res.id}`}
                                >
                                  {isPdf ? 'تحميل ملف PDF' : 'تحميل المستند'}
                                </Button>
                              </a>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Assigned Courses Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-text-heading flex items-center gap-2">
            <Icon name="courses" size="md" className="text-primary" />
            <span>المقررات التدريبية المخصصة ({(group.courses || []).length})</span>
          </h2>
          <span className="text-xs text-text-muted">
            مسارات تدريبية إلزامية ومقرونة بالدورة الميدانية
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4">
          {metrics?.assignedCoursesMetrics?.map((ac) => {
            const courseUserProgress = myMetrics?.courseProgressMap?.[ac.courseId] as
              | { percent?: number; progressPercent?: number; completedLessons?: number; totalLessons?: number; isCompleted?: boolean }
              | undefined;
            const coursePercent = courseUserProgress?.progressPercent ?? courseUserProgress?.percent ?? 0;
            const completedCount = courseUserProgress?.completedLessons ?? 0;
            const totalCount = courseUserProgress?.totalLessons ?? ac.totalRequiredLessons;
            const isCompleted = courseUserProgress?.isCompleted ?? false;
            const isReminderCourse = ac.courseRole === 'reminder';

            return (
              <Card
                key={ac.courseId}
                variant="default"
                className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-5 bg-surface hover:border-primary/40 transition-colors"
              >
                <div className="space-y-2 sm:max-w-md">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="neutral" className="text-xs font-mono">
                      {ac.courseId}
                    </Badge>
                    {isReminderCourse && (
                      <Badge
                        variant="warning"
                        className="text-xs font-bold gap-1"
                        data-testid={`course-role-badge-${ac.courseId}`}
                      >
                        <Icon name="refresh" size="sm" />
                        <span>دورة تذكيرية</span>
                      </Badge>
                    )}
                    {isCompleted ? (
                      <Badge variant="primary" className="text-xs font-bold gap-1">
                        <Icon name="checkmark" size="sm" />
                        <span>مكتمل</span>
                      </Badge>
                    ) : (
                      <Badge variant="neutral" className="text-xs">
                        {coursePercent > 0 ? 'قيد التدريب' : 'لم يبدأ بعد'}
                      </Badge>
                    )}
                    {ac.effective?.hasDeadlineOverride && (
                      <Badge variant="warning" className="text-[11px]">
                        موعد مخصص
                      </Badge>
                    )}
                    {ac.effective?.isExpired && (
                      <Badge
                        variant={ac.effective?.effectivePostDeadlinePolicy === 'hide' || ac.effective?.postDeadlinePolicy === 'hide' ? 'danger' : 'neutral'}
                        className="text-[11px] font-bold"
                        data-testid={`course-access-badge-${ac.courseId}`}
                      >
                        {ac.effective?.effectivePostDeadlinePolicy === 'hide' || ac.effective?.postDeadlinePolicy === 'hide'
                          ? 'منتهية الصلاحية — مغلق'
                          : 'للمطالعة فقط (بدون شهادة)'}
                      </Badge>
                    )}
                  </div>

                  <h3 className="text-base sm:text-lg font-bold text-text-heading">
                    {ac.courseTitle}
                  </h3>

                  <div className="flex items-center gap-4 text-xs text-text-muted">
                    <span>
                      المهلة:{' '}
                      {ac.effective?.deadlineDateTime
                        ? new Date(ac.effective.deadlineDateTime).toLocaleDateString('ar-EG')
                        : 'غير محدد'}
                    </span>
                    <span>•</span>
                    <span>المتبقي: {ac.timeRemainingText || 'متاحة'}</span>
                  </div>
                </div>

                {/* Progress Bar & Action */}
                <div className="sm:w-64 space-y-3 shrink-0">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-text-muted">
                      <span>الإنجاز</span>
                      <span className="font-bold text-text-heading">
                        {coursePercent}% ({completedCount}/{totalCount})
                      </span>
                    </div>
                    <ProgressBar
                      value={coursePercent}
                      variant={isCompleted ? 'success' : 'primary'}
                      size="sm"
                    />
                  </div>

                  {previewRole === 'assistant_lecturer' ? (
                    <Link
                      to={
                        ac.courseRole === 'reminder'
                          ? `/courses/${ac.courseId}?version=refresher&groupId=${group.id}`
                          : `/courses/${ac.courseId}`
                      }
                      className="block w-full"
                    >
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full font-bold text-xs"
                        rightIcon="courses"
                      >
                        استعراض تفاصيل المقرر
                      </Button>
                    </Link>
                  ) : ac.effective?.isExpired && (ac.effective?.effectivePostDeadlinePolicy === 'hide' || ac.effective?.postDeadlinePolicy === 'hide') ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled
                      className="w-full font-bold text-xs opacity-60 cursor-not-allowed"
                      rightIcon="lock"
                      data-testid={`course-expired-btn-${ac.courseId}`}
                    >
                      انتهت المهلة — المقرر غير متاح
                    </Button>
                  ) : (
                    <Link
                      to={
                        ac.courseRole === 'reminder'
                          ? `/courses/${ac.courseId}/learn?groupId=${group.id}&version=refresher`
                          : `/courses/${ac.courseId}/learn?groupId=${group.id}`
                      }
                      className="block w-full"
                    >
                      <Button
                        variant={isCompleted ? 'outline' : ac.effective?.isExpired ? 'outline' : 'primary'}
                        size="sm"
                        className="w-full font-bold text-xs"
                        rightIcon={isCompleted ? 'courses' : ac.effective.isExpired ? 'eye' : 'arrowLeft'}
                        data-testid={ac.effective.isExpired ? `course-review-btn-${ac.courseId}` : undefined}
                      >
                        {isCompleted
                          ? 'مراجعة محتوى المقرر'
                          : ac.effective.isExpired
                          ? 'مراجعة المحتوى (للمطالعة فقط)'
                          : coursePercent > 0
                          ? 'متابعة الدورة التدريبية'
                          : 'بدء المقرر الآن'}
                      </Button>
                    </Link>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Group Materials Library */}
      <div className="space-y-4 pt-2" data-testid="trainee-group-materials-section">
        <GroupMaterialsTab
          groupId={group.id}
          group={group}
          readOnly={user?.role === 'user'}
        />
      </div>

      {/* Group Members Modal (أعضاء المجموعة) */}
      <Modal
        isOpen={isMembersModalOpen}
        onClose={() => setIsMembersModalOpen(false)}
        title={`أعضاء المجموعة (${metrics?.traineeMetricsList?.length ?? 0})`}
        description={`قائمة المتدربين المسجلين في مجموعة: ${group.name}`}
        size="lg"
        dataTestId="group-members-modal"
        footer={
          <div className="flex items-center justify-end w-full">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsMembersModalOpen(false)}
              data-testid="close-group-members-modal-btn"
              className="font-bold text-xs"
            >
              إغلاق
            </Button>
          </div>
        }
      >
        <div className="space-y-4" dir="rtl">
          <div className="relative">
            <input
              type="text"
              value={membersSearchQuery}
              onChange={(e) => setMembersSearchQuery(e.target.value)}
              placeholder="بحث باسم المتدرب أو البريد أو الهاتف..."
              className="w-full text-xs pr-9 pl-3 py-2 bg-bg border border-border rounded-xl text-text focus:outline-none focus:ring-2 focus:ring-primary/20"
              data-testid="group-members-search-input"
            />
            <Icon
              name="search"
              size="sm"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none"
            />
          </div>

          {(() => {
            const canViewPeerContactAndProgress = Boolean(
              isOperationalStaff ||
                user?.role === 'lecturer' ||
                previewRole === 'assistant_lecturer'
            );
            const allMembers = metrics?.traineeMetricsList ?? [];
            const q = membersSearchQuery.trim().toLowerCase();
            const filteredMembers = q
              ? allMembers.filter(
                  (m) =>
                    (m.userName || '').toLowerCase().includes(q) ||
                    (canViewPeerContactAndProgress && (m.email || '').toLowerCase().includes(q)) ||
                    (canViewPeerContactAndProgress && (m.phone || '').toLowerCase().includes(q)) ||
                    (m.department || '').toLowerCase().includes(q)
                )
              : allMembers;

            if (filteredMembers.length === 0) {
              return (
                <Card
                  variant="default"
                  className="p-6 text-center text-text-muted text-xs border-dashed"
                  data-testid="group-members-empty-state"
                >
                  {allMembers.length === 0
                    ? 'لا يوجد متدربون مسجلون في هذه المجموعة حالياً.'
                    : 'لا يوجد أعضاء مطابقون لبحثك.'}
                </Card>
              );
            }

            const visibleMembers = filteredMembers.slice(0, visibleMembersCount);
            const hasMoreMembers = visibleMembers.length < filteredMembers.length;

            return (
              <div className="border border-border rounded-xl overflow-hidden">
                <div
                  className="divide-y divide-border/70 max-h-[55vh] overflow-y-auto overflow-x-hidden"
                  onScroll={(e) => {
                    if (!hasMoreMembers) return;
                    const el = e.currentTarget;
                    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 60) {
                      setVisibleMembersCount((prev) => Math.min(filteredMembers.length, prev + 25));
                    }
                  }}
                >
                  {visibleMembers.map((member, idx) => (
                    <div
                      key={member.userId}
                      className="p-3 bg-surface hover:bg-bg/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      data-testid={`group-member-row-${member.userId}`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 rounded-full bg-primary/10 text-primary font-bold text-xs flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-text-heading flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{member.userName}</span>
                            <TemporaryBadge isTemporary={member.isTemporary} />
                          </div>
                          <div className="text-[11px] text-text-muted flex flex-wrap items-center gap-2 mt-0.5">
                            {canViewPeerContactAndProgress && (member.phone || member.email) && (
                              <span dir="ltr">{member.phone || member.email}</span>
                            )}
                            {member.department && <span>· {member.department}</span>}
                            {member.jobTitle && <span>· {member.jobTitle}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {(canViewPeerContactAndProgress ||
                          member.userId.toLowerCase() === (user?.id || '').toLowerCase()) && (
                          <Badge variant={member.programPercent >= 100 ? 'success' : 'neutral'} size="sm">
                            الإنجاز: {member.programPercent}%
                          </Badge>
                        )}
                        {isOperationalStaff && (
                          <Link to={`/users/${encodeURIComponent(member.userId)}`}>
                            <Button variant="outline" size="sm" className="text-xs">
                              الملف
                            </Button>
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                  {hasMoreMembers && (
                    <div className="p-2.5 text-center text-[11px] text-text-muted bg-bg/60">
                      مرّر لأسفل لتحميل المزيد (معروض {visibleMembers.length} من أصل {filteredMembers.length})
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      </Modal>

      {/* Group Instructors Contact Modal (مشرفين المجموعة) */}
      <Modal
        isOpen={isInstructorsModalOpen}
        onClose={() => setIsInstructorsModalOpen(false)}
        title="مشرفين المجموعة"
        description={`طاقم التدريب والإشراف المخصص لمجموعة: ${group.name}`}
        size="lg"
        dataTestId="group-instructors-modal"
        footer={
          <div className="flex items-center justify-between w-full gap-3">
            <div>
              {canManageAssistants && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  leftIcon="user"
                  onClick={() => {
                    setIsInstructorsModalOpen(false);
                    setIsManageAssistantsOpen(true);
                  }}
                  data-testid="modal-manage-group-assistants-btn"
                  className="font-bold text-xs"
                >
                  إدارة المحاضرين المساعدين
                </Button>
              )}
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsInstructorsModalOpen(false)}
              data-testid="close-group-instructors-modal-btn"
              className="font-bold text-xs"
            >
              إغلاق
            </Button>
          </div>
        }
      >
        <div className="space-y-4" dir="rtl">
          {!group.instructors || group.instructors.length === 0 ? (
            <Card
              variant="default"
              className="p-6 text-center text-text-muted text-xs border-dashed"
              data-testid="group-instructors-empty-state"
            >
              لم يتم تعيين محاضرين لهذه المجموعة التدريبية حتى الآن.
            </Card>
          ) : (
            <div
              className="grid grid-cols-1 gap-3.5"
              data-testid="group-instructors-cards-grid"
            >
              {group.instructors.map((instructor) => {
                const isPrimary = instructor.instructorRole === 'primary';
                const waHref =
                  instructor.isPhoneValid && instructor.cleanPhone
                    ? buildWhatsAppUrl(
                        instructor.cleanPhone,
                        buildContextMessage('group', {
                          groupName: group.name,
                        })
                      )
                    : null;

                return (
                  <Card
                    key={`${instructor.instructorRole}-${instructor.userId}`}
                    variant="default"
                    className="p-4 sm:p-5 flex flex-col justify-between gap-4 bg-surface border border-border hover:border-primary/40 transition-colors"
                    data-testid={`group-instructor-card-${instructor.userId}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-bold text-sm ${
                            isPrimary
                              ? 'bg-primary/15 text-primary'
                              : 'bg-info/15 text-info'
                          }`}
                        >
                          {(instructor.name || 'م').charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3
                              className="text-base font-bold text-text-heading truncate"
                              data-testid={`instructor-name-${instructor.userId}`}
                            >
                              {instructor.name}
                            </h3>
                            <Badge
                              variant={isPrimary ? 'primary' : 'info'}
                              size="sm"
                              data-testid={`instructor-role-badge-${instructor.userId}`}
                            >
                              {instructor.roleLabelAr}
                            </Badge>
                          </div>
                          {(instructor.jobTitle || instructor.department) && (
                            <p className="text-xs text-text-muted truncate mt-1">
                              {instructor.jobTitle}
                              {instructor.jobTitle && instructor.department ? ' • ' : ''}
                              {instructor.department}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-border/60">
                      {instructor.isPhoneValid && instructor.cleanPhone ? (
                        <>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="text-text-muted">رقم واتساب:</span>
                            <span
                              className="font-mono font-bold text-text-heading bg-neutral-light px-2.5 py-1 rounded-lg border border-border/60"
                              dir="ltr"
                              data-testid={`instructor-phone-${instructor.userId}`}
                            >
                              {instructor.displayPhone || instructor.phone}
                            </span>
                          </div>
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-[#25D366] hover:bg-[#1ebe57] transition-colors shadow-xs shrink-0"
                              data-testid={`contact-instructor-whatsapp-${instructor.userId}`}
                            >
                              <span>تواصل عبر واتساب</span>
                            </a>
                          )}
                        </>
                      ) : (
                        <div
                          className="flex items-center justify-between w-full text-xs text-text-muted bg-neutral-light/50 px-3 py-2 rounded-lg border border-border/50"
                          data-testid={`instructor-phone-unavailable-${instructor.userId}`}
                        >
                          <span>رقم واتساب غير متوفر حالياً</span>
                        </div>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      {/* Manage Group Assistants Modal (Primary Instructor or Admin) */}
      {canManageAssistants && (
        <ManageGroupAssistantsModal
          isOpen={isManageAssistantsOpen}
          onClose={() => setIsManageAssistantsOpen(false)}
          group={group}
          onAssistantsUpdated={(updatedGroup) => {
            setGroup((prev) =>
              prev
                ? {
                    ...prev,
                    ...updatedGroup,
                  }
                : prev
            );
          }}
        />
      )}

      {/* Context-Aware Floating WhatsApp Contacts for Group Supervisors */}
      <WhatsAppFloatingFab
        config={{
          context: 'group',
          group: {
            id: group.id,
            name: group.name,
            primaryInstructorId: group.primaryInstructorId,
            assistantLecturerIds: group.assistantLecturerIds,
            supervisorIds: group.supervisorIds,
            traineeIds: group.traineeIds,
            instructors: group.instructors,
            whatsappContacts: group.whatsappContacts,
          },
        }}
      />
    </div>
  );
};

export default GroupDetailPage;
