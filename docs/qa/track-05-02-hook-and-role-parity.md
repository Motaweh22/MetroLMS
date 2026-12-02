# Track 5 — BUG-020: React Hook Correctness & SecurityAuditPage Role Parity

> **Document ID:** `track-05-02-hook-and-role-parity`
> **Bug ID:** `BUG-020`
> **Date:** 2026-12-02

---

| Field | Details |
| :--- | :--- |
| **Bug ID** | `BUG-020` |
| **Feature** | `MyCoursesPage` React Hook lifecycle & `SecurityAuditPage` role/permission parity |
| **Root Cause** | (1) `MyCoursesPage.tsx` had no mounted/request-sequence cancellation guard in `loadEnrolledCourses` (unmounting or switching `previewRole` mid-flight could commit stale state). (2) `SecurityAuditPage.tsx` ignored `isLoading` from `useAuth()`, flashing `unauthorized-audit-view` during auth bootstrap, lacked stale-request sequence guards across filter/page changes, and did not distinguish backend `403 Forbidden` from generic errors. |
| **Frontend Changes** | [`MyCoursesPage.tsx`](../../frontend/src/pages/MyCoursesPage.tsx) (verified all hooks run unconditionally before early `Navigate`, added `requestSeqRef` + `isMountedRef` stale-response & unmount guards); [`SecurityAuditPage.tsx`](../../frontend/src/pages/SecurityAuditPage.tsx) (added `isAuthLoading` spinner before role guard, `requestSeqRef` + `isMountedRef`, and `403` `isForbiddenFromApi` handling). |
| **API Contract** | `GET /api/enrollments/my`, `GET /api/admin/audit` (`audit.view_system_logs` enforced server-side by Django for `developer`, `super_admin`, `admin`, `assistant_admin`). |
| **Async Behavior** | Sequence-guarded async fetches ignore superseded responses and unmount commits cleanly. |
| **Security** | Backend Django `AuditLogListView` remains authoritative; unauthorized `403` responses render the forbidden view instead of stale entries. |
| **Tests Added / Verified** | Existing `security-audit-super-admin-access.test.tsx`, `super-admin-parity-and-hooks-fix.test.tsx`, plus live Playwright Chromium & Chrome E2E (`e2e/courses/` & `e2e/workflows/`). |
| **Browser Verification** | Verified live in Playwright Chromium and real Google Chrome against Django + Microsoft SQL Server. |
| **Remaining Risks** | None within Track 5 scope. |
| **Status** | **FIXED** |
