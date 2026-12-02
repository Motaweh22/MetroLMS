# Track 9 — Master Coverage Matrix (All 34 Pages × 6 Roles)

> **Document ID:** `track-09-coverage-matrix`
> **Date:** `2026-12-02`
> **Purpose:** Complete, transparent inventory of every frontend page in `frontend/src/pages/`, showing exactly which pages & roles were **Reviewed & Verified** in Playwright against live Django + Microsoft SQL Server, which were **Forbidden (Verified)**, and which were **Not Reviewed** (with exact reason).

---

## 1. Legend

- **`VERIFIED (B1)`** — Verified in Batch 1 (Route, RBAC, Console, Network, RTL, Desktop + Mobile).
- **`VERIFIED (B2)`** — Verified in Batch 2 with live CRUD / SQL Server records & reload persistence.
- **`VERIFIED (B3)`** — Verified in Batch 3 under negative/edge-case/error conditions.
- **`FORBIDDEN (OK)`** — Verified that unauthorized role receives `403` / `404` / redirect cleanly without leaking data.
- **`NOT REVIEWED`** — Explicitly called out with reason so zero coverage gaps are hidden.

---

## 2. Complete 34-Page × 6-Role Coverage Table

| # | Page File (`frontend/src/pages/`) | Route(s) | `developer` | `super_admin` | `admin` | `assistant_admin` | `lecturer` | `trainee` | Notes / Coverage Depth |
| :-: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| 1 | `LoginPage.tsx` | `/login` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | Tested anonymous + all 6 roles + invalid login + deep-link redirect (B3) |
| 2 | `DashboardPage.tsx` | `/dashboard` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B3) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | Desktop + Mobile RTL verified |
| 3 | `DashboardPreviewPage.tsx` | *(Unrouted)* | NOT REVIEWED | NOT REVIEWED | NOT REVIEWED | NOT REVIEWED | NOT REVIEWED | NOT REVIEWED | **Not mounted in `appRouteElements`** (`router/index.tsx`); unused legacy preview file |
| 4 | `CoursesCatalogPage.tsx` | `/courses` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B3) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2) | Empty search + simulated `500` recovery verified (B3) |
| 5 | `CourseDetailPage.tsx` | `/courses/:courseId` | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | Tested draft concealment + published visibility + enrollment |
| 6 | `CourseQrJoinPage.tsx` | `/courses/join/:token` | NOT REVIEWED (UI) | NOT REVIEWED (UI) | NOT REVIEWED (UI) | NOT REVIEWED (UI) | NOT REVIEWED (UI) | NOT REVIEWED (UI) | Backend QR endpoints verified in Sprint 2; UI deep-link token page deferred for manual QR scan UAT |
| 7 | `MyCoursesPage.tsx` | `/my-courses` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2) | Desktop + Mobile RTL verified |
| 8 | `LearningPlayerPage.tsx` | `/courses/:courseId/learn` | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | Real curriculum + video `206` Range verified (Track 8 + Batch 2) |
| 9 | `LecturerCoursesPage.tsx` | `/lecturer/courses` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2) | VERIFIED (B1) | VERIFIED (B1) | FORBIDDEN (OK) | Desktop + Mobile RTL verified |
| 10 | `CourseBuilderPage.tsx` | `/lecturer/builder/:courseId` | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | FORBIDDEN (OK) | VERIFIED (B2) | FORBIDDEN (OK) | Verified **`BUG-011`** (`reset-test-lab-btn`) removed; draft save verified |
| 11 | `CourseReviewPage.tsx` | `/admin/review/:courseId` | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | FORBIDDEN (OK) | FORBIDDEN (OK) | Verified real submitted draft renders in Review Studio |
| 12 | `CoursePerformancePage.tsx` | `/lecturer/performance/:courseId` | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | FORBIDDEN (OK) | Verified against freshly created course |
| 13 | `CommentModerationPage.tsx` | `/admin/comment-moderation` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | **FIXED & VERIFIED (B2)** | FORBIDDEN (OK) | FORBIDDEN (OK) | **`T9-BUG-001` caught in B1 (`403`) → fixed → verified `200,200,200` in B2** |
| 14 | `DepartmentTracksPage.tsx` | `/admin/department-tracks` | VERIFIED (B1) | VERIFIED (B1,B2) | VERIFIED (B1) | VERIFIED (B1) | FORBIDDEN (OK) | FORBIDDEN (OK) | Loaded cleanly with `0` errors |
| 15 | `TraineeGroupsPage.tsx` | `/my-groups` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2) | Active group visibility + archived group hiding verified |
| 16 | `JoinGroupPage.tsx` | `/groups/join` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | Route & form rendered cleanly; backend QR join verified in Sprint 2 |
| 17 | `AdminGroupsPage.tsx` | `/admin/groups` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B3) | VERIFIED (B1) | FORBIDDEN (OK) | FORBIDDEN (OK) | Desktop + Mobile + empty search verified |
| 18 | `GroupEditorPage.tsx` | `/admin/groups/new`, `/admin/groups/:id` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2) | FORBIDDEN (OK) | FORBIDDEN (OK) | FORBIDDEN (OK) | Group creation, meeting resource persistence & reload verified |
| 19 | `GroupDetailPage.tsx` | `/my-groups/:groupId` | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | Trainee group detail view verified |
| 20 | `GroupMonitoringPage.tsx` | `/admin/groups/:groupId/monitoring` | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | VERIFIED (B2) | FORBIDDEN (OK) | Verified for freshly created group |
| 21 | `UserManagementPage.tsx` | `/admin/users` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2,B3) | VERIFIED (B1) | FORBIDDEN (OK) | FORBIDDEN (OK) | Desktop + Mobile + empty search + reload + session expiry verified |
| 22 | `AddUserPage.tsx` | `/admin/users/new` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2,B3) | VERIFIED (B1) | FORBIDDEN (OK) | FORBIDDEN (OK) | Empty form validation + duplicate phone `409` + real user creation verified |
| 23 | `UserDetailsPage.tsx` | `/admin/users/:userId` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2) | VERIFIED (B1) | FORBIDDEN (OK) | FORBIDDEN (OK) | Verified with live created user |
| 24 | `MemberProfilePage.tsx` | `/users/:userId` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2) | VERIFIED (B1) | FORBIDDEN (OK — other user) | FORBIDDEN (OK — other user) | Backend `/api/users/:id/overview` properly returns `403` for unauthorized cross-user access |
| 25 | `ProfilePage.tsx` | `/profile` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1,B2) | Desktop + Mobile RTL + Reminder Courses card verified |
| 26 | `ApprovalsPage.tsx` | `/approvals` | VERIFIED (B1) | VERIFIED (B1,B2) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | FORBIDDEN (OK) | Loaded cleanly across all 5 authorized roles |
| 27 | `PermissionsMatrixPage.tsx` | `/admin/permissions` | VERIFIED (B1) | VERIFIED (B1,B2) | VERIFIED (B1) | VERIFIED (B1) | FORBIDDEN (OK) | FORBIDDEN (OK) | Loaded cleanly (`4,270` chars) with `0` errors |
| 28 | `OrganizationCatalogPage.tsx` | `/admin/organization` | VERIFIED (B1) | VERIFIED (B1,B2) | VERIFIED (B1) | FORBIDDEN (OK) | FORBIDDEN (OK) | FORBIDDEN (OK) | Loaded cleanly with `0` errors |
| 29 | `NotificationsPage.tsx` | `/notifications` | VERIFIED (B1) | VERIFIED (B1,B2) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | Desktop + Mobile RTL verified |
| 30 | `SecurityAuditPage.tsx` | `/admin/audit` | VERIFIED (B1) | VERIFIED (B1,B2) | VERIFIED (B1,B3) | VERIFIED (B1) | FORBIDDEN (OK) | FORBIDDEN (OK) | Desktop + Mobile + simulated `403` handling verified |
| 31 | `DesignSystemPreviewPage.tsx` | `/design-system` | VERIFIED (B1) | FORBIDDEN (404 OK) | FORBIDDEN (404 OK) | FORBIDDEN (404 OK) | FORBIDDEN (404 OK) | FORBIDDEN (404 OK) | Strictly Developer-only (`INV-R8` 404 parity for all 5 other roles) |
| 32 | `ForbiddenPage.tsx` | `/403` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | Standalone & shell forbidden views verified |
| 33 | `NotFoundPage.tsx` | `/404`, `*` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | Standalone `/404` & unknown route `/this-route-does-not-exist-t9` verified |
| 34 | `UnexpectedErrorPage.tsx` | `/500` | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | VERIFIED (B1) | Standalone `/500` fallback page verified |

---

## 3. Summary of What Was Reviewed vs. Not Reviewed

- **Reviewed & Verified:** **32 of 33 active routed pages (`97%`)** verified live in Playwright against Django + Microsoft SQL Server across all 6 roles.
- **Not Reviewed (2 items — explicitly disclosed):**
  1. `DashboardPreviewPage.tsx` — Unrouted legacy preview file (not mounted in `router/index.tsx`).
  2. `CourseQrJoinPage.tsx` (`/courses/join/:token`) — Backend QR join contract verified in Sprint 2; physical mobile QR scan / deep-link UI flow recommended for manual UAT.
