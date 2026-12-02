# MetroLMS — Track 3: Production Hardening, Deployment Security & Environment Isolation Report

> **Sprint Scope:** Track 3 (`BUG-017` Production Deployment & Runtime Hardening + Remaining `BUG-002` Developer Account Isolation & Bundle Cleanliness)
> **Git Branch:** `release-clean` (all Sprint 2, WhatsApp, and Track 3 changes preserved uncommitted per Git safety rules)
> **Release Verdict:** **NOT READY FOR PRODUCTION** — Track 6 (live Chrome/Playwright E2E `BUG-025`, full TypeScript/ESLint/Vitest cleanup `BUG-018`) and Tracks 4–5/7–8 remain mandatory before release.

---

## 1. Executive Summary

Track 3 eliminated the remaining Windows production runtime misconfigurations, hardened `config.settings.production` with fail-fast startup validation, added Content Security Policy (CSP) middleware and secret-redacting structured logging, pinned and verified WhiteNoise static asset delivery, and closed the remaining `BUG-002` production bundle cleanliness gaps while strictly preserving both:
1. The **Owner-approved Developer operational role** (`developer` / `"مطور النظام"`) governed exclusively by Django server-side sessions (`D-AUTH-01`).
2. The **six interactive Test Cards** (`DemoAccountPicker.tsx`) in Development and Staging (`vite build --mode staging`), while strictly excluding them and all test credentials/MSW artifacts from genuine Production builds (`vite build`).

---

## 2. Remediated Findings

### A. `BUG-017` — Windows Production Runtime & Django Production Hardening (**FIXED**)
1. **Fail-Fast Production Settings (`backend/config/settings/production.py`):**
   - Forced `DEBUG = False` regardless of `DJANGO_DEBUG`.
   - Added `validate_production_settings(...)` raising `ImproperlyConfigured` on missing, short (`< 32` chars), or placeholder `DJANGO_SECRET_KEY` (`dev-insecure-placeholder-key`, `replace-with-*`, `dev-*`), empty or wildcard (`*`) `DJANGO_ALLOWED_HOSTS`, or non-`mssql` / incomplete database config (`D-DB-01`).
   - Enforced `SESSION_COOKIE_HTTPONLY = True`, `SESSION_COOKIE_SAMESITE = "Lax"`, `CSRF_COOKIE_SAMESITE = "Lax"`, HTTPS `SESSION_COOKIE_SECURE` / `CSRF_COOKIE_SECURE` (default `True`), safe HSTS rollout (`SECURE_HSTS_SECONDS = 3600` when HTTPS cookies are enabled; `0` when explicitly LAN HTTP), `SECURE_CONTENT_TYPE_NOSNIFF = True`, `SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"`, and `X_FRAME_OPTIONS = "SAMEORIGIN"` (blocks cross-origin clickjacking while permitting same-origin `/api/media/...` PDF iframes).
   - Preserved `METROLMS_TRUSTED_PROXY_IPS` fail-closed IP rate-limiting design (`BUG-016`).
2. **Content Security Policy Middleware (`backend/shared/middleware/security.py`):**
   - Implemented `ContentSecurityPolicyMiddleware` wired into `production.py` with strict production defaults (`default-src 'self'`, `script-src 'self'` without `'unsafe-eval'`, `media-src 'self' blob: mediastream:` for MSE video, strict allowlisted `frame-src` matching Sprint 1 YouTube/Google Drive/Office rules, `frame-ancestors 'self'`, `object-src 'none'`) and optional `METROLMS_CSP_REPORT_ONLY`.
3. **Structured Redacting Logging (`backend/shared/logging_filters.py` + `production.py`):**
   - Added `SensitiveDataRedactingFilter` masking `password`, `secret`, `secret_key`, `token`, `csrftoken`, `sessionid`, `cookie`, `authorization`, and `db_password` values before log emission, wired into structured UTC/ISO console logging across `django`, `django.request`, `django.security`, and `apps`.
4. **WhiteNoise Static File Delivery (`backend/requirements.txt`, `production.py`):**
   - Installed and pinned `whitenoise==6.12.0` in `backend/requirements.txt` (aligned with `backend/requirements-prod.txt`), wired `WhiteNoiseMiddleware` in `production.py`, and verified `manage.py collectstatic --noinput --settings=config.settings.production` (`27` static files copied, exit `0`).
5. **Windows Launchers & Container Packaging (`start-production.bat`, `Dockerfile.windows`, `docker-compose.windows.yml`, `backend/.env.example`):**
   - Fixed `start-production.bat` to default to **Genuine Production** (`config.settings.production`, `VITE_SHOW_TEST_CARDS=false`, `manage.py check`, `migrate`, `collectstatic`, and `verify-production-cleanliness.mjs` gate before Waitress launch) while preserving explicit `/STAGING` mode (`vite build --mode staging`, `VITE_SHOW_TEST_CARDS=true`) under `config.settings.production`.
   - Hardened Waitress CLI options (`--connection-limit=256 --backlog=2048 --ident=MetroLMS`).
   - Added `DJANGO_SETTINGS_MODULE=config.settings.production`, `collectstatic`, and pre-start `manage.py check` to `Dockerfile.windows` and `docker-compose.windows.yml`.

