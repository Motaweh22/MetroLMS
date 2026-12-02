# Track 4 — D-01 User Deletion & Database Cleanup Integrity Report

> **Document ID:** `track-04-05-user-deletion-integrity`
> **Track:** Track 4 — Backend Concurrency, Transaction Safety & Database Hygiene (`BUG-021`)
> **Date:** 2026-12-02
> **Authoritative Policy:** `D-01` (Permanent User Deletion Cascade), `D-02` (Deleted User Comment Anonymization), `D-03` (Primary Lecturer Supervision Guard) in [`docs/architecture/decision-register.md`](../architecture/decision-register.md)

---

## 1. Exhaustive User Relationship Inventory & D-01 Disposition

| Model | Feature | D-01 Policy Disposition | Verified Implementation (`user_deletion_service.py`) |
|---|---|---|---|
| `User` | `identity` | **Delete** (frees `phone_e164`, `national_id`, `email`) | Row-locked via `User.objects.select_for_update()` at transaction start; deleted last after child cleanup. |
| `DeletedUserTombstone` | `identity` | **Create** | Created atomically with `canonical_user_id`, `deleted_by_actor_id`, `reason`. |
| `PendingApprovalRequest` | `governance` | **Auto-Cancel Open `Pending` Rows (`BUG-021` FIXED)** / Preserve Decided History | All `execution_status="Pending"` rows where `target_entity_type="User", target_entity_id=str(user.id)` OR `requested_by_id=str(user.id)` are updated to `execution_status="Cancelled"` with `decided_at=now`. Decided historical rows remain untouched. |
| `AuditLogEntry` | `governance` | **Strictly Preserve (Immutable)** | Historical entries untouched; appends `identity.user_deleted_d01` entry. |
| `ServerSession` | `identity` | **Delete** | All active sessions deleted (`ServerSession.objects.filter(user=target_user).delete()`). |
| `DelegatedAuthority` | `identity` | **Deactivate & Tombstone** | Sets `user=None, grantee_tombstone=tombstone, is_active=False` and `granted_by_user=None, granted_by_tombstone=tombstone`. |
| `UserPermissionOverride` | `identity` | **Delete** | Deleted atomically. |
| `Course` (`primary_lecturer`) | `courses` | **Block Deletion (`D-03`)** | Raises `409 PRIMARY_LECTURER_ACTIVE` if user owns primary course assignments. |
| `Course` / `CourseDraft` / `PublishedCourseVersion` / `CourseReviewSubmission` / `MediaAsset` / `HistoricalServiceTrainingRecord` | `courses`, `media`, `organization` | **Preserve via Tombstone XOR** | Authorship/upload/history FKs migrated to `*_tombstone`. |
| `CourseComment` / `CourseCommentReport` | `courses` | **Anonymize (`D-02`)** | Sets `author_user=None, is_author_deleted=True` and `reporter_user=None`. |
| `CertificateRecord` | `learning` | **Preserve & Detach** | Sets `course_attempt=None` (`TR-C3-03`), preserving certificate verification integrity. |
| `LessonProgress` -> `CourseAttempt` -> `EnrollmentSourceGrant` -> `Enrollment` | `learning` | **Delete (child-before-parent)** | Deleted in strict FK order (`ON DELETE NO ACTION`). |
| `GroupJoinRequest`, `GroupMembership`, `GroupAssistantAssignment`, `CourseAssistantLecturer` | `groups`, `courses` | **Delete** | Deleted atomically. |
| `NotificationItem`, `UserWhatsAppVisibility`, `UserJobTitle`, `UserOrganizationalDepartment` | `communications`, `organization` | **Delete** | Deleted in strict FK order. |

---

## 2. Concurrency & Verification (`BUG-021`)

- Added `User.objects.select_for_update().filter(pk=target_user.pk).first()` inside `@transaction.atomic`: simultaneous deletion requests serialize cleanly — the first succeeds and creates the tombstone, while the second receives `404 RESOURCE_NOT_FOUND` instead of an unhandled `IntegrityError` (`500`).
- Verified in `test_09_bug021_d01_user_deletion_cancels_pending_approvals_and_serializes_concurrent_deletes` against Microsoft SQL Server with `threading.Barrier(2)`.
