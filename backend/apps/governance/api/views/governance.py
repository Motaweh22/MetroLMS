"""Governance, approval workflow & audit log API views."""
from __future__ import annotations

import uuid

from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.views import APIView

from apps.communications.services.communications_service import notify_roles, send_notification
from apps.governance.api.serializers.governance import (
    AuditLogEntrySerializer,
    PendingApprovalRequestSerializer,
)
from apps.governance.models import AuditLogEntry, PendingApprovalRequest
from apps.governance.services.governance_service import (
    ApprovalAlreadyDecidedError,
    ApprovalNotFoundError,
    UnsupportedApprovalActionError,
    create_pending_approval,
    decide_pending_approval,
)
from apps.identity.models import User
from shared.api import error_response, success_response
from shared.permissions import has_capability


class ApprovalListView(APIView):
    """GET / POST /api/admin/permissions/governance/approvals."""

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), has_capability("permissions.view_matrix")()]
        return [IsAuthenticated()]

    def get(self, request: Request):
        from shared.db import slice_optional_pagination

        qs = PendingApprovalRequest.objects.all().order_by("-created_at", "-id")
        items, pagination_meta = slice_optional_pagination(qs, request, default_page_size=50, max_page_size=200)
        payload = {"approvals": PendingApprovalRequestSerializer(items, many=True).data}
        if pagination_meta is not None:
            payload["pagination"] = pagination_meta
        return success_response(payload)

    def post(self, request: Request):
        if request.user.role_id not in {"assistant_admin", "admin", "super_admin", "developer"}:
            return error_response(
                "PERMISSION_DENIED",
                "ليس لديك صلاحية لإنشاء طلب موافقة.",
                status.HTTP_403_FORBIDDEN,
            )
        action_type = request.data.get("actionType")
        target_type = request.data.get("targetEntityType")
        target_id = request.data.get("targetEntityId")
        payload = request.data.get("payloadSnapshot")
        reason = request.data.get("reason")
        if not action_type or not target_type or not target_id or not isinstance(payload, dict):
            return error_response(
                "VALIDATION_ERROR",
                "طلب غير صالح. يرجى مراجعة البيانات المدخلة.",
                status.HTTP_400_BAD_REQUEST,
            )

        req = create_pending_approval(
            requester=request.user,
            action_type=str(action_type),
            target_entity_type=str(target_type),
            target_entity_id=str(target_id),
            payload_snapshot=payload,
            reason=str(reason) if reason is not None else None,
        )
        notify_roles(
            role_ids=["developer", "super_admin", "admin"],
            title="طلب اعتماد إداري جديد بانتظار الموافقة",
            body=f"أرسل «{request.user.full_name}» طلباً ({req.action_type}) بانتظار موافقة مدير النظام.",
            notif_type="general_alert",
            target_url="/admin/permissions",
            action_required=True,
            metadata={
                "requestId": str(req.id),
                "actorId": str(request.user.id),
                "actorName": request.user.full_name,
                "actorRole": request.user.role_id,
            },
            exclude_user_id=request.user.id,
        )
        return success_response(
            {
                "status": "PendingApproval",
                "approvalRequestId": str(req.id),
                "actionType": req.action_type,
                "requestedByUserId": req.requested_by_id,
                "createdAt": req.created_at,
                "message": "تم إرسال الطلب للمراجعة والموافقة من قبل مدير النظام",
            },
            status_code=status.HTTP_202_ACCEPTED,
        )


