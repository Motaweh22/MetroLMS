"""Authoritative action executors for PendingApprovalRequest decisions (BUG-007 / INV-R10).

Every supported `PendingApprovalRequest.action_type` maps to a real backend domain mutation
executed inside a transactional savepoint with execution-time re-validation.
Unsupported action types are explicitly rejected (never silently marked `Executed`).
"""
from __future__ import annotations

from typing import Callable

from apps.governance.models import PendingApprovalRequest
from apps.identity.models import User

ApprovalExecutor = Callable[[PendingApprovalRequest, User], bool]


def _parse_int(value: object) -> int | None:
    try:
        parsed = int(str(value).strip())
        return parsed if parsed > 0 else None
    except (TypeError, ValueError):
        return None


def _exec_user_change_status(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from apps.governance.services.governance_service import record_audit_log
    from apps.identity.models import ServerSession
    from shared.permissions import evaluate_permission

    payload = approval.payload_snapshot_json or {}
    target_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("userId"))
    new_status = str(payload.get("status") or payload.get("newStatus") or "").strip()
    if target_id is None or new_status not in {"Active", "Suspended"}:
        return False

    target = User.objects.select_for_update().select_related("role").filter(pk=target_id).first()
    if target is None:
        return False

    decision = evaluate_permission(reviewer, "users.change_status", target_user=target)
    if not decision.granted or decision.execution_mode != "direct":
        return False

    prev_status = target.status
    target.status = new_status
    target.save(update_fields=["status"])
    if new_status == "Suspended":
        ServerSession.objects.filter(user=target).delete()
    record_audit_log(
        action="user.status_changed",
        actor=reviewer,
        target_entity_type="User",
        target_entity_id=str(target.id),
        details_snapshot={"previousStatus": prev_status, "newStatus": new_status, "viaApproval": str(approval.id)},
        reason=approval.reason,
    )
    return True


def _exec_user_change_role(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from apps.governance.services.governance_service import record_audit_log
    from apps.identity.models import RolePolicy
    from shared.permissions import evaluate_permission

    payload = approval.payload_snapshot_json or {}
    target_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("userId"))
    new_role = str(payload.get("role") or payload.get("newRole") or "").strip()
    if target_id is None or not new_role:
        return False

    target = User.objects.select_for_update().select_related("role").filter(pk=target_id).first()
    role_obj = RolePolicy.objects.filter(role_key=new_role).first()
    if target is None or role_obj is None:
        return False

    decision = evaluate_permission(reviewer, "users.change_role", target_user=target, new_role=new_role)
    if not decision.granted or decision.execution_mode != "direct":
        return False

    prev_role = target.role_id
    target.role = role_obj
    target.save(update_fields=["role"])
    record_audit_log(
        action="user.role_changed",
        actor=reviewer,
        target_entity_type="User",
        target_entity_id=str(target.id),
        details_snapshot={"previousRole": prev_role, "newRole": new_role, "viaApproval": str(approval.id)},
        reason=approval.reason,
    )
    return True


def _exec_user_delete(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from apps.identity.services.user_deletion_service import (
        UserDeletionError,
        delete_user_with_d01_cascade,
    )
    from shared.permissions import evaluate_permission

    payload = approval.payload_snapshot_json or {}
    target_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("userId"))
    if target_id is None:
        return False

    target = User.objects.select_for_update().select_related("role").filter(pk=target_id).first()
    if target is None:
        return False

    decision = evaluate_permission(reviewer, "users.delete", target_user=target)
    if not decision.granted or decision.execution_mode != "direct":
        return False

    try:
        delete_user_with_d01_cascade(actor=reviewer, target_user=target, reason=approval.reason or "")
        return True
    except UserDeletionError:
        return False


