# MetroLMS — Current Project State Dashboard (`CURRENT.md`)

> **Document Status:** `ACTIVE — AUTHORITATIVE (LIVE STATUS DASHBOARD)`
> **Canonical Role:** Concise current-status dashboard pointing to the latest accepted immutable checkpoint and the exact current position in the **[Living Master Plan (`active-roadmap.md`)](active-roadmap.md)**.
> **Latest Accepted Checkpoint:** [`CP-014-2026-12-02-stabilization-tracks-1-to-7-alignment.md`](checkpoints/CP-014-2026-12-02-stabilization-tracks-1-to-7-alignment.md) (`CP-014` — Stabilization Tracks 1–6 Consolidation & Track 7 Governance/Data Dictionary/OpenAPI Alignment; prior: [`CP-013`](checkpoints/CP-013-2026-11-16-wp-5-6-and-phase-5-closure.md))
> **Next Sequential Checkpoint:** `CP-015` *(RESERVED — blocked until `NO-GO` release blockers `BUG-011`, `OPS-01`, `OPS-02`, `REL-01` are closed and `GO` is issued)*
> **Living Master Plan:** [`docs/project-state/active-roadmap.md`](active-roadmap.md)
> **Overall Release Status:** **`NO-GO — Not Eligible for Production Release`** *(Track 8 Independent Exit Gate Audit completed `2026-12-02`; `BUG-011`, `OPS-01`, `OPS-02`, and `REL-01` remain open)*
> **Last Updated:** `2026-12-02` (Track 8 Independent Pre-Production Exit Gate Verification — `NO-GO`)

---

## 1. Project Identity & Verified Architecture

| Field | Verified Current State |
| :--- | :--- |
| **Project Name & Purpose** | **MetroLMS** — Arabic RTL Learning Management System for the Cairo Metro Organization (`الجهاز المصري لإدارة وتشغيل المترو`) |
| **Canonical Roles (6-Tier)** | `developer` (`"مطور النظام"` — preserved operational super-role), `super_admin`, `admin`, `assistant_admin`, `lecturer`, `trainee` |
| **Frontend Stack** | React 19, TypeScript 5.7, Vite 7, Tailwind CSS v4, React Router v7, Vitest (`35` pure unit/component files / `416` tests), Playwright (`chromium` + host Google `chrome`) |
| **Backend Stack** | Python 3.12, Django 5.2.19, Django REST Framework, Waitress WSGI, WhiteNoise (`6.12.0`), **Modular Monolith** (`8` feature apps: `identity`, `organization`, `courses`, `groups`, `learning`, `media`, `communications`, `governance`) |
| **Database (`D-DB-01`)** | **Microsoft SQL Server** (`ENGINE: mssql`, `mssql-django`, `pyodbc`, single shared database `MetroLMS`, `dbo` schema; **`57` custom application tables / `63` total `dbo` tables**, `43` applied custom migrations). PostgreSQL is permanently excluded. |
| **Auth & Session Model (`D-AUTH-01`)** | Django server-side DB sessions (`HttpOnly`, `Secure` under HTTPS, `SameSite=Lax`), CSRF (`X-CSRFToken` enforced on login/logout and all mutating endpoints), `GET /api/auth/me`, `POST /api/auth/logout`. No browser JWT/Bearer tokens; no SSO. |
| **Integration & MSW Status** | **MSW is officially retired.** Real integration uses live Django + Microsoft SQL Server + Playwright. `76` legacy MSW prototype test files remain untouched on disk as retired artifacts and are excluded from production CI (`tsconfig.prod.json`, `vitest.unit.config.ts`). |
| **Test Cards & Environment Isolation** | All **6 interactive Test Cards** are enabled in Development/Testing/Staging (`VITE_SHOW_TEST_CARDS=true`, authenticating via real Django + SQL Server) and stripped in genuine Production builds (`VITE_SHOW_TEST_CARDS=false`, verified `64/64` assets clean). |
| **Media & Static Delivery (`D-MEDIA-01`)** | Django-mediated authenticated streaming with HTTP `Range` / `206 Partial Content`, server-side ownership checks (`BUG-004`), and WhiteNoise static assets. Media compatibility remains the uploader's responsibility (no platform transcoding pipeline). |

---

## 2. Current Stabilization Track Position

