# Track 9 — Batch 1: Full Route, Role Visibility, Console, Network & RTL/Mobile Sweep Report

> **Document ID:** `track-09-batch-1-route-rbac-rtl-report`
> **Date:** `2026-12-02`
> **Environment:** Live Django `config.settings.production` (Waitress `:8009`) + Microsoft SQL Server 2025 (`MetroLMS`) + Vite Staging Preview (`:4174`), Playwright Chromium.
> **Spec:** [`frontend/e2e/track09/batch1-route-rbac-rtl.spec.ts`](../../../frontend/e2e/track09/batch1-route-rbac-rtl.spec.ts)

---

## 1. Execution Summary

- **Total Checks Executed:** `146` route × role × viewport inspections across all **6 canonical roles** (`developer`, `super_admin`, `admin`, `assistant_admin`, `lecturer`, `trainee`) plus `anonymous` public/error routes.
- **Uncaught JS Exceptions (`pageerror`):** **`0`** across all 146 checks.
- **HTTP `5xx` Server Errors:** **`0`** across all 146 checks.
- **RTL Direction (`dir="rtl"`):** **`100%`** compliant across all checked Desktop (`1440×900`) and Mobile (`390×844`) views.
- **Horizontal Layout Overflow (`> 4px`):** **`0` violations** (`0px` overflow across all Desktop & Mobile views).
- **Broken Images (`naturalWidth === 0`):** **`0`** across all checked views.
- **Stuck Loading States:** **`0`** across all checked views.

---

## 2. Sidebar Navigation Visibility Audit (Verified per Role)

| Role | Visible Sidebar Navigation Links | Visibility Verdict |
| :--- | :--- | :---: |
| **`developer`** | لوحة المتابعة، **نظام التصميم**، دليل الدورات، دوراتي، مجموعاتي، إدارة المجموعات، منشئ المحتوى، الاعتمادات والجودة، مسارات الإدارات، إدارة المستخدمين، الصلاحيات، سجل الرقابة، إدارة التعليقات | **PASS** (Only role seeing `نظام التصميم` / `/design-system`) |
| **`super_admin`** | لوحة المتابعة، دليل الدورات، دوراتي، مجموعاتي، إدارة المجموعات، منشئ المحتوى، الاعتمادات والجودة، مسارات الإدارات، إدارة المستخدمين، الصلاحيات، سجل الرقابة، إدارة التعليقات | **PASS** (`نظام التصميم` concealed) |
| **`admin`** | Same as `super_admin` (`12` links) | **PASS** (`نظام التصميم` concealed) |
| **`assistant_admin`** | Same `12` links (governed mutations route to `202` approval) | **BUG FOUND → FIXED (`T9-BUG-001`)** |
| **`lecturer`** | لوحة المتابعة، دليل الدورات، دوراتي، مجموعاتي، منشئ المحتوى | **PASS** (Zero admin links exposed) |
| **`trainee`** | لوحة المتابعة، دليل الدورات، دوراتي، مجموعاتي | **PASS** (Zero lecturer/admin/dev links exposed) |

---

## 3. Defects & Observations Discovered in Batch 1

### A. Confirmed Defect — **`T9-BUG-001` (High — FIXED Immediately)**
- **Affected Role & Page:** `assistant_admin` on `/admin/comment-moderation` (`CommentModerationPage.tsx`).
- **Observed Symptom:** Opening `/admin/comment-moderation` from the sidebar triggered **three `403 Forbidden` responses**:
  - `GET /api/admin/comments/reported` → `403`
  - `GET /api/admin/comments/summary` → `403`
  - `GET /api/admin/comments` → `403`
- **Root Cause (Why it happened):** In `backend/apps/courses/api/views/courses.py`, the three **read-only `GET`** views (`AdminCommentsListView`, `AdminCommentsReportedView`, `AdminCommentsSummaryView`) were mistakenly decorated with `has_capability("comments.ignore_report")` — a *mutating* capability that `assistant_admin` does not hold by default (because comment mutations require dual-control approval). Meanwhile, the sidebar, router (`allowedRoles`), and `CommentModerationPage.tsx` intentionally grant `assistant_admin` read access to moderate/stage actions.
- **Fix Applied:** Updated `AdminCommentsListView`, `AdminCommentsReportedView`, and `AdminCommentsSummaryView` in `backend/apps/courses/api/views/courses.py` to enforce `request.user.role_id in REVIEWER_ROLES` (`developer`, `super_admin`, `admin`, `assistant_admin`), while keeping `has_capability("comments.ignore_report")` strictly on the mutating `AdminCommentModerationView`.
- **Verification:** Re-verified in Batch 2 (`Scenario A`) with `assistant_admin` opening `/admin/comment-moderation` with zero `403` responses.

### B. Verified Security Behavior (Not Bugs)
- **`lecturer` & `trainee` visiting `/users/2` (`MemberProfilePage`):** Backend `GET /api/users/2/overview` correctly returned `403 Forbidden` because user `2` is `super_admin`, preventing unauthorized profile enumeration.
- **Anonymous visitors on `/login`, `/403`, `/404`, `/500`:** `AuthContext` probes `GET /api/auth/me` once on mount and receives `401 Unauthorized` (expected unauthenticated session check; zero JS exceptions).
- **`developer` on `/design-system`:** Page rendered cleanly (`8,851` chars, `0` `pageErrors`, `0` `5xx`); Chromium logged one non-blocking `Permissions policy violation: unload` browser warning from an internal showcase preview.

---

## 4. Parameterized Course & Group Routes Hand-Off to Batch 2

During Batch 1 static discovery, the live `MetroLMS` database contained `1` published course (`10019`) and `0` active groups. All parameterized course and group routes (`/courses/:id`, `/courses/:id/learn`, `/lecturer/builder/:id`, `/lecturer/performance/:id`, `/admin/review/:id`, `/my-groups/:id`, `/admin/groups/:id`, `/admin/groups/:id/monitoring`) are therefore thoroughly exercised against **freshly created real SQL Server records** in **Batch 2** (`03-batch-2-crud-and-workflows-report.md`).