def _exec_group_archive_or_delete(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from apps.groups.models import TrainingGroup
    from apps.groups.services.group_service import GroupDomainError, check_group_write_permission

    payload = approval.payload_snapshot_json or {}
    group_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("groupId"))
    if group_id is None:
        return False

    group = TrainingGroup.objects.select_for_update().filter(pk=group_id).first()
    if group is None:
        return False

    try:
        mode = check_group_write_permission(reviewer, group, "groups.edit_config")
        if mode != "direct":
            return False
    except GroupDomainError:
        return False

    group.is_archived = True
    group.auto_renewal_enabled = False
    group.save(update_fields=["is_archived", "auto_renewal_enabled"])
    return True


def _exec_group_renew(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from apps.groups.models import TrainingGroup
    from apps.groups.services.group_service import (
        GroupDomainError,
        check_group_write_permission,
        renew_training_group,
    )

    payload = approval.payload_snapshot_json or {}
    group_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("groupId"))
    if group_id is None:
        return False

    group = TrainingGroup.objects.filter(pk=group_id).first()
    if group is None:
        return False

    try:
        mode = check_group_write_permission(reviewer, group, "groups.renew")
        if mode != "direct":
            return False
        renew_training_group(actor=reviewer, group_id=group.id, is_automatic=False)
        return True
    except GroupDomainError:
        return False


