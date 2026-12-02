# Track 5 — React Async State & Lifecycle Audit

> **Document ID:** `track-05-08-async-lifecycle-audit`
> **Track:** Track 5 — Frontend Hooks, Race Conditions, Authentication Timing & UX Reliability
> **Date:** 2026-12-02

---

## Summary of Audited Async & Lifecycle Fixes Across Scoped Components

| Component / Hook | Audited Lifecycle Risks | Remediation Applied |
| :--- | :--- | :--- |
| **`MyCoursesPage.tsx`** | Async commit after unmount or `previewRole` switch; unguarded `setIsLoading(false)`. | Added `requestSeqRef` + `isMountedRef` cleanup on unmount & role switch; verified hook ordering is 100% unconditional before early `Navigate`. |
| **`SecurityAuditPage.tsx`** | Auth-loading flicker (`unauthorized-audit-view` while `useAuth().isLoading`); stale filter/page responses overwriting newer state; `403` indistinguishable from generic error. | Added `isAuthLoading` spinner guard, `requestSeqRef` + `isMountedRef`, and `isForbiddenFromApi` state for backend `403`. |
| **`DocumentViewer.tsx`** | Missing `AbortController` on PDF `fetch`; credentials not scoped to same-origin; Strategy 1 swallowed `401`/`403`/`404`; generic error only. | Wired real `AbortController` (`signal` + `abort()` on cleanup), strict `isSameOriginDocumentUrl` (`same-origin` vs `omit`), fail-fast `401`/`403`/`404`, distinct Arabic `errorMessage`, preserved `URL.revokeObjectURL` cleanup. |
| **`MetadataEditor.tsx`** | Silent `catch {}` + `URL.createObjectURL` fake persistence; no duplicate-upload lock. | Removed local `blob:` fallback; added `isUploadingCover` lock + `coverUploadError` alert. |
| **`GroupUploadFilesModal.tsx`** | Silent `catch {}` + metadata-only fallback without `mediaAssetId`; missing early `isSubmitting` guard; partial batch retry duplication risk. | Added `if (isSubmitting) return;`, required valid `mediaAssetId` from `/api/media/assets/upload`, surfaced real error, removed already-persisted files from `stagedFiles` immediately so retry never duplicates. |
| **`ItemEditorModal.tsx`** | `/dev-media/test-video.mp4` fallback URL; unpersisted `mediaId` leak. | Removed `/dev-media/test-video.mp4` fallback; gated `mediaId` on real `finalUrl`. |
| **`useAutoRenewalScheduler.ts`** | Permanent lock bug on StrictMode unmount mid-flight; unthrottled `visibilitychange`; polling after `401`/`403`. | Always release `isExecutingRef` in `finally`; added `30s` visibility cooldown, `runEpochRef`, `401`/`403` halt, and opt-in `enabled = false` default. |
| **`AuthContext.tsx`** | 3s safety timer vs 10s `/api/auth/me` premature redirect race; unguarded `finally { setIsLoading(false); }`. | Raised safety timer to `12,000 ms` (> 10s fetch timeout); guarded all four `finally` blocks with `opId === authOpSeqRef.current`. |
