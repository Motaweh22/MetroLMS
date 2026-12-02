# MetroLMS — Phase 8: Prioritized Stabilization Roadmap (`08-stabilization-roadmap.md`)

> **Strategy:** Stabilize MetroLMS from the inside out across 8 dependency-ordered tracks. Every track preserves Django + Microsoft SQL Server (`D-DB-01`), Modular Monolith feature boundaries, and session/CSRF auth (`D-AUTH-01`), eliminating all critical security vulnerabilities and broken contracts before production release.

---

## Track 1 — Critical Security & Data-Exposure Fixes (**COMPLETED IN SPRINT 1 — Backend/Unit Verified; Browser E2E Pending Track 6**)

- **Items Addressed:** `BUG-001` (Login/Logout CSRF — **FIXED**), `BUG-002` (Test-Card Env Isolation & MSW `inMemoryStore` removal — **PARTIALLY FIXED**, `USR_DEV_001` / Track 3 server settings remain), `BUG-003` (Self-Enrollment Bypass — **FIXED**), `BUG-004` (Media IDOR & repair binding — **FIXED**), `BUG-005` (Draft Leakage — **FIXED**), `BUG-006` (Iframe XSS & `safeUrl` `//` bypass — **FIXED**), `BUG-016` (`X-Forwarded-For` rate-limit spoofing — **FIXED**).
- **Root Causes:** Missing `@method_decorator(csrf_protect)` on `AllowAny` auth views; missing eligibility/ownership checks in enrollment & media services; serializers preferring `CourseDraft` over `PublishedCourseVersion`; substring `.includes()` checks inside privileged `allow-scripts allow-same-origin` iframes and naive `/` handling in `safeUrl.ts`; leftmost `X-Forwarded-For` trust.
- **Affected Modules:** Remediated across `auth.py`, `login_rate_limit.py`, `learning.py`, `learning_service.py`, `media_service.py`, `course_service.py`, `groups.py`, `serializers/courses.py`, `views/courses.py`, `seed_demo_roles.py`, `safeUrl.ts`, `ReviewContentPreview.tsx`, `DocumentViewer.tsx`, `GroupMaterialViewerModal.tsx`, `ItemEditorModal.tsx`, `useWhatsAppContacts.ts`, `vite.config.ts`, `Dockerfile.windows`, `start-production.bat`. See [`docs/qa/sprint-01-security-remediation.md`](sprint-01-security-remediation.md).
- **Acceptance Criteria Status:** `64/64` Django + SQL Server tests (`test_MetroLMS`) pass; `39/39` targeted Vitest security/embed tests pass; genuine `vite build` contains `0` `MetroTest@2026`/`ROLE_TEST_ACCOUNTS`/`inMemoryStore` strings while `--mode staging` retains Test Cards. Interactive live Chrome E2E (`BUG-025`) remains deferred to Track 6.

---

## Track 2 — Broken Frontend ↔ Backend Contract Reconciliation (**COMPLETED IN SPRINT 2 — `BUG-011` Blocked on Owner Decision; `BUG-024` & Browser E2E Pending Tracks 6–7**)

