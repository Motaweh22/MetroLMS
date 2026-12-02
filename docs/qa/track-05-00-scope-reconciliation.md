# Track 5 — Authoritative Scope Reconciliation

> **Document ID:** `track-05-00-scope-reconciliation`
> **Track:** Track 5 — Frontend Hooks, Race Conditions, Authentication Timing & UX Reliability
> **Date:** 2026-12-02
> **Branch:** `release-clean` (HEAD `608e988` — clean working tree after authorized Track 4 push; all prior Sprint 1, Sprint 2, Track 3, Track 4, Track 6, WhatsApp, and Refresher work preserved)

---

## 1. Authoritative Track 5 Issue Mapping (`07-prioritized-bug-backlog.md`)

| Bug ID | Severity | Track 5 Ownership | Target Files / Modules | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **`BUG-020`** | **Medium** | **100% Track 5** | `frontend/src/pages/MyCoursesPage.tsx`, `frontend/src/pages/SecurityAuditPage.tsx` | Verify React Rules of Hooks (`useMemo`/hooks before conditional returns) & `SecurityAuditPage` role/permission parity (`admin`, `super_admin`, `developer`, `assistant_admin` with `audit.view_system_logs` via real Django auth). |
| **`BUG-022B`** | **Medium** | **100% Track 5** | `frontend/src/features/learning-player/components/DocumentViewer.tsx` | Same-origin `credentials: 'same-origin'` ONLY for same-origin URLs (never leak cookies to external origins), preserve Sprint 1 MIME/HTML/SVG & iframe sandbox hardening, distinct HTTP/network/abort error states, AbortController + Object URL cleanup + retry. |
| **`BUG-022C`** | **Medium** | **100% Track 5** | `frontend/src/features/course-builder/components/MetadataEditor.tsx`, `frontend/src/features/groups/components/GroupUploadFilesModal.tsx` | Eliminate silent local `blob:` / fake-success upload fallbacks; surface real Django errors cleanly; prevent duplicate submits; preserve user form input on failure. |
| **`BUG-022D`** | **Medium** | **100% Track 5** | `frontend/src/features/course-builder/components/ItemEditorModal.tsx` | Remove `/dev-media/test-video.mp4` and fake local upload fallbacks; block saving items when required backend upload fails; preserve user input on failure. |
| **`BUG-019` (Frontend)** | **Medium** | **Frontend Portion Only** | `useAutoRenewalScheduler` (`frontend/src/features/groups/hooks/useAutoRenewalScheduler.ts`) | Frontend lifecycle, cleanup, auth/role dependency, abort/stale-response protection, duplicate-invocation prevention (backend auto-renewal already completed in Sprint 2 / Track 4). |
| **Auth Timing** | **High** | **100% Track 5** | `frontend/src/core/auth/AuthContext.tsx` & route guards | Align `AuthContext` boot initialization states (eliminating premature 3s timeout vs 10s `/api/auth/me` race), preserve epoch stale-request protection, preserve Developer server-side verification & Staging Test Cards. |

---

## 2. Explicit Out-of-Scope & Preserved Boundaries

- **`BUG-022A` (Backend `archive-zip`):** Already **FIXED & VERIFIED** in Track 4 (`test_10`). Do not reopen.
- **`BUG-011` (`reset-lab`):** Remains **`BLOCKED`** pending explicit Owner decision. Do not implement or delete.
- **Developer Account (`"مطور النظام"`) & All 6 Test Cards:** Preserved intact (enabled in dev/testing/staging, stripped in production).
- **Zero Backend / SQL Server Schema Refactors, Zero MSW, Zero Unauthorized Commits.**
- **Production Verdict:** MetroLMS remains **`NOT READY FOR PRODUCTION`** until Track 7 (governance sync), Track 8 (release exit gate), and `BUG-011` are resolved.
