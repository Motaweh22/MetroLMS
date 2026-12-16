"""Training groups, assistants (API-REC-02a..c), renewals, QR join & resources views."""
from __future__ import annotations

from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.views import APIView

from apps.courses.models import Course
from apps.groups.api.serializers.groups import (
    GroupAssistantSerializer,
    GroupJoinRequestSerializer,
    GroupRenewalCycleSerializer,
    GroupResourceSerializer,
    TrainingGroupSerializer,
)
from apps.groups.models import (
    GroupAssistantAssignment,
    GroupCourseAssignment,
    GroupJoinRequest,
    GroupMembership,
    GroupQrCode,
    GroupRenewalCycle,
    TrainingGroup,
)
from apps.groups.services.group_service import (
    GroupDomainError,
    add_group_resource,
    check_group_write_permission,
    create_training_group,
    decide_join_request,
    regenerate_group_qr,
    remove_group_deadline,
    renew_training_group,
    submit_qr_join_request,
)
from apps.identity.models import User
from shared.api import error_response, success_response
from shared.permissions import get_visible_user_or_none, has_capability


def _normalize_group_type(raw_type: str | None) -> str:
    val = str(raw_type or "regular").strip().lower()
    if val in {"reminder", "reminder_program"}:
        return "reminder"
    return "regular"


def _extract_renewal_fields(data: dict) -> tuple[bool, int | None]:
    schedule = data.get("renewalSchedule") if isinstance(data.get("renewalSchedule"), dict) else {}
    raw_auto = data.get("autoRenewalEnabled")
    if raw_auto is None:
        raw_auto = schedule.get("autoRenewalEnabled", False)
    auto_renewal = bool(raw_auto)

    raw_interval = data.get("intervalDays")
    if raw_interval is None:
        raw_interval = schedule.get("intervalDays") or schedule.get("renewalIntervalDays")
    interval = _safe_int(raw_interval, 0) if raw_interval not in (None, "") else None
    if interval is not None and interval <= 0:
        interval = None
    return auto_renewal, interval


def _safe_int(val: object, default: int = 0) -> int:
    try:
        return int(float(str(val).strip()))
    except (TypeError, ValueError):
        return default


def _can_manage_or_monitor_group(user: User, group: TrainingGroup) -> bool:
    if user.role_id in {"developer", "super_admin", "admin", "assistant_admin"}:
        return True
    if GroupAssistantAssignment.objects.filter(training_group=group, user=user).exists():
        return True
    return GroupCourseAssignment.objects.filter(
        group_renewal_cycle__training_group=group,
        course__primary_lecturer=user,
    ).exists()


def _can_view_group(user: User, group: TrainingGroup) -> bool:
    if _can_manage_or_monitor_group(user, group):
        return True
    return GroupMembership.objects.filter(training_group=group, user=user).exists()


def _sync_group_instructors(group: TrainingGroup, primary_id, assistant_ids, *, actor: User | None = None) -> None:
    from apps.communications.services.communications_service import notify_users

    existing_ids = set(
        GroupAssistantAssignment.objects.filter(training_group=group).values_list("user_id", flat=True)
    )
    newly_assigned: list[User] = []

    if primary_id is not None:
        GroupAssistantAssignment.objects.filter(training_group=group, assignment_role="primary").delete()
        if str(primary_id).strip():
            uid = _safe_int(primary_id, 0)
            user = User.objects.filter(pk=uid).first() if uid > 0 else None
            if user is not None:
                GroupAssistantAssignment.objects.get_or_create(
                    training_group=group,
                    user=user,
                    assignment_role="primary",
                )
                if user.id not in existing_ids and user.status == "Active":
                    newly_assigned.append(user)
    if isinstance(assistant_ids, list):
        GroupAssistantAssignment.objects.filter(training_group=group).exclude(assignment_role="primary").delete()
        for raw_uid in assistant_ids:
            if str(raw_uid).strip():
                uid = _safe_int(raw_uid, 0)
                user = User.objects.filter(pk=uid).first() if uid > 0 else None
                if user is not None:
                    GroupAssistantAssignment.objects.get_or_create(
                        training_group=group,
                        user=user,
                        assignment_role="assistant_lecturer",
                    )
                    if user.id not in existing_ids and user.status == "Active":
                        newly_assigned.append(user)

    if newly_assigned:
        meta = {"groupId": str(group.id)}
        if actor is not None:
            meta.update(
                {
                    "actorId": str(actor.id),
                    "actorName": actor.full_name,
                    "actorRole": actor.role_id,
                }
            )
        notify_users(
            users=newly_assigned,
            title=f"تم تعيينك ضمن طاقم التدريب: {group.name}",
            body=f"تمت إضافتك إلى طاقم التدريب للمجموعة التدريبية «{group.name}».",
            notif_type="instructor_assigned",
            target_url=f"/admin/groups/{group.id}/monitoring",
            action_required=False,
            metadata=meta,
            exclude_user_id=actor.id if actor is not None else None,
        )


class AdminGroupListView(APIView):
    """GET / POST /api/admin/groups."""

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated()]
        return [IsAuthenticated(), has_capability("groups.create")()]

    def get(self, request: Request):
        if request.user.role_id == "trainee":
            groups = TrainingGroup.objects.filter(memberships__user=request.user).distinct().order_by("id")
        else:
            groups = TrainingGroup.objects.all().order_by("id")
        return success_response({"groups": TrainingGroupSerializer(groups, many=True).data})

    def post(self, request: Request):
        raw_deadline = request.data.get("deadlineDateTime")
        deadline = parse_datetime(raw_deadline) if isinstance(raw_deadline, str) and raw_deadline else None
        raw_start = request.data.get("startDateTime")
        start_dt = parse_datetime(raw_start) if isinstance(raw_start, str) and raw_start else None
        auto_renewal, interval = _extract_renewal_fields(request.data)
        raw_gt = request.data.get("groupType")
        resolved_group_type = (
            "reminder"
            if (auto_renewal and not raw_gt)
            else _normalize_group_type(raw_gt)
        )
        raw_max = request.data.get("maxTrainees")
        parsed_max_trainees: int | None = None
        if raw_max not in (None, ""):
            try:
                parsed_max_trainees = int(raw_max)
            except (TypeError, ValueError):
                return error_response(
                    "VALIDATION_ERROR",
                    "الحد الأقصى لعدد المتدربين يجب أن يكون رقماً صحيحاً موجباً.",
                    status.HTTP_400_BAD_REQUEST,
                )
            if parsed_max_trainees < 1:
                return error_response(
                    "VALIDATION_ERROR",
                    "الحد الأقصى لعدد المتدربين يجب أن يكون رقماً صحيحاً موجباً.",
                    status.HTTP_400_BAD_REQUEST,
                )

        try:
            group, cycle = create_training_group(
                actor=request.user,
                name=str(request.data.get("name", "")),
                description=str(request.data.get("description") or ""),
                group_type=resolved_group_type,
                auto_renewal_enabled=auto_renewal,
                interval_days=interval,
                deadline_datetime=deadline,
            )
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        extra_fields: list[str] = []
        raw_ep = str(request.data.get("enrollmentPolicy") or "").strip()
        if raw_ep in {"open", "approval_required", "invite_only", "closed"}:
            group.enrollment_policy = raw_ep
            extra_fields.append("enrollment_policy")
        raw_pdp = str(request.data.get("postDeadlinePolicy") or "").strip()
        if raw_pdp in {"keep_no_cert", "hide", "lock_access"}:
            group.post_deadline_policy = raw_pdp
            extra_fields.append("post_deadline_policy")
        if parsed_max_trainees is not None:
            group.max_trainees = parsed_max_trainees
            extra_fields.append("max_trainees")
        if extra_fields:
            group.save(update_fields=extra_fields)
        if start_dt is not None:
            if timezone.is_naive(start_dt):
                start_dt = timezone.make_aware(start_dt, timezone.get_current_timezone())
            cycle.start_datetime = start_dt
            cycle.save(update_fields=["start_datetime"])
        if "isEnrollmentOpen" in request.data:
            import hashlib
            import secrets

            raw_token = secrets.token_urlsafe(24)
            GroupQrCode.objects.update_or_create(
                training_group=group,
                defaults={
                    "token_hash": hashlib.sha256(raw_token.encode("utf-8")).digest(),
                    "is_enabled": bool(request.data.get("isEnrollmentOpen")),
                    "updated_at": timezone.now(),
                },
            )

        _sync_group_instructors(
            group,
            request.data.get("primaryInstructorId"),
            request.data.get("assistantLecturerIds"),
            actor=request.user,
        )
        return success_response(
            {
                "group": TrainingGroupSerializer(group).data,
                "initialCycle": GroupRenewalCycleSerializer(cycle).data,
            },
            status_code=status.HTTP_201_CREATED,
        )


