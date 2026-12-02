# Track 4 — Collection Pagination & Query Efficiency Report

> **Document ID:** `track-04-03-pagination-query-efficiency`
> **Track:** Track 4 — Backend Concurrency, Transaction Safety & Database Hygiene (`BUG-023`)
> **Date:** 2026-12-02

---

## 1. Shared Backward-Compatible Pagination Helper (`backend/shared/db/query_utils.py`)

Implemented `parse_optional_pagination` & `slice_optional_pagination`:
- Activates pagination cleanly when `page` or `pageSize` query parameters are provided (clamped safely to `1..max_page_size`, handling invalid/negative values gracefully).
- Returns standard metadata `{ page, pageSize, total, totalPages }`.
- **100% Backward Compatible:** When existing frontend consumers omit `page`/`pageSize`, endpoints preserve their exact existing response envelope so zero Track 6 Playwright/frontend contracts break.

---

## 2. Deterministic Ordering & Optional Pagination Applied

| Endpoint | File | Deterministic Ordering | Pagination Support |
|---|---|---|---|
| `GET /api/admin/users` | `backend/apps/identity/api/views/users.py` (`AdminUserListView`) | `order_by("id")` | Optional `page`/`pageSize` (default `50`, max `200`) |
| `GET /api/admin/permissions/governance/approvals` | `backend/apps/governance/api/views/governance.py` (`ApprovalListView`) | Added `"-id"` tiebreaker: `order_by("-created_at", "-id")` | Optional `page`/`pageSize` (default `50`, max `200`) |
| `GET /api/notifications` | `backend/apps/communications/api/views/communications.py` (`NotificationsListView`) | `order_by("-created_at", "-id")` | Optional `page`/`pageSize` (default `50`, max `200`) |
| `GET /api/groups/my` | `backend/apps/groups/api/views/groups.py` (`MyGroupsView`) | Added tiebreakers: `order_by("training_group_id", "id")` & `order_by("-cycle_number", "-id")` | Scoped to requesting user's active memberships |
| `GET /api/admin/audit` | `backend/apps/governance/api/views/governance.py` (`AuditLogListView`) | `order_by("-created_at", "-id")` | Already paginated (`page`/`pageSize`, max `200`) |

---

## 3. Verified N+1 Query Eliminations

1. **`EnrollmentSerializer.get_hasActiveAccess`** (`backend/apps/learning/api/serializers/learning.py`): Checks `_prefetched_objects_cache["source_grants"]` before falling back to `.exists()`, eliminating `N` per-enrollment SQL queries in `CourseEnrollmentsView` and `MyEnrollmentsView`.
2. **`MyGroupsView.get`** (`backend/apps/groups/api/views/groups.py`): Replaced per-group `GroupMembership.objects.filter(training_group=g).count()` loop with a single chunked `Count("id")` aggregation query + removed per-group `NotificationItem` queries.
3. **`LecturerCourseGroupsView.get`** (`backend/apps/courses/api/views/courses.py`): Replaced per-group `g.memberships.count()` loop with `.annotate(member_count=Count("memberships", distinct=True))`.
4. **`CourseArchiveZipDownloadView.get`** (`backend/apps/courses/api/views/courses.py`): Replaced per-module `LessonItem.objects.filter(module=mod)` loop with a single chunked `LessonItem` fetch grouped by `module_id`.
5. **`AdminGroupMembersView.post`** (`backend/apps/groups/api/views/groups.py`): Hoisted `active_cycle` and `course_assignments` lookup outside the `for raw_uid in trainee_ids:` loop under the locked `TrainingGroup`.