| Track / Phase | Scope | Status | Authoritative Report |
| :--- | :--- | :---: | :--- |
| **Sprint 1 (Track 1)** | Critical Security Remediation (`BUG-001`–`006`, `BUG-016`) | **COMPLETED** | [`sprint-01-security-remediation.md`](../qa/sprint-01-security-remediation.md) |
| **Sprint 2 (Track 2)** | API Contracts & Business Logic (`BUG-007`–`010`, `012`–`015`, `019`) | **COMPLETED WITH OWNER BLOCKER (`BUG-011`)** | [`sprint-02-contract-remediation.md`](../qa/sprint-02-contract-remediation.md) |
| **Track 3** | Production Hardening & Env Isolation (`BUG-002`, `BUG-017`) | **COMPLETED** | [`track-03-production-hardening.md`](../qa/track-03-production-hardening.md) |
| **Track 4** | Backend Concurrency, Locking & SQL Server Hygiene (`BUG-021`, `BUG-022A`, `BUG-023`) | **COMPLETED** | [`track-04-final-acceptance-report.md`](../qa/track-04-final-acceptance-report.md) |
| **Track 5** | Frontend Hooks, Upload Reliability & Auth Boot Timing (`BUG-020`, `BUG-022B-D`, `BUG-019` FE) | **COMPLETED** | [`track-05-final-acceptance-report.md`](../qa/track-05-final-acceptance-report.md) |
| **Track 6** | Frontend CI Recovery & Live Browser E2E (`BUG-018`, `BUG-025`) | **COMPLETED** | [`track-06-final-acceptance-report.md`](../qa/track-06-final-acceptance-report.md) |
| **Track 7** | Governance, Project State, Roadmap, Data Dictionary & OpenAPI Alignment (`BUG-024`) | **COMPLETED** | [`track-07-final-acceptance-report.md`](../qa/track-07-final-acceptance-report.md) |
| **Track 8** | Final Pre-Production Exit Gate Verification | **AUDITED — `NO-GO`** | [`track-08-final-executive-report.md`](../qa/track-08-final-executive-report.md) |
| **`BUG-011`** | Legacy Reset Content Lab (`POST /api/lecturer/courses/:id/reset-lab`) | **BLOCKED (Owner Decision)** | [`07-prioritized-bug-backlog.md`](../qa/07-prioritized-bug-backlog.md) |

---

## 3. Last Verified Telemetry & Evidence (`2026-12-02` — Track 8 Independent Re-Verification)

- **Backend & Microsoft SQL Server (`test_MetroLMS` / `MetroLMS`):** `manage.py check --settings=config.settings.production` (`0` issues), `showmigrations --plan` (`0` unapplied of `43` custom migrations), `27/27` SQL Server tests passed in `322.121s` (`10/10` Track 4 concurrency/hygiene + `11/11` Sprint 2 + `6/6` Track 3); live `MetroLMS` verified read-only (`57` custom tables / `63` `dbo` tables, `147` Django `/api/` routes / `219` operations).
- **Frontend Production CI (`release-clean` @ `8cde1f6`):** `npm run typecheck:prod` (`0` errors on production `src/`, excluding 76 retired MSW tests), `npm run lint:prod` (`0` errors, `11` Fast Refresh hints), `npm run test:unit` (`35/35` files, `416/416` tests passed), `verify-production-cleanliness.mjs` (`64/64` production assets clean), `dist-staging` (`STAGING_HAS_CARDS=True`).
- **Live Browser E2E (Real Django `production.py` on Waitress + Microsoft SQL Server):** Playwright Chromium **`11/11` passed** (`2.1m`); installed Real Google Chrome (`channel: 'chrome'`) **`11/11` passed** (`2.7m`) — `TRACK8_PW_GATE: CHROMIUM=0 CHROME=0`.

---

## 4. Current Release Status & Next Action

- **Official Release Verdict:** **`NO-GO — Not Eligible for Production Release`** (`CP-015` reserved)
- **Remaining Release Blockers (4 High):**
  1. **`BUG-011` — Reset Content Lab (`BLOCKED`):** Requires explicit Owner decision (Option A: remove legacy button vs Option B: approve real SQL Server reset spec).
  2. **`OPS-01` — SQL Server Backup & Restore Drill (`OPEN`):** Configure automated SQL Server backup schedule + retention, define RPO/RTO, and verify one restore drill on non-production staging.
  3. **`OPS-02` — External Windows Server Staging & TLS (`OPEN`):** Verify target Windows Server IIS ARR TLS (`HTTPS`, `Secure` cookies, live HSTS) and 6-hour Windows Task Scheduler `process_due_group_renewals` job.
  4. **`REL-01` — Immutable Release Artifact (`OPEN`):** Commit all reviewed Track 7, Track 8, and `BUG-011` changes on a clean working tree and tag an immutable release candidate.

---

## 5. Essential Canonical Links

- **Living Master Plan:** [`docs/project-state/active-roadmap.md`](active-roadmap.md)
- **Immutable Checkpoint Ledger (`CP-001`–`CP-014`):** [`docs/project-state/checkpoints/README.md`](checkpoints/README.md)
- **Master Decision Register:** [`docs/architecture/decision-register.md`](../architecture/decision-register.md)
- **Canonical Data Dictionary:** [`docs/02-architecture-and-design/data-models/data-dictionary.md`](../02-architecture-and-design/data-models/data-dictionary.md)
- **Canonical OpenAPI Specification:** [`docs/03-technical-documentation/api/openapi-specification.yaml`](../03-technical-documentation/api/openapi-specification.yaml)
- **QA Backlog & Stabilization Roadmap:** [`docs/qa/07-prioritized-bug-backlog.md`](../qa/07-prioritized-bug-backlog.md) | [`docs/qa/08-stabilization-roadmap.md`](../qa/08-stabilization-roadmap.md)
- **Agent Workflow Rules:** [`AGENTS.md`](../../AGENTS.md)
