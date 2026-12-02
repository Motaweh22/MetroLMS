# Track 4 — Authoritative Bug Inventory & Scope Reconciliation

> **Document ID:** `track-04-00-scope-reconciliation`
> **Track:** Track 4 — Backend Concurrency, Transaction Safety & Database Hygiene
> **Date:** 2026-12-02
> **Branch:** `release-clean` (`120` working-tree entries; `89` tracked files modified across Sprints 1–2, Track 3, Track 6, WhatsApp & Refresher fixes — all preserved untouched)

---

## 1. Authoritative Bug Mapping (`07-prioritized-bug-backlog.md`)

| Backlog ID | Severity | Track 4 Ownership | Exact Authoritative Scope |
| :--- | :--- | :--- | :--- |
| **`BUG-021`** | **Medium** | **100% Track 4** | **D-01 User Deletion Lifecycle:** Deleting a user (`DELETE /api/admin/users/:id`) must atomically cancel open `PendingApprovalRequest` rows, deactivate/delete `DelegatedAuthority` & permission overrides, remove `WhatsAppContact` assignments, clean up group/enrollment/progress/certificate/notification rows per `D-01`, anonymize comments per `D-02`, enforce primary lecturer guard per `D-03`, record `DeletedUserTombstone`, and strictly retain immutable `AuditLogEntry` rows. |
| **`BUG-022`** | **Medium** | **SPLIT — Backend Portion ONLY in Track 4** | See Section 2 below for exact Track 4 vs Track 5 split. |
| **`BUG-023`** | **Medium (Architecture Risk)** | **100% Track 4** | **Concurrency, Transaction Safety, GET Side-Effects & SQL Server Hygiene:** (1) `MyGroupsView.get` & `NotificationsListView.get` inserting `NotificationItem` rows on HTTP `GET`; (2) Missing `transaction.atomic()` + SQL Server row-level locking (`select_for_update()`) & idempotency on critical concurrent workflows (`decide_course_review`, `save_course_draft`, `decide_pending_approval`, `enroll_user_in_course`, `renew_training_group`, `run_scheduled_job_with_idempotency`, `submit_quiz_attempt`, `mark_lesson_complete`, `delete_user_permanently`, `set_delegated_authority`, QR join); (3) Unpaginated collection endpoints (`14+` list views) & N+1 queries; (4) Unbounded SQL Server `__in` queries exceeding ODBC 2100-parameter limit. |
| **`BUG-011`** | **High** | **OUT OF SCOPE — REMAINS `BLOCKED`** | Legacy Reset Lab (`POST /api/lecturer/courses/:id/reset-lab`) remains `BLOCKED` pending Owner decision. Track 4 must not invent or delete it. |
| **`BUG-020` / `BUG-024`** | **Medium / Low** | **OUT OF SCOPE (Tracks 5 & 7)** | `BUG-020` (Frontend `SecurityAuditPage`/`MyCoursesPage` hooks) belongs to Track 5; `BUG-024` (Governance/Data Dictionary sync) belongs to Track 7. |

---

## 2. Explicit `BUG-022` Conflict Resolution (Track 4 vs Track 5)

In `docs/qa/07-prioritized-bug-backlog.md` (line 36), `BUG-022` ("Archive ZIP & Upload UX Fallbacks") combines **one backend authorization/data-integrity defect** and **three frontend UX fallback defects**:

| Sub-Item | Layer | File / Endpoint | Assigned Owner | Action in Track 4 |
| :--- | :--- | :--- | :--- | :--- |
| **`BUG-022A`** | **Backend** | `POST/GET /api/courses/:id/archive-zip` (`backend/apps/courses/api/views/courses.py`) | **Track 4 (THIS TRACK)** | Reject trainees whose enrollment is `Revoked` (or missing/inactive) early with `403 Forbidden` before reaching media assembly, with SQL Server regression test. |
| **`BUG-022B`** | **Frontend** | `DocumentViewer.tsx` (`fetch` credentials / retry state) | **Track 5** | **Do not modify in Track 4.** |
| **`BUG-022C`** | **Frontend** | `MetadataEditor.tsx` & `GroupUploadFilesModal.tsx` (silent local `blob:` upload fallbacks) | **Track 5** | **Do not modify in Track 4.** |
| **`BUG-022D`** | **Frontend** | `ItemEditorModal.tsx` (`/dev-media/test-video.mp4` fallback) | **Track 5** | **Do not modify in Track 4.** |

---

## 3. Preserved Architectural & Product Guardrails

- **Database:** Live Microsoft SQL Server (`ENGINE: mssql`, `Django 5.2.19`, `mssql-django`). Zero PostgreSQL or SQLite substitutions.
- **Developer Account (`"مطور النظام"`):** Preserved intact with server-side Django authorization.
- **Test Cards (all 6):** Preserved in dev/testing/staging; excluded from genuine production.
- **Git Safety:** No `git reset --hard`, no `git clean`, no branch switches, no unauthorized commits.
- **Production Verdict:** MetroLMS remains **`NOT READY FOR PRODUCTION`** upon Track 4 completion until Tracks 5, 7, 8 and `BUG-011` are resolved.
