# Track 5 — BUG-022D: ItemEditorModal Upload Reliability

> **Document ID:** `track-05-05-item-editor-upload-reliability`
> **Bug ID:** `BUG-022D`
> **Date:** 2026-12-02

---

| Field | Details |
| :--- | :--- |
| **Bug ID** | `BUG-022D` |
| **Feature** | Course Builder Lesson Item Editor (`ItemEditorModal.tsx`) |
| **Root Cause** | Line 564 fell back to `'/dev-media/test-video.mp4'` when `finalUrl` was empty on a `video` item, and could persist an unuploaded local `mediaId` even when no real backend file URL existed. |
| **Frontend Changes** | [`ItemEditorModal.tsx`](../../frontend/src/features/course-builder/components/ItemEditorModal.tsx): removed `/dev-media/test-video.mp4` fallback (`url: finalUrl || undefined`) and gated `mediaId` (`finalUrl ? finalMediaId : undefined`) while preserving existing XHR upload failure blocking (`if (isSubmitting) return;`, `fileError` preservation for retry). |
| **API Contract** | `POST /api/media/assets/upload` via XHR (`withCredentials = true`, `X-CSRFToken`), saving real `/api/media/assets/:id/stream` URLs. |
| **Async Behavior** | Duplicate submit blocked (`isSubmitting`); failed XHR upload preserves `pendingFileRef` & form state for safe retry without calling `onSave`. |
| **Security** | Zero dev-only `/dev-media/` paths can leak into saved production courses. |
| **Tests Added / Verified** | Existing `course-builder-additions.test.tsx` + `track05-frontend-reliability.test.tsx` + Course Builder E2E. |
| **Browser Verification** | Verified Course Builder E2E in Chromium & real Chrome against live Django + SQL Server. |
| **Remaining Risks** | None within Track 5 scope. |
| **Status** | **FIXED** |