- **Items Addressed:** `BUG-007` (**FIXED**), `BUG-008` (**FIXED**), `BUG-009` (**FIXED**), `BUG-010` (**FIXED** — Quiz UI & grading enforcement), `BUG-011` (**BLOCKED** — `reset-lab` legacy MSW fixture needs Owner decision), `BUG-012` (**FIXED** — Group Meetings `PUT`), `BUG-013` (**FIXED** — `comments-toggle` + migration `0012`), `BUG-014` (**FIXED** — `D-07` removal grant reconciliation), `BUG-015` (**FIXED** — Hidden Group Materials server-side filter), `BUG-019` (**FIXED** — Archived groups excluded from `/my` & real `/check-auto-renewal`). See [`docs/qa/sprint-02-contract-remediation.md`](sprint-02-contract-remediation.md) and [`docs/qa/sprint-02-api-contract-matrix.md`](sprint-02-api-contract-matrix.md).
- **Root Causes:** Independent Phase 12 backend evolution without contract integration testing against `frontend/src/features/*/services/*.ts`, leaving stubbed endpoints (`comments-toggle`, `check-auto-renewal`, `ApprovalDecisionView` `executor_fn=None`) and schema key mismatches (`enrollmentCode` vs `token`, `enabled` vs `capabilityKey`, `PUT` `{resources}`).
- **Affected Modules:** `backend/apps/governance/`, `backend/apps/identity/api/views/permissions.py`, `backend/shared/permissions/drf_permissions.py`, `backend/apps/groups/`, `backend/apps/courses/`, `backend/apps/learning/`, `backend/apps/organization/api/views/`, and corresponding `frontend/src/features/*`.
- **Proposed Fixes:**
  1. Register real action dispatcher (`executor_fn`) per `PendingApprovalRequest.action_type` and allow `requires_approval` routes to return `202 Accepted` (`INV-R9`).
  2. Standardize `GroupQrJoinView` & `groupsApi.joinGroupByQR` on `token` (supporting/deprecating alias if needed); align Delegated Authority grant/revoke API (`capabilityKey` + toggle/revoke endpoint).
  3. Build dedicated Quiz player UI in `LearningPlayerPage` submitting to `POST .../quiz/submit` and forbid `/items/:id/complete` from marking `QuizDefinition` items done without passing attempt.
  4. Persist `commentsEnabled` on `Course` model and block `POST .../comments` when disabled (`403`/`409`).
  5. Wire `AdminGroupMemberDeleteView.delete` (`D-07`) to execute `revoke_group_enrollment_grant` for `removeCourseIds`; filter `isVisible=False` server-side for trainees; hide archived groups from `/api/groups/my`; implement real `renew_training_group` & `check-auto-renewal`; route `GroupMeetingsTab` saves to resource endpoints; implement or remove `reset-lab`.
- **Dependencies:** Track 1 (authorization rules).
- **Required Tests:** End-to-end HTTP integration tests executing real frontend payloads directly against SQL Server (`test_MetroLMS`) verifying DB state transitions (never mocking DB side effects).
- **Regression Risks:** Existing backend tests using legacy payload keys (`token`, `PUT`) must stay aligned with updated API contract and OpenAPI spec.
- **Acceptance Criteria:** Zero `400`/`404`/no-op responses across all active frontend service callers; all DB mutations verified in SQL Server.

---

## Track 3 — Production Build Hygiene, Mock Removal & Server Hardening (**COMPLETED IN TRACK 3 — Backend/Build Verified; Browser E2E Pending Track 6**)

- **Items Addressed:** `BUG-002` (**FIXED** — Developer account/label preserved under server-side Django auth, synthetic `USR_DEV_001`/`USR_TEST_*`/`mock_jwt_` tree-shaken from production, Test Cards isolated to dev/staging), `BUG-017` (**FIXED** — `start-production.bat`, `Dockerfile.windows`, `docker-compose.windows.yml`, `production.py` fail-fast validation, safe HSTS, `ContentSecurityPolicyMiddleware`, `SensitiveDataRedactingFilter` structured `LOGGING`, `whitenoise==6.12.0` + `collectstatic`). See [`docs/qa/track-03-production-hardening.md`](track-03-production-hardening.md) and [`docs/qa/production-environment-matrix.md`](production-environment-matrix.md).
- **Acceptance Criteria Status:** `6/6` Track 3 Django + SQL Server tests pass (`89/89` total backend tests verified against `test_MetroLMS`); `manage.py check --settings=config.settings.production` (`0` issues) & `collectstatic` (`27` files) pass; dual `vite build` passes with `STAGING_HAS_CARDS=True`, `PROD_HAS_CARDS=False`, `PROD_HAS_DEV_LABEL=True`, and `verify-production-cleanliness.mjs` exiting `0` (`63` assets, `0` violations). Live Chrome/Playwright E2E (`BUG-025`) remains pending Track 6.

