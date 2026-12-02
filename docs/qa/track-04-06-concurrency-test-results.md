# Track 4 — Concurrency & SQL Server Test Results

> **Document ID:** `track-04-06-concurrency-test-results`
> **Track:** Track 4 — Backend Concurrency, Transaction Safety & Database Hygiene
> **Date:** 2026-12-02
> **Database:** Real Microsoft SQL Server (`ENGINE: mssql`, dedicated isolated `test_MetroLMS`, `Django 5.2.19`, `mssql-django`)

---

## 1. Track 4 Dedicated Concurrency & Hygiene Suite (`10 / 10` PASSED)

Command: `python manage.py test apps.governance.tests.test_track04_concurrency_and_hygiene --verbosity=2`  
Result: **`Ran 10 tests in 58.034s — OK` (`exit 0`, `System check identified no issues`)**

| # | Test Case | Concurrency / SQL Server Mechanism Tested | Result |
|---:|---|---|---|
| 1 | `test_01_sqlserver_select_for_update_generates_updlock_rowlock` | Verified `mssql-django` emits `WITH (ROWLOCK, UPDLOCK)` inside `transaction.atomic()` | **PASS** |
| 2 | `test_02_concurrent_first_time_enrollment_creates_exactly_one_enrollment` | `TransactionTestCase` + `threading.Barrier(2)` + 2 SQL Server connections -> 0 `IntegrityError`, exactly 1 `Enrollment` row | **PASS** |
| 3 | `test_03_concurrent_decide_course_review_approves_exactly_once` | `threading.Barrier(2)` + 2 SQL Server connections -> 1 succeeds (`PublishedCourseVersion` v1), 1 receives `409 ALREADY_DECIDED` | **PASS** |
| 4 | `test_04_concurrent_scheduled_job_retry_executes_fn_exactly_once` | `threading.Barrier(2)` retrying a `Failed` `ScheduledJobRun` -> `fn()` executes **exactly once**, `retry_count == 1`, `status == "Succeeded"` | **PASS** |
| 5 | `test_05_concurrent_refresher_extra_item_completion_preserves_both_items` | `threading.Barrier(2)` completing `ITEM_EX_A` & `ITEM_EX_B` concurrently -> both preserved in `refresher_completed_item_ids_json` (zero lost updates) | **PASS** |
| 6 | `test_06_get_views_perform_zero_database_writes` | Before/after SQL Server row-count comparison across `GET /api/groups/my`, `/api/notifications`, `/api/admin/permissions/users/:id`, `/api/lecturer/courses/:id/qr-settings` -> **0 rows inserted/mutated** | **PASS** |
| 7 | `test_07_sqlserver_in_chunking_handles_over_2100_ids_cleanly` | `2,303` IDs (>2100 ODBC limit) + duplicates + empty list -> split into 3 chunks (`900 + 900 + 502`), exact matching rows returned | **PASS** |
| 8 | `test_08_optional_pagination_preserves_backward_compatibility_and_paginates_on_demand` | `GET /api/admin/users` returns array unpaginated; `?page=1&pageSize=2` returns deterministic slice + `{ page, pageSize, total, totalPages }` | **PASS** |
| 9 | `test_09_bug021_d01_user_deletion_cancels_pending_approvals_and_serializes_concurrent_deletes` | `threading.Barrier(2)` concurrent D-01 deletes -> 1 creates tombstone, 1 gets `404 RESOURCE_NOT_FOUND`; open `PendingApprovalRequest` rows `Cancelled`; `CourseComment` anonymized (`D-02`); `AuditLogEntry` retained | **PASS** |
| 10 | `test_10_bug022a_archive_zip_rejects_revoked_enrollment_early_with_403` | Trainee with revoked group grant (0 `EnrollmentSourceGrant` rows) receives `403 ENROLLMENT_REQUIRED` on `GET /api/courses/:id/archive-zip` | **PASS** |

---

## 2. Cross-Track Backend Regression Suite on SQL Server (`17 / 17` PASSED)

Command: `python manage.py test apps.governance.tests.test_sprint02_contract_remediation apps.identity.tests.test_track03_production_hardening --verbosity=2`  
Result: **`17 / 17` PASSED** (all Sprint 2 contract/business-logic tests + Track 3 production hardening tests pass with zero regressions).
