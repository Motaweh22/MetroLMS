# Track 10 — Forensic Suspicious-Element, Field-Drop & Live 4-Role Lifecycle Audit Report

> **Document ID:** `track-10-forensic-audit-report`
> **Date:** `2026-12-02`
> **Audit Mode:** Strictly Read-Only Investigation + Live 4-Role Playwright Simulation (`Lecturer` → `Assistant Admin` → `Admin` → `Trainee`) against real Waitress (`config.settings.production`) + Microsoft SQL Server (`MetroLMS`). **Zero application source edits performed during this report.**

---

## 1. Live 4-Role Full-Lifecycle Simulation Results (`frontend/e2e/track10/live-lifecycle-audit.spec.ts`)

| Step | Actor | Verified Working | Defects Caught Live |
| :---: | :--- | :--- | :--- |
| **1** | `lecturer` | Created course `10026` (`201`), loaded in `CourseBuilderPage`, saved draft (`200`), submitted for review (`201`) | Draft save on `PUT /api/lecturer/courses/:id/draft` did not reflect updated `description` / module text on reload until published (`MetadataEditor` field-drop) |
| **2** | `assistant_admin` | **Received Lecturer's course review notification (`true`)**; submitted governance approval request (`202`) | — |
| **3** | `admin` | **Received BOTH Lecturer's review notification (`true`) AND Assistant Admin's approval notification (`true`)**; approved & published course (`200`); created group `7` (`201`) with Google Meet link (`200`) | **🔴 `T10-CRIT-02`:** Approving Assistant Admin's `comments.toggle` request returned **`422 UNSUPPORTED_APPROVAL_ACTION`** (missing executor registration in `approval_executors.py`) |
| **4** | `lecturer` + `assistant_admin` | **Lecturer received Admin's approval/publish return notification (`true`)** | Assistant Admin got no return notification because Step 3 returned `422` before decision commit |
| **5** | `trainee` | `ProfilePage` loaded cleanly (`1,859` chars); old demo badges/buttons verified removed from `GroupDetailPage` | **🔴 `T10-CRIT-01`:** **`500 GET /api/dashboard`** caused by `GroupResource.objects.filter(..., resource_type="meeting")` — `GroupResource` model uses `provider`, `title`, and `meeting_url` (no `resource_type` or `url` columns!) |

---

## 2. 🔴 Critical & High — Broken / Lying Controls & Runtime Bugs (Must Fix)

| ID | Area | File & Lines | Exact Finding |
| :--- | :--- | :--- | :--- |
| **`T10-CRIT-01`** | Trainee Dashboard `500` | `backend/apps/learning/api/views/dashboard.py:276-288` | Queries `GroupResource` using nonexistent fields `resource_type` and `res.url` instead of `provider` and `res.meeting_url`, causing **`HTTP 500`** on `GET /api/dashboard` for trainees in active groups. |
| **`T10-CRIT-02`** | Governance Executor `422` | `backend/apps/governance/services/approval_executors.py` | `comments.toggle` (and comment moderation approval actions) lacks a registered executor, returning `422 UNSUPPORTED_APPROVAL_ACTION` when Admin approves Assistant Admin's request. |
| **`T10-HIGH-01`** | Lecturer Dashboard `undefined%` | `backend/apps/learning/api/views/dashboard.py:389-397` & `DashboardPage.tsx:377-385` | `supervisedGroups` omits `completionRate` and `deadlineText`, causing the Lecturer Dashboard UI to render `undefined%` and `المهلة: undefined`. |
| **`T10-HIGH-02`** | Fake ZIP Generator | `frontend/src/features/course-builder/components/DownloadPoliciesEditor.tsx:56-129, 202-213` | `تجربة تنزيل أرشيف ZIP` (`test-zip-download-btn`) calls **no backend API**; fabricates fake `.pdf`/`.mp4`/`.txt` text blobs client-side and shows a false success message. |
| **`T10-HIGH-03`** | Renewal Modal Broken Contract | `frontend/src/features/groups/components/StartRenewalCycleModal.tsx:217-235` & `groups.py:405-419` | `AdminGroupRenewView.post` ignores **100%** of `request.data` (`title`, `startDateTime`, `deadlineDateTime`, `postDeadlinePolicy`, `renewalNote`, `courses[]`) AND returns `{"cycle": ...}` while the modal reads `result.newCycle.cycleNumber`. |
| **`T10-HIGH-04`** | Join Request Decide Mismatch | `frontend/src/features/groups/components/GroupMembersTab.tsx:192, 211-216` & `groups.py:551-597` | `GroupJoinRequestDecideView.post` drops `reviewNote` and returns `{"joinRequest": ...}` without `group`, breaking `onGroupUpdated(res.group)`. |
| **`T10-HIGH-05`** | Silent No-Op Download & Meeting Fallback | `frontend/src/features/groups/utils/materialUtils.ts:144-155` & `GroupMeetingsTab.tsx:171-180` | `downloadMaterialFile` silently returns with no error toast on missing URL; `GroupMeetingsTab.handleJoin` shows a misleading info toast when `meeting.url` is empty. |

