# Track 7 — Source of Truth & Conflict Resolution Report

> **Document ID:** `track-07-02-source-of-truth-and-conflicts`
> **Track:** Track 7 — Governance, Project State, Roadmap & Data Dictionary Alignment (`BUG-024`)
> **Date:** 2026-12-02

---

## 1. Evidence Hierarchy Applied

1. **Level 1 (Implementation & Live Runtime Evidence):** Actual Django 5.2.19 source code, 8 modular-monolith apps, `43` applied migrations, live Microsoft SQL Server (`MetroLMS`, `63` `dbo` tables / `57` custom tables), React 19 frontend, `35` pure Vitest files (`416/416`), `27/27` SQL Server backend tests, and `11/11` Playwright Chromium + Real Chrome E2E runs.
2. **Level 2 (Approved Architectural & Owner Decisions):** `D-DB-01` (Microsoft SQL Server only), `D-AUTH-01` (Django HttpOnly sessions + CSRF), `D-SEC-01`, `D-MEDIA-01`, `D-01`/`D-02`/`D-03`, Developer account preservation (`"مطور النظام"`), 6 Test Cards environment separation, MSW retirement, media uploader responsibility, and `BUG-011` (`reset-lab`) pending Owner decision.
3. **Level 3 (Historical Pre-Backend Documentation):** `CURRENT.md` (`2026-11-16`), `active-roadmap.md` (`2026-11-15`), `data-dictionary.md` (`CP-013`), and `openapi-specification.yaml` (`v0.5.3-draft`).

---

## 2. Resolved Documentation-vs-Implementation Conflicts

| # | Conflict Area | Stale Documentation Claim | Verified Runtime Truth | Resolution Applied in Track 7 |
|---:|---|---|---|---|
| **1** | **Backend & MSW Status (`CURRENT.md`, `active-roadmap.md`)** | Claimed Django backend was `DEFERRED` and MSW v2 was the active API layer. | 8 Django apps (`57` custom SQL Server tables, `147` API routes / `219` operations) are live; MSW is officially retired and stripped from production bundles (`64/64` assets clean). | Updated `CURRENT.md` & `active-roadmap.md` to reflect real Django + SQL Server integration and MSW retirement (preserving historical records). |
| **2** | **SQL Server Table & Column Count (`data-dictionary.md`)** | Frozen `CP-013` baseline listed `54` active entities (`305` columns). | Live SQL Server `MetroLMS` (`INFORMATION_SCHEMA.TABLES`) has **`57` custom tables** (`63` total `dbo` tables) and `43` applied custom migrations (+3 tables: `courses_courseqrcode`, `courses_courseaudienceleadership`, `organization_leadershiptitlecatalog`, plus Refresher/Comments/Cover/User profile columns). | Preserved frozen `CP-013` baseline intact and appended a verified **Track 7 Post-`CP-013` SQL Server Schema Reconciliation Addendum** to `data-dictionary.md`. |
| **3** | **API Contract Coverage (`openapi-specification.yaml`)** | `v0.5.3-draft` (`85` paths / `104` ops) omitted Sprint 1–2 / Track 3–5 remediated endpoints (`/api/auth/csrf`, `/api/groups/join`, `/api/courses/{courseId}/archive-zip`, `/api/media/assets/upload`, `/api/media/stream/{ticket}`, quiz submit, comments toggle, optional pagination). | Live Django URLconf exposes `147` `/api/...` routes (`219` ops) with CSRF enforcement, HttpOnly sessions, `206` media streaming, and optional pagination. | Updated `openapi-specification.yaml` (`v0.7.0-aligned`) with all verified remediated endpoints, CSRF/cookie auth, pagination, and `206` streaming while keeping `reset-lab` excluded. |
| **4** | **Checkpoint Continuity (`checkpoints/README.md`)** | Ended at `CP-013` (`2026-11-16`) with no record of Sprints 1–2 & Tracks 3–6. | Sprints 1–2 and Tracks 3–6 completed and verified with full QA evidence. | Preserved `CP-001`–`CP-013` immutable; appended `CP-014` (`2026-12-02`) documenting Stabilization Tracks 1–7 alignment. |

---

## 3. Unresolved Conflicts & Pending Owner Decisions (Preserved Explicitly)

1. **`BUG-011` — Legacy Reset Content Lab (`POST /api/lecturer/courses/:courseId/reset-lab`):** Remains **`BLOCKED` — Pending Owner Decision** (remove legacy button vs approve SQL Server lab-reset specification). Excluded from active OpenAPI endpoints.
2. **Backend Minor Cosmetic Key (`org.py` `maritalStatuse`):** Noted in historical `BUG-024`; Track 7 is strictly documentation-only (zero source-code edits authorized). Logged as non-blocking cosmetic note if future backend cleanup is scheduled.
3. **Full OpenAPI Parity for Remaining Internal/Secondary Routes:** `openapi-specification.yaml` now documents all core & remediated production contracts (`96` paths / `119` operations); remaining internal helper/alias endpoints in the `147`-route Django URLconf are explicitly inventoried so zero fictional endpoints are claimed.
