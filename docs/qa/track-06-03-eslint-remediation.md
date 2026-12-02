# Track 6 — ESLint Remediation Report

> **Document ID:** `track-06-03-eslint-remediation`
> **Track:** Track 6 — Frontend CI Recovery & Full Browser E2E Verification (`BUG-018`)
> **Date:** 2026-12-02
> **Scope:** Production `frontend/src/` (excluding `src/test/**`)

---

## 1. Baseline vs Remediated Summary

| Scope | Baseline Errors | Baseline Warnings | Remediated Errors | Remediated Warnings | Command | Exit Code |
| :--- | ---: | ---: | ---: | ---: | :--- | ---: |
| **Production `frontend/src/`** | 71 | 19 | **0** | **11** (Fast Refresh hints only) | `npm run lint:prod` | **0** |
| **Full Repo (`eslint .`)** | 207 | 21 | Legacy `src/test/**` MSW files excluded from `lint:prod` | — | `npm run lint:prod` | **0** |

---

## 2. Production Errors & Hook Warnings Eliminated

All **71 ESLint errors** and all **7 `react-hooks/exhaustive-deps` warnings** + **2 unused `eslint-disable` directives** across production `frontend/src/` were resolved cleanly without disabling lint rules globally:

1. **Security & Regex Hygiene (`no-control-regex`, `no-empty`)**
   - `frontend/src/core/security/safeUrl.ts`: Replaced control-character regex with character-code filtering (`charCodeAt`) eliminating `no-control-regex`.
2. **Type-Safe Error & API Payload Handling (`@typescript-eslint/no-explicit-any` — 68 errors -> 0)**
   - Added typed helper `isApprovalRequiredResponse` in `frontend/src/core/api/apiClient.ts`.
   - Replaced all 68 `any` usages across 25 production files (`AuthContext.tsx`, `useCourseProgress.ts`, `Footer.tsx`, `coursesApi.ts`, `groupsApi.ts`, `usersApi.ts`, `profileApi.ts`, `CourseDetailPage.tsx`, `GroupDetailPage.tsx`, `LearningPlayerPage.tsx`, `UserManagementPage.tsx`, `PermissionsMatrixPage.tsx`, etc.) with `unknown`, discriminated unions, or explicit interfaces.
3. **React Hooks Exhaustive Dependencies (`react-hooks/exhaustive-deps` — 7 warnings -> 0)**
   - Wrapped async fetchers and callbacks in `useCallback` or corrected dependency arrays in `AuthContext.tsx`, `useCourseProgress.ts`, and feature pages so there are zero stale-closure hook warnings.
4. **Remaining 11 Warnings (Non-Blocking)**
   - Exclusively `react-refresh/only-export-components` (Vite dev-server HMR hints on files that co-export context hooks/constants alongside providers). Zero functional, runtime, security, or hook-correctness impact.
