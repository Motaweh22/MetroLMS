# Track 4 — GET View Side-Effects Remediation Report

> **Document ID:** `track-04-02-get-side-effects`
> **Track:** Track 4 — Backend Concurrency, Transaction Safety & Database Hygiene (`BUG-023`)
> **Date:** 2026-12-02

---

## 1. Audited GET Endpoints Performing Database Writes

| Endpoint | File & View | Prior Write Behavior | Classification | Track 4 Remediation |
|---|---|---|---|---|
| `GET /api/notifications` | `backend/apps/communications/api/views/communications.py` (`NotificationsListView.get`) | Inserted `NotificationItem` rows for `GroupMembership` backfill (`L33`) AND called `item.save(...)` (`L109`) on stale review/report notifications during `GET`. | **Accidental / Misplaced Business Mutation** | Removed `NotificationItem.objects.create` loop and `item.save(...)` from `GET`. Resolved presentation flags are computed in-memory for serialization with **0 DB writes** on `GET`. |
| `GET /api/groups/my` | `backend/apps/groups/api/views/groups.py` (`MyGroupsView.get`) | Inserted `NotificationItem` rows for `GroupMembership` backfill (`L642`) on every `GET`. | **Accidental / Misplaced Business Mutation** | Removed `NotificationItem.objects.create` loop from `GET`; notifications are emitted on membership write operations (`AdminGroupMembersView.post`). |
| `GET /api/admin/permissions/users/:id` | `backend/apps/identity/api/views/permissions.py` (`UserOverrideDetailView.get`) | Called `UserPermissionOverride.objects.get_or_create(...)` (`L120`), inserting empty override rows on read. | **Accidental Initialization Write** | Replaced with read-only `.filter(user=target).first()`; returns an unsaved default `UserPermissionOverride` DTO when absent (**0 DB writes**). |
| `GET /api/lecturer/courses/:id/qr-settings` | `backend/apps/courses/api/views/courses.py` (`LecturerCourseQrSettingsView.get`) | Called `get_or_create_course_qr(course)` (`L1290`), inserting a `CourseQrCode` row on read. | **Accidental Initialization Write** | Replaced with read-only `CourseQrCode.objects.filter(course=course).first()`; returns disabled default DTO when absent (**0 DB writes**). `PATCH`/`POST` creates the row explicitly. |
| `GET /api/auth/me` | `backend/apps/identity/api/views/auth.py` (`MeView.get`) | Calls `logout_user_session` ONLY when `user.status != "Active"`. | **Intentional Security Enforcement** | **Preserved intentionally** — suspended/inactive sessions must be evicted immediately. |

---

## 2. Verification

Verified via `test_06_get_views_perform_zero_database_writes` in [`test_track04_concurrency_and_hygiene.py`](../../backend/apps/governance/tests/test_track04_concurrency_and_hygiene.py) against Microsoft SQL Server:
- Captures row counts for `NotificationItem`, `UserPermissionOverride`, and `CourseQrCode` before and after live HTTP `GET` calls to `/api/groups/my`, `/api/notifications`, `/api/admin/permissions/users/:id`, and `/api/lecturer/courses/:id/qr-settings`.
- Confirms `200 OK` responses with **0 rows inserted or mutated**.
