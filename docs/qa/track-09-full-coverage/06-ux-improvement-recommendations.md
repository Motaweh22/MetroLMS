# Track 9 — UX Improvement Recommendations (Non-Blocking Enhancements)

> **Document ID:** `track-09-ux-improvement-recommendations`
> **Date:** `2026-12-02`
> **Note:** These are **optional UX ergonomics improvements** observed during full-site navigation across all 6 roles. **None of these are functional defects**, and **no code changes have been made** for them — review and choose any you would like implemented.

---

## 1. High-Impact UX Recommendations

| ID | Area / Page | Current Experience | Proposed UX Improvement | Effort |
| :--- | :--- | :--- | :--- | :---: |
| **`UX-01`** | **Anonymous Auth Check (`/login`, `/403`, `/404`)** | `AuthContext` calls `GET /api/auth/me` on mount even on `/login`, producing a red `401 Unauthorized` message in browser DevTools Console for every logged-out visitor. | Return `{ authenticated: false, user: null }` with `200 OK` (or skip initial `/api/auth/me` probe when no `sessionid` hint exists / handle silently) to keep browser console 100% clean on `/login`. | Low |
| **`UX-02`** | **Add User Form (`AddUserForm.tsx`)** | `POST /api/admin/users` strictly requires `nationalId` (14 digits) and `dateOfBirth`, and rejects invalid Egyptian phones only after submit in some fields. | Add **live inline helper hints** (e.g. live 14-digit counter for National ID, auto-derive `dateOfBirth` and `gender` directly from the 14-digit Egyptian National ID!) — saves HR admins 30+ seconds per user and eliminates typo mismatches. | Medium |
| **`UX-03`** | **Course Builder → Publish Flow (`CourseBuilderPage.tsx`)** | After saving a draft, lecturers/admins must click Save, then Submit for Review, then navigate separately to Approvals / Review Studio to publish. | For `admin` / `super_admin` / `developer`, offer a direct **"حفظ ونشر مباشرة" (Save & Publish)** shortcut button in the header (while keeping Submit for Review for `lecturer` / `assistant_admin`). | Medium |
| **`UX-04`** | **Trainee Groups List (`TraineeGroupsPage.tsx`)** | When a trainee belongs to multiple groups, the page displays both a top summary carousel AND a full list below, duplicating the same group cards twice on desktop/mobile. | Consolidate into a single unified filterable grid with compact KPI pills at the top so trainees don't see duplicate group cards on the same screen. | Low |

---

## 2. Medium-Impact UX Recommendations

| ID | Area / Page | Current Experience | Proposed UX Improvement | Effort |
| :--- | :--- | :--- | :--- | :---: |
| **`UX-05`** | **Assistant Admin Sidebar Clarity** | `assistant_admin` sees the same 12 sidebar items as `admin`, even though mutations require dual-control approval (`202 Accepted`). | Add a subtle badge or tooltip (`يتطلب اعتماد`) on governed action buttons so assistant admins immediately understand why an action enters the approval queue rather than applying instantly. | Low |
| **`UX-06`** | **Course Performance & Group Monitoring Tables** | Admins viewing large trainee lists must scroll/search manually to spot overdue or behind-schedule trainees. | Add a one-click **"المتأخرون فقط" (Overdue Only)** quick-filter chip and CSV/Excel export button on `CoursePerformancePage` and `GroupMonitoringPage`. | Medium |
| **`UX-07`** | **Unused File Cleanup (`DashboardPreviewPage.tsx`)** | `DashboardPreviewPage.tsx` exists in `frontend/src/pages/` but is not mounted in `router/index.tsx`. | Remove or archive `DashboardPreviewPage.tsx` to keep `src/pages/` 1-to-1 with active routes. | Low |
