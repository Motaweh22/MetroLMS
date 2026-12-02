# MetroLMS — Production, Staging & Development Environment Isolation Matrix

> **Document Role:** Track 3 Deliverable (`BUG-002` + `BUG-017` Environment Isolation Reference)
> **Architecture Baseline:** React 19 + TypeScript (Vite) → Django 5.2 + DRF (Waitress + WhiteNoise) → Microsoft SQL Server (`D-DB-01`, `D-AUTH-01`, `D-MEDIA-01`)
> **Release Gate Status:** **NOT READY FOR PRODUCTION** (Track 6 live Chrome/Playwright E2E & remaining stabilization tracks still required)

---

## 1. Environment Isolation Matrix

| Dimension | Development (`vite` + `development.py`) | Staging / Testing (`vite --mode staging` + `production.py`) | Genuine Production (`vite build` + `production.py`) |
|---|---|---|---|
| **Frontend Env File** | `frontend/.env.development` | `frontend/.env.staging` | `frontend/.env.production` |
| **`VITE_SHOW_TEST_CARDS`** | `true` | `true` (explicit `/STAGING` or `--mode staging`) | `false` (enforced by default in `start-production.bat`, `Dockerfile.windows`, `docker-compose.windows.yml`) |
| **Six Interactive Test Cards (`DemoAccountPicker`)** | **Enabled** (real Django auth) | **Enabled** (real Django + SQL Server auth) | **Excluded at build time** (`excludeTestCardsInProductionPlugin` virtual module) |
| **Test Passwords (`MetroTest@2026`, `ROLE_TEST_ACCOUNTS`)** | Dev login helper only | Included in staging bundle only | **Zero occurrences** (enforced by `scripts/verify-production-cleanliness.mjs`) |
| **Synthetic Dev Helpers (`USR_DEV_001`, `USR_TEST_*`, `mock_jwt_`)** | Active (`import.meta.env.DEV === true`) | **Tree-shaken / Disabled** (`DEV === false`) | **Tree-shaken / Disabled** (`DEV === false`, verified clean by scanner) |
| **MSW (`inMemoryStore`, `mockServiceWorker.js`)** | Deprecated; excluded from real backend mode | **Excluded** (`excludeDemoMocksInBuildPlugin` + `excludeMswWorkerInBuildPlugin`) | **Excluded** (verified clean by scanner) |
| **Developer Role (`developer` / `"مطور النظام"`)** | **Preserved** (real Django session) | **Preserved** (real Django session) | **Preserved** (real Django session; zero hardcoded client ID or `localStorage` trust) |
| **Django Settings Module** | `config.settings.development` | `config.settings.production` | `config.settings.production` (mandatory) |
| **`DEBUG`** | `True` (configurable) | **`False` (forced)** | **`False` (forced — ignores `DJANGO_DEBUG=True`)** |
| **`DJANGO_SECRET_KEY`** | Dev placeholder permitted | **Fail-fast** (`ImproperlyConfigured` if missing, placeholder, or `< 32` chars) | **Fail-fast** (`ImproperlyConfigured` if missing, placeholder, or `< 32` chars) |
| **`DJANGO_ALLOWED_HOSTS`** | `localhost,127.0.0.1` | Explicit hostnames/IPs (no `*`) | Explicit hostnames/IPs (**fail-fast** on empty or `*`) |
| **Database (`D-DB-01`)** | Microsoft SQL Server (`mssql`) | Microsoft SQL Server (`mssql`) | Microsoft SQL Server (`mssql`, **fail-fast** if non-`mssql` or missing host/name) |
| **Session & CSRF Cookies** | `HttpOnly=True`, `SameSite=Lax`, `Secure=False` | `HttpOnly=True`, `SameSite=Lax`, `Secure` via `.env` (`True` on HTTPS, `False` on LAN HTTP) | `HttpOnly=True`, `SameSite=Lax`, **`Secure=True` (default)** |
| **HSTS (`SECURE_HSTS_SECONDS`)** | `0` (disabled) | `0` on LAN HTTP; `3600` on HTTPS | **`3600` (1h safe rollout default under HTTPS)**; ramp to `31536000` after TLS verification |
| **CSP (`Content-Security-Policy`)** | Not forced | Enforced via `ContentSecurityPolicyMiddleware` | **Enforced** (`default-src 'self'`, `script-src 'self'`, `media-src 'self' blob: mediastream:`, allowlisted `frame-src`, `object-src 'none'`, `frame-ancestors 'self'`) |
| **Clickjacking / MIME / Referrer** | `nosniff`, `X_FRAME_OPTIONS=DENY` | `nosniff`, `strict-origin-when-cross-origin`, `SAMEORIGIN` | `nosniff`, `strict-origin-when-cross-origin`, `SAMEORIGIN` |
| **Trusted Proxy IP (`BUG-016`)** | `METROLMS_TRUSTED_PROXY_IPS=[]` (fail-closed) | Explicit IIS/proxy IP/CIDR only | Explicit IIS/proxy IP/CIDR only (fail-closed when empty) |
| **Static File Serving** | Django dev static | WhiteNoise (`whitenoise==6.12.0`) + `collectstatic` | WhiteNoise (`whitenoise==6.12.0`) + `collectstatic` |
| **WSGI Runtime** | `manage.py runserver` | Waitress (`3.0.2`, `--threads=16 --connection-limit=256 --ident=MetroLMS`) | Waitress (`3.0.2`, `--threads=16 --connection-limit=256 --ident=MetroLMS`) |
| **Logging** | Default console | Structured UTC/ISO console + `SensitiveDataRedactingFilter` | Structured UTC/ISO console + `SensitiveDataRedactingFilter` (redacts passwords, tokens, cookies, secrets) |

