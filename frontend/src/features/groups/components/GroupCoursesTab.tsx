import React, { useState, useEffect, useCallback, useMemo } from 'react';
import type {
  TrainingGroup,
  GroupRenewalCycle,
  GroupCycleCourseAssignment,
  CourseRole,
  PostDeadlinePolicy,
} from '@/core/groups/types';
import type { Course } from '@/core/courses/types';
import {
  getEffectiveCourseSettings,
  validateCycleCourseAssignments,
} from '@/core/domain/groups';
import { groupsApi } from '../services/groupsApi';
import { isApprovalRequiredResponse } from '@/core/api/apiClient';
import { coursesApi } from '@/features/courses/services/coursesApi';
import { StyledSelect } from '@/shared/ui/StyledSelect';
import { Button } from '@/shared/ui/Button';
import { Badge } from '@/shared/ui/Badge';
import { Icon } from '@/shared/ui/Icon';
import { Alert } from '@/shared/ui/Alert';
import { useToast } from '@/shared/ui/Toast';
import { CourseOverrideModal } from './CourseOverrideModal';
import { formatArabicDate, formatArabicDateTime } from '../utils/dateUtils';

export interface GroupCoursesTabProps {
  group: TrainingGroup;
  onGroupUpdated: (updatedGroup: TrainingGroup) => void;
  postDeadlinePolicy?: PostDeadlinePolicy;
  onPostDeadlinePolicyChange?: (policy: PostDeadlinePolicy) => void;
}

function courseSupportsReminder(course?: Course | null): boolean {
  if (!course) return false;
  return Boolean(
    course.hasRefresherVersion ||
      course.refresherConfig?.enabled ||
      course.courseType === 'reminder'
  );
}

function isReminderOnlyCourse(course?: Course | null): boolean {
  return Boolean(course?.courseType === 'reminder');
}

