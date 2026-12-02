"""Track 4 — Backend Concurrency, Transaction Safety, GET Side-Effects, Pagination, SQL Server __in Limits, D-01 & BUG-022A Tests.

All tests execute directly against the configured Microsoft SQL Server test database (`ENGINE: mssql`).
Genuine multi-threaded concurrency tests use `TransactionTestCase` + `threading.Barrier` +
per-thread `connections.close_all()` so each worker thread opens an independent SQL Server connection.
"""
from __future__ import annotations

import datetime
import threading
from datetime import timedelta

from django.db import connections, transaction
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.communications.models import NotificationItem, ScheduledJobRun
from apps.courses.models import (
    Course,
    CourseComment,
    CourseDraft,
    CourseQrCode,
    CourseReviewSubmission,
    LessonItem,
    Module,
    PublishedCourseVersion,
)
from apps.courses.services.course_service import decide_course_review, save_course_draft, submit_course_for_review
from apps.governance.models import AuditLogEntry, PendingApprovalRequest
from apps.governance.services.governance_service import create_pending_approval, decide_pending_approval
from apps.groups.models import GroupMembership, GroupRenewalCycle, TrainingGroup
from apps.identity.models import DeletedUserTombstone, RolePolicy, User, UserPermissionOverride
from apps.identity.services.user_deletion_service import UserDeletionError, delete_user_with_d01_cascade
from apps.learning.models import CourseAttempt, Enrollment, EnrollmentSourceGrant
from apps.learning.services.learning_service import (
    enroll_user_in_course,
    mark_refresher_extra_item_complete,
    revoke_group_enrollment_grant,
)
from apps.organization.models import MaritalStatusCatalog, MetroLine, MilitaryServiceStatusCatalog
from infrastructure.scheduling.job_runner import run_scheduled_job_with_idempotency
from shared.db import chunked_in_queryset_list, chunked_unique_values
from shared.permissions import ROLE_DEFAULT_CAPABILITIES


def _ensure_roles() -> None:
    now = timezone.now()
    for role_key in ("developer", "super_admin", "admin", "assistant_admin", "lecturer", "trainee"):
        RolePolicy.objects.get_or_create(
            role_key=role_key,
            defaults={
                "default_capabilities_json": sorted(ROLE_DEFAULT_CAPABILITIES[role_key]),
                "updated_at": now,
                "updated_by": "system",
            },
        )


def _make_user(phone_suffix: str, role_key: str, *, full_name: str = "مستخدم اختبار") -> User:
    _ensure_roles()
    marital = MaritalStatusCatalog.objects.get_or_create(code="single", defaults={"name_ar": "أعزب"})[0]
    military = MilitaryServiceStatusCatalog.objects.get_or_create(
        code="completed", defaults={"name_ar": "أنهى الخدمة"}
    )[0]
    metro_line = MetroLine.objects.get_or_create(name_ar="الخط الأول")[0]
    role = RolePolicy.objects.get(role_key=role_key)
    return User.objects.create_user(
        phone_e164=f"+2010{phone_suffix}",
        password="Track4Test@2026",
        full_name=full_name,
        role=role,
        national_id=f"295010{phone_suffix}",
        marital_status=marital,
        appointment_date=datetime.date(2020, 1, 1),
        military_service_status=military,
        educational_qualification="بكالوريوس",
        address="القاهرة",
        date_of_birth=datetime.date(1995, 1, 1),
        metro_line=metro_line,
        status="Active",
    )


def _make_course(
    *,
    title: str,
    lecturer: User,
    description: str = "وصف الدورة",
    lifecycle_status: str = "Published",
    access_mode: str = "all_trainees",
) -> Course:
    now = timezone.now()
    return Course.objects.create(
        title=title,
        description=description,
        course_type="main",
        primary_lecturer=lecturer,
        created_by_user=lecturer,
        lifecycle_status=lifecycle_status,
        access_mode=access_mode,
        created_at=now,
        updated_at=now,
    )