class AdminGroupDetailView(APIView):
    """GET / PUT / DELETE /api/admin/groups/<group_id>."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_view_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية استعراض هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        return success_response(TrainingGroupSerializer(group).data)

    def put(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        name = str(request.data.get("name", group.name)).strip()
        if not name:
            return error_response("VALIDATION_ERROR", "اسم المجموعة مطلوب.", status.HTTP_400_BAD_REQUEST)
        group.name = name
        if "description" in request.data:
            group.description = str(request.data.get("description") or "").strip()
        if "groupType" in request.data:
            group.group_type = _normalize_group_type(request.data.get("groupType"))
        if "adminStatus" in request.data:
            group.is_archived = str(request.data.get("adminStatus")) == "archived"
        if "deadlineDateTime" in request.data:
            raw_dl = request.data.get("deadlineDateTime")
            group.deadline_datetime = parse_datetime(raw_dl) if isinstance(raw_dl, str) and raw_dl else None
        if "enrollmentPolicy" in request.data:
            raw_ep = str(request.data.get("enrollmentPolicy") or "").strip()
            if raw_ep in {"open", "approval_required", "invite_only", "closed"}:
                group.enrollment_policy = raw_ep
        if "maxTrainees" in request.data:
            raw_max = request.data.get("maxTrainees")
            if raw_max in (None, ""):
                group.max_trainees = None
            else:
                try:
                    parsed_max = int(raw_max)
                except (TypeError, ValueError):
                    return error_response(
                        "VALIDATION_ERROR",
                        "الحد الأقصى للمتدربين يجب أن يكون رقماً صحيحاً.",
                        status.HTTP_400_BAD_REQUEST,
                    )
                if parsed_max < 1:
                    return error_response(
                        "VALIDATION_ERROR",
                        "الحد الأقصى للمتدربين يجب أن يكون 1 على الأقل.",
                        status.HTTP_400_BAD_REQUEST,
                    )
                group.max_trainees = parsed_max
        if "postDeadlinePolicy" in request.data:
            raw_pdp = str(request.data.get("postDeadlinePolicy") or "").strip()
            if raw_pdp:
                if raw_pdp not in {"keep_no_cert", "hide", "lock_access"}:
                    return error_response(
                        "VALIDATION_ERROR",
                        "سياسة ما بعد انتهاء المهلة غير مدعومة.",
                        status.HTTP_400_BAD_REQUEST,
                    )
                group.post_deadline_policy = raw_pdp
        if "autoRenewalEnabled" in request.data or "renewalSchedule" in request.data or "intervalDays" in request.data:
            auto_renewal, interval = _extract_renewal_fields(request.data)
            if interval is not None and not (1 <= interval <= 730):
                return error_response(
                    "INVALID_INTERVAL_DAYS",
                    "فترة التجديد يجب أن تكون بين 1 و 730 يومًا.",
                    status.HTTP_400_BAD_REQUEST,
                )
            group.auto_renewal_enabled = auto_renewal
            group.interval_days = interval

        validated_resources: list[tuple[int | None, str, str, str]] | None = None
        if "resources" in request.data:
            from django.core.exceptions import ValidationError as DjangoValidationError
            from shared.validators import normalize_nfc_stripped, validate_https_url

            raw_resources = request.data.get("resources")
            if not isinstance(raw_resources, list):
                return error_response(
                    "VALIDATION_ERROR",
                    "حقل الموارد (resources) يجب أن يكون قائمة صالحة.",
                    status.HTTP_400_BAD_REQUEST,
                )
            provider_map = {
                "teams": "teams",
                "zoom": "zoom",
                "meet": "meet",
                "google_meet": "meet",
                "other": "other",
                "link": "other",
                "pdf": "other",
            }
            validated_resources = []
            for idx, item in enumerate(raw_resources):
                if not isinstance(item, dict):
                    return error_response(
                        "VALIDATION_ERROR",
                        f"عنصر المورد رقم {idx + 1} غير صالح.",
                        status.HTTP_400_BAD_REQUEST,
                    )
                res_title = normalize_nfc_stripped(str(item.get("title") or ""))
                res_url = str(item.get("meetingUrl") or item.get("url") or "").strip()
                raw_provider = str(item.get("provider") or item.get("type") or "other").strip().lower()
                res_provider = provider_map.get(raw_provider)
                if not res_title:
                    return error_response(
                        "VALIDATION_ERROR",
                        f"عنوان المورد رقم {idx + 1} مطلوب.",
                        status.HTTP_400_BAD_REQUEST,
                    )
                if res_provider is None:
                    return error_response(
                        "VALIDATION_ERROR",
                        f"نوع منصة اللقاء للمورد رقم {idx + 1} غير مدعوم.",
                        status.HTTP_400_BAD_REQUEST,
                    )
                try:
                    validate_https_url(res_url)
                except DjangoValidationError:
                    return error_response(
                        "INVALID_URL",
                        f"رابط المورد رقم {idx + 1} يجب أن يكون رابط HTTPS صالحاً.",
                        status.HTTP_400_BAD_REQUEST,
                    )
                raw_id = item.get("id")
                res_id = int(str(raw_id)) if raw_id is not None and str(raw_id).isdigit() else None
                validated_resources.append((res_id, res_provider, res_title[:255], res_url[:2048]))

        from django.db import transaction

        with transaction.atomic():
            if group.auto_renewal_enabled and group.deadline_datetime and group.interval_days:
                from datetime import timedelta

                group.next_scheduled_renewal_date = group.deadline_datetime + timedelta(days=int(group.interval_days))
            elif not group.auto_renewal_enabled or group.deadline_datetime is None:
                group.next_scheduled_renewal_date = None
            group.save()

            active_cycle = (
                GroupRenewalCycle.objects.filter(training_group=group, cycle_status="Active")
                .order_by("-cycle_number")
                .first()
                or GroupRenewalCycle.objects.filter(training_group=group).order_by("-cycle_number").first()
            )
            if active_cycle is not None:
                cycle_fields: list[str] = []
                if "startDateTime" in request.data:
                    raw_st = request.data.get("startDateTime")
                    parsed_st = parse_datetime(raw_st) if isinstance(raw_st, str) and raw_st else None
                    if parsed_st is not None:
                        if timezone.is_naive(parsed_st):
                            parsed_st = timezone.make_aware(parsed_st, timezone.get_current_timezone())
                        active_cycle.start_datetime = parsed_st
                        cycle_fields.append("start_datetime")
                if "deadlineDateTime" in request.data:
                    active_cycle.deadline_datetime = group.deadline_datetime
                    cycle_fields.append("deadline_datetime")
                if cycle_fields:
                    active_cycle.save(update_fields=cycle_fields)

            if "isEnrollmentOpen" in request.data:
                qr_obj = GroupQrCode.objects.filter(training_group=group).first()
                if qr_obj is not None:
                    qr_obj.is_enabled = bool(request.data.get("isEnrollmentOpen"))
                    qr_obj.updated_at = timezone.now()
                    qr_obj.save(update_fields=["is_enabled", "updated_at"])
                else:
                    import hashlib
                    import secrets

                    raw_token = secrets.token_urlsafe(24)
                    GroupQrCode.objects.create(
                        training_group=group,
                        token_hash=hashlib.sha256(raw_token.encode("utf-8")).digest(),
                        is_enabled=bool(request.data.get("isEnrollmentOpen")),
                        updated_at=timezone.now(),
                    )
            _sync_group_instructors(
                group,
                request.data.get("primaryInstructorId") if "primaryInstructorId" in request.data else None,
                request.data.get("assistantLecturerIds") if "assistantLecturerIds" in request.data else None,
                actor=request.user,
            )
            if validated_resources is not None:
                from apps.groups.models import GroupResource

                existing_by_id = {
                    r.id: r for r in GroupResource.objects.select_for_update().filter(training_group=group)
                }
                kept_ids: set[int] = set()
                for res_id, res_provider, res_title, res_url in validated_resources:
                    if res_id is not None and res_id in existing_by_id:
                        existing = existing_by_id[res_id]
                        existing.provider = res_provider
                        existing.title = res_title
                        existing.meeting_url = res_url
                        existing.save(update_fields=["provider", "title", "meeting_url"])
                        kept_ids.add(res_id)
                    else:
                        created = GroupResource.objects.create(
                            training_group=group,
                            provider=res_provider,
                            title=res_title,
                            meeting_url=res_url,
                        )
                        kept_ids.add(created.id)
                stale_ids = [rid for rid in existing_by_id if rid not in kept_ids]
                if stale_ids:
                    GroupResource.objects.filter(training_group=group, id__in=stale_ids).delete()
        return success_response(TrainingGroupSerializer(group).data)

    def delete(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        force_delete = str(request.query_params.get("force", "")).lower() in {"1", "true", "yes"}
        if force_delete:
            if request.user.role_id not in {"developer", "super_admin", "admin"}:
                return error_response(
                    "PERMISSION_DENIED",
                    "الحذف النهائي للمجموعات متاح لمدير النظام فقط.",
                    status.HTTP_403_FORBIDDEN,
                )
            from django.db import transaction
            from apps.groups.models import GroupQrCode, GroupResource
            from apps.learning.models import CourseAttempt, EnrollmentSourceGrant
            from apps.media.models import MediaContentReference

            with transaction.atomic():
                CourseAttempt.objects.filter(group_renewal_cycle__training_group=group).update(
                    group_renewal_cycle=None
                )
                MediaContentReference.objects.filter(group_renewal_cycle__training_group=group).delete()
                EnrollmentSourceGrant.objects.filter(training_group=group).delete()
                GroupCourseAssignment.objects.filter(group_renewal_cycle__training_group=group).delete()
                GroupRenewalCycle.objects.filter(training_group=group).delete()
                GroupResource.objects.filter(training_group=group).delete()
                GroupMembership.objects.filter(training_group=group).delete()
                GroupJoinRequest.objects.filter(training_group=group).delete()
                GroupAssistantAssignment.objects.filter(training_group=group).delete()
                GroupQrCode.objects.filter(training_group=group).delete()
                TrainingGroup.objects.filter(pk=group.pk).delete()
            return success_response(
                {"success": True, "message": "تم حذف المجموعة التدريبية نهائياً.", "archivedInstead": False}
            )

        has_refs = (
            GroupMembership.objects.filter(training_group=group).exists()
            or GroupRenewalCycle.objects.filter(training_group=group).exists()
        )
        if has_refs:
            group.is_archived = True
            group.save(update_fields=["is_archived"])
            return success_response({"success": True, "message": "تمت أرشفة المجموعة لوجود بيانات مرتبطة بها.", "archivedInstead": True})
        group.delete()
        return success_response({"success": True, "message": "تم حذف المجموعة بنجاح.", "archivedInstead": False})


class AdminGroupDeadlineRemoveView(APIView):
    """DELETE /api/admin/groups/<group_id>/deadline — INV-DOM10-10 Option A."""

    permission_classes = [IsAuthenticated]

    def delete(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
            updated = remove_group_deadline(actor=request.user, group=group)
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)
        return success_response({"group": TrainingGroupSerializer(updated).data})


class AdminGroupRenewView(APIView):
    """POST /api/admin/groups/<group_id>/renew — Manual renewal (API-REC-08A/B, INV-DOM10-11/12)."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
            new_cycle = renew_training_group(actor=request.user, group_id=group.id, is_automatic=False)
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        # Honor optional custom deadlineDateTime from StartRenewalCycleModal
        raw_deadline = request.data.get("deadlineDateTime")
        if raw_deadline:
            from django.utils.dateparse import parse_datetime

            parsed_dl = parse_datetime(str(raw_deadline))
            if parsed_dl is not None:
                if timezone.is_naive(parsed_dl):
                    parsed_dl = timezone.make_aware(parsed_dl, timezone.get_current_timezone())
                group.deadline_datetime = parsed_dl
                if group.auto_renewal_enabled:
                    group.next_scheduled_renewal_date = parsed_dl
                group.save(update_fields=["deadline_datetime", "next_scheduled_renewal_date"])
                new_cycle.deadline_datetime = parsed_dl
                new_cycle.save(update_fields=["deadline_datetime"])

        group.refresh_from_db()
        cycle_data = GroupRenewalCycleSerializer(new_cycle).data
        return success_response(
            {
                "cycle": cycle_data,
                "newCycle": cycle_data,
                "group": TrainingGroupSerializer(group).data,
            }
        )