---

## 2. Windows Launcher & Container Commands

| Target Workflow | Command | Resulting Mode |
|---|---|---|
| **Pre-flight production settings check** | `start-production.bat /CHECKONLY /NOPAUSE` | Validates `config.settings.production` fail-fast rules without starting servers |
| **Genuine Production build & launch** | `start-production.bat` | `config.settings.production`, `VITE_SHOW_TEST_CARDS=false`, runs `verify-production-cleanliness.mjs` before launch |
| **Staging / QA build & launch (Test Cards ON)** | `start-production.bat /STAGING` | `config.settings.production`, `vite build --mode staging` (`VITE_SHOW_TEST_CARDS=true`) |
| **Windows Docker Production build** | `docker compose -f docker-compose.windows.yml up -d --build` | `DJANGO_SETTINGS_MODULE=config.settings.production`, `VITE_SHOW_TEST_CARDS=false`, `collectstatic` baked in |
| **Manual Production Cleanliness Audit** | `node scripts/verify-production-cleanliness.mjs frontend/dist` | Exits `0` only if zero test credentials, MSW artifacts, or hardcoded synthetic fixture IDs exist |

---

## 3. HSTS Safe Rollout Guidance

1. **Stage A (Initial HTTPS Rollout — Default):** Keep `SESSION_COOKIE_SECURE=True`, `CSRF_COOKIE_SECURE=True`, `SECURE_HSTS_SECONDS=3600`, `SECURE_HSTS_INCLUDE_SUBDOMAINS=False`, `SECURE_HSTS_PRELOAD=False`. Confirm all MetroLMS routes, `/api/media/*` video/PDF playback, and IIS ARR TLS termination work cleanly without mixed-content errors.
2. **Stage B (Expanded Rollout):** Increase `SECURE_HSTS_SECONDS=2592000` (30 days) once TLS certificate renewal is automated.
3. **Stage C (Full Production Hardening):** Increase `SECURE_HSTS_SECONDS=31536000` (1 year). Enable `SECURE_HSTS_INCLUDE_SUBDOMAINS=True` only if every sibling subdomain under the corporate domain serves valid HTTPS.