def _exec_group_remove_member(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from apps.groups.models import GroupMembership, TrainingGroup
    from apps.groups.services.group_service import GroupDomainError, check_group_write_permission
    from apps.learning.models import EnrollmentSourceGrant
    from apps.learning.services.learning_service import LearningDomainError, revoke_group_enrollment_grant

    payload = approval.payload_snapshot_json or {}
    group_id = _parse_int(payload.get("groupId")) or _parse_int(approval.target_entity_id)
    user_id = _parse_int(payload.get("userId"))
    if group_id is None or user_id is None:
        return False

    group = TrainingGroup.objects.select_for_update().filter(pk=group_id).first()
    target_user = User.objects.select_for_update().filter(pk=user_id).first()
    if group is None or target_user is None:
        return False

    try:
        mode = check_group_write_permission(reviewer, group, "groups.manage_members")
        if mode != "direct":
            return False
    except GroupDomainError:
        return False

    deleted, _ = GroupMembership.objects.filter(training_group=group, user=target_user).delete()
    if not deleted:
        return False

    remove_course_ids = payload.get("removeCourseIds")
    grants = list(
        EnrollmentSourceGrant.objects.select_related("enrollment__course")
        .filter(enrollment__user=target_user, source_type="group", training_group=group)
    )
    remove_set = {str(cid) for cid in remove_course_ids} if isinstance(remove_course_ids, list) else None
    for g in grants:
        course = g.enrollment.course
        convert = False if remove_set is None else (str(course.id) not in remove_set)
        try:
            revoke_group_enrollment_grant(
                actor=reviewer,
                user=target_user,
                course=course,
                training_group=group,
                convert_to_self_continued=convert,
            )
        except LearningDomainError:
            pass
    return True


def _exec_course_archive(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from django.utils import timezone

    from apps.courses.models import Course
    from shared.permissions import evaluate_permission

    payload = approval.payload_snapshot_json or {}
    course_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("courseId"))
    if course_id is None:
        return False

    decision = evaluate_permission(reviewer, "courses.archive")
    if not decision.granted or decision.execution_mode != "direct":
        return False

    course = Course.objects.select_for_update().filter(pk=course_id).first()
    if course is None:
        return False

    course.lifecycle_status = "Archived"
    course.updated_at = timezone.now()
    course.save(update_fields=["lifecycle_status", "updated_at"])
    return True


def _exec_certificate_revoke(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from apps.learning.services.assessment_service import AssessmentDomainError, revoke_certificate

    if reviewer.role_id not in {"developer", "super_admin", "admin"}:
        return False

    payload = approval.payload_snapshot_json or {}
    cert_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("certificateId"))
    if cert_id is None:
        return False

    try:
        revoke_certificate(
            actor=reviewer,
            certificate_id=cert_id,
            reason=str(payload.get("reason") or approval.reason or "إلغاء معتمد"),
        )
        return True
    except AssessmentDomainError:
        return False


def _exec_comments_toggle(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from django.utils import timezone

    from apps.courses.models import Course

    if reviewer.role_id not in {"developer", "super_admin", "admin"}:
        return False
    payload = approval.payload_snapshot_json or {}
    course_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("courseId"))
    if course_id is None:
        return False
    course = Course.objects.select_for_update().filter(pk=course_id).first()
    if course is None:
        return False
    raw_enabled = payload.get("commentsEnabled")
    course.comments_enabled = bool(raw_enabled) if isinstance(raw_enabled, bool) else (not course.comments_enabled)
    course.updated_at = timezone.now()
    course.save(update_fields=["comments_enabled", "updated_at"])
    return True


def _exec_comments_delete(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from apps.courses.models import CourseComment, CourseCommentReport

    if reviewer.role_id not in {"developer", "super_admin", "admin"}:
        return False
    payload = approval.payload_snapshot_json or {}
    comment_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("commentId"))
    if comment_id is None:
        return False
    comment = CourseComment.objects.select_for_update().filter(pk=comment_id).first()
    if comment is None:
        return False
    CourseCommentReport.objects.filter(comment=comment).delete()
    comment.delete()
    return True


def _exec_comments_ignore_report(approval: PendingApprovalRequest, reviewer: User) -> bool:
    from apps.courses.models import CourseCommentReport

    if reviewer.role_id not in {"developer", "super_admin", "admin"}:
        return False
    payload = approval.payload_snapshot_json or {}
    comment_id = _parse_int(approval.target_entity_id) or _parse_int(payload.get("commentId"))
    if comment_id is None:
        return False
    CourseCommentReport.objects.filter(comment_id=comment_id, status="Pending").update(status="Dismissed")
    return True


APPROVAL_EXECUTOR_REGISTRY: dict[str, ApprovalExecutor] = {
    "user.change_status": _exec_user_change_status,
    "users.change_status": _exec_user_change_status,
    "user_status_change": _exec_user_change_status,
    "change_user_status": _exec_user_change_status,
    "user.change_role": _exec_user_change_role,
    "users.change_role": _exec_user_change_role,
    "user_role_change": _exec_user_change_role,
    "change_user_role": _exec_user_change_role,
    "user.delete": _exec_user_delete,
    "users.delete": _exec_user_delete,
    "user_delete": _exec_user_delete,
    "delete_user": _exec_user_delete,
    "group.delete": _exec_group_archive_or_delete,
    "group_delete": _exec_group_archive_or_delete,
    "group.archive": _exec_group_archive_or_delete,
    "group_archive": _exec_group_archive_or_delete,
    "groups.archive": _exec_group_archive_or_delete,
    "group.renew": _exec_group_renew,
    "group_renew": _exec_group_renew,
    "groups.renew": _exec_group_renew,
    "group.remove_member": _exec_group_remove_member,
    "group_remove_member": _exec_group_remove_member,
    "groups.manage_members": _exec_group_remove_member,
    "course.archive": _exec_course_archive,
    "courses.archive": _exec_course_archive,
    "course_archive": _exec_course_archive,
    "certificate.revoke": _exec_certificate_revoke,
    "certificates.revoke": _exec_certificate_revoke,
    "certificate_revoke": _exec_certificate_revoke,
    "comments.toggle": _exec_comments_toggle,
    "comments.delete": _exec_comments_delete,
    "comments.ignore_report": _exec_comments_ignore_report,
}


def resolve_approval_executor(action_type: str) -> ApprovalExecutor | None:
    """Resolve an authoritative executor for `PendingApprovalRequest.action_type`."""
    normalized = str(action_type or "").strip().lower()
    return APPROVAL_EXECUTOR_REGISTRY.get(normalized)