class GroupAssistantListCreateView(APIView):
    """GET / POST /api/groups/<group_id>/assistants (API-REC-02a, API-REC-02b)."""

    def get_permissions(self):
        return [IsAuthenticated()]

    def get(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_view_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية استعراض هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        rows = GroupAssistantAssignment.objects.filter(training_group_id=group_id).order_by("id")
        return success_response({"assistants": GroupAssistantSerializer(rows, many=True).data})

    def post(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if request.user.role_id not in {"developer", "super_admin", "admin"}:
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية تعيين مساعدي المجموعات.", status.HTTP_403_FORBIDDEN)

        uid = _safe_int(request.data.get("userId"), 0)
        role_name = str(request.data.get("assignmentRole", "assistant_admin"))
        target_user = get_visible_user_or_none(request.user, uid) if uid > 0 else None
        if target_user is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            with transaction.atomic():
                row = GroupAssistantAssignment.objects.create(
                    training_group=group,
                    user=target_user,
                    assignment_role=role_name,
                )
        except IntegrityError:
            return error_response("CONFLICT", "المساعد معين بالفعل في هذه المجموعة.", status.HTTP_409_CONFLICT)
        return success_response({"assistant": GroupAssistantSerializer(row).data}, status_code=status.HTTP_201_CREATED)


class GroupAssistantDeleteView(APIView):
    """DELETE /api/groups/<group_id>/assistants/<lecturer_id> (API-REC-02c)."""

    permission_classes = [IsAuthenticated]

    def delete(self, request: Request, group_id: int, lecturer_id: int):
        if request.user.role_id not in {"developer", "super_admin", "admin"}:
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية إزالة مساعدي المجموعات.", status.HTTP_403_FORBIDDEN)
        deleted, _ = GroupAssistantAssignment.objects.filter(
            training_group_id=group_id, user_id=lecturer_id
        ).delete()
        if not deleted:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        return success_response({"removed": True, "userId": lecturer_id})


class GroupQrRegenerateView(APIView):
    """POST /api/admin/groups/<group_id>/qr/regenerate (TR-C3-01 Option B)."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.generate_qr")
            qr, raw_token = regenerate_group_qr(actor=request.user, group=group)
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)
        return success_response(
            {
                "qrId": qr.id,
                "token": raw_token,
                "newEnrollmentCode": raw_token,
                "isEnabled": qr.is_enabled,
            }
        )


class GroupQrJoinView(APIView):
    """POST /api/groups/join & /api/groups/join-by-qr — Trainee submits QR join request (BUG-008)."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request):
        raw_token = str(
            request.data.get("token")
            or request.data.get("enrollmentCode")
            or ""
        ).strip()
        if not raw_token:
            return error_response("VALIDATION_ERROR", "رمز الانضمام مطلوب.", status.HTTP_400_BAD_REQUEST)
        try:
            req = submit_qr_join_request(trainee=request.user, raw_token=raw_token)
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        from apps.communications.services.communications_service import notify_users

        admins = list(
            User.objects.filter(role_id__in=["developer", "super_admin", "admin", "assistant_admin"], status="Active")
        )
        instructors = [
            a.user
            for a in GroupAssistantAssignment.objects.filter(training_group=req.training_group).select_related("user")
            if a.user is not None and a.user.status == "Active"
        ]
        notify_users(
            users=[*admins, *instructors],
            title=f"طلب انضمام جديد للمجموعة: {req.training_group.name}",
            body=f"طلب المتدرب «{request.user.full_name}» الانضمام إلى المجموعة «{req.training_group.name}».",
            notif_type="enrollment_request",
            target_url=f"/admin/groups/{req.training_group_id}/monitoring?tab=requests",
            action_required=True,
            metadata={
                "groupId": str(req.training_group_id),
                "requestId": str(req.id),
                "actorId": str(request.user.id),
                "actorName": request.user.full_name,
                "actorRole": request.user.role_id,
            },
            exclude_user_id=request.user.id,
        )
        return success_response(
            {
                "joinRequest": GroupJoinRequestSerializer(req).data,
                "isPendingApproval": True,
                "message": "تم إرسال طلب الانضمام للمجموعة بنجاح وهو بانتظار موافقة المشرف.",
                "group": {
                    "id": str(req.training_group_id),
                    "name": req.training_group.name,
                },
                "enrolledCourseCount": 0,
            },
            status_code=status.HTTP_201_CREATED,
        )


class GroupJoinRequestDecideView(APIView):
    """POST /api/admin/groups/<group_id>/join-requests/<req_id>/decide."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int, req_id: int):
        join_req = GroupJoinRequest.objects.select_related("training_group").filter(
            pk=req_id, training_group_id=group_id
        ).first()
        if join_req is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, join_req.training_group, "groups.review_join_requests")
            raw_decision = str(request.data.get("decision", "")).strip().lower()
            normalized_decision = {
                "approve": "approve",
                "approved": "approve",
                "reject": "reject",
                "rejected": "reject",
            }.get(raw_decision, raw_decision)
            decided = decide_join_request(
                actor=request.user,
                join_request=join_req,
                decision=normalized_decision,
            )
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        # Resolve stale action_required enrollment_request notifications for this request
        from apps.communications.models import NotificationItem

        NotificationItem.objects.filter(
            notif_type="enrollment_request",
            action_required=True,
            target_url__contains=f"/admin/groups/{decided.training_group_id}/",
        ).update(action_required=False)

        if decided.user_id != request.user.id:
            from apps.communications.services.communications_service import send_notification

            is_approved = decided.request_status == "Approved"
            send_notification(
                user=decided.user,
                title=(
                    f"تم قبول طلب انضمامك إلى: {decided.training_group.name}"
                    if is_approved
                    else f"تم رفض طلب انضمامك إلى: {decided.training_group.name}"
                ),
                body=f"تمت مراجعة طلب انضمامك إلى المجموعة التدريبية «{decided.training_group.name}».",
                notif_type="enrollment_approved" if is_approved else "enrollment_rejected",
                target_url=f"/my-groups/{decided.training_group_id}" if is_approved else "/my-groups",
                action_required=False,
                metadata={
                    "groupId": str(decided.training_group_id),
                    "requestId": str(decided.id),
                    "actorId": str(request.user.id),
                    "actorName": request.user.full_name,
                    "actorRole": request.user.role_id,
                },
            )
        decided.training_group.refresh_from_db()
        return success_response(
            {
                "joinRequest": GroupJoinRequestSerializer(decided).data,
                "group": TrainingGroupSerializer(decided.training_group).data,
            }
        )


class GroupResourceCreateView(APIView):
    """POST /api/admin/groups/<group_id>/resources (INV-DOM16-03)."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "materials.manage_meetings")
            res = add_group_resource(
                actor=request.user,
                group=group,
                provider=str(request.data.get("provider", "")),
                title=str(request.data.get("title", "")),
                meeting_url=str(request.data.get("meetingUrl", "")),
            )
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)
        return success_response({"resource": GroupResourceSerializer(res).data}, status_code=status.HTTP_201_CREATED)


class MyGroupsView(APIView):
    """GET /api/groups/my — Active (non-archived) groups assigned to the authenticated user (BUG-019A)."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request):
        # Track 4: Strictly read-only GET (zero NotificationItem inserts on GET) + bulk counts.
        from django.db.models import Count
        from shared.db import chunked_unique_values

        memberships = list(
            GroupMembership.objects.filter(user=request.user, training_group__is_archived=False)
            .select_related("training_group")
            .order_by("training_group_id", "id")
        )
        now = timezone.now()
        group_ids = [m.training_group_id for m in memberships]
        member_counts: dict[int, int] = {}
        for gid_chunk in chunked_unique_values(group_ids):
            for row in (
                GroupMembership.objects.filter(training_group_id__in=gid_chunk)
                .values("training_group_id")
                .annotate(c=Count("id"))
            ):
                member_counts[row["training_group_id"]] = row["c"]

        items = []
        for m in memberships:
            g = m.training_group
            active_cycle = (
                GroupRenewalCycle.objects.filter(training_group=g, cycle_status="Active")
                .order_by("-cycle_number", "-id")
                .first()
                or GroupRenewalCycle.objects.filter(training_group=g).order_by("-cycle_number", "-id").first()
            )
            courses_list = []
            if active_cycle is not None:
                for idx, a in enumerate(
                    active_cycle.course_assignments.select_related("course").order_by("id")
                ):
                    courses_list.append(
                        {
                            "courseId": str(a.course_id),
                            "courseTitle": a.course.title,
                            "courseRole": (
                                "reminder"
                                if (getattr(a, "course_role", "core") == "reminder" or a.course.course_type == "reminder")
                                else "core"
                            ),
                            "order": idx,
                        }
                    )

            deadline = active_cycle.deadline_datetime if active_cycle and active_cycle.deadline_datetime else g.deadline_datetime
            is_overdue = bool(g.is_archived or (deadline and deadline < now))
            days_remaining = None
            hours_remaining = None
            days_passed = None
            if deadline:
                delta_sec = int((deadline - now).total_seconds())
                if delta_sec >= 0:
                    days_remaining = delta_sec // 86400
                    hours_remaining = (delta_sec % 86400) // 3600
                else:
                    days_passed = abs(delta_sec) // 86400

            if is_overdue:
                situation = (
                    "expired_reminder_with_next"
                    if g.group_type == "reminder" and g.next_scheduled_renewal_date
                    else ("expired_reminder_without_next" if g.group_type == "reminder" else "expired_regular")
                )
                op_status = "expired"
            else:
                situation = "active_reminder" if g.group_type == "reminder" else "active_regular"
                op_status = "active"

            items.append(
                {
                    "id": str(g.id),
                    "name": g.name,
                    "description": g.description or "",
                    "groupType": g.group_type,
                    "operationalStatus": op_status,
                    "traineeCount": member_counts.get(g.id, 0),
                    "startDateTime": active_cycle.start_datetime if active_cycle else None,
                    "deadlineDateTime": deadline,
                    "postDeadlinePolicy": getattr(g, "post_deadline_policy", None) or "keep_no_cert",
                    "renewalSchedule": {
                        "autoRenewalEnabled": g.auto_renewal_enabled,
                        "intervalDays": g.interval_days,
                        "nextScheduledRenewalDate": g.next_scheduled_renewal_date,
                    },
                    "currentCycle": (
                        {
                            "id": str(active_cycle.id),
                            "cycleNumber": active_cycle.cycle_number,
                            "title": active_cycle.cycle_code,
                            "status": "archived" if g.is_archived else "active",
                            "startDateTime": active_cycle.start_datetime,
                            "deadlineDateTime": active_cycle.deadline_datetime,
                            "postDeadlinePolicy": getattr(g, "post_deadline_policy", None) or "keep_no_cert",
                        }
                        if active_cycle is not None
                        else None
                    ),
                    "courses": courses_list,
                    "timeInfo": {
                        "situation": situation,
                        "primaryTargetDate": deadline,
                        "secondaryDate": g.next_scheduled_renewal_date,
                        "daysRemaining": days_remaining,
                        "hoursRemaining": hours_remaining,
                        "daysPassed": days_passed,
                        "isOverdue": is_overdue,
                    },
                    "navigationUrl": f"/my-groups/{g.id}",
                    "isArchived": g.is_archived,
                    "joinedAt": m.joined_at,
                }
            )
        return success_response(items)


class AdminGroupsCheckDueRenewalsView(APIView):
    """POST /api/admin/groups/check-all-due-renewals — Run due reminder group renewals."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request):
        if request.user.role_id not in {"developer", "super_admin", "admin"}:
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية فحص تجديد المجموعات.", status.HTTP_403_FORBIDDEN)
        from infrastructure.scheduling.job_runner import process_due_group_renewals_task

        result = process_due_group_renewals_task()
        return success_response(result)


class AdminCandidateLecturersView(APIView):
    """GET /api/admin/lecturers — Eligible staff only (admin, super_admin, assistant_admin, lecturer; never trainee)."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request):
        if request.user.role_id not in {"developer", "super_admin", "admin", "assistant_admin"}:
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية عرض قائمة المحاضرين.", status.HTTP_403_FORBIDDEN)
        allowed_roles = ["super_admin", "admin", "assistant_admin", "lecturer"]
        if request.user.role_id == "developer":
            allowed_roles.append("developer")
        users = list(User.objects.filter(status="Active", role_id__in=allowed_roles).order_by("id"))
        user_ids = [u.id for u in users]

        from apps.organization.models import UserJobTitle, UserOrganizationalDepartment

        dept_map: dict[int, str] = {}
        for link in (
            UserOrganizationalDepartment.objects.filter(user_id__in=user_ids)
            .select_related("department")
            .order_by("id")
        ):
            if link.user_id not in dept_map and link.department is not None:
                dept_map[link.user_id] = link.department.name_ar
        job_map: dict[int, str] = {}
        for jlink in (
            UserJobTitle.objects.filter(user_id__in=user_ids)
            .select_related("job_title", "department")
            .order_by("id")
        ):
            if jlink.user_id not in job_map and jlink.job_title is not None:
                job_map[jlink.user_id] = jlink.job_title.name_ar
            if jlink.user_id not in dept_map and jlink.department is not None:
                dept_map[jlink.user_id] = jlink.department.name_ar

        role_labels_ar = {
            "developer": "مطور النظام",
            "super_admin": "مسؤول أعلى",
            "admin": "مدير النظام",
            "assistant_admin": "مساعد مدير",
            "lecturer": "محاضر معتمد",
        }
        items = [
            {
                "id": str(u.id),
                "name": u.full_name,
                "username": u.phone_e164,
                "email": u.email or "",
                "role": u.role_id,
                "phone": u.phone_e164,
                "department": dept_map.get(u.id, ""),
                "jobTitle": job_map.get(u.id, "") or role_labels_ar.get(u.role_id, u.role_id),
                "status": "active",
            }
            for u in users
        ]
        return success_response(items)


class AdminCandidateTraineesView(APIView):
    """GET /api/admin/trainees — Active trainees list for group enrollment."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request):
        if request.user.role_id not in {"developer", "super_admin", "admin", "assistant_admin"}:
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية عرض قائمة المتدربين.", status.HTTP_403_FORBIDDEN)
        users = list(User.objects.filter(status="Active", role_id="trainee").order_by("id"))
        user_ids = [u.id for u in users]

        from apps.organization.models import UserJobTitle, UserOrganizationalDepartment

        dept_map: dict[int, str] = {}
        sector_map: dict[int, str] = {}
        for link in (
            UserOrganizationalDepartment.objects.filter(user_id__in=user_ids)
            .select_related("department", "department__sector")
            .order_by("id")
        ):
            if link.user_id not in dept_map and link.department is not None:
                dept_map[link.user_id] = link.department.name_ar
                if link.department.sector is not None:
                    sector_map[link.user_id] = link.department.sector.name_ar
        job_map: dict[int, str] = {}
        for jlink in (
            UserJobTitle.objects.filter(user_id__in=user_ids)
            .select_related("job_title", "department", "department__sector")
            .order_by("id")
        ):
            if jlink.user_id not in job_map and jlink.job_title is not None:
                job_map[jlink.user_id] = jlink.job_title.name_ar
            if jlink.user_id not in dept_map and jlink.department is not None:
                dept_map[jlink.user_id] = jlink.department.name_ar
                if jlink.department.sector is not None:
                    sector_map[jlink.user_id] = jlink.department.sector.name_ar

        items = [
            {
                "id": str(u.id),
                "name": u.full_name,
                "username": u.phone_e164,
                "email": u.email or "",
                "role": "user",
                "phone": u.phone_e164,
                "registrationType": getattr(u, "registration_type", "internal_employee") or "internal_employee",
                "isTemporary": (
                    bool(getattr(u, "is_temporary", False))
                    and getattr(u, "registration_type", "internal_employee") != "external_training"
                ),
                "sector": (
                    "متدرب خارجي"
                    if getattr(u, "registration_type", "internal_employee") == "external_training"
                    else sector_map.get(u.id, "")
                ),
                "department": (
                    ""
                    if getattr(u, "registration_type", "internal_employee") == "external_training"
                    else dept_map.get(u.id, "")
                ),
                "jobTitle": (
                    "متدرب خارجي"
                    if getattr(u, "registration_type", "internal_employee") == "external_training"
                    else (job_map.get(u.id, "") or "متدرب")
                ),
                "status": "active",
            }
            for u in users
        ]
        return success_response(items)


class GroupDetailView(APIView):
    """GET /api/groups/<group_id> — Trainee/authorized group detail."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_view_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية استعراض هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        return success_response(TrainingGroupSerializer(group).data)


class AdminGroupCyclesView(APIView):
    """GET /api/admin/groups/<group_id>/cycles — List renewal cycles for a group."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_view_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية استعراض هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        cycles = GroupRenewalCycle.objects.filter(training_group=group).order_by("-cycle_number")
        return success_response(GroupRenewalCycleSerializer(cycles, many=True).data)


class AdminGroupCoursesView(APIView):
    """POST /api/admin/groups/<group_id>/courses — Assign courses to active/target cycle."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        cycle_id = _safe_int(request.data.get("cycleId"), 0)
        if cycle_id > 0:
            cycle = GroupRenewalCycle.objects.filter(pk=cycle_id, training_group=group).first()
        else:
            cycle = (
                GroupRenewalCycle.objects.filter(training_group=group, cycle_status="Active").order_by("-cycle_number").first()
                or GroupRenewalCycle.objects.filter(training_group=group).order_by("-cycle_number").first()
            )
        if cycle is None:
            return error_response("RESOURCE_NOT_FOUND", "لا توجد دورة تجديد نشطة لهذه المجموعة.", status.HTTP_404_NOT_FOUND)

        raw_ids: list[int] = []
        role_by_cid: dict[int, str] = {}
        for key, default_role in (("coreCourseIds", "core"), ("reminderCourseIds", "reminder"), ("courseIds", "core")):
            vals = request.data.get(key)
            if isinstance(vals, list):
                for v in vals:
                    if str(v).strip().isdigit():
                        cid_int = int(v)
                        raw_ids.append(cid_int)
                        if key == "reminderCourseIds":
                            role_by_cid[cid_int] = "reminder"
                        else:
                            role_by_cid.setdefault(cid_int, default_role)
        overrides_by_cid: dict[int, dict[str, object]] = {}
        if isinstance(request.data.get("courses"), list):
            for item in request.data["courses"]:
                cid = item.get("courseId") if isinstance(item, dict) else item
                if str(cid).strip().isdigit():
                    cid_int = int(cid)
                    raw_ids.append(cid_int)
                    if isinstance(item, dict) and str(item.get("courseRole", "")).strip().lower() == "reminder":
                        role_by_cid[cid_int] = "reminder"
                    else:
                        role_by_cid.setdefault(cid_int, "core")
                    if isinstance(item, dict):
                        raw_cs = item.get("customStartDateTime")
                        raw_cd = item.get("customDeadlineDateTime")
                        raw_cp = item.get("customPostDeadlinePolicy")
                        clean_cp = str(raw_cp).strip() if isinstance(raw_cp, str) and raw_cp.strip() else None
                        if clean_cp is not None and clean_cp not in {"keep_no_cert", "hide", "lock_access"}:
                            clean_cp = None
                        overrides_by_cid[cid_int] = {
                            "custom_start_datetime": parse_datetime(raw_cs) if isinstance(raw_cs, str) and raw_cs else None,
                            "custom_deadline_datetime": parse_datetime(raw_cd) if isinstance(raw_cd, str) and raw_cd else None,
                            "custom_post_deadline_policy": clean_cp,
                        }

        unique_ids = list(dict.fromkeys(raw_ids))
        from apps.courses.models import CourseDraft, PublishedCourseVersion
        from apps.learning.services.learning_service import LearningDomainError, enroll_user_in_course

        def _course_supports_reminder(c: Course) -> bool:
            if c.course_type == "reminder":
                return True
            draft = CourseDraft.objects.filter(course=c).first()
            raw_cfg = draft.refresher_config_json if draft is not None else None
            if raw_cfg is None:
                pub = PublishedCourseVersion.objects.filter(course=c).order_by("-version_number").first()
                raw_cfg = pub.refresher_config_json if pub is not None else None
            if isinstance(raw_cfg, dict) and bool(raw_cfg.get("enabled")):
                return True
            return Course.objects.filter(course_type="reminder", main_course_id=c.id).exists()

        members = list(GroupMembership.objects.filter(training_group=group).select_related("user"))
        has_any_reminder = False
        with transaction.atomic():
            GroupCourseAssignment.objects.filter(group_renewal_cycle=cycle).delete()
            for cid in unique_ids:
                course = Course.objects.filter(pk=cid).first()
                if course is not None:
                    req_role = role_by_cid.get(cid, "core")
                    if course.course_type == "reminder":
                        eff_role = "reminder"
                    elif req_role == "reminder" and _course_supports_reminder(course):
                        eff_role = "reminder"
                    else:
                        eff_role = "core"
                    if eff_role == "reminder":
                        has_any_reminder = True
                    ov = overrides_by_cid.get(cid, {})
                    GroupCourseAssignment.objects.update_or_create(
                        group_renewal_cycle=cycle,
                        course=course,
                        defaults={
                            "course_role": eff_role,
                            "custom_start_datetime": ov.get("custom_start_datetime"),
                            "custom_deadline_datetime": ov.get("custom_deadline_datetime"),
                            "custom_post_deadline_policy": ov.get("custom_post_deadline_policy"),
                        },
                    )
                    for m in members:
                        try:
                            enroll_user_in_course(
                                actor=request.user,
                                user=m.user,
                                course=course,
                                source_type="group",
                                training_group=group,
                                group_renewal_cycle=cycle,
                                allow_privileged_source=True,
                            )
                        except LearningDomainError:
                            pass
            if has_any_reminder and group.group_type != "reminder":
                group.group_type = "reminder"
                group.save(update_fields=["group_type"])

        return success_response(GroupRenewalCycleSerializer(cycle).data)


class AdminGroupMembersView(APIView):
    """GET / POST /api/admin/groups/<group_id>/members."""

    permission_classes = [IsAuthenticated]

    def _serialize_members(self, group: TrainingGroup) -> list[dict]:
        rows = GroupMembership.objects.filter(training_group=group).select_related("user").order_by("id")
        return [
            {
                "id": str(r.id),
                "userId": str(r.user_id),
                "name": r.user.full_name,
                "phone": r.user.phone_e164,
                "role": "user",
                "joinedAt": r.joined_at,
                "enrollmentSource": "direct",
            }
            for r in rows
        ]

    def get(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_view_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية استعراض هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        return success_response(self._serialize_members(group))

    def post(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.manage_members")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        trainee_ids = request.data.get("traineeIds")
        if not isinstance(trainee_ids, list):
            return error_response("VALIDATION_ERROR", "قائمة المتدربين مطلوبة.", status.HTTP_400_BAD_REQUEST)

        from django.db import IntegrityError

        added = 0
        already = 0
        now = timezone.now()
        with transaction.atomic():
            # Track 4: Lock parent TrainingGroup (WITH (ROWLOCK, UPDLOCK)) to serialize with renewals & QR approvals
            group = TrainingGroup.objects.select_for_update().get(pk=group.pk)
            active_cycle = (
                GroupRenewalCycle.objects.filter(training_group=group, cycle_status="Active")
                .order_by("-cycle_number", "-id")
                .first()
                or GroupRenewalCycle.objects.filter(training_group=group).order_by("-cycle_number", "-id").first()
            )
            cycle_courses = (
                list(active_cycle.course_assignments.select_related("course"))
                if active_cycle is not None
                else []
            )
            from apps.communications.models import NotificationItem
            from apps.learning.services.learning_service import LearningDomainError, enroll_user_in_course

            for raw_uid in trainee_ids:
                if not str(raw_uid).strip().isdigit():
                    continue
                target = get_visible_user_or_none(request.user, int(raw_uid))
                if target is None:
                    continue
                created = False
                try:
                    with transaction.atomic():
                        _, created = GroupMembership.objects.get_or_create(
                            training_group=group,
                            user=target,
                            defaults={"joined_at": now},
                        )
                except IntegrityError:
                    created = False
                if created:
                    added += 1
                else:
                    already += 1

                expected_body = f"تمت إضافتك إلى المجموعة التدريبية: {group.name}"
                if created or not NotificationItem.objects.filter(user=target, body=expected_body).exists():
                    NotificationItem.objects.create(
                        user=target,
                        title="تمت إضافتك إلى مجموعة تدريبية",
                        body=expected_body,
                        notif_type="enrollment_approved",
                        target_url=f"/my-groups/{group.id}",
                        is_read=False,
                        created_at=now,
                    )
                if active_cycle is not None:
                    for ca in cycle_courses:
                        try:
                            enroll_user_in_course(
                                actor=request.user,
                                user=target,
                                course=ca.course,
                                source_type="group",
                                training_group=group,
                                group_renewal_cycle=active_cycle,
                                allow_privileged_source=True,
                            )
                        except LearningDomainError:
                            pass

        return success_response(
            {
                "addedCount": added,
                "alreadyMemberCount": already,
                "members": self._serialize_members(group),
            },
            status_code=status.HTTP_201_CREATED,
        )


class AdminGroupMemberDeleteView(APIView):
    """DELETE /api/admin/groups/<group_id>/members/<user_id> — D-07 member removal & grant reconciliation (BUG-014)."""

    permission_classes = [IsAuthenticated]

    def delete(self, request: Request, group_id: int, user_id: int):
        from django.db import transaction

        from apps.learning.models import EnrollmentSourceGrant
        from apps.learning.services.learning_service import LearningDomainError, revoke_group_enrollment_grant

        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.manage_members")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        target_user = User.objects.filter(pk=user_id).first()
        if target_user is None:
            return error_response("RESOURCE_NOT_FOUND", "العضو غير موجود في هذه المجموعة.", status.HTTP_404_NOT_FOUND)

        raw_remove_ids = request.data.get("removeCourseIds") if isinstance(request.data, dict) else None
        has_explicit_remove_list = isinstance(raw_remove_ids, list)
        remove_course_set = {str(cid) for cid in raw_remove_ids} if has_explicit_remove_list else set()
        default_convert = bool(request.data.get("convertToSelfContinued", False)) if isinstance(request.data, dict) else False

        revoked_courses: list[str] = []
        converted_courses: list[str] = []

        with transaction.atomic():
            deleted, _ = GroupMembership.objects.filter(training_group=group, user=target_user).delete()
            if not deleted:
                return error_response("RESOURCE_NOT_FOUND", "العضو غير موجود في هذه المجموعة.", status.HTTP_404_NOT_FOUND)

            group_grants = list(
                EnrollmentSourceGrant.objects.select_related("enrollment__course")
                .filter(enrollment__user=target_user, source_type="group", training_group=group)
            )
            processed_course_ids: set[int] = set()
            for grant in group_grants:
                course = grant.enrollment.course
                if course.id in processed_course_ids:
                    continue
                processed_course_ids.add(course.id)
                if has_explicit_remove_list:
                    convert_to_self = str(course.id) not in remove_course_set
                else:
                    convert_to_self = default_convert
                try:
                    revoke_group_enrollment_grant(
                        actor=request.user,
                        user=target_user,
                        course=course,
                        training_group=group,
                        convert_to_self_continued=convert_to_self,
                    )
                    if convert_to_self:
                        converted_courses.append(str(course.id))
                    else:
                        revoked_courses.append(str(course.id))
                except LearningDomainError:
                    pass

        return success_response(
            {
                "success": True,
                "revokedCourseIds": revoked_courses,
                "convertedCourseIds": converted_courses,
                "message": "تمت إزالة العضو من المجموعة وتحديث صلاحيات مقرراته بنجاح.",
            }
        )


class AdminGroupJoinRequestsView(APIView):
    """GET /api/admin/groups/<group_id>/join-requests."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_manage_or_monitor_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية إدارة أو متابعة هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        qs = GroupJoinRequest.objects.filter(training_group=group).select_related("user").order_by("-id")
        raw_status = request.query_params.get("status")
        if raw_status:
            mapped = {"pending": "Pending", "approved": "Approved", "rejected": "Rejected"}.get(raw_status.lower())
            if mapped:
                qs = qs.filter(request_status=mapped)
        items = [
            {
                **GroupJoinRequestSerializer(r).data,
                "userName": r.user.full_name,
                "userEmail": r.user.email or r.user.phone_e164,
                "userPhone": r.user.phone_e164,
                "reviewedAt": r.decided_at.isoformat() if r.decided_at else None,
                "status": r.request_status.lower(),
            }
            for r in qs
        ]
        return success_response(items)


def _materials_manifest_path(group_id: int):
    from pathlib import Path
    from django.conf import settings

    safe_gid = int(group_id)
    if safe_gid <= 0:
        raise ValueError("Invalid group_id for materials manifest")
    base = (Path(settings.MEDIA_ROOT).resolve() / "group_materials").resolve()
    base.mkdir(parents=True, exist_ok=True)
    target = (base / f"group_{safe_gid}.json").resolve()
    if not target.is_relative_to(base):
        raise ValueError("Path traversal blocked in materials manifest")
    return str(target)


def _resolve_material_file_type(mime_type: str, file_name: str) -> str:
    m = (mime_type or "").lower()
    fn = (file_name or "").lower()
    if "pdf" in m or fn.endswith(".pdf"):
        return "pdf"
    if m.startswith("image/") or fn.endswith((".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg")):
        return "image"
    if m.startswith("video/") or fn.endswith((".mp4", ".webm", ".mov", ".avi")):
        return "video"
    if m.startswith("audio/") or fn.endswith((".mp3", ".wav", ".ogg", ".m4a")):
        return "audio"
    if "word" in m or fn.endswith((".doc", ".docx")):
        return "word"
    if "excel" in m or "spreadsheet" in m or fn.endswith((".xls", ".xlsx", ".csv")):
        return "excel"
    if "powerpoint" in m or "presentation" in m or fn.endswith((".ppt", ".pptx")):
        return "powerpoint"
    if "zip" in m or "rar" in m or "compressed" in m or fn.endswith((".zip", ".rar", ".7z")):
        return "archive"
    return "other"


def _repair_material_file_record(f: dict, *, group_id: int | None = None) -> bool:
    from apps.media.models import MediaAsset

    changed = False
    orig_name = str(f.get("originalFileName") or f.get("fileName") or f.get("title") or "file")
    mime = str(f.get("mimeType") or "application/octet-stream")
    if not f.get("fileType"):
        f["fileType"] = _resolve_material_file_type(mime, orig_name)
        changed = True
    media_id = f.get("mediaId") or f.get("mediaAssetId")
    size_val = _safe_int(f.get("fileSizeBytes") or f.get("sizeBytes"), 0)
    if (size_val <= 0 or not f.get("url")) and media_id and str(media_id).isdigit():
        qs = MediaAsset.objects.filter(pk=int(media_id))
        if group_id is not None:
            qs = qs.filter(storage_key__startswith=f"groups/group_{int(group_id)}/")
        asset = qs.first()
        if asset is not None:
            size_val = asset.size_bytes
            f["fileSizeBytes"] = size_val
            f["sizeBytes"] = size_val
            f["url"] = f"/api/media/assets/{asset.id}/stream"
            changed = True
    return changed


def _load_materials_manifest(group_id: int) -> dict:
    import json
    import os

    path = _materials_manifest_path(group_id)
    if not os.path.exists(path):
        return {"folders": [], "rootFiles": []}
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict):
            data.setdefault("folders", [])
            data.setdefault("rootFiles", [])
            dirty = False
            for f in data["rootFiles"]:
                if isinstance(f, dict) and _repair_material_file_record(f, group_id=group_id):
                    dirty = True
            for fld in data["folders"]:
                is_vis = bool(
                    fld.get("isVisibleToTrainees")
                    if "isVisibleToTrainees" in fld
                    else fld.get("isVisible", True)
                )
                fld["isVisible"] = is_vis
                fld["isVisibleToTrainees"] = is_vis
                fld["filesCount"] = len(fld.get("files", []))
                for f in fld.get("files", []):
                    if isinstance(f, dict) and _repair_material_file_record(f, group_id=group_id):
                        dirty = True
            if dirty:
                _save_materials_manifest(group_id, data)
            return data
    except Exception:
        pass
    return {"folders": [], "rootFiles": []}