---

## Track 4 — Backend Concurrency, Database & Performance Stabilization (**COMPLETED IN TRACK 4 — Real Microsoft SQL Server Concurrency & Hygiene Verified**)

- **Items Addressed:** `BUG-021` (**FIXED** — `D-01` user deletion locks `User`, auto-cancels open `PendingApprovalRequest` rows, preserves `D-02`/`D-03`/audit logs), `BUG-022A` (**FIXED** — `archive-zip` rejects revoked enrollments early with `403`; frontend `BUG-022B-D` explicitly scoped to Track 5), `BUG-023` (**FIXED** — removed unintended `GET` writes across 4 views, added verified SQL Server `WITH (ROWLOCK, UPDLOCK)` locking & parent->child lock ordering across `course_service`, `learning_service`, `group_service`, `governance_service`, `job_runner`, added `shared/db/query_utils.py` with `chunk_size=900` SQL Server `__in` chunking & backward-compatible optional pagination, and eliminated verified N+1 loops).
- **Acceptance Criteria Status:** `10/10` Track 4 real Microsoft SQL Server tests (including 5 multi-threaded `TransactionTestCase` + `threading.Barrier(2)` concurrency proofs) + `17/17` Sprint 2 & Track 3 regression tests passed (`27/27` total on `test_MetroLMS`, `0` Django check issues, `0` schema migrations required). See [`docs/qa/track-04-final-acceptance-report.md`](track-04-final-acceptance-report.md) and [`docs/qa/track-04-database-integrity-matrix.md`](track-04-database-integrity-matrix.md).

---

## Track 5 — Frontend Hooks, Race Conditions, Auth Timing & UI UX Hardening (**COMPLETED IN TRACK 5 — 35-File Vitest + Live Chromium & Real Chrome Verified**)

- **Items Addressed:** `BUG-020` (**FIXED** — `MyCoursesPage` hook order + async stale-request guards, `SecurityAuditPage` auth-loading spinner + `403` parity), `BUG-022B` (**FIXED** — `DocumentViewer` same-origin credential scoping, `AbortController`, fail-fast `401`/`403`, distinct error states, `data:text/html`/`svg` rejection), `BUG-022C` (**FIXED** — removed silent local `blob:` / metadata-only upload fallbacks in `MetadataEditor` & `GroupUploadFilesModal`), `BUG-022D` (**FIXED** — removed `/dev-media/test-video.mp4` fallback in `ItemEditorModal`), `BUG-019` frontend (**FIXED** — hardened `useAutoRenewalScheduler` lock release, 30s visibility cooldown, `401`/`403` halt), and `AuthContext` boot timing (**FIXED** — aligned 12s safety timer > 10s `/api/auth/me` timeout & guarded all four `finally { setIsLoading(false); }` blocks with `opId`).
- **Acceptance Criteria Status:** `TYPECHECK=0`, `LINT=0` (`0` errors, `11` Fast Refresh hints), `UNIT=0` (`35/35` pure Vitest files, `416/416` tests passing), `BUILD=0`, `CLEAN=0` (`64/64` production assets), Playwright Chromium **`11/11`**, Real Google Chrome **`11/11`** against live Django (`production.py`) + Microsoft SQL Server. See [`docs/qa/track-05-final-acceptance-report.md`](track-05-final-acceptance-report.md).

---

## Track 6 — Static Type-Safety, Linting & Real Test Suite Expansion (**COMPLETED IN TRACK 6 — Production CI + 34 Pure Unit Suites + Live Chromium/Chrome E2E Verified**)

