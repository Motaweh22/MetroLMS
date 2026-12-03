# Track 11 — Comprehensive 6-Domain Business Logic Audit & Remediation Report

> **Document ID:** `track-11-business-logic-audit`
> **Date:** `2026-12-03`
> **Scope:** Deep business-logic audit across all 6 core MetroLMS domains (Access & Enrollment, Progress/Quiz/Certificates, Groups & Renewals, Course Lifecycle & Review, RBAC/Governance, and Cross-Screen Number Consistency).

---

## 1. Executive Summary

All 6 business-logic domains were audited end-to-end across Django services, serializers, views, and frontend consumers. **16 concrete business-logic flaws & contradictions** were fixed and verified against real Microsoft SQL Server (`test_MetroLMS`), while **6 verified-OK invariants** were confirmed intact.

---

## 2. Remediated Business Logic Flaws

### Domain 1 — Enrollment, Access & Targeting
1. **Archived/Expired Group Visibility Leak (`course_service.py:728`):** `is_course_visible_to_trainee` now requires `group_renewal_cycle__training_group__is_archived=False` and `group_renewal_cycle__cycle_status="Active"`.
2. **Join Request Decision Normalization (`groups.py:587`):** `GroupJoinRequestDecideView.post` now maps `"approved"`/`"rejected"` → `"approve"`/`"reject"` matching `decide_join_request`.
3. **Group QR First-Toggle Crash (`groups.py:1969`):** `GroupQrToggleView.post` now creates `GroupQrCode` with SHA-256 `token_hash` (removing nonexistent `token`/`created_at` fields).
4. **Course QR Draft Staff Error Handling (`courses.py:1420`):** `CourseQrJoinView.post` catches `LearningDomainError` cleanly instead of raising an unhandled `500`.

### Domain 2 — Progress, Attempts, Quiz & Certificates
5. **`Rule B` Completed Attempt Sealing (`learning_service.py:745`, `assessment_service.py:212`):** `mark_lesson_complete` and `issue_certificate_for_attempt` now seal `CourseAttempt.is_sealed = True` upon `100%` completion or certification, preventing future V2 course republishes from dropping completed trainees below `100%`.
6. **Post-Deadline `keep_no_cert` Certificate Block (`assessment_service.py:177`):** `issue_certificate_for_attempt` now blocks certificate issuance (`403 POST_DEADLINE_CERT_BLOCKED`) when all of a trainee's grants for the course come from expired or archived groups, and evaluates refresher courses with `is_refresher=True`.

### Domain 3 — Training Groups, Deadlines & Auto-Renewal
7. **Fresh Cycle 2 Attempts on Renewal (`group_service.py:185`):** `renew_training_group` now seals existing members' Cycle 1 `CourseAttempt` rows (`is_sealed=True`) and starts fresh `0%` Cycle 2 `CourseAttempt` rows bound to `new_cycle`.
8. **Archived Group Membership Guard (`group_service.py:305`):** `decide_join_request` now blocks approving pending join requests when `locked_group.is_archived` is `True` (`409 GROUP_ARCHIVED`).
9. **Custom Renewal Deadline Sync (`groups.py:422`):** `AdminGroupRenewView.post` now syncs `new_cycle.deadline_datetime` and `group.next_scheduled_renewal_date` alongside `group.deadline_datetime`.
10. **Operational Status Deadline Parity (`serializers/groups.py:144`):** `TrainingGroupSerializer.get_operationalStatus` now returns `"expired"` when `deadline_datetime <= now`, matching `get_timeStatus` and `get_metrics`.

### Domain 4 — Course Lifecycle, Drafts & Review
11. **Draft Mutation Lock While `InReview` / `Archived` (`course_service.py:215`):** `save_course_draft` now blocks edits on `Archived` courses (`409 COURSE_ARCHIVED`) and blocks lecturer edits while a `CourseReviewSubmission(review_status="Pending")` exists (`409 COURSE_IN_REVIEW`), closing the TOCTOU bait-and-switch publication window.
12. **Published Course Isolation on `returned_with_admin_edits` (`review_studio_service.py:531`):** `_apply_staged_patch_to_course_and_draft` no longer overwrites live `Course.title`/`description` when `course.lifecycle_status == "Published"`.

### Domain 5 — RBAC, Permissions & Audit Privacy
13. **`INV-R2` / `OD-01` Super Admin Creation/Promotion Guard (`shared/permissions/engine.py:97`, `users.py:358`):** Restricted creating or promoting `super_admin` accounts strictly to `developer`.
14. **`INV-R3` Peer Admin Override Guard (`shared/permissions/engine.py:106`):** Added `"permissions.configure_users"` to the `admin` protection set so a peer `admin` cannot revoke another `admin`'s capabilities.
15. **`INV-R8` Audit `?actorId=` Side-Channel Fix (`governance.py:195`):** Non-developers filtering audit logs by `actorId` now exclude `is_developer_masked=True` entries.

### Domain 6 — Cross-Screen Number Consistency
16. **Unified Formulas Across Dashboard, Profile, Performance & Transcript:**
    - `DashboardView` (`dashboard.py:79, 178, 380`): enforced `D-12` strict `min(99, ...)` cap on batch progress helpers and filtered `training_group__is_archived=False` on `supervisedGroupsCount`.
    - `ProfileView` (`user_overview_service.py:156`): filtered `training_group__is_archived=False` on `memberGroups` to match `DashboardView`.
    - `AdminUserTranscriptView` (`users.py:1148`): aligned `totalLearningHours` formula (`elig or furthest`) with `DashboardView` and `ProfileView`.
    - `get_lecturer_course_performance` (`assessment_service.py:291`): filtered `source_grants__isnull=False` so revoked enrollments are excluded, matching `DashboardView`.

---

## 3. Deferred / Schema-Dependent Items (Documented Transparently)
- **Per-group `postDeadlinePolicy` (`hide` vs `keep_no_cert`) DB column:** `TrainingGroup` currently has no `post_deadline_policy` column; adding it requires an explicit SQL Server schema migration (tracked for future schema evolution if `'hide'` policy is required per group).
- **Course deletion policy on Published courses with active enrollments (without certificates):** Currently cascades cleanly in reverse FK order; restricting Published course deletion to Archive-only is an optional Owner product decision.