def _save_materials_manifest(group_id: int, data: dict) -> None:
    import json

    path = _materials_manifest_path(group_id)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)


def _filter_visible_materials_manifest(manifest: dict) -> dict:
    """Server-side confidentiality filter stripping hidden folders/files (`isVisible=False`) for trainees (BUG-015)."""
    visible_folders = []
    for folder in manifest.get("folders", []):
        if not isinstance(folder, dict) or folder.get("isVisible", True) is False:
            continue
        visible_files = [
            f
            for f in folder.get("files", [])
            if isinstance(f, dict) and f.get("isVisible", True) is not False
        ]
        visible_folders.append({**folder, "files": visible_files})

    visible_root_files = [
        f
        for f in manifest.get("rootFiles", [])
        if isinstance(f, dict) and f.get("isVisible", True) is not False
    ]
    return {"folders": visible_folders, "rootFiles": visible_root_files}


class AdminGroupMaterialsView(APIView):
    """GET /api/admin/groups/<group_id>/materials — Enforces server-side visibility filtering (BUG-015)."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_view_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية استعراض هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        manifest = _load_materials_manifest(group_id)
        if not _can_manage_or_monitor_group(request.user, group):
            manifest = _filter_visible_materials_manifest(manifest)
        return success_response(manifest)


class AdminGroupMaterialFoldersView(APIView):
    """POST /api/admin/groups/<group_id>/materials/folders."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int):
        import uuid

        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        name = str(request.data.get("name", "")).strip()
        if not name:
            return error_response("VALIDATION_ERROR", "اسم المجلد مطلوب.", status.HTTP_400_BAD_REQUEST)

        manifest = _load_materials_manifest(group_id)
        raw_vis = (
            request.data.get("isVisibleToTrainees")
            if "isVisibleToTrainees" in request.data
            else request.data.get("isVisible", True)
        )
        is_vis = bool(raw_vis)
        folder = {
            "id": f"FLD-{uuid.uuid4().hex[:8]}",
            "groupId": str(group_id),
            "parentId": request.data.get("parentId") or None,
            "name": name,
            "order": _safe_int(request.data.get("order"), len(manifest["folders"]) + 1),
            "isVisible": is_vis,
            "isVisibleToTrainees": is_vis,
            "filesCount": 0,
            "createdAt": timezone.now().isoformat(),
            "files": [],
        }
        manifest["folders"].append(folder)
        _save_materials_manifest(group_id, manifest)
        return success_response(folder, status_code=status.HTTP_201_CREATED)


