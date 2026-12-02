# Track 8 — Final Release Defect Triage

> **Document ID:** `track-08-09-final-defect-triage`
> **Track:** Track 8 — Final Pre-Production Exit Gate & Production Readiness Verification
> **Date:** 2026-12-02

---

## 1. Release Blockers — Critical / High (Preventing `GO`)

| Finding ID | Source Track | Severity | Impact & Evidence | Required Corrective Action | Owner | Status |
| :--- | :--- | :---: | :--- | :--- | :--- | :---: |
| **`BUG-011`** | Sprint 2 / Track 8 | **High (Release Blocker)** | Legacy Reset Content Lab button in `CourseBuilderPage.tsx` calls `POST /api/lecturer/courses/:id/reset-lab` (`404 Not Found` — retired MSW-only fixture with no SQL Server spec). | **Owner Decision Required:** Authorize **Option A** (remove deprecated button & client call) OR **Option B** (approve full SQL Server lab-reset specification and implement in a bounded work package). | Project Owner | **BLOCKED (Owner Decision)** |
| **`OPS-01`** | Track 8 (§13A) | **High (Operational Blocker)** | No executed SQL Server backup schedule or verified restore-drill evidence exists; RPO/RTO targets undefined. | Define SQL Server backup schedule & retention, execute and document one verified restore drill on non-production staging SQL Server. | DevOps / DBA | **OPEN (Unverified)** |
| **`OPS-02`** | Track 8 (§6, §13D) | **High (Infra Blocker)** | Dedicated external Windows Server staging / IIS ARR TLS termination (`HTTPS`, `Secure` cookies, live `Strict-Transport-Security`, Windows Task Scheduler 6h `process_due_group_renewals` job) not yet verified on target server host. | Provision target Windows Server staging host, verify TLS/HTTPS + IIS ARR headers + Task Scheduler job live. | DevOps / Infra | **OPEN (Unverified External Host)** |
| **`REL-01`** | Track 8 (§5) | **High (Release Integrity)** | Working tree on `release-clean` (`8cde1f6`) currently has uncommitted Track 7 & Track 8 documentation files (not yet an immutable committed & tagged release candidate). | After closing `BUG-011`, commit all reviewed changes and tag an immutable release artifact before Production deployment. | Release Manager | **OPEN** |

---

## 2. Conditional / Non-Blocking & Advisory Items

| Finding ID | Source Track | Severity | Description | Status |
| :--- | :--- | :---: | :--- | :---: |
| **`DOC-API-01`** | Track 7 / Track 8 | **Low / Advisory** | `91` secondary/admin/internal operations (of `219` live Django operations, mainly Organization Catalog CRUD & course QR helpers) are not yet individually enumerated in `openapi-specification.yaml` (`100%` of public/auth and all remediated core contracts are documented). | **Non-Blocking Advisory** |
| **`COS-01`** | Track 7 (`BUG-024`) | **Low / Advisory** | Minor backend JSON key typo `maritalStatuse` in `org.py` (no functional breakage observed). | **Non-Blocking Advisory** |
| **`TEST-LEGACY-01`** | Track 6 | **Advisory** | `76` retired MSW/`inMemoryStore` prototype test files remain untouched on disk and excluded from `tsconfig.prod.json` / `vitest.unit.config.ts`. | **Documented & Accepted** |
