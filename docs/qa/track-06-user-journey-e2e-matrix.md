# Track 6 — User Journey End-to-End Verification Matrix

> **Document ID:** `track-06-user-journey-e2e-matrix`
> **Track:** Track 6 — Frontend CI Recovery & Full Browser E2E Verification
> **Date:** 2026-12-02

---

| Journey | Actor Role(s) | Live Browser Verified (`chromium` + `chrome`) | Backend / SQL Server Verified | Notes & Remaining Scope |
|---|---|---|---|---|
| **J1 — Authentication, HttpOnly Session, CSRF & Logout** | All 6 roles (`trainee`, `lecturer`, `assistant_admin`, `admin`, `super_admin`, `developer`) | **PASS** | **PASS** | `401` on bad credentials, `HttpOnly` `sessionid` hidden from JS, reload persistence, logout eviction, Staging Test Cards verified |
| **J2 — Developer Role Preservation & Anti-Impersonation** | `trainee` (tampering), `developer` (genuine) | **PASS** | **PASS** | Forged `USR_DEV_001` storage + headers return `403`; genuine server-side Developer session returns `200` on `/api/admin/audit` |
| **J3 — Trainee Catalog, Profile (Reminder Courses) & Groups** | `trainee` | **PASS** | **PASS** | Arabic RTL layout, zero runtime `pageerror`, Profile Reminder Courses card & Groups backed by live SQL Server |
| **J4 — Stateful Learning Player & Main/Refresher Comments Isolation** | `trainee` | **PASS** | **PASS** | Enrolled course opens in `LearningPlayerPage`, survives reload, Main & Refresher comments endpoints isolated (`courses.0013`) |
| **J5 — Protected Media Streaming (`206 Partial Content`)** | `trainee` / authenticated session | **PASS** | **PASS** | Verified live HTTP Range streaming over authenticated browser session |
| **J6 — Lecturer Course Workspace & Builder** | `lecturer` | **PASS** | **PASS** | Workspace & Course Builder load live SQL Server courses with zero page errors |
| **J7 — Admin & Super Admin Governance / RBAC** | `assistant_admin`, `admin`, `super_admin` | **PASS** | **PASS** | Assistant Admin denied sovereign approval decision (`403`); Super Admin accesses Permissions Matrix & Approvals Queue (`200`); Admin navigates Users/Groups/Approvals/Audit/Catalogs |
| **J8 — Production Security Headers & Bundle Hygiene** | Unauthenticated / CI | **PASS** | **PASS** | `nosniff`, CSP (`default-src 'self'`, no `unsafe-eval`), `verify-production-cleanliness.mjs` `64/64` assets clean |
| **Legacy `reset-lab` (`BUG-011`)** | `lecturer` | **BLOCKED (Owner Decision)** | **BLOCKED** | Intentionally preserved as `BLOCKED` pending Owner decision; no fake behavior invented |