class AdminGroupMaterialFolderDetailView(APIView):
    """PUT / DELETE /api/admin/groups/<group_id>/materials/folders/<folder_id>."""

    permission_classes = [IsAuthenticated]

    def put(self, request: Request, group_id: int, folder_id: str):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        manifest = _load_materials_manifest(group_id)
        for fld in manifest["folders"]:
            if fld["id"] == folder_id:
                if "name" in request.data and str(request.data["name"]).strip():
                    fld["name"] = str(request.data["name"]).strip()
                if "isVisible" in request.data or "isVisibleToTrainees" in request.data:
                    raw_vis = (
                        request.data.get("isVisibleToTrainees")
                        if "isVisibleToTrainees" in request.data
                        else request.data.get("isVisible")
                    )
                    fld["isVisible"] = bool(raw_vis)
                    fld["isVisibleToTrainees"] = bool(raw_vis)
                if "order" in request.data:
                    fld["order"] = _safe_int(request.data["order"], fld.get("order", 1))
                fld["filesCount"] = len(fld.get("files") or [])
                _save_materials_manifest(group_id, manifest)
                return success_response(fld)
        return error_response("RESOURCE_NOT_FOUND", "المجلد غير موجود.", status.HTTP_404_NOT_FOUND)

    def delete(self, request: Request, group_id: int, folder_id: str):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        manifest = _load_materials_manifest(group_id)
        deleted_files = 0
        removed_media_ids: list[object] = []
        kept = []
        found = False
        for fld in manifest["folders"]:
            if fld["id"] == folder_id:
                found = True
                fld_files = fld.get("files", [])
                deleted_files = len(fld_files)
                for f in fld_files:
                    removed_media_ids.append(f.get("mediaAssetId") or f.get("mediaId"))
            else:
                kept.append(fld)
        if not found:
            return error_response("RESOURCE_NOT_FOUND", "المجلد غير موجود.", status.HTTP_404_NOT_FOUND)
        manifest["folders"] = kept
        _save_materials_manifest(group_id, manifest)
        _purge_group_material_assets(removed_media_ids)
        return success_response({"success": True, "deletedFilesCount": deleted_files})