- **Items Addressed:** `BUG-018` (**FIXED** — `typecheck:prod` `0` errors, `Demo/mocks/` `0` errors, `lint:prod` `0` errors / `11` Fast Refresh hints, `test:unit` `34/34` pure non-MSW files / `410/410` tests passing; `76` retired legacy MSW prototype tests preserved on disk and transparently excluded), `BUG-025` (**FIXED** — Playwright `1.65.2` + Chromium `159.0.8154.6` & host Google Chrome `158.0.8127.37` passing `11/11` in both browsers against live Django `production.py` + Microsoft SQL Server).
- **Artifacts & CI:** Created `frontend/tsconfig.prod.json`, `frontend/vitest.unit.config.ts`, `frontend/playwright.config.ts`, `frontend/e2e/{helpers,auth,courses,workflows}/*`, `.github/workflows/frontend-ci.yml`, and `docs/qa/track-06-*.md`.
- **Acceptance Criteria Status:** `TYPECHECK=0`, `LINT=0`, `UNIT=0` (`34/34` files, `410/410` tests), `BUILD=0`, `CLEAN=0` (`64/64` production assets), `PW_CHROMIUM_EXIT=0` (`11/11`), `PW_CHROME_EXIT=0` (`11/11`), and Sprint 2 + Track 3 backend regression suite `17/17` passed on Microsoft SQL Server. See [`docs/qa/track-06-final-acceptance-report.md`](track-06-final-acceptance-report.md).

---

## Track 7 — Governance, Roadmap & Data Dictionary Alignment (**COMPLETED IN TRACK 7 — `CP-014` & Live SQL Server Schema / OpenAPI Verified**)

- **Items Addressed:** `BUG-024` (**FIXED** — synchronized `CURRENT.md`, `active-roadmap.md` §0, `checkpoints/README.md` + immutable `CP-014`, `data-dictionary.md` with verified `57` custom SQL Server tables / `43` applied migrations addendum, and `openapi-specification.yaml` `v0.7.0-aligned` excluding unsupported `BUG-011` `reset-lab`).
- **Acceptance Criteria Status:** Read-only live SQL Server (`MetroLMS`) & Django introspection verified; OpenAPI structural check passed (`0` duplicate paths, `0` missing `$ref`s); zero source-code edits or migrations; all 7 Track 7 QA deliverables published (`docs/qa/track-07-final-acceptance-report.md`). Track 8 remains `PENDING` and `BUG-011` remains `BLOCKED`.

---

## Track 8 — Pre-Production Exit Gate Verification (**AUDIT COMPLETED — RELEASE VERDICT: `NO-GO — Not Eligible for Production Release`**)

- **Independent Re-Verification Executed (`2026-12-02`):**
  1. **Backend & Microsoft SQL Server:** `manage.py check --settings=config.settings.production` (`0` issues), `showmigrations --plan` (`0` unapplied of `43` custom migrations), and `27/27` full SQL Server regression tests passed in `322.121s` (`10/10` Track 4 concurrency/hygiene + `11/11` Sprint 2 + `6/6` Track 3).
  2. **Frontend CI & Dual-Build Cleanliness:** `typecheck:prod` (`0` errors), `lint:prod` (`0` errors, `11` Fast Refresh hints), `test:unit` (`35/35` files, `416/416` tests), `dist-prod` (`64/64` assets clean, `0` violations), and `dist-staging` (`STAGING_HAS_CARDS=True`).
  3. **Full Browser E2E (Real Django `production.py` + Live SQL Server):** Playwright Chromium **`11/11` passed (`2.1m`)** and Real Google Chrome **`11/11` passed (`2.7m`)** (`TRACK8_PW_GATE: CHROMIUM=0 CHROME=0`).
  4. **Governance & Contracts:** `57/57` custom SQL Server tables documented in `data-dictionary.md`; `openapi-specification.yaml` (`v0.7.0-aligned`, `100%` public/auth ops documented).
- **Why Release Verdict Remains `NO-GO` (`CP-015` Reserved):** Four High-severity blockers remain open — **`BUG-011`** (Reset Content Lab Owner decision), **`OPS-01`** (SQL Server backup schedule & verified restore drill), **`OPS-02`** (dedicated external Windows Server IIS ARR TLS host & 6h Task Scheduler verification), and **`REL-01`** (clean committed & tagged release artifact). See [`docs/qa/track-08-final-executive-report.md`](track-08-final-executive-report.md).
