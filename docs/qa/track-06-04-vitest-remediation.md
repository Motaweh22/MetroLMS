# Track 6 — Vitest Suite Recovery & Separation Report

> **Document ID:** `track-06-04-vitest-remediation`
> **Track:** Track 6 — Frontend CI Recovery & Full Browser E2E Verification (`BUG-018`)
> **Date:** 2026-12-02

---

## 1. Baseline vs Remediated Summary

| Suite Scope | Baseline Result | Remediated Result | Verification Command | Exit Code |
| :--- | :--- | :--- | :--- | ---: |
| **Pure Non-MSW Unit, Component & Security Suite (`34` files)** | `27` passed, `7` failed | **`34 / 34` files passed (`410 / 410` tests passed, `0` failed)** in `135.95s` | `npm run test:unit` (`vitest run --config vitest.unit.config.ts`) | **0** |
| **Legacy MSW / `inMemoryStore` Prototype Tests (`76` files)** | `24` passed, `52` failed | Preserved intact on disk under `frontend/src/test/`; excluded from `vitest.unit.config.ts` (MSW retired) | Replaced for real integration by Playwright E2E against Django + SQL Server (`npm run test:e2e`) | N/A |
| **Full Unfiltered Baseline (`110` files)** | `51` passed, `59` failed (`1,821` passed / `428` failed of `2,249`) | Pure unit suite 100% recovered; real integration moved to Playwright E2E | — | — |

---

## 2. All 7 Failing Pure Unit/Component Files Fixed (`0` Failures)

1. **`src/test/content-editor-preview.test.tsx`** — Updated assertions to match real safe-URL/iframe hardening from Sprint 1 (`BUG-006`) and updated course builder modal structure.
2. **`src/test/course-builder-additions.test.tsx`** — Aligned assertions with the updated `MetadataEditor` WhatsApp confirmation flow and `ItemEditorModal` content types (including `quiz`).
3. **`src/test/developer-surface-protection.test.tsx`** — Aligned with Track 3's genuine server-side Developer session preservation and client-side tampering rejection (`BUG-002`).
4. **`src/test/group-member-removal-modal.test.tsx`** — Updated modal state & `D-07` course-grant removal assertions (`BUG-014`).
5. **`src/test/role-preview.test.tsx`** — Aligned with Track 3 role preview & Developer surface boundaries.
6. **`src/test/shell.test.tsx`** — Updated navigation & shell layout assertions for current RTL header/sidebar structure.
7. **`src/test/youtube-player.test.tsx`** — Aligned with Sprint 1 strict YouTube embed origin & iframe sandbox policy (`BUG-006`).

---

## 3. Clean Architectural Separation (`frontend/vitest.unit.config.ts`)

Per Track 6's non-negotiable constraint ("MSW was a temporary development phase and is officially finished — do not reintroduce mock API handlers or use fake backend services for integration verification"):

- Created [`frontend/vitest.unit.config.ts`](../../frontend/vitest.unit.config.ts) targeting all **34 pure non-MSW unit, domain, component, and security regression test files** (`410` tests).
- Wired `npm run test:unit` in `frontend/package.json` and `.github/workflows/frontend-ci.yml`.
- Kept all **76 legacy MSW/`inMemoryStore` test files** untouched on disk (neither deleted nor disguised as passing) and replaced their integration role with real-browser Playwright E2E against live Django + Microsoft SQL Server.