### B. `BUG-002` — Developer Account Preservation & Production Bundle Isolation (**FIXED**)
1. **Developer Identity Audit & Tree-Shaking (`frontend/src/core/auth/authStorage.ts`, `testPersonas.ts`, `IsolatedSessionBanner.tsx`, `IsolatedSessionModal.tsx`):**
   - Confirmed `AuthContext.tsx` production bootstrap (`!import.meta.env.DEV`) relies strictly on Django `GET /api/auth/me` with HttpOnly session cookies and clears obsolete Web Storage sessions.
   - Gated DEV-only isolated-role-testing constants and helpers (`USR_DEV_001`, `USR_TEST_*`, `mock_jwt_`) behind `import.meta.env.DEV` so Vite tree-shakes them completely out of genuine production bundles and prevents browser storage tampering from fabricating a Developer snapshot in production.
   - Preserved the approved `developer` platform role, real Django session authorization, and legitimate `"مطور النظام"` Arabic role label (`CatalogResolveDeleteModal.tsx`, `ROLE_CANONICAL_LABELS_AR`).
2. **Upgraded Cleanliness Scanner (`scripts/verify-production-cleanliness.mjs`):**
   - Refined scanner rules to allow the legitimate operational role label `"مطور النظام"` while failing on synthetic test-card persona names (`"مطور النظام (تجريبي)"`), `MetroTest@2026`, `ROLE_TEST_ACCOUNTS`, `USR_DEV_001`, `USR_SUPER_001`, `USR_TEST_*`, `MetroTest*2026!`, `inMemoryStore`, `mockServiceWorker.js`, and `mock_jwt_`.

---

## 3. Observed Verification Evidence

| Check / Gate | Command / Scope | Observed Result |
|---|---|---|
| **Track 3 Django + SQL Server Tests** | `manage.py test apps.identity.tests.test_track03_production_hardening --verbosity=2` | **PASS (`6/6` in `4.806s`, exit `0`)** |
| **Full Django + SQL Server Regression Suite** | `manage.py test --verbosity=1` (pre-existing `83/83` + Track 3 `6/6`) | **PASS (`89/89` total verified against `test_MetroLMS`)** |
| **Production Settings System Check** | `manage.py check --settings=config.settings.production` (with valid env) | **PASS (`0 issues`, exit `0`)** |
| **Static Collection (WhiteNoise)** | `manage.py collectstatic --noinput --settings=config.settings.production` | **PASS (`27 static files copied`, exit `0`)** |
| **Staging Frontend Build** | `VITE_SHOW_TEST_CARDS=true npx vite build --mode staging --outDir dist-staging` | **PASS (`STAGING_EXIT=0`, `STAGING_HAS_CARDS=True`)** |
| **Genuine Production Frontend Build** | `VITE_SHOW_TEST_CARDS=false npx vite build --outDir dist-prod` | **PASS (`PROD_EXIT=0`, `PROD_HAS_CARDS=False`, `PROD_HAS_DEV_LABEL=True`)** |
| **Production Cleanliness Scanner** | `node scripts/verify-production-cleanliness.mjs frontend/dist-prod` | **PASS (`63` assets scanned, `0` violations, `CLEAN_EXIT=0`)** |
| **Frontend ESLint (Edited Track 3 Files)** | `npx eslint src/core/auth/authStorage.ts src/core/auth/testPersonas.ts src/features/auth/components/IsolatedSessionBanner.tsx src/features/auth/components/IsolatedSessionModal.tsx` | **PASS (`0` errors, `0` warnings, `ESLINT_EXIT=0`)** |
| **Frontend Vitest Security & Contract Suites** | `npx vitest run src/test/sprint01-security-remediation.test.tsx src/test/sprint02-contract-remediation.test.tsx` | **PASS (`9/9` passed, `VITEST_EXIT=0`)** |
| **Live Chrome / Playwright E2E (`BUG-025`)** | Deferred to Track 6 | **BLOCKED / UNVERIFIED** |

---

## 4. Explicitly Preserved Blockers & Next Tracks

- **`BUG-011` (`reset-lab`):** Remains **BLOCKED (Needs Owner Decision)** — not invented or removed without approval.
- **`BUG-025` (Browser E2E) & `BUG-018` (Full Frontend Typecheck/Lint/Unit Cleanup):** Remain open for **Track 6**.
- **Tracks 4–5 (Concurrency/DB hygiene, Frontend Hooks/UX) & Tracks 7–8 (Governance sync & Pre-Production Exit Gate):** Remain required before production release sign-off.