---

## 3. 🟡 Medium / High — Silently Dropped Form Fields, Ignored Filters & Notification Gaps

### A. Silently Dropped Form Fields
1. **`GroupEditorPage.tsx:517-541` (`groups.py:165-334`):** `startDateTime`, `postDeadlinePolicy`, `enrollmentPolicy`, `maxTrainees`, `isEnrollmentOpen`, `enrollmentExpiresAt`, `adminStatus` (`draft` vs `active`), and `renewalSchedule.nextScheduledRenewalDate` are not persisted on `TrainingGroup` (some have no DB columns; `isEnrollmentOpen` / `nextScheduledRenewalDate` can be wired immediately).
2. **`MetadataEditor.tsx` & `ItemEditorModal.tsx` (`courses.py:507-572`, `course_service.py:189-473`):** `description` is dropped when saving draft edits on an already-Published course; `level`, `estimatedHours`, `knowledgePrerequisites`, `prerequisiteCourseIds`, `coLecturers`, `externalResources`, and `completionPolicy` are not persisted in `save_course_draft`.
3. **`GroupMeetingsTab.tsx:104-105` (`groups.py:243-333`):** `resources[].description` and `resources[].order` are dropped on `GroupResource` save.

### B. Broken KPIs & Ignored Filters
1. **`GroupMonitoringPage` (`groups.py:1767-1784`):** `GET /api/admin/groups/:id/monitoring?cycleId=...` ignores `cycleId` and always returns the current cycle.
2. **`GroupMonitoringPage` (`serializers/groups.py:538-539, 602-605`):** Trainee `department` is hardcoded `""`, `jobTitle` is hardcoded `"متدرب"`, and `assignedCoursesMetrics[].effective.isExpired` ignores `is_deadline_passed`.
3. **`CoursePerformancePage` (`assessment_service.py:322-324`):** `activeCount` counts all enrollments with active access (including `completed`, `late`, and `not_started`) instead of active in-progress learners.
4. **`UserDetailsPage` (`users.py:1051, 1089-1092`):** `lastActivityAt` is hardcoded `None` despite `LessonProgress.updated_at` existing in SQL Server, and `attemptNumber` returns raw DB PK `att.id` instead of 1-based sequence.
5. **`DashboardPage` Lecturer (`dashboard.py:348, 377`):** `welcome.department` is hardcoded `""` instead of querying `UserOrganizationalDepartment`.

### C. Notification Gaps
1. **Governance Approval Notifications (`governance.py:74-88, 130-152`):** Emit `target_url="/approvals"` (Course Review Queue) instead of `/admin/permissions`, and never clear `action_required=True` after decision.
2. **Group QR Join Notifications (`groups.py:514-535, 556-597`):** Omit `assistant_admin` on new join requests and never resolve `action_required=True` after decision.
3. **Direct Group Add & Course Publish Notifications (`groups.py:1090-1096`, `course_service.py:681-687`):** Missing `target_url` deep links (`/my-groups/<id>`, `/courses/<id>`).
4. **Course Review Decision (`review_studio_service.py:696-702`):** Omits non-lecturer `submitted_by_user` if someone other than the primary/assistant lecturer submitted the course.

---

## 4. 🔵 Intentional / Low-Priority Defaults (Owner Decision: Hide vs Keep)

1. **Star Ratings (`rating: 0`, `averageRating: "0.0"`):** No rating table exists in SQL Server; Lecturer Dashboard subtitle `"تقييمات حقيقية معتمدة"` is misleading while ratings are unimplemented (recommend hiding rating badge/card or changing label).
2. **`GroupAttachmentsTab.tsx:279`:** Placeholder text still says `مثال: /dev-media/emergency-guidelines.pdf`.
3. **`AdminGroupsPage.tsx:65-76`:** `policyFilter` (`open` / `closed`) always yields `0` results because `TrainingGroup` has no `enrollmentPolicy` DB column.
4. **Clean Checks Confirmed:** Zero `TODO`, `FIXME`, `console.log`, `onClick={() => {}}`, `استرشادي`, `تمثيلي`, or `كتيب الطوارئ` remain in production `frontend/src/`. `AddUserForm`, `EditUserModal`, and `OrganizationCatalogPage` have **zero** dropped fields.
