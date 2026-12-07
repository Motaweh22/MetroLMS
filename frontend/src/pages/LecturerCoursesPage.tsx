import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useRolePreview } from '@/core/auth/useRolePreview';
import { builderApi } from '@/features/course-builder/services/builderApi';
import { CourseCreationModal } from '@/features/course-builder/components/CourseCreationModal';
import type { Course, CourseLevel } from '@/core/courses/types';
import { isAuthorizedForCoursePerformance } from '@/core/courses/courseAuthorization';
import { Card } from '@/shared/ui/Card';
import { Button } from '@/shared/ui/Button';
import { Badge } from '@/shared/ui/Badge';
import { Icon } from '@/shared/ui/Icon';
import { Alert } from '@/shared/ui/Alert';
import { QRCodeModal } from '@/shared/ui/QRCodeModal';
import { Modal } from '@/shared/ui/Modal';

export const LecturerCoursesPage: React.FC = () => {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { previewRole } = useRolePreview();
  const navigate = useNavigate();
  const location = useLocation();

  const [courses, setCourses] = useState<(Course & { hasDraft?: boolean })[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Active QR modal course
  const [selectedQrCourse, setSelectedQrCourse] = useState<Course | null>(null);

  // Filter tabs and search keyword
  const [activeTab, setActiveTab] = useState<'all' | 'published' | 'draft' | 'pending'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Course Creation Modal state
  const [isCreationModalOpen, setIsCreationModalOpen] = useState<boolean>(false);
  const [isCreatingCourse, setIsCreatingCourse] = useState<boolean>(false);

  // Course Delete / Purge & Archive Modal state
  const [courseToDelete, setCourseToDelete] = useState<Course | null>(null);
  const [isDeletingCourse, setIsDeletingCourse] = useState<boolean>(false);
  const [deleteBlockedReason, setDeleteBlockedReason] = useState<'certificates' | 'other' | null>(null);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const canCreateCourse =
    previewRole !== 'assistant_lecturer' &&
    (user?.role === 'lecturer' ||
      user?.role === 'admin' ||
      user?.role === 'super_admin' ||
      user?.role === 'developer');

  // Check URL query param to open creation modal directly if routed from /lecturer/builder/new
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('new') === 'true' && canCreateCourse) {
      setIsCreationModalOpen(true);
    }
  }, [location.search, canCreateCourse]);

  // Load lecturer courses
  const fetchCourses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await builderApi.getLecturerCourses();
      setCourses(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'فشل في استرجاع المقررات التدريبية';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const isAuthorized =
      previewRole !== 'assistant_lecturer' &&
      (user?.role === 'lecturer' ||
        user?.role === 'admin' ||
        user?.role === 'super_admin' ||
        user?.role === 'developer' ||
        user?.role === 'assistant_admin');
    if (isAuthenticated && isAuthorized) {
      fetchCourses();
    }
  }, [isAuthenticated, user?.role, previewRole, fetchCourses]);

  // Handle course creation submission
  const handleCreateCourse = async (data: {
    title: string;
    level: CourseLevel;
    description: string;
  }) => {
    setIsCreatingCourse(true);
    try {
      const newCourse = await builderApi.createCourse(data);
      setIsCreationModalOpen(false);
      navigate(`/lecturer/builder/${encodeURIComponent(newCourse.id)}`);
    } finally {
      setIsCreatingCourse(false);
    }
  };

  // Filter courses by tab and search
  const filteredCourses = useMemo(() => {
    return courses.filter((c) => {
      // Tab filter
      if (activeTab === 'published') {
        if (c.status !== 'published' && c.status !== 'live') return false;
      } else if (activeTab === 'draft') {
        if (c.status !== 'draft') return false;
      } else if (activeTab === 'pending') {
        if (c.status !== 'pending_admin' && c.status !== 'pending_owner') return false;
      }

      // Search keyword filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchTitle = (c.title || '').toLowerCase().includes(q);
        const matchId = String(c.id ?? '').toLowerCase().includes(q);
        return matchTitle || matchId;
      }

      return true;
    });
  }, [courses, activeTab, searchQuery]);

  // Check if current user is authorized to inspect course performance
  const isPerformanceAuthorized = useCallback(
    (course: Course) => {
      return isAuthorizedForCoursePerformance(course, user);
    },
    [user]
  );

  const canDeleteCourse = useCallback(
    (course: Course) => {
      if (!user) return false;
      if (user.role === 'admin' || user.role === 'super_admin' || user.role === 'developer') {
        return true;
      }
      return Boolean(course.lecturerId && course.lecturerId.toLowerCase() === user.id.toLowerCase());
    },
    [user]
  );

  const handleOpenDeleteModal = (course: Course) => {
    setCourseToDelete(course);
    setDeleteBlockedReason(null);
    setDeleteModalError(null);
  };

  const handleConfirmDeleteCourse = async () => {
    if (!courseToDelete) return;
    setIsDeletingCourse(true);
    setDeleteModalError(null);
    try {
      const res = await builderApi.deleteCourse(courseToDelete.id);
      setCourses((prev) => prev.filter((c) => c.id !== courseToDelete.id));
      setActionFeedback(res?.message || `تم حذف الدورة «${courseToDelete.title}» بنجاح.`);
      setCourseToDelete(null);
      setTimeout(() => setActionFeedback(null), 6000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر حذف الدورة التدريبية.';
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code || '')
          : '';
      if (code === 'COURSE_HAS_CERTIFICATES' || msg.includes('شهادات معتمدة')) {
        setDeleteBlockedReason('certificates');
        setDeleteModalError(msg);
      } else {
        setDeleteBlockedReason('other');
        setDeleteModalError(msg);
      }
    } finally {
      setIsDeletingCourse(false);
    }
  };

  const handleConfirmPurgeAndArchive = async () => {
    if (!courseToDelete) return;
    setIsDeletingCourse(true);
    setDeleteModalError(null);
    try {
      const res = await builderApi.purgeAndArchiveCourse(courseToDelete.id);
      setCourses((prev) =>
        prev.map((c) => (c.id === courseToDelete.id ? { ...c, status: 'archived' as Course['status'] } : c))
      );
      setActionFeedback(res?.message || `تم تفريغ ملفات الدورة «${courseToDelete.title}» وأرشفتها بنجاح.`);
      setCourseToDelete(null);
      setDeleteBlockedReason(null);
      setTimeout(() => setActionFeedback(null), 6000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر تفريغ الملفات وأرشفة الدورة.';
      setDeleteModalError(msg);
    } finally {
      setIsDeletingCourse(false);
    }
  };

  // 1. Unauthenticated, Trainee, or Scoped Assistant Lecturer Guard
  if (!authLoading && (!isAuthenticated || user?.role === 'user' || previewRole === 'assistant_lecturer')) {
    return (
      <div className="max-w-2xl mx-auto py-16 px-4 text-center space-y-4" data-testid="lecturer-access-denied">
        <div className="w-16 h-16 rounded-full bg-danger/10 text-danger flex items-center justify-center mx-auto">
          <Icon name="alertCircle" size="lg" />
        </div>
        <h1 className="text-xl font-bold text-text-heading">غير مصرح بالدخول إلى مساحة المحاضرين</h1>
        <p className="text-sm text-text-muted leading-relaxed">
          {previewRole === 'assistant_lecturer'
            ? 'معاينة المحاضر المساعد مقصورة على المجموعة التدريبية المخصصة، ولا تشمل صلاحيات إدارة أو تأليف المقررات العامة.'
            : 'هذه الصفحة مخصصة للمحاضرين والمدربين المعتمدين ومديري النظام لإعداد وتعديل المقررات التدريبية.'}
        </p>
        <Button
          variant="primary"
          size="sm"
          onClick={() => navigate(previewRole === 'assistant_lecturer' ? '/my-groups' : '/dashboard')}
        >
          {previewRole === 'assistant_lecturer' ? 'العودة لمجموعاتي التدريبية' : 'العودة للرئيسية'}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="lecturer-workspace-page">
      {/* Top Welcome & Actions Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 rounded-2xl bg-gradient-to-l from-primary/10 via-surface to-surface border border-primary/20 shadow-sm">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-primary/20 text-primary flex items-center justify-center font-bold">
              <Icon name="courses" size="md" />
            </span>
            <h1 className="text-xl font-black text-text-heading">
              مساحة عمل المحاضر والمدرب المعتمد
            </h1>
          </div>
          <p className="text-xs text-text-muted">
            إدارة وتطوير البرامج والمناهج التدريبية المكلف بتدريسها لمترو القاهرة
          </p>
        </div>

        {canCreateCourse && (
          <Button
            type="button"
            variant="primary"
            size="md"
            leftIcon="plus"
            onClick={() => setIsCreationModalOpen(true)}
            className="self-start sm:self-auto font-bold shadow-md"
            data-testid="create-course-btn"
          >
            إنشاء مقرر جديد
          </Button>
        )}
      </div>

      {/* Error Alert */}
      {error && (
        <Alert variant="danger" onClose={() => setError(null)}>
          <div className="flex items-center justify-between">
            <span>{error}</span>
            <button
              onClick={fetchCourses}
              className="underline text-xs font-bold mr-4 hover:opacity-80"
            >
              إعادة المحاولة
            </button>
          </div>
        </Alert>
      )}

      {/* Filter Tabs & Search Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* Status Tabs */}
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-bg-alt/50 border border-border self-start">
          {(
            [
              { id: 'all', label: 'الكل' },
              { id: 'published', label: 'منشورة ومفعلة' },
              { id: 'draft', label: 'مسودات قيد الإعداد' },
              { id: 'pending', label: 'قيد المراجعة' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === tab.id
                  ? 'bg-surface text-primary shadow-sm border border-border/80'
                  : 'text-text-muted hover:text-text hover:bg-surface/50'
              }`}
              data-testid={`tab-${tab.id}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div className="w-full sm:w-72">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالعنوان أو الرمز..."
            className="w-full px-3.5 py-2 text-xs bg-surface border border-border rounded-xl text-text placeholder:text-text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary"
            data-testid="workspace-search-input"
          />
        </div>
      </div>

      {/* Loading Skeleton */}
      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="workspace-skeleton">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="p-5 space-y-3 animate-pulse">
              <div className="h-4 bg-border/60 rounded w-1/3" />
              <div className="h-6 bg-border/60 rounded w-3/4" />
              <div className="h-16 bg-border/40 rounded" />
            </Card>
          ))}
        </div>
      )}

      {/* Empty State */}
      {!loading && filteredCourses.length === 0 && (
        <Card className="text-center py-12 px-4 space-y-3 border-dashed border-2" data-testid="workspace-empty-state">
          <div className="w-12 h-12 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto">
            <Icon name="courses" size="md" />
          </div>
          <h2 className="text-sm font-bold text-text-heading">لا توجد مقررات تطابق هذا التصنيف</h2>
          <p className="text-xs text-text-muted max-w-sm mx-auto">
            {searchQuery
              ? 'لم يتم العثور على أي دورات تدريبية تطابق عبارة البحث المدخلة.'
              : canCreateCourse
                ? 'لم تقم بإنشاء أي دورات تدريبية بعد. يمكنك البدء بإنشاء دورتك الأولى الآن.'
                : 'لا توجد دورات تدريبية متاحة للعرض حالياً.'}
          </p>
          {!searchQuery && canCreateCourse && (
            <Button
              variant="primary"
              size="sm"
              leftIcon="plus"
              onClick={() => setIsCreationModalOpen(true)}
              className="mt-2"
            >
              إنشاء دورتك التدريبية الأولى
            </Button>
          )}
        </Card>
      )}

      {/* Courses Cards Grid */}
      {!loading && filteredCourses.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredCourses.map((course) => {
            const totalLessons = (course.chapters || []).reduce(
              (acc, ch) => acc + (ch.items?.length || 0),
              0
            );
            const isDraft = course.status === 'draft';
            const isPending = course.status === 'pending_admin' || course.status === 'pending_owner';

            return (
              <Card
                key={course.id}
                variant="default"
                className="p-5 flex flex-col justify-between space-y-4 hover:border-primary/50 hover:shadow-md transition-all"
                data-testid={`workspace-course-card-${course.id}`}
              >
                <div className="space-y-3">
                  {/* Top Badges */}
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="neutral" className="text-xs font-mono font-bold">
                      {course.id}
                    </Badge>
                    <div className="flex items-center gap-1.5">
                      {course.isTestLab && (
                        <Badge
                          variant="primary"
                          className="text-[10px] bg-primary/20 text-primary-light border-primary/40 font-bold"
                          data-testid="lab-course-badge"
                        >
                          معمل اختبار
                        </Badge>
                      )}
                      {course.hasDraft && (
                        <Badge variant="warning" className="text-[10px] py-0.5">
                          مسودة غير منشورة
                        </Badge>
                      )}
                      <Badge
                        variant={isDraft ? 'neutral' : isPending ? 'warning' : 'success'}
                        className="text-xs"
                      >
                        {isDraft ? 'مسودة' : isPending ? 'ينتظر المراجعة' : 'منشور'}
                      </Badge>
                    </div>
                  </div>

                  {/* Title & Description */}
                  <div>
                    <h2 className="text-sm font-bold text-text-heading line-clamp-2 leading-snug">
                      {course.title}
                    </h2>
                    <p className="text-xs text-text-muted line-clamp-2 mt-1">
                      {course.description || 'لا يوجد وصف مضاف لهذا المقرر.'}
                    </p>
                  </div>

                  {/* Metrics Bar */}
                  <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-bg-alt/40 border border-border text-center text-xs">
                    <div>
                      <span className="text-[10px] text-text-muted block">الفصول</span>
                      <strong className="text-text-heading">{course.chapters.length}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-text-muted block">الدروس</span>
                      <strong className="text-text-heading">{totalLessons}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-text-muted block">المسجلين</span>
                      <strong className="text-text-heading">{course.enrollmentCount || 0}</strong>
                    </div>
                  </div>
                </div>

                {/* Card Actions */}
                <div className="flex items-center gap-1.5 pt-3 border-t border-border">
                  {user?.role === 'lecturer' ||
                  user?.role === 'admin' ||
                  user?.role === 'super_admin' ||
                  user?.role === 'developer' ? (
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon="edit"
                      onClick={() => navigate(`/lecturer/builder/${encodeURIComponent(course.id)}`)}
                      className="flex-1 px-3 font-bold text-xs whitespace-nowrap"
                      title="تعديل الدورة في المنشئ"
                      data-testid={`edit-builder-btn-${course.id}`}
                    >
                      تعديل
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon="eye"
                      onClick={() => navigate(`/courses/${encodeURIComponent(course.id)}?preview=true`)}
                      className="flex-1 px-3 font-bold text-xs whitespace-nowrap"
                      data-testid={`preview-course-btn-${course.id}`}
                    >
                      معاينة المقرر
                    </Button>
                  )}

                  {isPerformanceAuthorized(course) && (
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon="barChart"
                      onClick={() => navigate(`/lecturer/performance/${encodeURIComponent(course.id)}`)}
                      className="px-2.5 text-xs font-bold !text-primary-dark !border-primary/35 hover:!bg-primary/10 whitespace-nowrap shrink-0"
                      title="استعراض تقرير أداء ومتابعة المتدربين"
                      data-testid={`course-performance-btn-${course.id}`}
                    >
                      الأداء
                    </Button>
                  )}

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedQrCourse(course)}
                    className="px-2 text-xs !text-primary-dark !border-border hover:!bg-bg-alt shrink-0"
                    title="رمز QR للمقرر"
                    data-testid={`course-qr-btn-${course.id}`}
                  >
                    <Icon name="link" size="sm" />
                  </Button>

                  {(user?.role === 'lecturer' ||
                    user?.role === 'admin' ||
                    user?.role === 'super_admin' ||
                    user?.role === 'developer') && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate(`/courses/${encodeURIComponent(course.id)}?preview=true`)}
                      className="px-2.5 text-xs whitespace-nowrap shrink-0"
                      title="معاينة الدورة كما تظهر للمتدربين"
                      data-testid={`preview-course-btn-${course.id}`}
                    >
                      معاينة
                    </Button>
                  )}

                  {canDeleteCourse(course) && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleOpenDeleteModal(course)}
                      className="px-2 text-xs !text-danger-dark !border-danger/40 hover:!bg-danger/10 shrink-0"
                      title="حذف الدورة أو تفريغ مساحتها وأرشفتها"
                      data-testid={`delete-course-btn-${course.id}`}
                    >
                      <Icon name="trash" size="sm" />
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Creation Modal */}
      <CourseCreationModal
        isOpen={isCreationModalOpen}
        onClose={() => setIsCreationModalOpen(false)}
        onSubmit={handleCreateCourse}
        isSubmitting={isCreatingCourse}
      />

      {/* Course QR Code Modal */}
      {selectedQrCourse && (
        <QRCodeModal
          isOpen={Boolean(selectedQrCourse)}
          onClose={() => setSelectedQrCourse(null)}
          title={selectedQrCourse.title}
          url={
            selectedQrCourse.qrSettings?.token
              ? `${window.location.origin}/courses/join/${encodeURIComponent(selectedQrCourse.qrSettings.token)}`
              : `${window.location.origin}/courses/${encodeURIComponent(selectedQrCourse.id)}`
          }
          subtitle={`المحاضر: ${selectedQrCourse.lecturerName}`}
          badgeLabel={`المقرر ${selectedQrCourse.id}`}
          downloadFilename={`course-${selectedQrCourse.id}-qr.png`}
          isExternalResource={false}
        />
      )}

      {/* Course Delete / Purge & Archive Modal */}
      <Modal
        isOpen={Boolean(courseToDelete)}
        onClose={() => {
          if (!isDeletingCourse) {
            setCourseToDelete(null);
            setDeleteBlockedReason(null);
            setDeleteModalError(null);
          }
        }}
        title={
          deleteBlockedReason === 'certificates'
            ? 'تعذر الحذف النهائي — خيار تفريغ المساحة والأرشفة'
            : 'تأكيد حذف الدورة التدريبية'
        }
        size="md"
        dataTestId="lecturer-delete-course-modal"
      >
        <div className="space-y-4" dir="rtl">
          {deleteBlockedReason === 'certificates' ? (
            <Alert variant="warning">
              <div className="space-y-1 text-xs">
                <div className="font-bold">هذه الدورة صدرت لها شهادات معتمدة ولا يمكن حذفها نهائياً.</div>
                <p>
                  يمكنك بدلاً من ذلك <strong>تفريغ الملفات وأرشفة الدورة</strong> لحذف الفيديوهات والملفات الثقيلة من مساحة السيرفر مع الحفاظ على سجل الشهادات والدرجات سليماً 100%.
                </p>
              </div>
            </Alert>
          ) : (
            <div className="space-y-2 text-xs text-text-muted leading-relaxed">
              <p>
                هل أنت متأكد من حذف الدورة <strong className="text-text-heading">«{courseToDelete?.title}»</strong> نهائياً؟ سيتم حذف محتوى الدورة وملفاتها غير المشتركة والتسجيلات المرتبطة بها.
              </p>
              <p className="text-[11px] bg-bg p-2.5 rounded-lg border border-border">
                <strong>خيار توفير المساحة فقط:</strong> إذا أردت الاحتفاظ بسجل الدورة والشهادات وحذف الفيديوهات والملفات الثقيلة من السيرفر فقط، يمكنك اختيار <strong>«تفريغ الملفات والأرشفة»</strong>.
              </p>
            </div>
          )}

          {deleteModalError && deleteBlockedReason !== 'certificates' && (
            <Alert variant="danger">{deleteModalError}</Alert>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setCourseToDelete(null);
                setDeleteBlockedReason(null);
                setDeleteModalError(null);
              }}
              disabled={isDeletingCourse}
            >
              إلغاء
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={deleteBlockedReason === 'certificates' ? 'primary' : 'outline'}
                size="sm"
                leftIcon="archive"
                onClick={handleConfirmPurgeAndArchive}
                isLoading={isDeletingCourse}
                data-testid="purge-and-archive-course-btn"
              >
                تفريغ الملفات والأرشفة
              </Button>

              {deleteBlockedReason !== 'certificates' && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  leftIcon="trash"
                  onClick={handleConfirmDeleteCourse}
                  isLoading={isDeletingCourse}
                  className="bg-danger hover:bg-danger-dark border-danger text-white"
                  data-testid="confirm-delete-course-btn"
                >
                  حذف نهائي
                </Button>
              )}
            </div>
          </div>
        </div>
      </Modal>

      {actionFeedback && (
        <div className="fixed bottom-4 left-4 z-50 max-w-md" dir="rtl">
          <Alert variant="success" onClose={() => setActionFeedback(null)}>
            {actionFeedback}
          </Alert>
        </div>
      )}
    </div>
  );
};

export default LecturerCoursesPage;