class ApprovalDecisionView(APIView):
    """POST /api/admin/permissions/governance/approvals/<request_id>/decide."""

    permission_classes = [IsAuthenticated, has_capability("approvals.decide_request")]

    def post(self, request: Request, request_id: uuid.UUID):
        decision = request.data.get("decision")
        reason = request.data.get("reason")
        if decision not in {"approve", "reject"}:
            return error_response(
                "VALIDATION_ERROR",
                "يجب أن يكون القرار approve أو reject.",
                status.HTTP_400_BAD_REQUEST,
            )
        try:
            updated = decide_pending_approval(
                request_id=request_id,
                reviewer=request.user,
                decision=decision,
                reason=str(reason) if reason is not None else None,
            )
        except ApprovalNotFoundError:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        except ApprovalAlreadyDecidedError as exc:
            return error_response("ALREADY_DECIDED", str(exc), status.HTTP_409_CONFLICT)
        except UnsupportedApprovalActionError as exc:
            return error_response("UNSUPPORTED_APPROVAL_ACTION", str(exc), status.HTTP_422_UNPROCESSABLE_ENTITY)

        # Resolve stale action_required approval notifications for all reviewers
        from apps.communications.models import NotificationItem

        for n in NotificationItem.objects.filter(action_required=True, target_url__in=["/admin/permissions", "/approvals"]):
            meta = n.metadata_json if isinstance(n.metadata_json, dict) else {}
            if str(meta.get("requestId") or "") == str(updated.id):
                n.action_required = False
                n.save(update_fields=["action_required"])

        if str(updated.requested_by_id or "").isdigit() and int(updated.requested_by_id) != request.user.id:
            requester = User.objects.filter(pk=int(updated.requested_by_id), status="Active").first()
            if requester is not None:
                if updated.execution_status == "Executed":
                    notif_title = "تمت الموافقة وتنفيذ طلب الاعتماد"
                elif updated.execution_status == "ExecutionFailed":
                    notif_title = "تعذر تنفيذ طلب الاعتماد بعد الموافقة"
                else:
                    notif_title = "تم رفض طلب الاعتماد"
                send_notification(
                    user=requester,
                    title=notif_title,
                    body=f"بتّ «{request.user.full_name}» في طلبك ({updated.action_type}).",
                    notif_type="general_alert",
                    target_url="/admin/permissions",
                    action_required=False,
                    metadata={
                        "requestId": str(updated.id),
                        "actorId": str(request.user.id),
                        "actorName": request.user.full_name,
                        "actorRole": request.user.role_id,
                    },
                )

        if updated.execution_status == "ExecutionFailed":
            return error_response(
                "APPROVAL_EXECUTION_FAILED",
                "تعذر تنفيذ العملية المطلوبة على السجل المستهدف؛ تم تسجيل الحالة كفشل في التنفيذ.",
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                extra={"approval": PendingApprovalRequestSerializer(updated).data},
            )

        return success_response({"approval": PendingApprovalRequestSerializer(updated).data})


