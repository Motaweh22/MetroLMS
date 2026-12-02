# MetroLMS — Track 6 Phase 1: Current Frontend Quality Baseline (`track-06-01-frontend-baseline.md`)

> **Captured:** 2026-12-01 on branch `release-clean` (all Sprint 1, Sprint 2, Track 3, WhatsApp, and Refresher changes preserved uncommitted).
> **Runtime Tooling:** Node.js `v24.18.0`, npm `11.16.0`, TypeScript `~5.7.3`, ESLint `^9.20.0`, Vitest `^3.0.5`, Vite `7.3.7`, Google Chrome installed at `C:\Program Files\Google\Chrome\Application\chrome.exe`.

---

## 1. Exact Unmodified Baseline Metrics

| Check | Command | Exit Code | Observed Result |
|---|---|---|---|
| **TypeScript** | `npx tsc -b --noEmit` | `2` | **`519` errors** (`11` in `src/` prod, `16` in `Demo/mocks/`, `492` in `src/test/`) |
| **ESLint** | `npm run lint` (`eslint .`) | `1` | **`228` problems** (`207` errors, `21` warnings; `0` boundaries violations) |
| **Vitest** | `npx vitest run` | `1` | **`59` failed \| `51` passed (`110` files)**; **`428` failed \| `1821` passed (`2249` tests)** in `440.94s` |
| **Vite Bundle** | `npx vite build` | `0` | Builds cleanly (`npm run build` fails only at `tsc -b` pre-step) |
| **CI Workflows** | `.github/workflows/*` | N/A | No root `.github/workflows` present yet |

---

## 2. TypeScript Error Classification (`519` Errors)

### A. Production Source Defects (`11` errors across `6` files)
1. `src/core/user-management/types.ts` (`3` errors — `TS2353`, `TS2339`): `initials` property referenced in DTO helper but missing on `ManagedUserDTO` interface.
2. `src/features/course-review/components/ReviewInspector.tsx:427` (`2` errors — `TS2367`): Narrowed `"lecturer"` union compared against `"super_admin"` and `"developer"`.
3. `src/pages/ApprovalsPage.tsx:405,704` (`2` errors — `TS2339`): `courseId` referenced on `ReviewQueueItemDTO` and `LecturerSubmissionItemDTO` where canonical ID property is `id` / `courseId?: string`.
4. `src/pages/CourseBuilderPage.tsx:854` (`2` errors — `TS2367`): Narrowed `"lecturer"` role compared against `"super_admin"` and `"developer"`.
5. `src/pages/CourseReviewPage.tsx:436` (`1` error — `TS2367`): `CourseStatus` compared against stale `"pending_review"` literal.
6. `src/pages/LearningPlayerPage.tsx:464` (`1` error — `TS2367`): Narrowed non-quiz `LessonItemType` compared against `"quiz"` after Sprint 2 `QuizPlayer` branch.

### B. Legacy Mock Infrastructure (`16` errors in `../Demo/mocks/`)
- `Demo/mocks/handlers/authHandlers.ts` (`1`), `groupHandlers.ts` (`1`), `userManagementHandlers.ts` (`2`), `store/inMemoryStore.ts` (`12`).

### C. Test Suite Type Drift (`492` errors in `src/test/`)
- Top concentrated files: `isolated-role-session.test.tsx` (`110`), `seven-surface-post-deadline-enforcement.test.ts` (`75`), `developer-confidentiality.test.tsx` (`56`), `post-deadline-access-enforcement.test.ts` (`28`), `auth.test.tsx` (`23`), `developer-provisioning.test.ts` (`22`), `phase-2-post-deadline-dom-and-msw.test.tsx` (`20`), `trainee-groups-dashboard-ui.test.tsx` (`19`).

---

## 3. ESLint Breakdown (`228` Problems = `207` Errors + `21` Warnings)

- `148` errors: `@typescript-eslint/no-explicit-any`
- `54` errors: `@typescript-eslint/no-unused-vars`
- `4` errors: `no-empty`
- `1` error: `no-control-regex`
- `11` warnings: `react-refresh/only-export-components`
- `8` warnings: `react-hooks/exhaustive-deps`
- Split: `src/` prod (`71` errors, `19` warnings), `src/test/` (`136` errors, `2` warnings).

---

## 4. Vitest Failure Classification (`59` Failed Files / `428` Failed Tests)

- **Root Cause Category 1 — Legacy MSW / `inMemoryStore` & Prototype Auth Drift (majority of failures):**
  - `56x` `TypeError: Cannot read properties of undefined (reading 'role')` (legacy `inMemoryStore` user lookups after `USR_DEV_001` / MSW removal).
  - `6x` login tests expecting legacy email label `/البريد الإلكتروني الوظيفي/i` after migration to Egyptian phone login (`01xxxxxxxxx`).
  - `9x` `ReferenceError: AuthContextConsumer is not defined` in legacy auth tests.
  - `4x` `authStorage.getUser is not a function` (removed prototype helper).
  - `13x` isolated developer session tests expecting old MSW mock token flow.
- **Root Cause Category 2 — Outdated Component DOM Expectations:**
  - `toggle-edit-mode-btn`, `action-approve-btn`, `curriculum-navigator`, `group-materials-tab` updated during real Django backend UI integration.
- **Root Cause Category 3 — Isolated Unit / Component Tests (`51` passing files, `1821` passing tests):**
  - Sprint 1 security, Sprint 2 contract remediation, URL sanitization, video embed policy, refresher logic, and pure domain utilities already pass cleanly.