class Track04SqlServerConcurrencyAndHygieneTests(TransactionTestCase):
    """Real Microsoft SQL Server transactional & multi-connection concurrency verification."""

    def setUp(self) -> None:
        _ensure_roles()
        self.admin = _make_user("40000001", "admin", full_name="مدير مسار 4")
        self.super_admin = _make_user("40000002", "super_admin", full_name="سوبر أدمن مسار 4")
        self.lecturer = _make_user("40000003", "lecturer", full_name="محاضر مسار 4")
        self.trainee = _make_user("40000004", "trainee", full_name="متدرب مسار 4")

    def test_01_sqlserver_select_for_update_generates_updlock_rowlock(self) -> None:
        """Verify mssql-django generates SQL Server WITH (ROWLOCK, UPDLOCK) inside transaction.atomic()."""
        with transaction.atomic():
            sql = str(Course.objects.select_for_update().query)
        self.assertIn("UPDLOCK", sql.upper())
        self.assertIn("ROWLOCK", sql.upper())

    def test_02_concurrent_first_time_enrollment_creates_exactly_one_enrollment(self) -> None:
        """Two simultaneous threads enrolling the same trainee in a published course must not raise IntegrityError or duplicate rows."""
        course = _make_course(title="دورة تزامن التسجيل", lecturer=self.lecturer)
        PublishedCourseVersion.objects.create(
            course=course,
            version_number=1,
            published_at=timezone.now(),
            published_by_user=self.admin,
        )

        barrier = threading.Barrier(2)
        results: list[int] = []
        errors: list[Exception] = []

        def worker() -> None:
            try:
                barrier.wait(timeout=10)
                enr, _, _ = enroll_user_in_course(
                    actor=self.admin,
                    user=self.trainee,
                    course=course,
                    source_type="direct",
                )
                results.append(enr.id)
            except Exception as exc:
                errors.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        t2.start()
        t1.join(timeout=20)
        t2.join(timeout=20)

        self.assertEqual(errors, [], f"Concurrent enrollment errors: {errors}")
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0], results[1])
        self.assertEqual(Enrollment.objects.filter(user=self.trainee, course=course).count(), 1)

    def test_03_concurrent_decide_course_review_approves_exactly_once(self) -> None:
        """Two simultaneous review approvals serialize on Course + Submission; exactly 1 PublishedCourseVersion is created."""
        course = _make_course(
            title="دورة تزامن الاعتماد",
            description="وصف مكتمل للمراجعة",
            lecturer=self.lecturer,
            lifecycle_status="Draft",
        )
        save_course_draft(
            actor=self.lecturer,
            course=course,
            title_snapshot="دورة تزامن الاعتماد",
            modules_payload=[{"title": "الوحدة 1", "items": [{"title": "درس 1", "type": "pdf"}]}],
        )
        submission = submit_course_for_review(actor=self.lecturer, course=course)

        barrier = threading.Barrier(2)
        approved_versions: list[int] = []
        conflict_errors: list[str] = []
        unexpected_errors: list[Exception] = []

        def worker() -> None:
            try:
                barrier.wait(timeout=10)
                _, pub = decide_course_review(
                    reviewer=self.admin,
                    submission=submission,
                    decision="approve",
                )
                if pub is not None:
                    approved_versions.append(pub.version_number)
            except Exception as exc:
                if getattr(exc, "code", None) == "ALREADY_DECIDED":
                    conflict_errors.append(exc.code)
                else:
                    unexpected_errors.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        t2.start()
        t1.join(timeout=20)
        t2.join(timeout=20)

        self.assertEqual(unexpected_errors, [], f"Unexpected errors: {unexpected_errors}")
        self.assertEqual(len(approved_versions), 1)
        self.assertEqual(len(conflict_errors), 1)
        self.assertEqual(PublishedCourseVersion.objects.filter(course=course).count(), 1)

    def test_04_concurrent_scheduled_job_retry_executes_fn_exactly_once(self) -> None:
        """Two workers concurrently retrying a Failed ScheduledJobRun must serialize via select_for_update and run fn() once."""
        idem_key = f"track4-retry-race-{timezone.now().timestamp()}"
        # First fail once
        run_scheduled_job_with_idempotency(
            job_key="track4_test_job",
            idempotency_key=idem_key,
            fn=lambda: (_ for _ in ()).throw(RuntimeError("transient error")),
        )
        failed_run = ScheduledJobRun.objects.get(idempotency_key=idem_key)
        self.assertEqual(failed_run.status, "Failed")

        call_count = 0
        count_lock = threading.Lock()
        barrier = threading.Barrier(2)
        errors: list[Exception] = []

        def job_fn() -> dict:
            nonlocal call_count
            with count_lock:
                call_count += 1
            return {"ok": True}

        def worker() -> None:
            try:
                barrier.wait(timeout=10)
                run_scheduled_job_with_idempotency(
                    job_key="track4_test_job",
                    idempotency_key=idem_key,
                    fn=job_fn,
                )
            except Exception as exc:
                errors.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        t2.start()
        t1.join(timeout=20)
        t2.join(timeout=20)

        self.assertEqual(errors, [])
        self.assertEqual(call_count, 1)
        final_run = ScheduledJobRun.objects.get(idempotency_key=idem_key)
        self.assertEqual(final_run.status, "Succeeded")
        self.assertEqual(final_run.retry_count, 1)

    def test_05_concurrent_refresher_extra_item_completion_preserves_both_items(self) -> None:
        """Concurrent completions of two distinct refresher extra items must not overwrite each other's JSON list."""
        course = _make_course(title="دورة تذكيرية تزامن", lecturer=self.lecturer)
        PublishedCourseVersion.objects.create(
            course=course,
            version_number=1,
            published_at=timezone.now(),
            published_by_user=self.admin,
            refresher_config_json={
                "enabled": True,
                "extraChapters": [
                    {
                        "id": "CH_EX_1",
                        "title": "فصل إضافي",
                        "items": [
                            {"id": "ITEM_EX_A", "title": "ملف أ", "type": "pdf"},
                            {"id": "ITEM_EX_B", "title": "ملف ب", "type": "pdf"},
                        ],
                    }
                ],
            },
        )
        enroll_user_in_course(actor=self.admin, user=self.trainee, course=course, source_type="direct")

        barrier = threading.Barrier(2)
        errors: list[Exception] = []

        def worker(item_id: str) -> None:
            try:
                barrier.wait(timeout=10)
                mark_refresher_extra_item_complete(user=self.trainee, course=course, item_id=item_id)
            except Exception as exc:
                errors.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker, args=("ITEM_EX_A",))
        t2 = threading.Thread(target=worker, args=("ITEM_EX_B",))
        t1.start()
        t2.start()
        t1.join(timeout=20)
        t2.join(timeout=20)

        self.assertEqual(errors, [])
        attempt = CourseAttempt.objects.get(enrollment__user=self.trainee, enrollment__course=course)
        self.assertEqual(set(attempt.refresher_completed_item_ids_json or []), {"ITEM_EX_A", "ITEM_EX_B"})

    def test_06_get_views_perform_zero_database_writes(self) -> None:
        """GET /api/notifications, /api/groups/my, /api/admin/permissions/users/:id, /api/lecturer/courses/:id/qr-settings must not write to DB."""
        group = TrainingGroup.objects.create(
            name="مجموعة قراءة فقط",
            group_type="regular",
            is_archived=False,
            auto_renewal_enabled=False,
        )
        GroupRenewalCycle.objects.create(
            training_group=group,
            cycle_number=1,
            cycle_status="Active",
            start_datetime=timezone.now(),
            deadline_datetime=timezone.now() + timedelta(days=30),
        )
        GroupMembership.objects.create(training_group=group, user=self.trainee, joined_at=timezone.now())

        course = _make_course(title="دورة QR قراءة فقط", lecturer=self.lecturer, lifecycle_status="Draft")

        # 1. Trainee GET /api/groups/my and /api/notifications -> 0 NotificationItem rows inserted
        t_client = APIClient()
        t_client.force_authenticate(user=self.trainee)
        before_notif = NotificationItem.objects.count()
        r_groups = t_client.get("/api/groups/my")
        r_notifs = t_client.get("/api/notifications")
        self.assertEqual(r_groups.status_code, 200)
        self.assertEqual(r_notifs.status_code, 200)
        self.assertEqual(NotificationItem.objects.count(), before_notif)

        # 2. Super Admin GET /api/admin/permissions/users/<id> -> 0 UserPermissionOverride rows inserted
        s_client = APIClient()
        s_client.force_authenticate(user=self.super_admin)
        before_ov = UserPermissionOverride.objects.count()
        r_ov = s_client.get(f"/api/admin/permissions/users/{self.trainee.id}")
        self.assertEqual(r_ov.status_code, 200)
        self.assertEqual(UserPermissionOverride.objects.count(), before_ov)

        # 3. Lecturer GET /api/lecturer/courses/<id>/qr-settings -> 0 CourseQrCode rows inserted
        l_client = APIClient()
        l_client.force_authenticate(user=self.lecturer)
        before_qr = CourseQrCode.objects.count()
        r_qr = l_client.get(f"/api/lecturer/courses/{course.id}/qr-settings")
        self.assertEqual(r_qr.status_code, 200)
        self.assertEqual(CourseQrCode.objects.count(), before_qr)

    def test_07_sqlserver_in_chunking_handles_over_2100_ids_cleanly(self) -> None:
        """Chunked SQL Server __in lookup must succeed cleanly with >2100 parameters (2300 IDs + duplicates + empty)."""
        # Empty list executes cleanly
        self.assertEqual(chunked_in_queryset_list(User.objects.all(), "id", []), [])

        # >2100 IDs (SQL Server ODBC hard limit is 2100 parameters per query)
        synthetic_ids = list(range(9_000_000, 9_002_300)) + [self.trainee.id, self.admin.id, self.trainee.id]
        chunks = list(chunked_unique_values(synthetic_ids, chunk_size=900))
        self.assertEqual(len(chunks), 3)  # 900 + 900 + 502

        found = chunked_in_queryset_list(User.objects.order_by("id"), "id", synthetic_ids)
        found_ids = {u.id for u in found}
        self.assertEqual(found_ids, {self.trainee.id, self.admin.id})

    def test_08_optional_pagination_preserves_backward_compatibility_and_paginates_on_demand(self) -> None:
        """Admin users & approvals endpoints remain backward-compatible when unpaginated and return deterministic pages when requested."""
        client = APIClient()
        client.force_authenticate(user=self.super_admin)

        r_unpaged = client.get("/api/admin/users")
        self.assertEqual(r_unpaged.status_code, 200)
        self.assertIsInstance(r_unpaged.data["data"], list)

        r_paged = client.get("/api/admin/users?page=1&pageSize=2")
        self.assertEqual(r_paged.status_code, 200)
        self.assertIn("pagination", r_paged.data["data"])
        self.assertEqual(len(r_paged.data["data"]["users"]), 2)
        self.assertEqual(r_paged.data["data"]["pagination"]["page"], 1)
        self.assertEqual(r_paged.data["data"]["pagination"]["pageSize"], 2)

    def test_09_bug021_d01_user_deletion_cancels_pending_approvals_and_serializes_concurrent_deletes(self) -> None:
        """D-01 deletion cancels open PendingApprovalRequests, anonymizes comments, retains audit logs, and handles concurrent delete cleanly."""
        doomed = _make_user("40000099", "trainee", full_name="مستخدم للحذف D01")
        course = _make_course(title="دورة اختبار D01", lecturer=self.lecturer)
        comment = CourseComment.objects.create(
            course=course,
            author_user=doomed,
            body="تعليق قبل الحذف",
            created_at=timezone.now(),
        )
        pending_target = create_pending_approval(
            requester=self.admin,
            action_type="users.change_status",
            target_entity_type="User",
            target_entity_id=str(doomed.id),
            payload_snapshot={"userId": doomed.id, "status": "Suspended"},
            reason="طلب معلق للمستخدم المستهدف",
        )
        pending_requester = create_pending_approval(
            requester=doomed,
            action_type="courses.archive",
            target_entity_type="Course",
            target_entity_id=str(course.id),
            payload_snapshot={"courseId": course.id},
            reason="طلب مقدم من المستخدم",
        )

        barrier = threading.Barrier(2)
        tombstones: list[str] = []
        not_found_errors: list[str] = []
        unexpected_errors: list[Exception] = []

        def worker() -> None:
            try:
                barrier.wait(timeout=10)
                t = delete_user_with_d01_cascade(actor=self.super_admin, target_user=doomed, reason="اختبار D01")
                tombstones.append(t.canonical_user_id)
            except UserDeletionError as exc:
                if exc.code == "RESOURCE_NOT_FOUND":
                    not_found_errors.append(exc.code)
                else:
                    unexpected_errors.append(exc)
            except Exception as exc:
                unexpected_errors.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        t2.start()
        t1.join(timeout=20)
        t2.join(timeout=20)

        self.assertEqual(unexpected_errors, [], f"Unexpected deletion errors: {unexpected_errors}")
        self.assertEqual(len(tombstones), 1)
        self.assertEqual(len(not_found_errors), 1)
        self.assertFalse(User.objects.filter(pk=doomed.id).exists())
        self.assertTrue(DeletedUserTombstone.objects.filter(canonical_user_id=str(doomed.id)).exists())

        # D-01 / BUG-021: Pending approvals cancelled cleanly
        pending_target.refresh_from_db()
        pending_requester.refresh_from_db()
        self.assertEqual(pending_target.execution_status, "Cancelled")
        self.assertEqual(pending_requester.execution_status, "Cancelled")

        # D-02: Comment anonymized and preserved
        comment.refresh_from_db()
        self.assertIsNone(comment.author_user_id)
        self.assertTrue(comment.is_author_deleted)

        # Immutable audit log retained
        self.assertTrue(
            AuditLogEntry.objects.filter(
                action="identity.user_deleted_d01",
                target_entity_id=str(doomed.id),
            ).exists()
        )

    def test_10_bug022a_archive_zip_rejects_revoked_enrollment_early_with_403(self) -> None:
        """Revoked trainee enrollment (zero active EnrollmentSourceGrants) must receive 403 ENROLLMENT_REQUIRED on archive-zip."""
        course = _make_course(title="دورة أرشيف ZIP", lecturer=self.lecturer)
        PublishedCourseVersion.objects.create(
            course=course,
            version_number=1,
            course_zip_policy="immediate",
            published_at=timezone.now(),
            published_by_user=self.admin,
        )
        group = TrainingGroup.objects.create(
            name="مجموعة أرشيف",
            group_type="regular",
            is_archived=False,
            auto_renewal_enabled=False,
        )
        enroll_user_in_course(
            actor=self.admin,
            user=self.trainee,
            course=course,
            source_type="group",
            training_group=group,
            allow_privileged_source=True,
        )
        # Revoke group grant -> Enrollment row remains, zero active source grants
        revoke_group_enrollment_grant(
            actor=self.admin,
            user=self.trainee,
            course=course,
            training_group=group,
            convert_to_self_continued=False,
        )
        self.assertEqual(EnrollmentSourceGrant.objects.filter(enrollment__user=self.trainee, enrollment__course=course).count(), 0)

        client = APIClient()
        client.force_authenticate(user=self.trainee)
        res = client.get(f"/api/courses/{course.id}/archive-zip")
        self.assertEqual(res.status_code, 403)
        self.assertEqual(res.data.get("code"), "ENROLLMENT_REQUIRED")