class AuditLogListView(APIView):
    """GET /api/admin/audit — Read-only audit trail with D-14 developer masking."""

    permission_classes = [IsAuthenticated, has_capability("audit.view_system_logs")]

    def get(self, request: Request):
        from django.db.models import Q
        from django.utils.dateparse import parse_date

        qs = AuditLogEntry.objects.all().order_by("-created_at", "-id")
        search = (request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(
                Q(action__icontains=search)
                | Q(reason__icontains=search)
                | Q(target_entity_type__icontains=search)
                | Q(target_entity_id__icontains=search)
            )
        action = (request.query_params.get("action") or "").strip()
        if action:
            action_aliases = {
                "users.create": "user.created",
                "users.change_role": "user.role_changed",
                "users.change_status": "user.status_changed",
                "users.delete": "user.deleted",
                "permissions.configure_roles": "permissions.role",
                "permissions.configure_users": "permissions.user",
                "governance.delegation": "delegation",
                "approvals.submit_request": "approval",
                "approvals.decide_request": "approval",
                "groups.create": "group.created",
                "groups.edit_config": "group.",
                "groups.archive": "group.archive",
                "courses.publish": "course.publish",
            }
            mapped_action = action_aliases.get(action, action)
            qs = qs.filter(Q(action__icontains=action) | Q(action__icontains=mapped_action))
        actor_id = (request.query_params.get("actorId") or "").strip()
        if actor_id:
            qs = qs.filter(actor_user_id=actor_id)
            if request.user.role_id != "developer":
                qs = qs.exclude(is_developer_masked=True)
        severity = (request.query_params.get("severity") or "").strip().lower()
        if severity == "critical":
            qs = qs.filter(
                Q(action__icontains="delete")
                | Q(action__icontains="denied")
                | Q(action__icontains="fail")
                | Q(action__icontains="blocked")
                | Q(action__icontains="security")
            )
        elif severity == "warning":
            qs = qs.filter(
                Q(action__icontains="revoke") | Q(action__icontains="reject") | Q(action__icontains="suspend")
            ).exclude(
                Q(action__icontains="delete")
                | Q(action__icontains="denied")
                | Q(action__icontains="fail")
                | Q(action__icontains="blocked")
                | Q(action__icontains="security")
            )
        elif severity == "info":
            qs = qs.exclude(
                Q(action__icontains="delete")
                | Q(action__icontains="denied")
                | Q(action__icontains="fail")
                | Q(action__icontains="blocked")
                | Q(action__icontains="security")
                | Q(action__icontains="revoke")
                | Q(action__icontains="reject")
                | Q(action__icontains="suspend")
            )
        outcome = (request.query_params.get("outcome") or "").strip().lower()
        if outcome == "denied":
            qs = qs.filter(Q(action__icontains="denied") | Q(action__icontains="blocked"))
        elif outcome in {"failure", "failed"}:
            qs = qs.filter(action__icontains="fail")
        elif outcome == "rejected":
            qs = qs.filter(action__icontains="reject")
        elif outcome == "pending_approval":
            qs = qs.filter(Q(action__icontains="requested") | Q(action__icontains="pending"))
        elif outcome == "success":
            qs = qs.exclude(
                Q(action__icontains="denied")
                | Q(action__icontains="blocked")
                | Q(action__icontains="fail")
                | Q(action__icontains="reject")
                | Q(action__icontains="requested")
                | Q(action__icontains="pending")
            )
        start_date_raw = (request.query_params.get("startDate") or "").strip()
        if start_date_raw:
            start_date = parse_date(start_date_raw)
            if start_date is None:
                return error_response("VALIDATION_ERROR", "صيغة تاريخ البداية غير صالحة (YYYY-MM-DD).", status.HTTP_400_BAD_REQUEST)
            qs = qs.filter(created_at__date__gte=start_date)
        end_date_raw = (request.query_params.get("endDate") or "").strip()
        if end_date_raw:
            end_date = parse_date(end_date_raw)
            if end_date is None:
                return error_response("VALIDATION_ERROR", "صيغة تاريخ النهاية غير صالحة (YYYY-MM-DD).", status.HTTP_400_BAD_REQUEST)
            qs = qs.filter(created_at__date__lte=end_date)

        total = qs.count()
        try:
            page = max(1, int(request.query_params.get("page", 1)))
        except (TypeError, ValueError):
            page = 1
        try:
            page_size = max(1, min(200, int(request.query_params.get("pageSize", 15))))
        except (TypeError, ValueError):
            page_size = 15

        total_pages = max(1, (total + page_size - 1) // page_size)
        offset = (page - 1) * page_size
        page_items = list(qs[offset : offset + page_size])
        actor_ids = [int(e.actor_user_id) for e in page_items if str(e.actor_user_id or "").isdigit()]
        user_name_map = (
            {str(u.id): u.full_name for u in User.objects.filter(id__in=actor_ids).only("id", "full_name")}
            if actor_ids
            else {}
        )
        data = AuditLogEntrySerializer(
            page_items,
            many=True,
            context={"viewer": request.user, "user_name_map": user_name_map},
        ).data
        return success_response(
            {
                "logs": data,
                "entries": data,
                "total": total,
                "page": page,
                "pageSize": page_size,
                "totalPages": total_pages,
            }
        )


class AuditLogDetailView(APIView):
    """GET /api/admin/audit/<entry_id>."""

    permission_classes = [IsAuthenticated, has_capability("audit.view_system_logs")]

    def get(self, request: Request, entry_id: int):
        entry = AuditLogEntry.objects.filter(pk=entry_id).first()
        if entry is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        return success_response(AuditLogEntrySerializer(entry, context={"viewer": request.user}).data)

