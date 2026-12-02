# Track 4 — Microsoft SQL Server Parameter Limit (`__in` Chunking) Report

> **Document ID:** `track-04-04-sqlserver-parameter-limits`
> **Track:** Track 4 — Backend Concurrency, Transaction Safety & Database Hygiene (`BUG-023`)
> **Date:** 2026-12-02

---

## 1. Root Cause (SQL Server ODBC 2100-Parameter Limit)

Microsoft SQL Server enforces a hard limit of **2,100 parameters per RPC / parameterized statement**. Passing unbounded Python ID lists into Django ORM `field__in=[...]` queries (e.g., `user_id__in=user_ids` in `AdminUserListView`, `user_id__in=recipient_ids` in `_notify_eligible_trainees_on_publish`, `course_id__in`/`comment_id__in` in `NotificationsListView`, or `module_id__in` in `CourseArchiveZipDownloadView`) raises `pyodbc.ProgrammingError` once the total parameter count exceeds 2,100.

---

## 2. Safe Parameter-Budgeted Utility (`backend/shared/db/query_utils.py`)

Created:
- **`SQLSERVER_SAFE_IN_CHUNK_SIZE = 900`** — Leaves `1,200` parameters of headroom for additional `WHERE` predicates, joins, and `OFFSET`/`FETCH` parameters.
- **`chunked_unique_values(values, chunk_size=900)`** — Deduplicates input IDs preserving insertion order and yields bounded chunks.
- **`chunked_in_queryset_list(queryset, field_lookup, values, chunk_size=900)`** — Short-circuits empty collections with **0 queries**, executes bounded `__in` chunks, and aggregates union results safely.

---

## 3. Wired High-Risk Call Sites

1. `backend/apps/identity/api/views/users.py` (`AdminUserListView.get`) — `UserOrganizationalDepartment` & `UserJobTitle` bulk lookups by `user_id__in`.
2. `backend/apps/courses/services/course_service.py` (`_notify_eligible_trainees_on_publish`) — Existing `NotificationItem` deduplication by `user_id__in` + `bulk_create(..., batch_size=500)`.
3. `backend/apps/communications/api/views/communications.py` (`NotificationsListView.get`) — Pending review `course_id__in` & pending report `comment_id__in` checks.
4. `backend/apps/groups/api/views/groups.py` (`MyGroupsView.get`) — Bulk `GroupMembership` counts by `training_group_id__in`.
5. `backend/apps/courses/api/views/courses.py` (`CourseArchiveZipDownloadView.get`) — Bulk `LessonItem` prefetch by `module_id__in`.

---

## 4. SQL Server Verification

Verified via `test_07_sqlserver_in_chunking_handles_over_2100_ids_cleanly` in [`test_track04_concurrency_and_hygiene.py`](../../backend/apps/governance/tests/test_track04_concurrency_and_hygiene.py) directly against Microsoft SQL Server:
- Empty list -> `[]` with `0` queries.
- `2,303` IDs (including duplicates and real SQL Server user IDs) -> split into `3` deduplicated chunks (`900 + 900 + 502`), returning exact matching rows with zero ODBC 2100-parameter errors.
