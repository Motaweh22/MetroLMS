"""Sprint 2 SQL Server integration tests for BUG-007 through BUG-015 & BUG-019."""
from __future__ import annotations

import datetime
from decimal import Decimal
import json

from django.test import Client, TestCase
from django.utils import timezone

from apps.courses.models import (
    Course,
    CourseComment,
    LessonItem,
    Module,
    PublishedCourseVersion,
    QuizDefinition,
)
from apps.governance.models import PendingApprovalRequest
from apps.groups.api.views.groups import _save_materials_manifest
from apps.groups.models import (
    GroupCourseAssignment,
    GroupJoinRequest,
    GroupMembership,
    GroupRenewalCycle,
    GroupResource,
    TrainingGroup,
)
from apps.groups.services.group_service import regenerate_group_qr
from apps.identity.models import DelegatedAuthority, RolePolicy, User
from apps.learning.models import CourseAttempt, Enrollment, EnrollmentSourceGrant, LessonProgress
from apps.learning.services.learning_service import enroll_user_in_course
from apps.organization.models import MaritalStatusCatalog, MetroLine, MilitaryServiceStatusCatalog
from shared.permissions import IMMUTABLE_BLOCKED_FOR_ASSISTANT_ADMIN, ROLE_DEFAULT_CAPABILITIES