class AdminGroupMaterialFilesView(APIView):
    """POST /api/admin/groups/<group_id>/materials/files."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int):
        import uuid

        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        folder_id = request.data.get("folderId")
        media_id = request.data.get("mediaAssetId") or request.data.get("mediaId")
        url = request.data.get("url")
        raw_size = (
            request.data.get("fileSizeBytes")
            if request.data.get("fileSizeBytes") is not None
            else request.data.get("sizeBytes")
        )
        size_bytes = _safe_int(raw_size, 0)
        orig_name = str(
            request.data.get("originalFileName")
            or request.data.get("fileName")
            or request.data.get("title")
            or "file"
        )
        mime_type = str(request.data.get("mimeType") or "application/octet-stream")

        if media_id and str(media_id).isdigit():
            from apps.media.models import MediaAsset
            from apps.media.services.media_service import is_actor_authorized_for_media_asset

            asset = MediaAsset.objects.filter(pk=int(media_id)).first()
            if asset is None:
                return error_response(
                    "RESOURCE_NOT_FOUND",
                    "ملف الوسائط المطلوب غير موجود.",
                    status.HTTP_404_NOT_FOUND,
                )
            if not is_actor_authorized_for_media_asset(request.user, asset, training_group_id=group_id):
                return error_response(
                    "PERMISSION_DENIED",
                    "غير مصرح لك بإرفاق ملف وسائط لا تملكه أو لا يتبع هذه المجموعة.",
                    status.HTTP_403_FORBIDDEN,
                )
            url = f"/api/media/assets/{asset.id}/stream"
            if size_bytes <= 0:
                size_bytes = asset.size_bytes
            if not mime_type or mime_type == "application/octet-stream":
                mime_type = asset.mime_type
        elif url:
            raw_url = str(url).strip()
            if not raw_url.startswith("/api/media/"):
                from shared.validators import validate_https_url

                try:
                    validate_https_url(raw_url)
                    url = raw_url
                except Exception:
                    url = ""
            else:
                url = raw_url

        file_rec = {
            "id": f"MAT-{uuid.uuid4().hex[:8]}",
            "groupId": str(group_id),
            "folderId": folder_id,
            "title": str(request.data.get("title") or orig_name or "ملف"),
            "originalFileName": orig_name,
            "fileName": orig_name,
            "mimeType": mime_type,
            "fileType": _resolve_material_file_type(mime_type, orig_name),
            "fileSizeBytes": size_bytes,
            "sizeBytes": size_bytes,
            "url": url or "",
            "mediaId": str(media_id) if media_id else None,
            "mediaAssetId": str(media_id) if media_id else None,
            "uploadedBy": str(request.user.id),
            "uploadedByName": request.user.full_name,
            "downloadCount": 0,
            "order": 1,
            "isVisible": bool(request.data.get("isVisible", True)),
            "uploadedAt": timezone.now().isoformat(),
        }

        manifest = _load_materials_manifest(group_id)
        if folder_id:
            placed = False
            for fld in manifest["folders"]:
                if fld["id"] == folder_id:
                    fld.setdefault("files", []).append(file_rec)
                    placed = True
                    break
            if not placed:
                return error_response("RESOURCE_NOT_FOUND", "المجلد المستهدف غير موجود.", status.HTTP_404_NOT_FOUND)
        else:
            manifest["rootFiles"].append(file_rec)

        _save_materials_manifest(group_id, manifest)
        return success_response(file_rec, status_code=status.HTTP_201_CREATED)


class AdminGroupMaterialFileDetailView(APIView):
    """PUT / DELETE /api/admin/groups/<group_id>/materials/files/<file_id>."""

    permission_classes = [IsAuthenticated]

    def put(self, request: Request, group_id: int, file_id: str):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        manifest = _load_materials_manifest(group_id)
        collections = [manifest["rootFiles"]] + [fld.setdefault("files", []) for fld in manifest["folders"]]
        for col in collections:
            for f in col:
                if f["id"] == file_id:
                    if "mediaId" in request.data or "mediaAssetId" in request.data:
                        raw_mid = str(request.data.get("mediaAssetId") or request.data.get("mediaId") or "").strip()
                        if raw_mid:
                            if not raw_mid.isdigit():
                                return error_response("VALIDATION_ERROR", "معرف ملف الوسائط غير صالح.", status.HTTP_400_BAD_REQUEST)
                            from apps.media.models import MediaAsset
                            from apps.media.services.media_service import is_actor_authorized_for_media_asset

                            asset = MediaAsset.objects.filter(pk=int(raw_mid)).first()
                            if asset is None:
                                return error_response("RESOURCE_NOT_FOUND", "ملف الوسائط غير موجود.", status.HTTP_404_NOT_FOUND)
                            if not is_actor_authorized_for_media_asset(request.user, asset):
                                return error_response("PERMISSION_DENIED", "ليس لديك صلاحية ربط ملف الوسائط هذا.", status.HTTP_403_FORBIDDEN)
                            f["mediaId"] = str(asset.id)
                            f["mediaAssetId"] = str(asset.id)
                            f["url"] = f"/api/media/assets/{asset.id}/stream"
                    for k in ("title", "isVisible", "originalFileName", "mimeType", "fileSizeBytes"):
                        if k in request.data:
                            f[k] = request.data[k]
                    if "mediaId" not in request.data and "mediaAssetId" not in request.data and "url" in request.data:
                        raw_url = str(request.data.get("url") or "").strip()
                        if raw_url.startswith("/api/media/"):
                            f["url"] = raw_url
                    _save_materials_manifest(group_id, manifest)
                    return success_response(f)
        return error_response("RESOURCE_NOT_FOUND", "الملف غير موجود.", status.HTTP_404_NOT_FOUND)

    def patch(self, request: Request, group_id: int, file_id: str):
        return self.put(request, group_id, file_id)

    def delete(self, request: Request, group_id: int, file_id: str):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        manifest = _load_materials_manifest(group_id)
        removed_media_ids: list[object] = []
        new_root = []
        removed = False
        for f in manifest["rootFiles"]:
            if f["id"] == file_id:
                removed = True
                removed_media_ids.append(f.get("mediaAssetId") or f.get("mediaId"))
            else:
                new_root.append(f)
        manifest["rootFiles"] = new_root
        for fld in manifest["folders"]:
            files = fld.get("files", [])
            new_files = []
            for f in files:
                if f["id"] == file_id:
                    removed = True
                    removed_media_ids.append(f.get("mediaAssetId") or f.get("mediaId"))
                else:
                    new_files.append(f)
            fld["files"] = new_files
        if not removed:
            return error_response("RESOURCE_NOT_FOUND", "الملف غير موجود.", status.HTTP_404_NOT_FOUND)
        _save_materials_manifest(group_id, manifest)
        _purge_group_material_assets(removed_media_ids)
        return success_response({"success": True, "message": "تم حذف الملف بنجاح."})


class AdminGroupMaterialFileMoveView(APIView):
    """PUT /api/admin/groups/<group_id>/materials/files/<file_id>/move."""

    permission_classes = [IsAuthenticated]

    def put(self, request: Request, group_id: int, file_id: str):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        target_folder_id = request.data.get("targetFolderId")
        manifest = _load_materials_manifest(group_id)
        target_folder = None
        if target_folder_id:
            target_folder = next((fld for fld in manifest["folders"] if fld["id"] == target_folder_id), None)
            if target_folder is None:
                return error_response("RESOURCE_NOT_FOUND", "المجلد المستهدف غير موجود.", status.HTTP_404_NOT_FOUND)
        found_file = None
        manifest["rootFiles"] = [f for f in manifest["rootFiles"] if not (f["id"] == file_id and (found_file := f))]
        if found_file is None:
            for fld in manifest["folders"]:
                new_files = []
                for f in fld.get("files", []):
                    if f["id"] == file_id:
                        found_file = f
                    else:
                        new_files.append(f)
                fld["files"] = new_files
        if found_file is None:
            return error_response("RESOURCE_NOT_FOUND", "الملف غير موجود.", status.HTTP_404_NOT_FOUND)

        found_file["folderId"] = target_folder_id
        if target_folder is not None:
            target_folder.setdefault("files", []).append(found_file)
        else:
            manifest["rootFiles"].append(found_file)
        _save_materials_manifest(group_id, manifest)
        _move_group_material_asset(
            found_file.get("mediaAssetId") or found_file.get("mediaId"),
            group_id,
            target_folder_id,
        )
        return success_response(found_file)


def _purge_group_material_assets(media_ids: list[object]) -> None:
    """Delete unreferenced MediaAsset records and physical files when removed from a group."""
    from apps.media.models import MediaAsset, MediaContentReference
    from infrastructure.storage.local_storage import LocalMediaStorage

    storage = LocalMediaStorage()
    for raw_id in media_ids:
        if not raw_id or not str(raw_id).isdigit():
            continue
        aid = int(str(raw_id))
        if MediaContentReference.objects.filter(media_asset_id=aid).exists():
            continue
        asset = MediaAsset.objects.filter(pk=aid).first()
        if asset is None:
            continue
        key = asset.storage_key
        asset.delete()
        try:
            storage.delete_stored_file(key)
        except Exception:
            pass


def _move_group_material_asset(media_id: object, group_id: int, target_folder_id: object) -> None:
    """Move a group material's MediaAsset physical file into its new folder_<id> or group root."""
    if not media_id or not str(media_id).isdigit():
        return
    import os
    import re as _re
    from pathlib import Path
    from apps.media.models import MediaAsset
    from infrastructure.storage.local_storage import LocalMediaStorage

    asset = MediaAsset.objects.filter(pk=int(str(media_id))).first()
    if asset is None:
        return
    storage = LocalMediaStorage()
    filename = Path(asset.storage_key).name
    if target_folder_id:
        safe_folder = _re.sub(r"[^A-Za-z0-9_-]", "", str(target_folder_id).strip())[:64]
        new_key = (
            f"groups/group_{group_id}/folder_{safe_folder}/{filename}"
            if safe_folder
            else f"groups/group_{group_id}/{filename}"
        )
    else:
        new_key = f"groups/group_{group_id}/{filename}"
    if new_key == asset.storage_key:
        return
    try:
        old_path = storage.resolve_safe_path(asset.storage_key)
        new_path = storage.resolve_safe_path(new_key)
    except Exception:
        return
    if old_path.exists():
        new_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.replace(old_path, new_path)
        except PermissionError:
            return
    asset.storage_key = new_key
    asset.save(update_fields=["storage_key"])


