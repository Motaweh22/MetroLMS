# Track 9 — Batch 3: Edge Cases, Negative Inputs & Resilience Testing Report

> **Document ID:** `track-09-batch-3-edge-cases-and-negative-report`
> **Date:** `2026-12-02`
> **Environment:** Live Django `config.settings.production` (Waitress `:8009`) + Microsoft SQL Server 2025 (`MetroLMS`) + Vite Staging Preview (`:4174`), Playwright Chromium.
> **Spec:** [`frontend/e2e/track09/batch3-edge-cases.spec.ts`](../../../frontend/e2e/track09/batch3-edge-cases.spec.ts)
> **Result:** **8 / 8 Edge-Case Scenarios PASSED (`28.0s`, `0` `pageErrors`, `0` unexpected `5xx`)**

---

## 1. Executed Edge-Case & Resilience Matrix

| # | Scenario | Expected Behavior | Observed Result | Status |
| :-: | :--- | :--- | :--- | :---: |
| 1 | **Unauthenticated Deep-Link Redirect** | Direct visit to `/admin/users` while logged out redirects cleanly to `/login` without flashing private data | Redirected cleanly to `/login` (`0` `pageErrors`, `0` `5xx`) | **PASS** |
| 2 | **Empty Form Validation (`AddUserForm`)** | Submitting `/admin/users/new` with empty required fields blocks submission and keeps user on form | Submission blocked cleanly on `/admin/users/new` (`0` `5xx`, `0` crashes) | **PASS** |
| 3 | **Duplicate Phone Rejection** | `POST /api/admin/users` with existing phone `01000000006` returns `400`/`409` (never `500`) | Rejected cleanly with **`HTTP 409 Conflict`** (`0` `5xx`) | **PASS** |
| 4 | **Empty Search States** | Searching `zzzz-no-match-track09-9999` across `/courses`, `/admin/users`, and `/admin/groups` renders graceful empty UI | Graceful empty state rendered across all 3 directories (`0` `pageErrors`) | **PASS** |
| 5 | **Simulated `500` API Failure Recovery (`/courses`)** | Intercepted `500` on `GET /api/courses` terminates loading spinner and displays honest error UI | Terminated loading cleanly (`862` chars rendered, `0` `pageErrors`) | **PASS** |
| 6 | **Simulated `403` Permission Denial (`/admin/audit`)** | Intercepted `403` on `GET /api/admin/audit` renders clean forbidden banner without uncaught crash | Clean forbidden state rendered (`0` `pageErrors`, `0` `5xx`) | **PASS** |
| 7 | **Reload & Browser Back/Forward Resilience** | Hard reload + `goBack()` + `goForward()` across `/dashboard` and `/admin/users` preserves authenticated route | Authenticated session and route preserved cleanly (`0` `pageErrors`) | **PASS** |
| 8 | **Session Expiry Redirect (`401`)** | Clearing session cookies mid-session and reloading `/admin/users` redirects cleanly to `/login` | Redirected cleanly to `/login` (`0` `pageErrors`, `0` `5xx`) | **PASS** |

---

## 2. Not Reviewed in Batch 3 (Explicit Transparency)

- **Multi-hundred-MB physical video upload interruption** over slow WAN / IIS `maxAllowedContentLength` limits (requires external IIS staging host, tracked under `OPS-02`).
- **Simultaneous multi-browser-tab logout race** across 2 open browser windows (single-tab session expiry verified above; multi-tab storage sync remains covered by unit tests).
