# Track 5 — BUG-022B: DocumentViewer Error & Credential Hardening

> **Document ID:** `track-05-03-document-viewer-hardening`
> **Bug ID:** `BUG-022B`
> **Date:** 2026-12-02

---

| Field | Details |
| :--- | :--- |
| **Bug ID** | `BUG-022B` |
| **Feature** | Learning Player PDF Document Viewer (`DocumentViewer.tsx`) |
| **Root Cause** | `DocumentViewer.tsx` lacked same-origin vs external-origin checks before sending `credentials: 'same-origin'`, lacked a real `AbortController` to cancel in-flight PDF downloads on unmount/switch, swallowed `401`/`403`/`404` in Strategy 1 causing duplicate fetches, and collapsed all error causes into one generic message. |
| **Frontend Changes** | [`DocumentViewer.tsx`](../../frontend/src/features/learning-player/components/DocumentViewer.tsx): added `isSameOriginDocumentUrl` (`credentials: 'same-origin'` strictly for same-origin Django URLs, `'omit'` for external origins; `?format=json` only attempted for same-origin), wired `AbortController` (`controller.signal` + `controller.abort()` on cleanup), fail-fast on `401`/`403`/`404`, distinct Arabic `errorMessage` display with Retry, and rejected active-content `data:text/html` / `data:image/svg+xml` / `data:application/xhtml+xml` URLs while preserving `URL.revokeObjectURL` cleanup and Sprint 1 `isSafePreviewFrameUrl`. |
| **API Contract** | Same-origin authenticated Django media stream endpoints (`/api/media/...`). |
| **Async Behavior** | Real `AbortController` cancels in-flight fetches on item change or unmount; object URLs revoked on replacement and unmount; `AbortError` ignored cleanly. |
| **Security** | Zero credential leakage to external origins; HTML/SVG/XHTML MIME & `data:` URLs rejected; Sprint 1 iframe sanitization preserved. |
| **Tests Added** | `track05-frontend-reliability.test.tsx` (active-content `data:text/html` rejection + missing URL error state). |
| **Browser Verification** | Verified alongside Learning Player E2E in Chromium & real Google Chrome. |
| **Remaining Risks** | None within Track 5 scope. |
| **Status** | **FIXED** |