class AdminGroupMonitoringView(APIView):
    """GET /api/admin/groups/<group_id>/monitoring."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_manage_or_monitor_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية إدارة أو متابعة هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        group_data = TrainingGroupSerializer(group).data
        metrics_data = group_data.get("metrics", {})
        cycles_qs = list(GroupRenewalCycle.objects.filter(training_group=group).order_by("-cycle_number"))
        cycles_data = GroupRenewalCycleSerializer(cycles_qs, many=True).data
        requested_cycle_id = str(request.query_params.get("cycleId") or "").strip()
        selected_cycle = group_data.get("currentCycle")
        if requested_cycle_id:
            matched_cycle = next(
                (c for c in cycles_data if str(c.get("id")) == requested_cycle_id or str(c.get("cycleCode")) == requested_cycle_id),
                None,
            )
            if matched_cycle is not None:
                selected_cycle = matched_cycle
        return success_response(
            {
                **metrics_data,
                "group": group_data,
                "selectedCycle": selected_cycle,
                "cycles": cycles_data,
                "metrics": metrics_data,
            }
        )


class AdminGroupAssistantsPutView(APIView):
    """GET / PUT / POST /api/admin/groups/<group_id>/assistants."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_view_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية استعراض هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        rows = GroupAssistantAssignment.objects.filter(training_group_id=group_id).order_by("id")
        return success_response({"assistants": GroupAssistantSerializer(rows, many=True).data})

    def put(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)
        assistant_ids = request.data.get("assistantLecturerIds")
        if isinstance(assistant_ids, list):
            _sync_group_instructors(group, None, assistant_ids)
        return success_response(TrainingGroupSerializer(group).data)


