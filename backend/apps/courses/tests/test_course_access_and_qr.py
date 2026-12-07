"""Tests for Course access_mode (all_trainees / targeted / hidden), direct bulk enrollment, and QR settings."""
from __future__ import annotations

import datetime
from datetime import timedelta

from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.courses.models import CourseAudienceDepartment, CourseAudienceMetroLine
from apps.courses.services.course_service import (
    create_course,
    decide_course_review,
    is_course_visible_to_trainee,
    save_course_draft,
    submit_course_for_review,
)
from apps.communications.models import NotificationItem
from apps.identity.models import RolePolicy, User
from apps.learning.models import Enrollment
from apps.organization.models import MaritalStatusCatalog, MetroLine, MilitaryServiceStatusCatalog, OrganizationalDepartment, UserOrganizationalDepartment
from shared.permissions import ROLE_DEFAULT_CAPABILITIES


class CourseAccessAndQrTests(APITestCase):
    """End-to-end verification of course visibility modes, direct enrollment, and QR flow."""

    def setUp(self) -> None:
        now = timezone.now()
        self.roles = {}
        for rk in ("admin", "lecturer", "trainee"):
            self.roles[rk], _ = RolePolicy.objects.get_or_create(
                role_key=rk,
                defaults={
                    "default_capabilities_json": sorted(ROLE_DEFAULT_CAPABILITIES[rk]),
                    "updated_at": now,
                    "updated_by": "system",
                },
            )
        self.marital, _ = MaritalStatusCatalog.objects.get_or_create(code="single", defaults={"name_ar": "أعزب"})
        self.military, _ = MilitaryServiceStatusCatalog.objects.get_or_create(
            code="completed", defaults={"name_ar": "أنهى الخدمة"}
        )
        self.line1, _ = MetroLine.objects.get_or_create(name_ar="الخط الأول")
        self.line2, _ = MetroLine.objects.get_or_create(name_ar="الخط الثاني")

        def make_user(phone: str, nid: str, rk: str, name: str, line: MetroLine) -> User:
            return User.objects.create_user(
                phone_e164=phone,
                password="StrongPass!123",
                role=self.roles[rk],
                full_name=name,
                national_id=nid,
                marital_status=self.marital,
                appointment_date=datetime.date(2020, 1, 1),
                military_service_status=self.military,
                educational_qualification="بكالوريوس",
                address="القاهرة",
                date_of_birth=datetime.date(1995, 1, 1),
                metro_line=line,
            )

        self.admin = make_user("+201099000001", "29501010109001", "admin", "مدير النظام", self.line1)
        self.lecturer = make_user("+201099000002", "29501010109002", "lecturer", "المحاضر", self.line1)
        self.trainee1 = make_user("+201099000003", "29501010109003", "trainee", "متدرب ١", self.line1)
        self.trainee2 = make_user("+201099000004", "29501010109004", "trainee", "متدرب ٢", self.line2)

        self.course = create_course(
            actor=self.lecturer,
            title="دورة اختبار الوصول",
            description="وصف دورة اختبار الوصول",
            course_type="main",
            primary_lecturer=self.lecturer,
        )
        save_course_draft(
            actor=self.lecturer,
            course=self.course,
            title_snapshot="دورة اختبار الوصول",
            modules_payload=[
                {"title": "الوحدة الأولى", "order": 1, "items": [{"title": "الدرس الأول", "itemType": "video", "order": 1}]}
            ],
        )
        sub = submit_course_for_review(actor=self.lecturer, course=self.course)
        decide_course_review(reviewer=self.admin, submission=sub, decision="approve")
        self.course.refresh_from_db()

    def test_access_modes_all_trainees_and_hidden_and_direct_enrollment(self) -> None:
        # 1. all_trainees -> visible to both trainees regardless of org profile
        self.course.access_mode = "all_trainees"
        self.course.save(update_fields=["access_mode", "updated_at"])
        self.assertTrue(is_course_visible_to_trainee(self.trainee1, self.course))
        self.assertTrue(is_course_visible_to_trainee(self.trainee2, self.course))

        # 2. hidden -> hidden from catalog & CourseCatalogDetailView returns 403 for non-enrolled trainee
        self.course.access_mode = "hidden"
        self.course.save(update_fields=["access_mode", "updated_at"])
        self.assertFalse(is_course_visible_to_trainee(self.trainee1, self.course))

        self.client.force_authenticate(user=self.trainee1)
        resp_denied = self.client.get(f"/api/courses/{self.course.id}")
        self.assertEqual(resp_denied.status_code, status.HTTP_403_FORBIDDEN)

        # 3. Direct bulk-add by lecturer grants access even when hidden
        self.client.force_authenticate(user=self.lecturer)
        resp_add = self.client.post(
            f"/api/courses/{self.course.id}/enrollments/bulk-add",
            {"userIds": [self.trainee1.id]},
            format="json",
        )
        self.assertEqual(resp_add.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp_add.data["data"]["addedCount"], 1)
        self.assertTrue(is_course_visible_to_trainee(self.trainee1, self.course))

        self.client.force_authenticate(user=self.trainee1)
        resp_allowed = self.client.get(f"/api/courses/{self.course.id}")
        self.assertEqual(resp_allowed.status_code, status.HTTP_200_OK)

        # 4. Revoking direct grant removes access again
        self.client.force_authenticate(user=self.lecturer)
        resp_del = self.client.delete(f"/api/courses/{self.course.id}/enrollments/{self.trainee1.id}/direct-grant")
        self.assertEqual(resp_del.status_code, status.HTTP_200_OK)
        self.assertFalse(resp_del.data["data"]["hasActiveAccess"])
        self.assertFalse(is_course_visible_to_trainee(self.trainee1, self.course))

    def test_course_qr_settings_rotate_expiry_and_auto_enroll(self) -> None:
        self.course.access_mode = "hidden"
        self.course.save(update_fields=["access_mode", "updated_at"])

        self.client.force_authenticate(user=self.lecturer)
        resp_get = self.client.get(f"/api/lecturer/courses/{self.course.id}/qr-settings")
        self.assertEqual(resp_get.status_code, status.HTTP_200_OK)
        old_token = resp_get.data["data"]["qrSettings"]["token"]

        # Enable auto_enroll
        resp_patch = self.client.patch(
            f"/api/lecturer/courses/{self.course.id}/qr-settings",
            {"isEnabled": True, "qrMode": "auto_enroll"},
            format="json",
        )
        self.assertEqual(resp_patch.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_patch.data["data"]["qrSettings"]["qrMode"], "auto_enroll")

        # Rotate token -> old token becomes invalid
        resp_rot = self.client.post(f"/api/lecturer/courses/{self.course.id}/qr-settings/rotate")
        self.assertEqual(resp_rot.status_code, status.HTTP_200_OK)
        new_token = resp_rot.data["data"]["qrSettings"]["token"]
        self.assertNotEqual(old_token, new_token)

        self.client.force_authenticate(user=self.trainee2)
        self.assertEqual(self.client.get(f"/api/courses/join/{old_token}/info").status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.client.get(f"/api/courses/join/{new_token}/info").status_code, status.HTTP_200_OK)

        # Join via QR -> auto enrolls trainee2
        resp_join = self.client.post("/api/courses/join-by-qr", {"token": new_token}, format="json")
        self.assertEqual(resp_join.status_code, status.HTTP_200_OK)
        self.assertTrue(resp_join.data["data"]["enrolled"])
        self.assertTrue(
            Enrollment.objects.filter(
                user=self.trainee2,
                course=self.course,
                source_grants__source_type="qr_code",
            ).exists()
        )

        # Expired QR -> 403
        self.client.force_authenticate(user=self.lecturer)
        past = (timezone.now() - timedelta(hours=1)).isoformat()
        self.client.patch(
            f"/api/lecturer/courses/{self.course.id}/qr-settings",
            {"expiresAt": past},
            format="json",
        )
        self.client.force_authenticate(user=self.trainee1)
        resp_exp = self.client.post("/api/courses/join-by-qr", {"token": new_token}, format="json")
        self.assertEqual(resp_exp.status_code, status.HTTP_403_FORBIDDEN)

    def test_notifications_on_direct_enroll_targeted_publish_and_hidden_silence(self) -> None:
        # 1. Direct bulk-add sends NotificationItem to added trainee
        self.course.access_mode = "hidden"
        self.course.save(update_fields=["access_mode", "updated_at"])
        self.client.force_authenticate(user=self.lecturer)
        self.client.post(
            f"/api/courses/{self.course.id}/enrollments/bulk-add",
            {"userIds": [self.trainee1.id]},
            format="json",
        )
        self.assertTrue(
            NotificationItem.objects.filter(
                user=self.trainee1,
                title__contains="تمت إضافتك إلى مقرر جديد",
            ).exists()
        )

        # 2. Publishing a hidden course sends ZERO publish notifications
        NotificationItem.objects.all().delete()
        hidden_course = create_course(
            actor=self.lecturer,
            title="دورة مخفية",
            description="وصف",
            course_type="main",
            primary_lecturer=self.lecturer,
        )
        hidden_course.access_mode = "hidden"
        hidden_course.save(update_fields=["access_mode", "updated_at"])
        save_course_draft(
            actor=self.lecturer,
            course=hidden_course,
            title_snapshot="دورة مخفية",
            modules_payload=[{"title": "وحدة", "order": 1, "items": [{"title": "درس", "itemType": "video", "order": 1}]}],
        )
        sub_h = submit_course_for_review(actor=self.lecturer, course=hidden_course)
        decide_course_review(reviewer=self.admin, submission=sub_h, decision="approve")
        self.assertEqual(NotificationItem.objects.count(), 0)

        # 3. Publishing a targeted course (line1 only) notifies trainee1 only, NOT trainee2
        targeted_course = create_course(
            actor=self.lecturer,
            title="دورة الخط الأول",
            description="وصف",
            course_type="main",
            primary_lecturer=self.lecturer,
        )
        targeted_course.access_mode = "targeted"
        targeted_course.save(update_fields=["access_mode", "updated_at"])
        CourseAudienceMetroLine.objects.create(course=targeted_course, metro_line=self.line1)
        save_course_draft(
            actor=self.lecturer,
            course=targeted_course,
            title_snapshot="دورة الخط الأول",
            modules_payload=[{"title": "وحدة", "order": 1, "items": [{"title": "درس", "itemType": "video", "order": 1}]}],
        )
        sub_t = submit_course_for_review(actor=self.lecturer, course=targeted_course)
        with self.captureOnCommitCallbacks(execute=True):
            decide_course_review(reviewer=self.admin, submission=sub_t, decision="approve")

        self.assertTrue(
            NotificationItem.objects.filter(
                user=self.trainee1,
                title__contains="دورة الخط الأول",
            ).exists()
        )
        self.assertFalse(
            NotificationItem.objects.filter(
                user=self.trainee2,
                title__contains="دورة الخط الأول",
            ).exists()
        )

    def test_auto_revoke_targeted_course_and_notify_on_department_change(self) -> None:
        dept_a, _ = OrganizationalDepartment.objects.get_or_create(name_ar="إدارة الإشارات")
        dept_b, _ = OrganizationalDepartment.objects.get_or_create(name_ar="إدارة المحطات")

        UserOrganizationalDepartment.objects.create(user=self.trainee2, department=dept_a)

        dept_course = create_course(
            actor=self.lecturer,
            title="دورة تخصص الإشارات",
            description="وصف",
            course_type="main",
            primary_lecturer=self.lecturer,
        )
        dept_course.access_mode = "targeted"
        dept_course.save(update_fields=["access_mode", "updated_at"])
        CourseAudienceDepartment.objects.create(course=dept_course, department=dept_a)
        save_course_draft(
            actor=self.lecturer,
            course=dept_course,
            title_snapshot="دورة تخصص الإشارات",
            modules_payload=[{"title": "وحدة", "order": 1, "items": [{"title": "درس", "itemType": "video", "order": 1}]}],
        )
        sub = submit_course_for_review(actor=self.lecturer, course=dept_course)
        decide_course_review(reviewer=self.admin, submission=sub, decision="approve")
        dept_course.refresh_from_db()

        # Enroll trainee2 directly while in dept_a
        self.client.force_authenticate(user=self.lecturer)
        self.client.post(
            f"/api/courses/{dept_course.id}/enrollments/bulk-add",
            {"userIds": [self.trainee2.id]},
            format="json",
        )
        self.assertTrue(is_course_visible_to_trainee(self.trainee2, dept_course))

        # Admin moves trainee2 from dept_a to dept_b -> course must be revoked + notification sent
        self.client.force_authenticate(user=self.admin)
        resp_upd = self.client.patch(
            f"/api/admin/users/{self.trainee2.id}",
            {"department": dept_b.name_ar},
            format="json",
        )
        self.assertEqual(resp_upd.status_code, status.HTTP_200_OK)
        self.assertIn("دورة تخصص الإشارات", resp_upd.data["data"]["revokedCourseTitles"])
        self.assertFalse(is_course_visible_to_trainee(self.trainee2, dept_course))
        self.assertTrue(
            NotificationItem.objects.filter(
                user=self.trainee2,
                title__contains="تم سحب صلاحية الوصول إلى مقرر",
            ).exists()
        )

    def test_delete_course_cascade_by_owner_or_admin(self) -> None:
        from apps.courses.models import Course

        temp_course = create_course(
            actor=self.lecturer,
            title="دورة مؤقتة للحذف",
            description="وصف",
            course_type="main",
            primary_lecturer=self.lecturer,
        )
        save_course_draft(
            actor=self.lecturer,
            course=temp_course,
            title_snapshot="دورة مؤقتة للحذف",
            modules_payload=[{"title": "وحدة", "order": 1, "items": [{"title": "درس", "itemType": "video", "order": 1}]}],
        )

        # Non-owner trainee cannot delete
        self.client.force_authenticate(user=self.trainee1)
        self.assertEqual(
            self.client.delete(f"/api/lecturer/courses/{temp_course.id}").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Owner lecturer can delete
        self.client.force_authenticate(user=self.lecturer)
        resp_del = self.client.delete(f"/api/lecturer/courses/{temp_course.id}")
        self.assertEqual(resp_del.status_code, status.HTTP_200_OK)
        self.assertFalse(Course.objects.filter(pk=temp_course.id).exists())

    def test_sector_targeting_and_external_training_isolation(self) -> None:
        from apps.courses.models import CourseAudienceSector
        from apps.organization.models import Sector

        sec_a = Sector.objects.filter(is_official_sector=True).order_by("id").first()
        sec_md = Sector.objects.get(name_ar="يتبع العضو المنتدب")
        dept_a = OrganizationalDepartment.objects.create(name_ar="إدارة اختبار القطاع", sector=sec_a)
        dept_md = OrganizationalDepartment.objects.filter(sector=sec_md).first()
        UserOrganizationalDepartment.objects.create(user=self.trainee1, department=dept_a)
        UserOrganizationalDepartment.objects.create(user=self.trainee2, department=dept_md)

        ext_trainee = User.objects.create_user(
            phone_e164="+201099000099",
            password="StrongPass!123",
            role=self.roles["trainee"],
            full_name="متدرب خارجي اختباري",
            national_id="29501010109099",
            marital_status=self.marital,
            appointment_date=datetime.date(2020, 1, 1),
            military_service_status=self.military,
            educational_qualification="بكالوريوس",
            address="القاهرة",
            date_of_birth=datetime.date(1995, 1, 1),
            metro_line=None,
            registration_type="external_training",
        )

        sector_course = create_course(
            actor=self.lecturer,
            title="دورة مستهدفة للقطاع",
            description="وصف",
            course_type="main",
            primary_lecturer=self.lecturer,
        )
        sector_course.access_mode = "targeted"
        sector_course.save(update_fields=["access_mode", "updated_at"])
        CourseAudienceSector.objects.create(course=sector_course, sector=sec_a)
        save_course_draft(
            actor=self.lecturer,
            course=sector_course,
            title_snapshot="دورة مستهدفة للقطاع",
            modules_payload=[{"title": "وحدة", "order": 1, "items": [{"title": "درس", "itemType": "video", "order": 1}]}],
        )
        sub_s = submit_course_for_review(actor=self.lecturer, course=sector_course)
        decide_course_review(reviewer=self.admin, submission=sub_s, decision="approve")
        sector_course.refresh_from_db()

        self.assertTrue(is_course_visible_to_trainee(self.trainee1, sector_course))
        self.assertFalse(is_course_visible_to_trainee(self.trainee2, sector_course))
        self.assertFalse(is_course_visible_to_trainee(ext_trainee, sector_course))

        # Empty-audience targeted course must NOT leak to external_training trainees
        empty_targeted = create_course(
            actor=self.lecturer,
            title="دورة داخلية بدون جمهور محدد",
            description="وصف",
            course_type="main",
            primary_lecturer=self.lecturer,
        )
        empty_targeted.access_mode = "targeted"
        empty_targeted.save(update_fields=["access_mode", "updated_at"])
        save_course_draft(
            actor=self.lecturer,
            course=empty_targeted,
            title_snapshot="دورة داخلية بدون جمهور محدد",
            modules_payload=[{"title": "وحدة", "order": 1, "items": [{"title": "درس", "itemType": "video", "order": 1}]}],
        )
        sub_e = submit_course_for_review(actor=self.lecturer, course=empty_targeted)
        decide_course_review(reviewer=self.admin, submission=sub_e, decision="approve")
        empty_targeted.refresh_from_db()
        self.assertFalse(is_course_visible_to_trainee(ext_trainee, empty_targeted))
