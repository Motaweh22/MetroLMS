# Track 9 — Complete Bug Register & Root Cause Analysis

> **Document ID:** `track-09-bug-register-and-root-cause`
> **Date:** `2026-12-02`
> **Rule:** Every defect found during Track 9 (plus Owner-authorized closure of `BUG-011`) is documented below with exact reproduction steps, **root cause ("why it happened")**, fix applied, and verification evidence.

---

## 1. Defects Resolved in Track 9

### 1. `T9-BUG-001` — `assistant_admin` Received `403 Forbidden` Opening Comment Moderation Page (**High — FIXED & VERIFIED**)
- **Discovered In:** Batch 1 (`batch1-route-rbac-rtl.spec.ts`, check `#103`).
- **Affected Page & Role:** `/admin/comment-moderation` (`CommentModerationPage.tsx`) as **`assistant_admin`**.
- **Symptom:** Clicking **"إدارة التعليقات"** in the `assistant_admin` sidebar immediately triggered three failed network requests and an error toast:
  - `GET /api/admin/comments/reported` → `403 Forbidden`
  - `GET /api/admin/comments/summary` → `403 Forbidden`
  - `GET /api/admin/comments` → `403 Forbidden`
- **Root Cause (Why It Happened):**
  - In `backend/apps/courses/api/views/courses.py`, the three **read-only `GET`** views (`AdminCommentsListView`, `AdminCommentsReportedView`, `AdminCommentsSummaryView`) used `permission_classes = [IsAuthenticated, has_capability("comments.ignore_report")]`.
  - Under MetroLMS's dual-control governance model, `comments.ignore_report` is a **mutating** capability that `assistant_admin` does *not* hold by default (comment mutations require approval unless explicitly delegated). Meanwhile, the sidebar, router (`allowedRoles`), and `CommentModerationPage.tsx` intentionally grant `assistant_admin` read access to view comments and stage moderation requests. Copy-pasting the mutation capability onto the `GET` endpoints broke read access for `assistant_admin`.
- **Fix Applied:**
  - Updated `AdminCommentsListView`, `AdminCommentsReportedView`, and `AdminCommentsSummaryView` in [`backend/apps/courses/api/views/courses.py`](../../../backend/apps/courses/api/views/courses.py) to check `request.user.role_id in REVIEWER_ROLES` (`developer`, `super_admin`, `admin`, `assistant_admin`), while preserving `has_capability("comments.ignore_report")` on the mutating `AdminCommentModerationView`.
- **Verification Evidence:**
  - Re-tested live in Batch 2 (`Scenario A`): `assistant_admin` opened `/admin/comment-moderation` and received **`[200, 200, 200]`** across all three endpoints with `0` `403`s and `0` `pageErrors`.

---

### 2. `BUG-011` — Legacy Reset Content Lab Button (`404 Not Found`) (**High — CLOSED BY OWNER OPTION A**)
- **Owner Decision (`2026-12-02`):** Owner explicitly approved **Option A** (remove deprecated legacy MSW-only button and client API call).
- **Root Cause (Why It Happened):**
  - During early frontend-only prototyping (MSW era), a synthetic test course (`CONTENT_TEST_LAB_COURSE_ID`) used a mock `POST /api/lecturer/courses/:courseId/reset-lab` handler. When the real Django + SQL Server backend was implemented, no such endpoint or feature existed, leaving a dead button ("إعادة ضبط المعمل") in `CourseBuilderPage.tsx`.
- **Fix Applied:**
  - Removed the button, confirmation dialog, state, and handlers from [`frontend/src/pages/CourseBuilderPage.tsx`](../../../frontend/src/pages/CourseBuilderPage.tsx).
  - Removed `resetContentLab` from [`frontend/src/features/course-builder/services/builderApi.ts`](../../../frontend/src/features/course-builder/services/builderApi.ts).
- **Verification Evidence:**
  - `npm run typecheck:prod` (`0` errors), `npm run lint:prod` (`0` errors), and Batch 2 live browser assertion `expect(page.getByTestId('reset-test-lab-btn')).toHaveCount(0)` **PASSED**.

---

## 2. Remaining Release Blockers (Operational / Infrastructure — Not Code Bugs)

With `BUG-011` and `T9-BUG-001` both **FIXED & VERIFIED**, **0 application code bugs** remain open. Only the 3 non-code operational/release prerequisites from Track 8 remain before Production `GO`:
1. **`OPS-01` (DBA/DevOps):** SQL Server automated backup schedule & documented restore drill.
2. **`OPS-02` (Infra/DevOps):** Target external Windows Server staging host behind IIS ARR + TLS (`HTTPS`, `Secure` cookies, HSTS, and 6-hour Windows Task Scheduler renewal job).
3. **`REL-01` (Release Manager):** Clean commit & immutable tag of the verified release candidate once authorized.