class AdminGroupCycleDetailView(APIView):
    """GET /api/admin/groups/<group_id>/cycles/<cycle_id>."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request, group_id: int, cycle_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_view_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية استعراض هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)
        cycle = GroupRenewalCycle.objects.filter(pk=cycle_id, training_group_id=group_id).first()
        if cycle is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        return success_response(GroupRenewalCycleSerializer(cycle).data)


class AdminGroupCheckAutoRenewalView(APIView):
    """POST /api/admin/groups/<group_id>/check-auto-renewal — Real renewal eligibility & execution (BUG-019B)."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if not _can_manage_or_monitor_group(request.user, group):
            return error_response("PERMISSION_DENIED", "ليس لديك صلاحية إدارة أو متابعة هذه المجموعة التدريبية.", status.HTTP_403_FORBIDDEN)

        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        try:
            cycle = renew_training_group(actor=request.user, group_id=group.id, is_automatic=True)
            group.refresh_from_db()
            return success_response(
                {
                    "renewed": True,
                    "cycle": GroupRenewalCycleSerializer(cycle).data,
                    "group": TrainingGroupSerializer(group).data,
                }
            )
        except GroupDomainError as exc:
            if exc.code in {
                "EARLY_RENEWAL_PROHIBITED",
                "AUTO_RENEWAL_DISABLED",
                "RENEWAL_NOT_ELIGIBLE",
                "GROUP_ARCHIVED",
                "DEADLINE_REQUIRED",
            }:
                return success_response(
                    {
                        "renewed": False,
                        "reasonCode": exc.code,
                        "reason": exc.message,
                        "group": TrainingGroupSerializer(group).data,
                    }
                )
            return error_response(exc.code, exc.message, exc.status_code)


class GroupJoinInfoView(APIView):
    """GET /api/groups/join/<code>/info."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request, code: str):
        import hashlib

        token_hash = hashlib.sha256(code.encode("utf-8")).digest()
        qr = GroupQrCode.objects.select_related("training_group").filter(token_hash=token_hash).first()
        if qr is None:
            return error_response("RESOURCE_NOT_FOUND", "رمز الانضمام غير صالح أو منتهي.", status.HTTP_404_NOT_FOUND)
        g = qr.training_group
        return success_response(
            {
                "id": str(g.id),
                "name": g.name,
                "groupType": g.group_type,
                "isEnrollmentOpen": qr.is_enabled,
            }
        )


class GroupQrToggleView(APIView):
    """POST /api/admin/groups/<group_id>/qr-code/toggle."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            check_group_write_permission(request.user, group, "groups.generate_qr")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)
        is_open = bool(request.data.get("isOpen", True))
        qr = GroupQrCode.objects.filter(training_group=group).first()
        now = timezone.now()
        if qr is None:
            import hashlib
            import secrets

            raw_token = secrets.token_urlsafe(24)
            qr = GroupQrCode.objects.create(
                training_group=group,
                token_hash=hashlib.sha256(raw_token.encode("utf-8")).digest(),
                is_enabled=is_open,
                updated_at=now,
            )
        else:
            qr.is_enabled = is_open
            qr.updated_at = now
            qr.save(update_fields=["is_enabled", "updated_at"])
        return success_response({"success": True, "isEnrollmentOpen": is_open})


class AdminGroupNotifyTraineesView(APIView):
    """POST /api/admin/groups/<group_id>/notify-trainees."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request, group_id: int):
        group = TrainingGroup.objects.filter(pk=group_id).first()
        if group is None:
            return error_response(
                "RESOURCE_NOT_FOUND",
                "المورد المطلوب غير موجود أو تم نقله.",
                status.HTTP_404_NOT_FOUND,
            )
        try:
            check_group_write_permission(request.user, group, "groups.edit_config")
        except GroupDomainError as exc:
            return error_response(exc.code, exc.message, exc.status_code)

        raw_items = request.data.get("notifications")
        if not isinstance(raw_items, list) or not raw_items:
            return error_response(
                "VALIDATION_ERROR",
                "يجب تحديد متدرب واحد على الأقل لإرسال التنبيه.",
                status.HTTP_400_BAD_REQUEST,
            )

        member_ids = set(
            GroupMembership.objects.filter(training_group=group).values_list("user_id", flat=True)
        )
        from apps.communications.models import NotificationItem

        now = timezone.now()
        to_create: list[NotificationItem] = []
        for entry in raw_items:
            if not isinstance(entry, dict):
                continue
            raw_uid = entry.get("userId")
            try:
                uid = int(str(raw_uid))
            except (TypeError, ValueError):
                continue
            if uid not in member_ids:
                continue
            body = str(entry.get("body") or "").strip()
            if not body:
                continue
            title = str(entry.get("title") or f"تنبيه بخصوص المجموعة: {group.name}").strip()[:255]
            to_create.append(
                NotificationItem(
                    user_id=uid,
                    title=title,
                    body=body,
                    notif_type="group_updated",
                    target_url=f"/my-groups/{group.id}",
                    metadata_json={"groupId": str(group.id), "groupName": group.name},
                    is_read=False,
                    created_at=now,
                )
            )

        if to_create:
            NotificationItem.objects.bulk_create(to_create)
            from apps.governance.services.governance_service import record_audit_log

            record_audit_log(
                action="group.trainees_notified",
                actor=request.user,
                target_entity_type="TrainingGroup",
                target_entity_id=str(group.id),
                details_snapshot={
                    "sentCount": len(to_create),
                    "userIds": [str(item.user_id) for item in to_create],
                },
            )

        return success_response({"sentCount": len(to_create)})


