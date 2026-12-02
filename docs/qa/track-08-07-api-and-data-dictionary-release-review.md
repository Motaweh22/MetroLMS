# Track 8 — OpenAPI & Data Dictionary Final Release Review

> **Document ID:** `track-08-07-api-and-data-dictionary-release-review`
> **Track:** Track 8 — Final Pre-Production Exit Gate & Production Readiness Verification
> **Date:** 2026-12-02

---

## 1. Exact Classification of All 219 Live Django API Operations (`147` Routes)

Read-only introspection of Django's live URLconf (`get_resolver().url_patterns`) vs canonical [`openapi-specification.yaml`](../03-technical-documentation/api/openapi-specification.yaml) (`v0.7.0-aligned`, `90` paths / `109` documented operations, `0` duplicate paths, `0` missing `$ref`s):

| Classification | Live Django Operations | Share | Scope & Release Disposition |
| :--- | ---: | ---: | :--- |
| **Documented in OpenAPI (`v0.7.0-aligned`)** | **128** *(matched across 84 routes; 90 paths / 109 ops in spec)* | 58.4% | Core Auth/CSRF, Users, RBAC, Courses, Groups, QR Join, Learning, Quizzes, Comments, Archive ZIP, Media Upload & `206` Streaming, Governance Approvals & Audit. |
| **Public / Auth Undocumented** | **0** | 0.0% | **100% of public and authentication endpoints are documented.** |
| **Admin / Governance Undocumented (`62` ops)** | **62** | 28.3% | Organization Catalog CRUD (`/api/admin/organization/{departments,job-titles,metro-lines,leadership-titles,marital-statuses,military-statuses}`, dependency resolution), user org/historical-training sub-resources, and Review Studio admin aliases. **Non-blocking documentation gap** (all endpoints are Django RBAC-protected). |
| **Authenticated App Undocumented (`24` ops)** | **24** | 11.0% | Course-level QR join/settings (`/api/courses/join/*`, `/api/lecturer/courses/:id/qr-settings`), lecturer course-groups helper, `/api/approvals/queue`, `/api/approvals/my-submissions`. **Non-blocking documentation gap** (all authenticated & tested). |
| **Internal / Alias Undocumented (`5` ops)** | **5** | 2.3% | Internal helper routes (`/api/users/:id/overview`, etc.). **Intentionally internal / non-blocking.** |
| **Unsupported Legacy `reset-lab` (`BUG-011`)** | **0** | 0.0% | **Explicitly excluded** from both Django URLconf and OpenAPI pending Owner decision. |
| **Total Live Django API** | **219** *(147 routes)* | **100%** | — |

---

## 2. Data Dictionary Final Consistency Verification

- **Live SQL Server (`MetroLMS`, `dbo`):** `63` total base tables (`57` custom application tables + `6` Django system tables), `43` applied custom migrations, `0` unapplied migrations.
- **Canonical [`data-dictionary.md`](../02-architecture-and-design/data-models/data-dictionary.md):** Preserves frozen `CP-013` (`54` entities) untouched and includes the verified Track 7 Reconciliation Addendum covering all `57` custom tables (`+3` post-`CP-013` tables + all migration columns).
- **Checkpoints `CP-001`–`CP-014`:** Verified completely intact and unmodified.