export const GroupCoursesTab: React.FC<GroupCoursesTabProps> = ({
  group,
  onGroupUpdated,
  postDeadlinePolicy: controlledPolicy,
  onPostDeadlinePolicyChange,
}) => {
  const toast = useToast();

  const [cycles, setCycles] = useState<GroupRenewalCycle[]>([]);
  const [selectedCycleId, setSelectedCycleId] = useState<string>('');
  const [availableCourses, setAvailableCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Active courses for the group's cycle
  const [cycleCourses, setCycleCourses] = useState<GroupCycleCourseAssignment[]>([]);
  const [selectedPolicy, setSelectedPolicy] = useState<PostDeadlinePolicy>(
    controlledPolicy || group.postDeadlinePolicy || 'keep_no_cert'
  );
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Add course form
  const [courseToAdd, setCourseToAdd] = useState<string>('');
  const [roleToAdd, setRoleToAdd] = useState<CourseRole>('core');

  // Modal states
  const [overrideTargetCourse, setOverrideTargetCourse] =
    useState<GroupCycleCourseAssignment | null>(null);

  useEffect(() => {
    if (controlledPolicy) {
      setSelectedPolicy(controlledPolicy);
    } else if (group.postDeadlinePolicy) {
      setSelectedPolicy(group.postDeadlinePolicy);
    }
  }, [controlledPolicy, group.postDeadlinePolicy]);

  // Fetch cycles and catalog courses
  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [fetchedCycles, catalog] = await Promise.all([
        groupsApi.getGroupCycles(group.id),
        coursesApi.getCourses(),
      ]);

      setCycles(fetchedCycles);
      setAvailableCourses(catalog);

      // Select active cycle, or fallback to first
      const active =
        fetchedCycles.find(
          (c) => String(c.status || (c as unknown as { cycleStatus?: string }).cycleStatus || '').toLowerCase() === 'active'
        ) || fetchedCycles[0];
      if (active) {
        setSelectedCycleId(String(active.id));
        setCycleCourses(active.courses || []);
      }
      setIsDirty(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر تحميل بيانات المقررات التدريبية';
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [group.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Underlying cycle object for compatibility with domain/store contracts
  const currentCycle = useMemo(() => {
    return cycles.find((c) => String(c.id) === String(selectedCycleId)) || cycles[0] || null;
  }, [cycles, selectedCycleId]);

  const isCurrentCycleActive =
    group.adminStatus !== 'archived' &&
    (currentCycle
      ? String(currentCycle.status || (currentCycle as unknown as { cycleStatus?: string }).cycleStatus || 'active').toLowerCase() === 'active'
      : true);

  // Handle group-wide post-deadline policy change
  const handlePolicySelect = async (newPolicy: PostDeadlinePolicy) => {
    if (!isCurrentCycleActive) return;
    setSaveError(null);

    try {
      const updatedGroup = await groupsApi.updateGroup(group.id, {
        postDeadlinePolicy: newPolicy,
      });
      if (isApprovalRequiredResponse(updatedGroup)) {
        toast.info(
          updatedGroup.message ||
            'تم إرسال طلب تعديل سياسة ما بعد الموعد للاعتماد بنجاح؛ بانتظار موافقة مدير النظام.'
        );
        return;
      }
      setSelectedPolicy(newPolicy);
      onPostDeadlinePolicyChange?.(newPolicy);
      onGroupUpdated(updatedGroup);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر تحديث سياسة ما بعد الموعد النهائي';
      setSaveError(msg);
      toast.error(msg);
    }
  };

  // Add course to cycle
  const handleAddCourse = () => {
    if (!courseToAdd) return;
    if (cycleCourses.some((c) => c.courseId.toLowerCase() === courseToAdd.toLowerCase())) {
      setSaveError('المقرر التدريبي مضاف بالفعل في هذه الدورة');
      return;
    }

    const picked = availableCourses.find(
      (c) => String(c.id).toLowerCase() === String(courseToAdd).toLowerCase()
    );
    const effectiveRole: CourseRole = isReminderOnlyCourse(picked)
      ? 'reminder'
      : !courseSupportsReminder(picked)
      ? 'core'
      : roleToAdd;

    const newAssignment: GroupCycleCourseAssignment = {
      courseId: courseToAdd,
      courseRole: effectiveRole,
      order: cycleCourses.length + 1,
      customStartDateTime: null,
      customDeadlineDateTime: null,
      customPostDeadlinePolicy: null,
    };

    setCycleCourses((prev) => [...prev, newAssignment]);
    setCourseToAdd('');
    setRoleToAdd('core');
    setIsDirty(true);
    setSaveError(null);
  };

  // Toggle role between core and reminder (only if course has a refresher version)
  const handleToggleRole = (courseId: string) => {
    if (!isCurrentCycleActive) return;
    const target = availableCourses.find(
      (c) => String(c.id).toLowerCase() === String(courseId).toLowerCase()
    );
    if (target && (!courseSupportsReminder(target) || isReminderOnlyCourse(target))) {
      return;
    }

    setCycleCourses((prev) =>
      prev.map((c) => {
        if (c.courseId === courseId) {
          return {
            ...c,
            courseRole: c.courseRole === 'core' ? 'reminder' : 'core',
          };
        }
        return c;
      })
    );
    setIsDirty(true);
    setSaveError(null);
  };

  // Remove course from cycle
  const handleRemoveCourse = (courseId: string) => {
    if (!isCurrentCycleActive) return;

    setCycleCourses((prev) =>
      prev
        .filter((c) => c.courseId !== courseId)
        .map((c, idx) => ({ ...c, order: idx + 1 }))
    );
    setIsDirty(true);
    setSaveError(null);
  };

  // Move course ordering
  const handleMoveCourse = (index: number, direction: 'up' | 'down') => {
    if (!isCurrentCycleActive) return;
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= cycleCourses.length) return;

    const newCourses = [...cycleCourses];
    const temp = newCourses[index];
    newCourses[index] = newCourses[targetIndex];
    newCourses[targetIndex] = temp;

    const reordered = newCourses.map((c, idx) => ({ ...c, order: idx + 1 }));
    setCycleCourses(reordered);
    setIsDirty(true);
    setSaveError(null);
  };

  // Apply course date overrides from modal
  const handleApplyOverride = (override: {
    customStartDateTime: string | null;
    customDeadlineDateTime: string | null;
    customPostDeadlinePolicy: PostDeadlinePolicy | null;
  }) => {
    if (!overrideTargetCourse) return;

    setCycleCourses((prev) =>
      prev.map((c) => {
        if (c.courseId === overrideTargetCourse.courseId) {
          return {
            ...c,
            customStartDateTime: override.customStartDateTime,
            customDeadlineDateTime: override.customDeadlineDateTime,
            customPostDeadlinePolicy: override.customPostDeadlinePolicy,
          };
        }
        return c;
      })
    );
    setIsDirty(true);
    setSaveError(null);
  };

  // Clear overrides directly
  const handleClearOverride = (courseId: string) => {
    if (!isCurrentCycleActive) return;

    setCycleCourses((prev) =>
      prev.map((c) => {
        if (c.courseId === courseId) {
          return {
            ...c,
            customStartDateTime: null,
            customDeadlineDateTime: null,
            customPostDeadlinePolicy: null,
          };
        }
        return c;
      })
    );
    setIsDirty(true);
    setSaveError(null);
  };

  // Save cycle course assignments
  const handleSaveCourses = async () => {
    if (!currentCycle) return;

    const val = validateCycleCourseAssignments(cycleCourses);
    if (!val.isValid) {
      setSaveError(val.error || 'توجد أخطاء في تعيينات المقررات');
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    try {
      const updatedCycle = await groupsApi.assignCycleCourses(group.id, {
        cycleId: currentCycle.id,
        postDeadlinePolicy: selectedPolicy,
        courses: cycleCourses,
      });

      if (isApprovalRequiredResponse(updatedCycle)) {
        setIsDirty(false);
        toast.info(
          updatedCycle.message ||
            'تم إرسال طلب تعيين المقررات للاعتماد بنجاح؛ بانتظار موافقة مدير النظام.'
        );
        return;
      }

      // Update cycle in state
      setCycles((prev) =>
        prev.map((c) => (c.id === updatedCycle.id ? updatedCycle : c))
      );
      setCycleCourses(updatedCycle.courses || []);
      setIsDirty(false);
      toast.success('تم حفظ تعيينات المقررات التدريبية بنجاح');

      // Refresh group details
      const freshGroup = await groupsApi.getAdminGroupById(group.id);
      onGroupUpdated(freshGroup);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ تعيينات المقررات';
      setSaveError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  // Unassigned courses for picker
  const unassignedCourses = availableCourses.filter(
    (c) => !cycleCourses.some((cc) => String(cc.courseId).toLowerCase() === String(c.id).toLowerCase())
  );

  const selectedCourseObj = useMemo(
    () =>
      unassignedCourses.find(
        (c) => String(c.id).toLowerCase() === String(courseToAdd).toLowerCase()
      ) || null,
    [unassignedCourses, courseToAdd]
  );

  const handleCourseToAddChange = (val: string) => {
    setCourseToAdd(val);
    const picked = unassignedCourses.find(
      (c) => String(c.id).toLowerCase() === String(val).toLowerCase()
    );
    if (isReminderOnlyCourse(picked)) {
      setRoleToAdd('reminder');
    } else if (!courseSupportsReminder(picked)) {
      setRoleToAdd('core');
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center p-12 bg-surface rounded-xl border border-border" data-testid="courses-tab-loading">
        <Icon name="clock" size="lg" className="animate-spin text-primary mb-3" />
        <p className="text-text-muted text-sm font-medium">جارٍ تحميل المقررات التدريبية...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div data-testid="courses-tab-load-error">
        <Alert variant="danger" title="خطأ في تحميل المقررات">
          {loadError}
          <div className="mt-3">
            <Button variant="outline" size="sm" onClick={loadData}>
              إعادة المحاولة
            </Button>
          </div>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6" dir="rtl" data-testid="group-courses-tab">
      {/* ── 1. Group Courses & Post-Deadline Policy Header ──────────── */}
      <div className="bg-surface rounded-2xl p-5 sm:p-6 border border-border shadow-xs space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-border/70">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Icon name="courses" size="md" className="text-primary" />
              <h3 className="text-base font-bold text-text">المقررات التدريبية وسياسة ما بعد انتهاء الموعد</h3>
              <Badge
                variant={isCurrentCycleActive ? 'primary' : 'neutral'}
                size="sm"
              >
                {isCurrentCycleActive ? 'مجموعة نشطة' : 'مجموعة مؤرشفة'}
              </Badge>
            </div>
            <p className="text-xs text-text-muted">
              تعيين المقررات الأساسية والتذكيرية للمجموعة، وتخصيص مواعيد المقررات، وضبط سياسة التعامل مع المحتوى بعد انتهاء الموعد النهائي.
            </p>
          </div>
        </div>

        {/* Group-Wide Post-Deadline Policy Control (Single Authoritative Source) */}
        <div className="space-y-3" data-testid="group-post-deadline-policy-panel">
          <div>
            <label className="block text-xs font-bold text-text">
              سياسة التعامل مع المحتوى بعد انتهاء الموعد النهائي للمجموعة
            </label>
            <p className="text-[11px] text-text-muted mt-0.5">
              تطبق هذه السياسة الموحدة على المجموعة وجميع المقررات التدريبية المسندة إليها بعد انتهاء الموعد النهائي
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {[
              {
                id: 'keep_no_cert' as PostDeadlinePolicy,
                title: 'إتاحة المحتوى بدون شهادة (الموصى به)',
                desc: 'يبقى المحتوى متاحاً للمطالعة والمراجعة ولا تُمنح شهادة اجتياز جديدة',
              },
              {
                id: 'hide' as PostDeadlinePolicy,
                title: 'إخفاء المحتوى تماماً',
                desc: 'يُحجب المحتوى التدريبي ويختفي من قائمة الدورات لدى المتدرب فور انتهاء الموعد',
              },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={!isCurrentCycleActive}
                onClick={() => handlePolicySelect(p.id)}
                className={`p-3.5 rounded-xl border text-right transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                  selectedPolicy === p.id
                    ? 'border-primary bg-primary/10 text-primary shadow-xs ring-1 ring-primary/30'
                    : 'border-border bg-bg text-text-muted hover:bg-neutral-light hover:text-text'
                }`}
                data-testid={`post-deadline-${p.id}`}
              >
                <div className="font-bold text-xs">{p.title}</div>
                <div className="text-[11px] text-text-muted mt-1 leading-relaxed">{p.desc}</div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Group Schedule & Renewal Summary Banner */}
      {currentCycle && (
        <div
          className={`p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs ${
            isCurrentCycleActive
              ? 'bg-primary/5 border-primary/20'
              : 'bg-neutral-light/50 border-border'
          }`}
          data-testid="selected-cycle-banner"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="font-bold text-text text-sm">{group.name}</span>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-text-muted text-[11px]">
              <div>
                <span className="font-semibold text-text">تاريخ البداية: </span>
                <span>{formatArabicDateTime(group.startDateTime || currentCycle.startDateTime)}</span>
              </div>
              <div>
                <span className="font-semibold text-text">الموعد النهائي: </span>
                <span>{formatArabicDateTime(group.deadlineDateTime || currentCycle.deadlineDateTime)}</span>
              </div>
              <div>
                <span className="font-semibold text-text">سياسة ما بعد الموعد: </span>
                <span>
                  {selectedPolicy === 'hide'
                    ? 'حجب المحتوى'
                    : 'إتاحة دون شهادة'}
                </span>
              </div>
              {group.renewalSchedule?.autoRenewalEnabled && (
                <div>
                  <span className="font-semibold text-text">التجديد الآلي: </span>
                  <span className="text-primary font-medium" data-testid="auto-renewal-interval-badge">
                    كل {group.renewalSchedule.renewalIntervalDays || group.renewalSchedule.intervalDays} يوماً
                  </span>
                  {group.renewalSchedule.nextScheduledRenewalDate && (
                    <span className="text-text-muted mr-1.5" data-testid="next-scheduled-renewal-text">
                      (القادم: {formatArabicDate(group.renewalSchedule.nextScheduledRenewalDate)})
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {!isCurrentCycleActive && (
            <div className="flex items-center gap-1.5 text-text-muted text-[11px] bg-surface px-3 py-1.5 rounded-lg border border-border shrink-0">
              <Icon name="lock" size="sm" />
              <span>مجموعة مؤرشفة ومحمية من التعديل</span>
            </div>
          )}
        </div>
      )}

      {/* Save Error Alert */}
      {saveError && (
        <div data-testid="courses-save-error">
          <Alert variant="danger" title="تعذر حفظ تعيينات المقررات">
            {saveError}
          </Alert>
        </div>
      )}

      {/* ── 2. Add Course to Active Cycle Section ───────────────────── */}
      {isCurrentCycleActive && (
        <div className="bg-surface rounded-2xl p-5 border border-border shadow-xs space-y-3.5" data-testid="add-course-panel">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-text flex items-center gap-1.5">
              <Icon name="plus" size="sm" className="text-primary" />
              <span>إضافة مقرر تدريبي إلى الدورة الحالية</span>
            </h4>
            <span className="text-[11px] text-text-muted">
              يظهر خيار الدورة التذكيرية فقط للمقررات التي لها نسخة تذكيرية معتمدة
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <StyledSelect
              dataTestId="select-course-to-add"
              ariaLabel="اختيار مقرر تدريبي لإضافته"
              size="sm"
              className="flex-1"
              value={courseToAdd}
              onChange={handleCourseToAddChange}
              placeholder="اختر مقرراً تدريبياً من دليل الدورات المعتمد..."
              emptyMessage="لا توجد مقررات إضافية متاحة"
              options={[
                { value: '', label: 'اختر مقرراً تدريبياً من دليل الدورات المعتمد...' },
                ...unassignedCourses.map((c) => {
                  const availabilityLabel = isReminderOnlyCourse(c)
                    ? 'دورة تذكيرية فقط'
                    : courseSupportsReminder(c)
                    ? 'متاح: أساسية أو تذكيرية'
                    : 'دورة أساسية فقط';
                  return {
                    value: c.id,
                    label: `${c.title} (${c.id}) — ${availabilityLabel}`,
                  };
                }),
              ]}
            />

            <StyledSelect
              dataTestId="select-role-to-add"
              ariaLabel="تصنيف المقرر"
              size="sm"
              className="sm:w-56"
              value={roleToAdd}
              onChange={(val) => setRoleToAdd(val as CourseRole)}
              disabled={
                !selectedCourseObj ||
                isReminderOnlyCourse(selectedCourseObj) ||
                !courseSupportsReminder(selectedCourseObj)
              }
              options={
                !selectedCourseObj
                  ? [{ value: 'core', label: 'دورة أساسية' }]
                  : isReminderOnlyCourse(selectedCourseObj)
                  ? [{ value: 'reminder', label: 'دورة تذكيرية فقط' }]
                  : !courseSupportsReminder(selectedCourseObj)
                  ? [{ value: 'core', label: 'دورة أساسية فقط' }]
                  : [
                      { value: 'core', label: 'دورة أساسية' },
                      { value: 'reminder', label: 'دورة تذكيرية' },
                    ]
              }
            />

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddCourse}
              disabled={!courseToAdd}
              data-testid="add-course-btn"
            >
              <Icon name="plus" size="sm" />
              <span>إضافة المقرر</span>
            </Button>
          </div>
        </div>
      )}

      {/* ── 3. Assigned Courses Table / Matrix ──────────────────────── */}
      <div className="bg-surface rounded-2xl border border-border shadow-xs overflow-hidden" data-testid="assigned-courses-panel">
        <div className="p-4 sm:p-5 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Icon name="courses" size="sm" className="text-primary" />
            <h4 className="text-xs font-bold text-text">المقررات المعينة في هذه الدورة</h4>
            <Badge variant="neutral" size="sm">
              {cycleCourses.length} مقرر
            </Badge>
          </div>

          <div className="flex items-center gap-3 text-xs text-text-muted">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-primary" />
              <span>أساسية: {cycleCourses.filter((c) => c.courseRole === 'core').length}</span>
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-warning" />
              <span>تذكيرية: {cycleCourses.filter((c) => c.courseRole === 'reminder').length}</span>
            </span>
          </div>
        </div>

        {cycleCourses.length === 0 ? (
          <div className="p-8 text-center text-text-muted text-xs space-y-2">
            <Icon name="courses" size="lg" className="mx-auto text-text-muted/40 mb-2" />
            <p className="font-semibold text-text">لا توجد مقررات تدريبية معينة في هذه الدورة</p>
            <p>يرجى اختيار مقرر تدريبي وإضافته من القائمة أعلاه لبدء تشغيل الدورة.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs" data-testid="assigned-courses-table">
              <thead className="bg-bg text-text-muted border-b border-border text-[11px]">
                <tr>
                  <th className="px-4 py-3 font-semibold w-16 text-center">الترتيب</th>
                  <th className="px-4 py-3 font-semibold min-w-[220px]">المقرر التدريبي</th>
                  <th className="px-4 py-3 font-semibold">التصنيف والهدف</th>
                  <th className="px-4 py-3 font-semibold">تاريخ البداية الفعلي</th>
                  <th className="px-4 py-3 font-semibold">الموعد النهائي الفعلي</th>
                  <th className="px-4 py-3 font-semibold">المواعيد المخصصة</th>
                  <th className="px-4 py-3 font-semibold text-center w-32">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-text">
                {cycleCourses.map((assignment, index) => {
                  const targetCourse = availableCourses.find(
                    (c) => String(c.id).toLowerCase() === String(assignment.courseId).toLowerCase()
                  );
                  const titleText = targetCourse?.title || assignment.courseId;

                  // Resolve effective settings for live preview
                  const effective = getEffectiveCourseSettings(
                    group,
                    assignment,
                    undefined,
                    currentCycle
                  );

                  return (
                    <tr
                      key={assignment.courseId}
                      className="hover:bg-bg/50 transition-colors"
                      data-testid={`course-row-${assignment.courseId}`}
                    >
                      {/* Order and reorder buttons */}
                      <td className="px-4 py-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <span className="font-mono font-bold text-text-muted">
                            {assignment.order || index + 1}
                          </span>
                          {isCurrentCycleActive && (
                            <div className="flex flex-col gap-0.5">
                              <button
                                type="button"
                                onClick={() => handleMoveCourse(index, 'up')}
                                disabled={index === 0}
                                className="p-0.5 hover:bg-neutral-light rounded disabled:opacity-20 cursor-pointer"
                                title="تحريك لأعلى"
                                data-testid={`move-up-${assignment.courseId}`}
                              >
                                <Icon name="chevronUp" size="sm" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveCourse(index, 'down')}
                                disabled={index === cycleCourses.length - 1}
                                className="p-0.5 hover:bg-neutral-light rounded disabled:opacity-20 cursor-pointer"
                                title="تحريك لأسفل"
                                data-testid={`move-down-${assignment.courseId}`}
                              >
                                <Icon name="chevronDown" size="sm" />
                              </button>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Title and ID */}
                      <td className="px-4 py-3">
                        <div className="font-bold text-text leading-snug">{titleText}</div>
                        <div className="text-[11px] text-text-muted font-mono mt-0.5">
                          {assignment.courseId}
                        </div>
                      </td>

                      {/* Course Role: Core vs Reminder */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={assignment.courseRole === 'core' ? 'primary' : 'warning'}
                            size="sm"
                            data-testid={`role-badge-${assignment.courseId}`}
                          >
                            {assignment.courseRole === 'core' ? 'دورة أساسية' : 'دورة تذكيرية'}
                          </Badge>

                          {isCurrentCycleActive &&
                            (!targetCourse ||
                              (courseSupportsReminder(targetCourse) &&
                                !isReminderOnlyCourse(targetCourse))) && (
                              <button
                                type="button"
                                onClick={() => handleToggleRole(assignment.courseId)}
                                className="text-[10px] text-primary hover:underline font-semibold cursor-pointer"
                                data-testid={`toggle-role-btn-${assignment.courseId}`}
                              >
                                تبديل إلى {assignment.courseRole === 'core' ? 'تذكيرية' : 'أساسية'}
                              </button>
                            )}
                          {targetCourse && !courseSupportsReminder(targetCourse) && (
                            <span className="text-[10px] text-text-muted">
                              (لا توجد نسخة تذكيرية)
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Effective Start Date */}
                      <td className="px-4 py-3">
                        <div className="font-semibold">
                          {formatArabicDate(effective.effectiveStartDateTime)}
                        </div>
                        <div className="text-[10px] text-text-muted mt-0.5">
                          <span
                            className={
                              effective.hasStartOverride
                                ? 'text-primary font-bold'
                                : 'text-text-muted'
                            }
                          >
                            {effective.hasStartOverride
                              ? '• مخصص لهذا المقرر'
                              : effective.inheritedFrom?.start === 'cycle'
                              ? '• موروث من الدورة'
                              : '• موروث من المجموعة'}
                          </span>
                        </div>
                      </td>

                      {/* Effective Deadline Date */}
                      <td className="px-4 py-3">
                        <div className="font-semibold">
                          {formatArabicDate(effective.effectiveDeadlineDateTime)}
                        </div>
                        <div className="text-[10px] text-text-muted mt-0.5">
                          <span
                            className={
                              effective.hasDeadlineOverride
                                ? 'text-primary font-bold'
                                : 'text-text-muted'
                            }
                          >
                            {effective.hasDeadlineOverride
                              ? '• مخصص لهذا المقرر'
                              : effective.inheritedFrom?.deadline === 'cycle'
                              ? '• موروث من الدورة'
                              : '• موروث من المجموعة'}
                          </span>
                        </div>
                      </td>

                      {/* Overrides Indicator & Customize Action */}
                      <td className="px-4 py-3">
                        {effective.hasAnyOverride ? (
                          <div className="flex items-center gap-1.5">
                            <Badge variant="primary" size="sm">
                              مواعيد مخصصة
                            </Badge>
                            {isCurrentCycleActive && (
                              <button
                                type="button"
                                onClick={() => handleClearOverride(assignment.courseId)}
                                className="text-[10px] text-text-muted hover:text-danger hover:underline cursor-pointer"
                                title="استعادة المواعيد الموروثة"
                                data-testid={`clear-override-btn-${assignment.courseId}`}
                              >
                                استعادة
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-text-muted text-[11px]">موروثة بالكامل</span>
                        )}
                      </td>

                      {/* Row Actions */}
                      <td className="px-4 py-3 text-center">
                        {isCurrentCycleActive ? (
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => setOverrideTargetCourse(assignment)}
                              className="p-1.5 text-primary hover:bg-primary/10 rounded-lg cursor-pointer"
                              title="تخصيص المواعيد والسياسة"
                              data-testid={`customize-dates-btn-${assignment.courseId}`}
                            >
                              <Icon name="calendar" size="sm" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleRemoveCourse(assignment.courseId)}
                              className="p-1.5 text-danger hover:bg-danger/10 rounded-lg cursor-pointer"
                              title="إزالة المقرر من الدورة"
                              data-testid={`remove-course-btn-${assignment.courseId}`}
                            >
                              <Icon name="trash" size="sm" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[10px] text-text-muted">مغلق</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer with Save changes button for active cycle */}
        {isCurrentCycleActive && cycleCourses.length > 0 && (
          <div className="p-4 bg-bg border-t border-border flex items-center justify-between">
            <div className="text-xs text-text-muted">
              {isDirty ? (
                <span className="text-warning-dark font-bold flex items-center gap-1">
                  <Icon name="alert" size="sm" />
                  <span>توجد تعديلات في المقررات أو المواعيد المخصصة لم يتم حفظها بعد</span>
                </span>
              ) : (
                <span className="text-success-dark font-semibold flex items-center gap-1">
                  <Icon name="check" size="sm" />
                  <span>تعيينات المقررات متزامنة مع الخادم</span>
                </span>
              )}
            </div>

            <Button
              type="button"
              variant="primary"
              size="sm"
              isLoading={isSaving}
              disabled={isSaving || !isDirty}
              onClick={handleSaveCourses}
              data-testid="save-cycle-courses-btn"
            >
              <Icon name="save" size="sm" />
              <span>حفظ تعيينات المقررات</span>
            </Button>
          </div>
        )}
      </div>

      {/* ── 4. Modals ────────────────────────────────────────────────── */}
      {/* Date Override Modal */}
      {overrideTargetCourse && (
        <CourseOverrideModal
          isOpen={Boolean(overrideTargetCourse)}
          onClose={() => setOverrideTargetCourse(null)}
          courseId={overrideTargetCourse.courseId}
          courseTitle={
            availableCourses.find(
              (c) => String(c.id).toLowerCase() === String(overrideTargetCourse.courseId).toLowerCase()
            )?.title || overrideTargetCourse.courseId
          }
          group={group}
          cycle={currentCycle}
          initialCustomStartDateTime={overrideTargetCourse.customStartDateTime}
          initialCustomDeadlineDateTime={overrideTargetCourse.customDeadlineDateTime}
          onApply={handleApplyOverride}
        />
      )}
    </div>
  );
};
