# Track 7 — Governance & Architectural Decision Alignment Report

> **Document ID:** `track-07-04-governance-decision-alignment`
> **Track:** Track 7 — Governance, Project State, Roadmap & Data Dictionary Alignment (`BUG-024`)
> **Date:** 2026-12-02

---

| Decision / Policy | Category | Canonical Reference | Verified Alignment Across Code & Docs |
| :--- | :--- | :--- | :--- |
| **`D-DB-01` — Microsoft SQL Server Only** | Owner Decision | `decision-register.md` | **ALIGNED** — Live `MetroLMS` (`ENGINE: mssql`, `dbo` schema, `57` custom tables). Zero PostgreSQL assumptions. |
| **`D-AUTH-01` — Django Server-Side Sessions & CSRF** | Owner Decision | `authentication-and-session-contract.md` | **ALIGNED** — HttpOnly `sessionid`, Secure under HTTPS, CSRF enforced on login/logout & mutations (`BUG-001`). |
| **`D-SEC-01` — Security, XSS, Iframe & CSP** | Owner Decision | `security-and-xss-baseline.md` | **ALIGNED** — `ContentSecurityPolicyMiddleware` (Track 3), `safeUrl.ts` & iframe sandbox (`BUG-006`), `DocumentViewer` same-origin credentials (`BUG-022B`). |
| **`D-MEDIA-01` — Decoupled Protected Media & Uploader Responsibility** | Owner Decision | `system-architecture.md` | **ALIGNED** — Django-mediated `206` Range streaming, server-side ownership (`BUG-004`), no platform transcoding pipeline. |
| **Developer Account (`"مطور النظام"`) Preservation** | Owner Decision | `decision-register.md`, Track 3/6 | **ALIGNED** — Genuine server-side Developer role preserved; client-side `USR_DEV_001` tampering rejected (`403`). |
| **Six Interactive Test Cards Environment Isolation** | Owner Decision | Track 3 (`BUG-002`) | **ALIGNED** — Enabled in dev/testing/staging (`VITE_SHOW_TEST_CARDS=true`), stripped in genuine production (`64/64` assets clean). |
| **MSW Retirement** | Architectural Decision | Track 6 & Track 7 | **ALIGNED** — MSW retired; `76` legacy MSW tests preserved as retired artifacts; real integration uses Django + SQL Server + Playwright. |
| **`D-01` / `D-02` / `D-03` — User Deletion, Comment Anonymization & Lecturer Guard** | Owner Decisions | `decision-register.md`, Track 4 (`BUG-021`) | **ALIGNED** — Row-locked `User` deletion cancels open `PendingApprovalRequest` rows, anonymizes comments, guards primary lecturers, retains immutable `AuditLogEntry`. |
| **`BUG-011` — Legacy Reset Content Lab** | **Pending Owner Decision** | `07-prioritized-bug-backlog.md` | **BLOCKED** — Explicitly preserved as pending Owner decision; excluded from active OpenAPI endpoints. |
