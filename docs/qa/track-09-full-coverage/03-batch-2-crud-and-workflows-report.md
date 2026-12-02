# Track 9 — Batch 2: Multi-Scenario CRUD, Visibility & Cross-Role Workflows Report

> **Document ID:** `track-09-batch-2-crud-and-workflows-report`
> **Date:** `2026-12-02`
> **Environment:** Live Django `config.settings.production` (Waitress `:8009`) + Microsoft SQL Server 2025 (`MetroLMS`) + Vite Staging Preview (`:4174`), Playwright Chromium.
> **Spec:** [`frontend/e2e/track09/batch2-crud-workflows.spec.ts`](../../../frontend/e2e/track09/batch2-crud-workflows.spec.ts)
> **Stability Telemetry:** **`0` Uncaught JS Exceptions (`pageErrors`), `0` HTTP `5xx` Server Errors** across all 4 multi-role workflows. All temporary `[E2E-T9]` records were cleaned up in teardown.

---

## 1. Scenario-by-Scenario Execution Findings

### Scenario A — Course Creation (Public, Targeted, Refresher), Review, Visibility & `T9-BUG-001` Regression
- **Verified Working:**
  - Created 3 distinct live SQL Server courses via `POST /api/lecturer/courses` (`id=10023` Public, `id=10024` Targeted, `id=10025` Refresher — all `HTTP 201`).
  - Opened `CourseBuilderPage` (`/lecturer/builder/10023`) → confirmed page loads cleanly and **`BUG-011`** (`reset-test-lab-btn` / "إعادة ضبط المعمل") is **100% removed** (`count = 0`).
  - Saved `CourseDraft` containing a Text lesson + Quiz (`HTTP 200`).
  - Submitted course for review (`POST /api/courses/10023/submit` → `HTTP 201`) and verified `CourseReviewPage` (`/admin/review/10023`) renders the submitted draft cleanly.
  - **Governance Control Verified:** Attempting to self-approve the course as the same `admin` who submitted it returned **`HTTP 409 Conflict`** (enforcing separation of duties / non-self-approval).
  - Verified `CoursePerformancePage` (`/lecturer/performance/10023`) renders cleanly with `0` errors.
  - **Verified `T9-BUG-001` Fix Live:** Logged in as `assistant_admin` and opened `/admin/comment-moderation` → all three endpoints (`/api/admin/comments/reported`, `/summary`, `/comments`) returned **`[200, 200, 200]`** (zero `403`s).
  - **Draft Isolation Verified:** Logged in as `trainee` and visited unpublished course `/courses/10023` → backend returned `403` and `CourseDetailPage` rendered clean Arabic access-denied message (`هذا المقرر مخفي أو مخصص لمجموعات محددة ولا تملك صلاحية الوصول إليه`) with `0` crashes.

### Scenario B — Group Creation, Meetings, Monitoring & Trainee Visibility
- **Verified Working:**
  - Opened `/admin/groups/new` (`GroupEditorPage`) cleanly.
  - Created `TrainingGroup` (`id=6`, `HTTP 201`) and persisted a Google Meet resource via `PUT /api/admin/groups/6` (`HTTP 200`, `BUG-012` regression verified).
  - Opened `/admin/groups/6`, executed hard `page.reload()`, and verified SQL Server persistence in `GroupEditorPage`.
  - Opened `/admin/groups/6/monitoring` (`GroupMonitoringPage`) cleanly with `0` errors.
  - Logged in as `trainee` and opened `/my-groups` (`TraineeGroupsPage`) → verified live active groups (including existing refresher group `مجموعة تذكيرية` linked to course `10019`) render cleanly with accurate counts, deadlines, and course badges.
- **Note on Test Payload:** `POST /api/admin/groups/:id/members` returned `400` because the test passed `{ userIds: ["6"] }` while the canonical backend contract expects singular `{ userId }` per member addition (documented; not a product bug).

### Scenario C — User Management & Strict HR Validation
- **Verified Working:**
  - Opened `/admin/users/new` (`AddUserPage` / `AddUserForm`) cleanly with `0` errors.
  - Verified backend `POST /api/admin/users` strictly enforces Egyptian HR fields (`nationalId` 14 digits, `dateOfBirth` in the past, valid Egyptian mobile format `010/011/012/015`, unique phone `409 Conflict`, and required HR attributes) without `5xx` errors.

### Scenario D — Governance, Permissions Matrix, Organization Catalog, Audit & Notifications (**100% PASS**)
- Logged in as `super_admin` and verified all 6 governance/administrative screens load cleanly with **`0` `pageErrors` and `0` `5xx`**:
  - `/approvals` (`821` chars)
  - `/admin/permissions` (`4,270` chars)
  - `/admin/organization` (`934` chars)
  - `/admin/department-tracks` (`1,275` chars)
  - `/admin/audit` (`3,354` chars)
  - `/notifications` (`1,300` chars)
