# Track 6 — Playwright Browser Automation Setup

> **Document ID:** `track-06-05-playwright-setup`
> **Track:** Track 6 — Frontend CI Recovery & Full Browser E2E Verification (`BUG-025`)
> **Date:** 2026-12-02

---

## 1. Environment & Browser Installation

- **Package:** `@playwright/test` `1.65.2` installed as a devDependency in `frontend/package.json`.
- **Playwright Chromium:** `159.0.8154.6` installed cleanly via `npx playwright install chromium`.
- **Installed Real Google Chrome:** `158.0.8127.37` at `C:\Program Files\Google\Chrome\Application\chrome.exe`, targeted via Playwright's `channel: 'chrome'` project.

---

## 2. Configuration (`frontend/playwright.config.ts`)

- **Test Directory:** `frontend/e2e/`
- **Projects:**
  - `chromium` — Playwright bundled Chromium (`Desktop Chrome`)
  - `chrome` — Host-installed real Google Chrome (`channel: 'chrome'`)
- **Execution Discipline:**
  - `workers: 1` (deterministic sequential execution against real Django + SQL Server to prevent session/DB contention)
  - `fullyParallel: false`
  - `timeout: 45_000` (with `120_000` on the 6-role Test Card authentication loop)
  - `trace: 'retain-on-failure'`, `screenshot: 'only-on-failure'`, `video: 'retain-on-failure'`
  - Reporters: `list` + `html` (`frontend/playwright-report/`)
- **Base URL:** `process.env.E2E_BASE_URL || 'http://127.0.0.1:4174'`

---

## 3. Real Full-Stack Execution Topology (Zero MSW / Zero Fakes)

| Layer | Runtime | Endpoint | Configuration |
| :--- | :--- | :--- | :--- |
| **Database** | Microsoft SQL Server (live instance) | Configured via `backend/.env` | Real schema + migrations (incl. `learning.0003`, `courses.0013`) |
| **Backend API** | Django 5 + Waitress WSGI (`8` threads) | `http://127.0.0.1:8009` | `DJANGO_SETTINGS_MODULE=config.settings.production` (CSP, `nosniff`, HttpOnly sessions, CSRF) |
| **Frontend App** | Vite Staging Preview (`dist-e2e`) | `http://127.0.0.1:4174` | `VITE_SHOW_TEST_CARDS=true`, `/api` proxied to `http://127.0.0.1:8009` |
| **Browsers** | Playwright Chromium + Real Google Chrome | Live DOM + Network | Real cookies, real CSRF headers, zero mock service workers |

---

## 4. E2E Suite Structure

- [`frontend/e2e/helpers/auth.ts`](../../frontend/e2e/helpers/auth.ts) — Real form login, Staging Test Card login, CSRF-aware logout, seeded test account registry (all 6 roles).
- [`frontend/e2e/auth/auth-and-security.spec.ts`](../../frontend/e2e/auth/auth-and-security.spec.ts) — 5 tests covering 401 invalid login, HttpOnly cookie + reload persistence + logout eviction, all 6 Test Cards against real SQL Server, client-side `USR_DEV_001` tampering rejection + genuine Developer access preservation, and production security headers (CSP, `nosniff`).
- [`frontend/e2e/courses/courses-and-learning.spec.ts`](../../frontend/e2e/courses/courses-and-learning.spec.ts) — 4 tests covering Trainee catalog/profile/Reminder Courses/groups RTL + zero page errors, Admin governance views, Lecturer Course Workspace & Builder, and protected media streaming + HTTP 206 Range checks.
- [`frontend/e2e/workflows/learning-and-video.spec.ts`](../../frontend/e2e/workflows/learning-and-video.spec.ts) — 2 tests covering stateful Learning Player + reload + Main/Refresher comments isolation, and Assistant Admin vs Super Admin RBAC enforcement.