class Sprint02ContractRemediationTests(TestCase):
    """Real Django + Microsoft SQL Server verification for all Sprint 2 remediated defects."""

    def setUp(self) -> None:
        now = timezone.now()
        self.roles: dict[str, RolePolicy] = {}
        for role_key in ("developer", "super_admin", "admin", "assistant_admin", "lecturer", "trainee"):
            self.roles[role_key] = RolePolicy.objects.create(
                role_key=role_key,
                default_capabilities_json=sorted(ROLE_DEFAULT_CAPABILITIES[role_key]),
                updated_at=now,
                updated_by="system",
            )
        self.marital = MaritalStatusCatalog.objects.get_or_create(code="single", defaults={"name_ar": "أعزب"})[0]
        self.military = MilitaryServiceStatusCatalog.objects.get_or_create(
            code="completed", defaults={"name_ar": "أنهى الخدمة"}
        )[0]
        self.metro_line = MetroLine.objects.get_or_create(name_ar="الخط الأول")[0]

        def make_user(phone: str, nid: str, role_key: str, name: str) -> User:
            return User.objects.create_user(
                phone_e164=phone,
                password="TestPassword@123",
                role=self.roles[role_key],
                full_name=name,
                national_id=nid,
                marital_status=self.marital,
                appointment_date=datetime.date(2020, 1, 1),
                military_service_status=self.military,
                educational_qualification="بكالوريوس",
                address="القاهرة",
                date_of_birth=datetime.date(1995, 1, 1),
                metro_line=self.metro_line,
            )

        self.super_admin = make_user("+201077770001", "29501010107001", "super_admin", "سوبر أدمن")
        self.admin = make_user("+201077770002", "29501010107002", "admin", "مدير")
        self.assistant = make_user("+201077770003", "29501010107003", "assistant_admin", "مساعد")
        self.lecturer = make_user("+201077770004", "29501010107004", "lecturer", "محاضر")
        self.trainee = make_user("+201077770005", "29501010107005", "trainee", "متدرب")
        self.other_trainee = make_user("+201077770006", "29501010107006", "trainee", "متدرب آخر")

    def _login(self, phone: str) -> Client:
        c = Client()
        res = c.post(
            "/api/auth/login",
            data={"phone_e164": phone, "password": "TestPassword@123"},
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200)
        return c

    def _create_published_course(self, title: str, *, with_quiz: bool = False) -> tuple[Course, PublishedCourseVersion, list[LessonItem]]:
        now = timezone.now()
        course = Course.objects.create(
            title=title,
            course_type="main",
            primary_lecturer=self.lecturer,
            lifecycle_status="Published",
            access_mode="all_trainees",
            comments_enabled=True,
            created_by_user=self.lecturer,
            created_at=now,
            updated_at=now,
        )
        pub = PublishedCourseVersion.objects.create(
            course=course,
            version_number=1,
            published_at=now,
            published_by_user=self.lecturer,
        )
        mod = Module.objects.create(published_version=pub, title="الوحدة 1", sort_order=1)
        lessons = [
            LessonItem.objects.create(
                module=mod, title="درس مستند", lesson_type="document", sort_order=1, duration_seconds=0
            )
        ]
        if with_quiz:
            quiz_lesson = LessonItem.objects.create(
                module=mod, title="اختبار الوحدة", lesson_type="quiz", sort_order=2, duration_seconds=0
            )
            QuizDefinition.objects.create(
                lesson_item=quiz_lesson,
                passing_score=Decimal("70.00"),
                questions_json=[
                    {"id": "q1", "text": "سؤال 1", "options": ["أ", "ب"], "correctIndex": 1, "points": 1},
                    {"id": "q2", "text": "سؤال 2", "options": ["ج", "د"], "correctIndex": 0, "points": 1},
                ],
            )
            lessons.append(quiz_lesson)
        return course, pub, lessons

    # ── BUG-007: ApprovalDecisionView Real Executor & Failure Handling ────────
    def test_bug007_approval_decision_executes_real_mutation_and_rejects_missing_executor(self) -> None:
        assistant_client = self._login(self.assistant.phone_e164)
        admin_client = self._login(self.admin.phone_e164)

        # 1. Real user.change_status mutation executes & persists in SQL Server
        create_res = assistant_client.post(
            "/api/admin/permissions/governance/approvals",
            data={
                "actionType": "user.change_status",
                "targetEntityType": "User",
                "targetEntityId": str(self.trainee.id),
                "payloadSnapshot": {"userId": self.trainee.id, "status": "Suspended"},
                "reason": "تعليق مؤقت",
            },
            content_type="application/json",
        )
        self.assertEqual(create_res.status_code, 202)
        req_id = create_res.json()["data"]["approvalRequestId"]

        # Invalid decision -> 400
        self.assertEqual(
            admin_client.post(
                f"/api/admin/permissions/governance/approvals/{req_id}/decide",
                data={"decision": "invalid"},
                content_type="application/json",
            ).status_code,
            400,
        )

        # Unauthorized assistant -> 403
        self.assertEqual(
            assistant_client.post(
                f"/api/admin/permissions/governance/approvals/{req_id}/decide",
                data={"decision": "approve"},
                content_type="application/json",
            ).status_code,
            403,
        )

        # Authorized admin approves -> 200 Executed AND User.status becomes Suspended in SQL Server
        ok_res = admin_client.post(
            f"/api/admin/permissions/governance/approvals/{req_id}/decide",
            data={"decision": "approve", "reason": "تم الاعتماد"},
            content_type="application/json",
        )
        self.assertEqual(ok_res.status_code, 200)
        self.assertEqual(ok_res.json()["data"]["approval"]["executionStatus"], "Executed")
        self.trainee.refresh_from_db()
        self.assertEqual(self.trainee.status, "Suspended")

        # Duplicate decision -> 409 ALREADY_DECIDED
        self.assertEqual(
            admin_client.post(
                f"/api/admin/permissions/governance/approvals/{req_id}/decide",
                data={"decision": "approve"},
                content_type="application/json",
            ).status_code,
            409,
        )

        # 2. Missing executor -> 422 UNSUPPORTED_APPROVAL_ACTION (never marked Executed)
        unsupported_req = PendingApprovalRequest.objects.create(
            action_type="unsupported.fake_action",
            execution_status="Pending",
            requested_by_id=str(self.assistant.id),
            target_entity_type="User",
            target_entity_id=str(self.trainee.id),
            payload_snapshot_json={},
            created_at=timezone.now(),
        )
        unsup_res = admin_client.post(
            f"/api/admin/permissions/governance/approvals/{unsupported_req.id}/decide",
            data={"decision": "approve"},
            content_type="application/json",
        )
        self.assertEqual(unsup_res.status_code, 422)
        self.assertEqual(unsup_res.json()["code"], "UNSUPPORTED_APPROVAL_ACTION")
        unsupported_req.refresh_from_db()
        self.assertEqual(unsupported_req.execution_status, "Pending")

        # 3. Execution failure (admin trying to suspend super_admin violates INV-R6) -> 422 ExecutionFailed
        protected_req = PendingApprovalRequest.objects.create(
            action_type="user.change_status",
            execution_status="Pending",
            requested_by_id=str(self.assistant.id),
            target_entity_type="User",
            target_entity_id=str(self.super_admin.id),
            payload_snapshot_json={"userId": self.super_admin.id, "status": "Suspended"},
            created_at=timezone.now(),
        )
        fail_res = admin_client.post(
            f"/api/admin/permissions/governance/approvals/{protected_req.id}/decide",
            data={"decision": "approve"},
            content_type="application/json",
        )
        self.assertEqual(fail_res.status_code, 422)
        self.assertEqual(fail_res.json()["code"], "APPROVAL_EXECUTION_FAILED")
        protected_req.refresh_from_db()
        self.assertEqual(protected_req.execution_status, "ExecutionFailed")
        self.super_admin.refresh_from_db()
        self.assertEqual(self.super_admin.status, "Active")

    # ── BUG-008: Group QR Join Contract (`token` & `enrollmentCode`) ──────────
    def test_bug008_group_qr_join_persists_request_and_membership(self) -> None:
        course, _, _ = self._create_published_course("دورة المجموعة")
        group = TrainingGroup.objects.create(
            name="مجموعة QR", group_type="regular", is_archived=False, auto_renewal_enabled=False
        )
        cycle = GroupRenewalCycle.objects.create(
            training_group=group,
            cycle_code="CYC-QR-01",
            cycle_number=1,
            start_datetime=timezone.now(),
            cycle_status="Active",
        )
        GroupCourseAssignment.objects.create(group_renewal_cycle=cycle, course=course)
        _, raw_token = regenerate_group_qr(actor=self.admin, group=group)

        trainee_client = self._login(self.trainee.phone_e164)
        other_client = self._login(self.other_trainee.phone_e164)
        admin_client = self._login(self.admin.phone_e164)

        # Missing token -> 400
        self.assertEqual(
            trainee_client.post("/api/groups/join", data={}, content_type="application/json").status_code,
            400,
        )

        # Frontend payload `{ enrollmentCode }` succeeds (201) and persists GroupJoinRequest
        res1 = trainee_client.post(
            "/api/groups/join",
            data={"enrollmentCode": raw_token, "note": "أرغب بالانضمام"},
            content_type="application/json",
        )
        self.assertEqual(res1.status_code, 201)
        data1 = res1.json()["data"]
        self.assertTrue(data1["isPendingApproval"])
        self.assertEqual(data1["group"]["id"], str(group.id))
        req_id = data1["joinRequest"]["id"]
        self.assertTrue(GroupJoinRequest.objects.filter(pk=req_id, training_group=group, user=self.trainee).exists())

        # Canonical payload `{ token }` also succeeds for another trainee
        res2 = other_client.post(
            "/api/groups/join",
            data={"token": raw_token},
            content_type="application/json",
        )
        self.assertEqual(res2.status_code, 201)

        # Approve join request -> creates GroupMembership & group EnrollmentSourceGrant in SQL Server
        dec = admin_client.post(
            f"/api/admin/groups/{group.id}/join-requests/{req_id}/decide",
            data={"decision": "approve"},
            content_type="application/json",
        )
        self.assertEqual(dec.status_code, 200)
        self.assertTrue(GroupMembership.objects.filter(training_group=group, user=self.trainee).exists())
        self.assertTrue(
            EnrollmentSourceGrant.objects.filter(
                enrollment__user=self.trainee,
                enrollment__course=course,
                source_type="group",
                training_group=group,
            ).exists()
        )

    # ── BUG-009: Delegated Authority Toggle & Per-Capability Contract ─────────
    def test_bug009_delegated_authority_toggle_and_revocation(self) -> None:
        admin_client = self._login(self.admin.phone_e164)
        trainee_client = self._login(self.trainee.phone_e164)

        # Unauthorized caller -> 403
        self.assertEqual(
            trainee_client.post(
                f"/api/admin/permissions/governance/delegation/{self.assistant.id}",
                data={"enabled": True},
                content_type="application/json",
            ).status_code,
            403,
        )

        # Bulk enable `{ enabled: true }` -> persists DelegatedAuthority rows excluding immutable blocked caps
        en_res = admin_client.post(
            f"/api/admin/permissions/governance/delegation/{self.assistant.id}",
            data={"enabled": True},
            content_type="application/json",
        )
        self.assertEqual(en_res.status_code, 200)
        self.assertTrue(en_res.json()["data"]["enabled"])
        active_caps = set(
            DelegatedAuthority.objects.filter(user=self.assistant, is_active=True).values_list(
                "capability_key", flat=True
            )
        )
        self.assertTrue(len(active_caps) > 0)
        self.assertTrue(active_caps.isdisjoint(IMMUTABLE_BLOCKED_FOR_ASSISTANT_ADMIN))

        # Bulk disable `{ enabled: false }` -> deactivates all rows in SQL Server
        dis_res = admin_client.post(
            f"/api/admin/permissions/governance/delegation/{self.assistant.id}",
            data={"enabled": False},
            content_type="application/json",
        )
        self.assertEqual(dis_res.status_code, 200)
        self.assertFalse(dis_res.json()["data"]["enabled"])
        self.assertEqual(DelegatedAuthority.objects.filter(user=self.assistant, is_active=True).count(), 0)

        # Arbitrary unknown capability rejected (400); immutable blocked capability rejected (403)
        self.assertEqual(
            admin_client.post(
                f"/api/admin/permissions/governance/delegation/{self.assistant.id}",
                data={"capabilityKey": "evil.arbitrary_cap"},
                content_type="application/json",
            ).status_code,
            400,
        )
        self.assertEqual(
            admin_client.post(
                f"/api/admin/permissions/governance/delegation/{self.assistant.id}",
                data={"capabilityKey": "courses.publish"},
                content_type="application/json",
            ).status_code,
            403,
        )

    # ── BUG-010 (Prompt BUG-012): Quiz Grading & Anti-Bypass Enforcement ──────
    def test_bug010_quiz_cannot_be_bypassed_via_generic_complete_and_grades_authoritatively(self) -> None:
        course, _, lessons = self._create_published_course("دورة بها اختبار", with_quiz=True)
        doc_lesson, quiz_lesson = lessons[0], lessons[1]
        enroll_user_in_course(actor=self.admin, user=self.trainee, course=course, source_type="direct")

        trainee_client = self._login(self.trainee.phone_e164)

        # Trainee GET /api/courses/:id exposes quiz questions WITHOUT correctIndex
        detail_res = trainee_client.get(f"/api/courses/{course.id}")
        self.assertEqual(detail_res.status_code, 200)
        serialized_items = detail_res.json()["data"]["course"]["chapters"][0]["items"]
        quiz_item_dto = next(it for it in serialized_items if it["id"] == str(quiz_lesson.id))
        self.assertIn("quiz", quiz_item_dto)
        self.assertEqual(quiz_item_dto["quiz"]["passingScore"], 70.0)
        self.assertNotIn("correctIndex", quiz_item_dto["quiz"]["questions"][0])

        # Non-quiz lesson still completes normally
        doc_res = trainee_client.post(f"/api/courses/{course.id}/items/{doc_lesson.id}/complete")
        self.assertEqual(doc_res.status_code, 200)

        # Direct /items/:quizId/complete is REJECTED (400 QUIZ_COMPLETION_REQUIRED)
        bypass_res = trainee_client.post(f"/api/courses/{course.id}/items/{quiz_lesson.id}/complete")
        self.assertEqual(bypass_res.status_code, 400)
        self.assertEqual(bypass_res.json()["code"], "QUIZ_COMPLETION_REQUIRED")
        self.assertFalse(
            LessonProgress.objects.filter(
                course_attempt__enrollment__user=self.trainee,
                lesson_item=quiz_lesson,
                is_completed=True,
            ).exists()
        )

        # Failing quiz submission (50% < 70%) -> passed=False, NOT completed
        fail_quiz = trainee_client.post(
            f"/api/courses/{course.id}/lessons/{quiz_lesson.id}/quiz/submit",
            data={"answers": {"q1": 1, "q2": 1}},
            content_type="application/json",
        )
        self.assertEqual(fail_quiz.status_code, 200)
        self.assertFalse(fail_quiz.json()["data"]["passed"])
        self.assertEqual(fail_quiz.json()["data"]["scorePercent"], 50.0)
        self.assertFalse(
            LessonProgress.objects.filter(
                course_attempt__enrollment__user=self.trainee,
                lesson_item=quiz_lesson,
                is_completed=True,
            ).exists()
        )

        # Passing quiz submission (100% >= 70%) -> passed=True, completed=True, progress=100%
        pass_quiz = trainee_client.post(
            f"/api/courses/{course.id}/lessons/{quiz_lesson.id}/quiz/submit",
            data={"answers": {"q1": 1, "q2": 0}},
            content_type="application/json",
        )
        self.assertEqual(pass_quiz.status_code, 200)
        self.assertTrue(pass_quiz.json()["data"]["passed"])
        self.assertEqual(pass_quiz.json()["data"]["progress"]["progressPercent"], 100)
        self.assertTrue(
            LessonProgress.objects.filter(
                course_attempt__enrollment__user=self.trainee,
                lesson_item=quiz_lesson,
                is_completed=True,
            ).exists()
        )

    # ── BUG-012 (Prompt BUG-011): Group Meetings PUT Persists Resources ───────
    def test_bug012_group_put_persists_updates_and_removes_resources(self) -> None:
        group = TrainingGroup.objects.create(
            name="مجموعة اللقاءات", group_type="regular", is_archived=False, auto_renewal_enabled=False
        )
        admin_client = self._login(self.admin.phone_e164)
        trainee_client = self._login(self.trainee.phone_e164)

        # Unauthorized trainee -> 403
        self.assertEqual(
            trainee_client.put(
                f"/api/admin/groups/{group.id}",
                data={"resources": [{"title": "لقاء", "type": "zoom", "url": "https://zoom.us/j/123"}]},
                content_type="application/json",
            ).status_code,
            403,
        )

        # Invalid non-HTTPS URL -> 400 INVALID_URL & 0 rows saved
        bad_res = admin_client.put(
            f"/api/admin/groups/{group.id}",
            data={"resources": [{"title": "لقاء غير آمن", "type": "zoom", "url": "http://insecure.example/meet"}]},
            content_type="application/json",
        )
        self.assertEqual(bad_res.status_code, 400)
        self.assertEqual(GroupResource.objects.filter(training_group=group).count(), 0)

        # Add 2 resources via PUT
        add_res = admin_client.put(
            f"/api/admin/groups/{group.id}",
            data={
                "resources": [
                    {"id": "meeting-temp-1", "title": "لقاء تيمز", "type": "teams", "url": "https://teams.microsoft.com/l/1"},
                    {"id": "meeting-temp-2", "title": "لقاء زووم", "type": "zoom", "url": "https://zoom.us/j/999"},
                ]
            },
            content_type="application/json",
        )
        self.assertEqual(add_res.status_code, 200)
        self.assertEqual(GroupResource.objects.filter(training_group=group).count(), 2)
        saved_list = add_res.json()["data"]["resources"]
        self.assertEqual(len(saved_list), 2)
        first_id = saved_list[0]["id"]

        # Update first & remove second
        upd_res = admin_client.put(
            f"/api/admin/groups/{group.id}",
            data={
                "resources": [
                    {"id": first_id, "title": "لقاء تيمز محدث", "type": "teams", "url": "https://teams.microsoft.com/l/2"},
                ]
            },
            content_type="application/json",
        )
        self.assertEqual(upd_res.status_code, 200)
        self.assertEqual(GroupResource.objects.filter(training_group=group).count(), 1)
        self.assertEqual(GroupResource.objects.get(pk=first_id).title, "لقاء تيمز محدث")

        # Empty list removes all resources
        clr_res = admin_client.put(
            f"/api/admin/groups/{group.id}",
            data={"resources": []},
            content_type="application/json",
        )
        self.assertEqual(clr_res.status_code, 200)
        self.assertEqual(GroupResource.objects.filter(training_group=group).count(), 0)

    # ── BUG-013: Comments Toggle Persistence & Enforcement ────────────────────
    def test_bug013_comments_toggle_persists_and_blocks_trainee_comments(self) -> None:
        course, _, _ = self._create_published_course("دورة التعليقات")
        admin_client = self._login(self.admin.phone_e164)
        trainee_client = self._login(self.trainee.phone_e164)

        # Enabled by default -> trainee can comment
        c1 = trainee_client.post(
            f"/api/courses/{course.id}/comments",
            data={"body": "تعليق أول"},
            content_type="application/json",
        )
        self.assertEqual(c1.status_code, 201)
        self.assertEqual(CourseComment.objects.filter(course=course).count(), 1)

        # Disable comments -> persisted in SQL Server & reflected in GET /api/courses/:id
        tog_off = admin_client.patch(
            f"/api/admin/courses/{course.id}/comments-toggle",
            data={"commentsEnabled": False},
            content_type="application/json",
        )
        self.assertEqual(tog_off.status_code, 200)
        self.assertFalse(tog_off.json()["data"]["commentsEnabled"])
        course.refresh_from_db()
        self.assertFalse(course.comments_enabled)
        self.assertFalse(trainee_client.get(f"/api/courses/{course.id}").json()["data"]["course"]["commentsEnabled"])

        # Trainee comment rejected (403 COMMENTS_DISABLED) & existing comment preserved
        blocked = trainee_client.post(
            f"/api/courses/{course.id}/comments",
            data={"body": "محاولة تعليق بعد الإغلاق"},
            content_type="application/json",
        )
        self.assertEqual(blocked.status_code, 403)
        self.assertEqual(blocked.json()["code"], "COMMENTS_DISABLED")
        self.assertEqual(CourseComment.objects.filter(course=course).count(), 1)

        # Re-enable -> trainee can comment again
        tog_on = admin_client.patch(
            f"/api/admin/courses/{course.id}/comments-toggle",
            data={"commentsEnabled": True},
            content_type="application/json",
        )
        self.assertEqual(tog_on.status_code, 200)
        c2 = trainee_client.post(
            f"/api/courses/{course.id}/comments",
            data={"body": "تعليق بعد إعادة التفعيل"},
            content_type="application/json",
        )
        self.assertEqual(c2.status_code, 201)
        self.assertEqual(CourseComment.objects.filter(course=course).count(), 2)

    # ── BUG-014: Group Member Removal (D-07) Reconciles EnrollmentSourceGrant ─
    def test_bug014_group_member_removal_reconciles_grants_and_preserves_independent_enrollments(self) -> None:
        c_remove, _, lessons_r = self._create_published_course("دورة ستُسحب")
        c_keep, _, _ = self._create_published_course("دورة ستُبقى")
        c_direct, _, _ = self._create_published_course("دورة مباشرة مستقلة")
        group = TrainingGroup.objects.create(
            name="مجموعة D-07", group_type="regular", is_archived=False, auto_renewal_enabled=False
        )
        GroupMembership.objects.create(training_group=group, user=self.trainee, joined_at=timezone.now())

        _, _, att_r = enroll_user_in_course(
            actor=self.admin,
            user=self.trainee,
            course=c_remove,
            source_type="group",
            training_group=group,
            allow_privileged_source=True,
        )
        LessonProgress.objects.create(
            course_attempt=att_r, lesson_item=lessons_r[0], is_completed=True, updated_at=timezone.now()
        )
        enroll_user_in_course(
            actor=self.admin,
            user=self.trainee,
            course=c_keep,
            source_type="group",
            training_group=group,
            allow_privileged_source=True,
        )
        enroll_user_in_course(
            actor=self.admin,
            user=self.trainee,
            course=c_direct,
            source_type="direct",
            allow_privileged_source=True,
        )

        admin_client = self._login(self.admin.phone_e164)
        del_res = admin_client.delete(
            f"/api/admin/groups/{group.id}/members/{self.trainee.id}",
            data=json.dumps({"removeCourseIds": [str(c_remove.id)]}),
            content_type="application/json",
        )
        self.assertEqual(del_res.status_code, 200)
        self.assertFalse(GroupMembership.objects.filter(training_group=group, user=self.trainee).exists())
        # c_remove: group grant revoked (0 active grants), LessonProgress preserved!
        self.assertFalse(
            EnrollmentSourceGrant.objects.filter(enrollment__user=self.trainee, enrollment__course=c_remove).exists()
        )
        self.assertEqual(LessonProgress.objects.filter(course_attempt=att_r, is_completed=True).count(), 1)
        # c_keep: group grant converted to self:continued
        self.assertFalse(
            EnrollmentSourceGrant.objects.filter(
                enrollment__user=self.trainee, enrollment__course=c_keep, source_type="group"
            ).exists()
        )
        self.assertTrue(
            EnrollmentSourceGrant.objects.filter(
                enrollment__user=self.trainee, enrollment__course=c_keep, source_type="self:continued"
            ).exists()
        )
        # c_direct: independent direct grant untouched
        self.assertTrue(
            EnrollmentSourceGrant.objects.filter(
                enrollment__user=self.trainee, enrollment__course=c_direct, source_type="direct"
            ).exists()
        )

        # Repeated removal -> 404
        self.assertEqual(
            admin_client.delete(f"/api/admin/groups/{group.id}/members/{self.trainee.id}").status_code,
            404,
        )

    # ── BUG-015: Hidden Group Materials Filtered Server-Side ──────────────────
    def test_bug015_hidden_group_materials_excluded_from_trainee_json(self) -> None:
        group = TrainingGroup.objects.create(
            name="مجموعة المواد", group_type="regular", is_archived=False, auto_renewal_enabled=False
        )
        GroupMembership.objects.create(training_group=group, user=self.trainee, joined_at=timezone.now())
        _save_materials_manifest(
            group.id,
            {
                "folders": [
                    {
                        "id": "fld-vis",
                        "name": "مجلد ظاهر",
                        "isVisible": True,
                        "files": [
                            {"id": "f-vis", "title": "ملف ظاهر", "isVisible": True},
                            {"id": "f-hid", "title": "ملف سري داخل مجلد", "isVisible": False},
                        ],
                    },
                    {
                        "id": "fld-hid",
                        "name": "مجلد سري",
                        "isVisible": False,
                        "files": [{"id": "f-in-hid", "title": "ملف سري", "isVisible": True}],
                    },
                ],
                "rootFiles": [
                    {"id": "rf-vis", "title": "ملف رئيسي ظاهر", "isVisible": True},
                    {"id": "rf-hid", "title": "ملف رئيسي سري", "isVisible": False},
                ],
            },
        )

        trainee_client = self._login(self.trainee.phone_e164)
        non_member_client = self._login(self.other_trainee.phone_e164)
        admin_client = self._login(self.admin.phone_e164)

        # Non-member -> 403
        self.assertEqual(non_member_client.get(f"/api/admin/groups/{group.id}/materials").status_code, 403)

        # Member trainee sees ONLY visible folders & visible files
        t_res = trainee_client.get(f"/api/admin/groups/{group.id}/materials")
        self.assertEqual(t_res.status_code, 200)
        t_data = t_res.json()["data"]
        self.assertEqual([f["id"] for f in t_data["folders"]], ["fld-vis"])
        self.assertEqual([f["id"] for f in t_data["folders"][0]["files"]], ["f-vis"])
        self.assertEqual([f["id"] for f in t_data["rootFiles"]], ["rf-vis"])

        # Admin still sees hidden items for management
        a_res = admin_client.get(f"/api/admin/groups/{group.id}/materials")
        self.assertEqual(a_res.status_code, 200)
        a_data = a_res.json()["data"]
        self.assertEqual(len(a_data["folders"]), 2)
        self.assertEqual(len(a_data["rootFiles"]), 2)

    # ── BUG-019: Archived Groups Excluded from /my & Real Auto-Renewal Check ──
    def test_bug019_archived_groups_excluded_from_my_and_check_auto_renewal_executes(self) -> None:
        now = timezone.now()
        course, _, _ = self._create_published_course("دورة تذكيرية")

        active_group = TrainingGroup.objects.create(
            name="مجموعة نشطة", group_type="regular", is_archived=False, auto_renewal_enabled=False
        )
        archived_group = TrainingGroup.objects.create(
            name="مجموعة مؤرشفة", group_type="regular", is_archived=True, auto_renewal_enabled=False
        )
        GroupMembership.objects.create(training_group=active_group, user=self.trainee, joined_at=now)
        GroupMembership.objects.create(training_group=archived_group, user=self.trainee, joined_at=now)

        trainee_client = self._login(self.trainee.phone_e164)
        my_res = trainee_client.get("/api/groups/my")
        self.assertEqual(my_res.status_code, 200)
        raw_my = my_res.json()["data"]
        my_list = raw_my if isinstance(raw_my, list) else raw_my.get("groups", [])
        my_ids = [g["id"] for g in my_list]
        self.assertIn(str(active_group.id), my_ids)
        self.assertNotIn(str(archived_group.id), my_ids)

        # Auto-renewal: due reminder group genuinely creates cycle 2 and copies courses
        due_group = TrainingGroup.objects.create(
            name="مجموعة تذكيرية مستحقة",
            group_type="reminder",
            is_archived=False,
            auto_renewal_enabled=True,
            interval_days=30,
            deadline_datetime=now - datetime.timedelta(days=1),
        )
        c1 = GroupRenewalCycle.objects.create(
            training_group=due_group,
            cycle_code=f"CYC-{due_group.id}-01",
            cycle_number=1,
            start_datetime=now - datetime.timedelta(days=31),
            deadline_datetime=now - datetime.timedelta(days=1),
            cycle_status="Active",
        )
        GroupCourseAssignment.objects.create(group_renewal_cycle=c1, course=course, course_role="reminder")

        admin_client = self._login(self.admin.phone_e164)
        renew_res = admin_client.post(f"/api/admin/groups/{due_group.id}/check-auto-renewal")
        self.assertEqual(renew_res.status_code, 200)
        self.assertTrue(renew_res.json()["data"]["renewed"])
        self.assertEqual(GroupRenewalCycle.objects.filter(training_group=due_group).count(), 2)
        c2 = GroupRenewalCycle.objects.get(training_group=due_group, cycle_number=2)
        self.assertEqual(c2.cycle_status, "Active")
        self.assertTrue(GroupCourseAssignment.objects.filter(group_renewal_cycle=c2, course=course).exists())

        # Second immediate call is NOT due yet -> renewed=False with EARLY_RENEWAL_PROHIBITED
        second_res = admin_client.post(f"/api/admin/groups/{due_group.id}/check-auto-renewal")
        self.assertEqual(second_res.status_code, 200)
        self.assertFalse(second_res.json()["data"]["renewed"])
        self.assertEqual(second_res.json()["data"]["reasonCode"], "EARLY_RENEWAL_PROHIBITED")

    # ── Course Builder WhatsApp Contacts Persistence ──────────────────────────
    def test_course_whatsapp_contacts_persist_via_draft_save_and_serialize(self) -> None:
        from apps.communications.models import WhatsAppContact

        course, _, _ = self._create_published_course("دورة بدعم واتساب")
        lec_client = self._login(self.lecturer.phone_e164)

        save_res = lec_client.put(
            f"/api/lecturer/courses/{course.id}/draft",
            data={
                "title": course.title,
                "chapters": [],
                "whatsappContacts": [
                    {"name": "م. أحمد", "number": "01012345678", "role": "محاضر المقرر"},
                    {"name": "دعم فني", "number": "+201122334455", "role": "دعم المقرر"},
                ],
            },
            content_type="application/json",
        )
        self.assertEqual(save_res.status_code, 200)
        self.assertEqual(WhatsAppContact.objects.filter(course=course).count(), 2)
        wa_list = save_res.json()["data"]["course"]["whatsappContacts"]
        self.assertEqual(len(wa_list), 2)
        self.assertEqual(wa_list[0]["number"], "+201012345678")
        self.assertEqual(wa_list[0]["name"], "م. أحمد")
        self.assertEqual(wa_list[0]["role"], "محاضر المقرر")

        # Reload via GET /api/courses/:id preserves persisted WhatsApp contacts
        trainee_client = self._login(self.trainee.phone_e164)
        get_res = trainee_client.get(f"/api/courses/{course.id}")
        self.assertEqual(get_res.status_code, 200)
        self.assertEqual(len(get_res.json()["data"]["course"]["whatsappContacts"]), 2)

        # Clearing whatsappContacts removes persisted rows cleanly
        clear_res = lec_client.put(
            f"/api/lecturer/courses/{course.id}/draft",
            data={"title": course.title, "chapters": [], "whatsappContacts": []},
            content_type="application/json",
        )
        self.assertEqual(clear_res.status_code, 200)
        self.assertEqual(WhatsAppContact.objects.filter(course=course).count(), 0)
        self.assertEqual(clear_res.json()["data"]["course"]["whatsappContacts"], [])

    def test_refresher_config_edits_persist_across_draft_save_and_publish(self) -> None:
        """Refresher chapter/item IDs must remap to newly persisted Module/LessonItem IDs on draft save & publish."""
        course, _, _ = self._create_published_course("دورة بنسخة تذكيرية")
        lec_client = self._login(self.lecturer.phone_e164)

        # 1. Initial draft save creates Module + LessonItem rows
        init_res = lec_client.put(
            f"/api/lecturer/courses/{course.id}/draft",
            data={
                "title": course.title,
                "chapters": [
                    {
                        "id": "CH_TMP_1",
                        "title": "الوحدة الأساسية",
                        "items": [
                            {"id": "ITEM_TMP_1", "title": "درس أصلي 1", "type": "video"},
                            {"id": "ITEM_TMP_2", "title": "درس أصلي 2", "type": "document"},
                        ],
                    }
                ],
                "refresherConfig": {
                    "enabled": True,
                    "chapters": {"CH_TMP_1": {"chapterId": "CH_TMP_1", "customTitle": "عنوان الفصل بالتذكيري", "isVisible": True}},
                    "items": {
                        "ITEM_TMP_1": {"itemId": "ITEM_TMP_1", "customTitle": "عنوان الدرس بالتذكيري", "isVisible": True},
                        "ITEM_TMP_2": {"itemId": "ITEM_TMP_2", "isVisible": False},
                    },
                    "chapterOrder": ["CH_TMP_1"],
                    "itemOrderByChapter": {"CH_TMP_1": ["ITEM_TMP_2", "ITEM_TMP_1"]},
                },
            },
            content_type="application/json",
        )
        self.assertEqual(init_res.status_code, 200)
        saved_course = init_res.json()["data"]["course"]
        new_ch_id = saved_course["chapters"][0]["id"]
        new_item1_id = saved_course["chapters"][0]["items"][0]["id"]
        new_item2_id = saved_course["chapters"][0]["items"][1]["id"]
        ref_cfg = saved_course["refresherConfig"]

        self.assertTrue(ref_cfg["enabled"])
        self.assertIn(new_ch_id, ref_cfg["chapters"])
        self.assertEqual(ref_cfg["chapters"][new_ch_id]["customTitle"], "عنوان الفصل بالتذكيري")
        self.assertIn(new_item1_id, ref_cfg["items"])
        self.assertEqual(ref_cfg["items"][new_item1_id]["customTitle"], "عنوان الدرس بالتذكيري")
        self.assertFalse(ref_cfg["items"][new_item2_id]["isVisible"])
        self.assertEqual(ref_cfg["chapterOrder"], [new_ch_id])
        self.assertEqual(ref_cfg["itemOrderByChapter"][new_ch_id], [new_item2_id, new_item1_id])

        # 2. Re-saving again preserves all refresher edits with the newly generated IDs
        resave_res = lec_client.put(
            f"/api/lecturer/courses/{course.id}/draft",
            data={
                "title": saved_course["title"],
                "chapters": saved_course["chapters"],
                "refresherConfig": ref_cfg,
            },
            content_type="application/json",
        )
        self.assertEqual(resave_res.status_code, 200)
        resaved_course = resave_res.json()["data"]["course"]
        ch2_id = resaved_course["chapters"][0]["id"]
        it1_id = resaved_course["chapters"][0]["items"][0]["id"]
        it2_id = resaved_course["chapters"][0]["items"][1]["id"]
        ref_cfg2 = resaved_course["refresherConfig"]
        self.assertEqual(ref_cfg2["chapters"][ch2_id]["customTitle"], "عنوان الفصل بالتذكيري")
        self.assertEqual(ref_cfg2["items"][it1_id]["customTitle"], "عنوان الدرس بالتذكيري")
        self.assertFalse(ref_cfg2["items"][it2_id]["isVisible"])
        self.assertEqual(ref_cfg2["itemOrderByChapter"][ch2_id], [it2_id, it1_id])
