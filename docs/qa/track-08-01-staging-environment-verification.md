# Track 8 — Clean Staging Environment Verification

> **Document ID:** `track-08-01-staging-environment-verification`
> **Track:** Track 8 — Final Pre-Production Exit Gate & Production Readiness Verification
> **Date:** 2026-12-02
> **Release Candidate State:** Branch `release-clean`, HEAD `8cde1f6` + `16` uncommitted Track 7 governance documentation files (dirty working tree — must be committed and tagged prior to any Production Release artifact).

---

## 1. Verified Runtime Environment Identity

| Layer | Observed Identity | Verification Status |
| :--- | :--- | :---: |
| **Database Engine** | **Microsoft SQL Server 2025 (RTM) — `17.0.1000.7 (X64)`** (`ENGINE: mssql`, `mssql-django`, `pyodbc`) | **VERIFIED** |
| **Database Name & Schema** | `MetroLMS` (`dbo` schema, `63` base tables = `57` custom + `6` Django system; isolated `test_MetroLMS` for automated tests) | **VERIFIED** |
| **Backend Runtime** | Django `5.2.19` + DRF + Waitress WSGI (`8` threads, `config.wsgi:application`) + WhiteNoise `6.12.0` | **VERIFIED** |
| **Django Settings Module** | `config.settings.production` (`DEBUG=False`, fail-fast `SECRET_KEY` / `ALLOWED_HOSTS` / DB validation, `manage.py check --settings=config.settings.production` -> `0` issues) | **VERIFIED** |
| **Frontend Staging Build** | Vite 7 (`--mode staging`, `VITE_SHOW_TEST_CARDS=true`), served via `vite preview` proxying `/api` -> Waitress `:8009` | **VERIFIED** |
| **Dedicated External Staging Server / TLS Reverse Proxy (IIS ARR)** | Not provisioned on this local Windows development host (HTTPS TLS termination, external staging DB isolation, and IIS ARR reverse-proxy forwarding remain **UNVERIFIED / HOST-DEPENDENT**) | **UNVERIFIED (External Infra)** |

---

## 2. Environment Separation Assessment

- **Local Staging Simulation:** Verified cleanly using `config.settings.production` + Waitress + live SQL Server + Vite Staging build (`VITE_SHOW_TEST_CARDS=true`) with real Django sessions and all 6 Test Cards.
- **Production Separation Gap (Release Gate Note):** Dedicated external Staging vs Production SQL Server host isolation and real TLS/HTTPS certificate termination on Windows Server IIS ARR cannot be verified solely on the local developer workstation and must be validated on the target Windows Server before cutover.
