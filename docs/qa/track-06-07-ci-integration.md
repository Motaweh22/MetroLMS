# Track 6 — CI/CD Integration Report

> **Document ID:** `track-06-07-ci-integration`
> **Track:** Track 6 — Frontend CI Recovery & Full Browser E2E Verification (`BUG-018`, `BUG-025`)
> **Date:** 2026-12-02

---

## 1. GitHub Actions Workflow (`.github/workflows/frontend-ci.yml`)

Created [`.github/workflows/frontend-ci.yml`](../../.github/workflows/frontend-ci.yml) triggering on `push` and `pull_request` for `frontend/**`, `scripts/verify-production-cleanliness.mjs`, and workflow updates.

### Automated Gates in CI

1. **TypeScript Production Gate:** `npm run typecheck:prod` (`tsc -p tsconfig.prod.json --noEmit`) — requires `0` errors.
2. **ESLint Production Gate:** `npm run lint:prod` (`eslint src --ignore-pattern "src/test/**"`) — requires `0` errors.
3. **Pure Unit & Security Test Gate:** `npm run test:unit` (`vitest run --config vitest.unit.config.ts`) — executes all 34 non-MSW unit/component/security test files.
4. **Staging Build Gate:** `npm run build:staging` — verifies Staging build succeeds with Test Cards enabled.
5. **Production Build & Cleanliness Gate:**
   - `npm run build:prod` (`VITE_SHOW_TEST_CARDS=false`)
   - `node scripts/verify-production-cleanliness.mjs frontend/dist` — blocks CI if any Test Card, `mockServiceWorker.js`, `USR_DEV_001`, or demo mock leaks into the production bundle.
6. **Optional Live Browser E2E Job:** Runs `npm run test:e2e` against a live Django + SQL Server instance when `E2E_BASE_URL` is configured, uploading Playwright HTML reports and failure traces as CI artifacts.

---

## 2. NPM Scripts Added to `frontend/package.json`

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `typecheck:prod` | `tsc -p tsconfig.prod.json --noEmit` | Zero-error production TypeScript gate |
| `lint:prod` | `eslint src --ignore-pattern "src/test/**"` | Zero-error production ESLint gate |
| `test:unit` | `vitest run --config vitest.unit.config.ts` | Full 34-file pure non-MSW unit/component suite |
| `build:prod` | `tsc -p tsconfig.prod.json --noEmit && vite build` | Production build with Test Cards stripped |
| `build:staging` | `vite build --mode staging` | Staging build with Test Cards preserved |
| `test:e2e` | `playwright test --project=chromium` | Real-browser E2E in Playwright Chromium |
| `test:e2e:chrome` | `playwright test --project=chrome` | Real-browser E2E in installed Google Chrome |
