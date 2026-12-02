# Track 4 — Backend Concurrency & Transaction Audit

> **Document ID:** `track-04-01-concurrency-audit`
> **Track:** Track 4 — Backend Concurrency, Transaction Safety & Database Hygiene
> **Date:** 2026-12-02
> **Database Engine Verified:** Microsoft SQL Server (`ENGINE: mssql`, `Django 5.2.19`, `mssql-django`)

---

## 1. Verified SQL Server Row-Locking Semantics (`mssql-django`)

Direct SQL generation inspection inside `transaction.atomic()` against the configured `mssql` backend confirmed:

- `QuerySet.select_for_update()` -> `SELECT ... FROM [table] WITH (ROWLOCK, UPDLOCK)`
- `QuerySet.select_for_update(nowait=True)` -> `SELECT ... FROM [table] WITH (NOWAIT, ROWLOCK, UPDLOCK)`
- `QuerySet.select_for_update(skip_locked=True)` -> `SELECT ... FROM [table] WITH (ROWLOCK, UPDLOCK, READPAST)`
- Calling `select_for_update()` outside `transaction.atomic()` raises `TransactionManagementError` (`mssql/compiler.py:456`).

**Lock Ordering Invariant Established for Track 4:** Always lock parent entities before child rows (e.g. `Course` before `CourseReviewSubmission`/`CourseDraft`, `TrainingGroup` before `GroupRenewalCycle`/`GroupMembership`, `Enrollment` before `CourseAttempt`/`LessonProgress`, `User` before cascade cleanup) to prevent SQL Server deadlock cycles (Error 1205).

---

## 2. Verified Concurrency Findings

| # | Severity | Endpoint / Service | Models Involved | Verified Risk | Proposed Fix |
|---:|---|---|---|---|---|
| **C-01** | **Critical** | `decide_course_review` (`course_service.py:515`) & `submit_course_for_review` (`course_service.py:474`) | `Course`, `CourseReviewSubmission`, `CourseDraft`, `PublishedCourseVersion` | No `select_for_update()` on `Course` or `CourseReviewSubmission`. Concurrent approvals compute duplicate `max_ver + 1` -> unhandled `IntegrityError` (`uq_pubver_course_vernum`). Also holds transaction open during `_notify_eligible_trainees_on_publish` bulk insert. | Lock `Course` then `CourseReviewSubmission` with `select_for_update()`; reject duplicate `Pending` submissions in `submit_course_for_review`; defer notification fan-out to `transaction.on_commit()`. |
| **C-02** | **High** | `save_course_draft` (`course_service.py:188`) | `Course`, `CourseDraft`, `Module`, `LessonItem`, `QuizDefinition` | No `select_for_update()` on `Course`. Concurrent draft saves or simultaneous `decide_course_review` interleave deletes & inserts, risking partial snapshots or deadlocks. | Lock `Course` via `select_for_update()` at start of `@transaction.atomic`. |
| **C-03** | **Critical** | `run_scheduled_job_with_idempotency` (`infrastructure/scheduling/job_runner.py:29`) | `ScheduledJob`, `ScheduledJobRun` | Retry path (`L61-71`) reads `ScheduledJobRun` outside `transaction.atomic()` with no `select_for_update()`. Two concurrent workers retrying a `Failed` run both transition to `Running` and double-execute `fn()`. Disabled-job `Skipped` creation also lacks `IntegrityError` guard. | Wrap lookup + state transition in `transaction.atomic()` + `ScheduledJobRun.objects.select_for_update()`; guard `Skipped` insert against `IntegrityError`. |
| **C-04** | **High** | `enroll_user_in_course` (`learning_service.py:308`) | `Enrollment`, `EnrollmentSourceGrant`, `CourseAttempt` | First-time enrollment locks 0 rows (`enrollment is None`); simultaneous first enrollments collide on `uq_enrollment_user_course` with unhandled `IntegrityError`. | Wrap first-time `Enrollment.objects.create` in inner `transaction.atomic()` savepoint; on `IntegrityError`, re-lock existing `Enrollment` via `select_for_update()`. |
| **C-05** | **High** | `mark_refresher_extra_item_complete` (`learning_service.py:282`) | `CourseAttempt` | Reads active `CourseAttempt` without `select_for_update()` and mutates `refresher_completed_item_ids_json`. Concurrent completions overwrite each other (lost update). | Wrap in `@transaction.atomic` and lock `CourseAttempt` with `select_for_update()`. |
| **C-06** | **Medium** | `_lock_attempt_and_lesson` (`learning_service.py:548`) & `submit_quiz_attempt` (`assessment_service.py:34`) | `Enrollment`, `EnrollmentSourceGrant`, `CourseAttempt`, `LessonProgress` | Reads `Enrollment`/`EnrollmentSourceGrant` without locking `Enrollment`, racing against concurrent `revoke_group_enrollment_grant`. | Lock `Enrollment` via `select_for_update()` before verifying active grants. |
| **C-07** | **Medium** | `decide_join_request` (`group_service.py:259`) & `AdminGroupMembersView.post` (`groups.py:1045`) | `TrainingGroup`, `GroupRenewalCycle`, `GroupJoinRequest`, `GroupMembership` | Unlocked `GroupMembership.objects.get_or_create` & unlocked `active_cycle` read can collide on `uq_groupmembership_group_user` or enroll into an expiring cycle during `renew_training_group`. | Lock `TrainingGroup` via `select_for_update()` before reading `active_cycle` and creating membership (with savepoint `IntegrityError` handling). |
| **C-08** | **High** | `delete_user_with_d01_cascade` (`user_deletion_service.py:51`) | `User`, `DeletedUserTombstone`, `PendingApprovalRequest`, `Course` | No `select_for_update()` on `target_user`. Concurrent deletes collide on `DeletedUserTombstone.canonical_user_id` (`500`). Also fails to cancel open `PendingApprovalRequest` rows (`BUG-021`). | Lock `User` with `select_for_update()`; return clean not-found on second concurrent delete; atomically cancel open `PendingApprovalRequest` rows for the deleted user. |
| **C-09** | **Low** | `decide_pending_approval` (`governance_service.py:147`) & `approval_executors.py` | `PendingApprovalRequest`, `User`, `TrainingGroup`, `AuditLogEntry` | `except Exception:` silently swallowed failure details; `_exec_user_delete` and `_exec_group_remove_member` lacked `select_for_update()`. | Log failure reason + record in `AuditLogEntry`; add `select_for_update()` to `_exec_user_delete` and `_exec_group_remove_member`. |
