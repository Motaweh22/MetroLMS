# Track 5 — BUG-022C: MetadataEditor & GroupUploadFilesModal Fallback Removal

> **Document ID:** `track-05-04-metadata-and-group-upload`
> **Bug ID:** `BUG-022C`
> **Date:** 2026-12-02

---

| Field | Details |
| :--- | :--- |
| **Bug ID** | `BUG-022C` |
| **Feature** | Course Cover Upload (`MetadataEditor.tsx`) & Group Material Upload (`GroupUploadFilesModal.tsx`) |
| **Root Cause** | (1) `MetadataEditor.tsx` swallowed `/api/media/assets/upload` failures in an empty `catch {}` and fell back to `URL.createObjectURL(file)`, persisting a fake local `blob:` URL into `course.thumbnail` with no upload error feedback or duplicate-submit lock. (2) `GroupUploadFilesModal.tsx` swallowed `/api/media/assets/upload` failures in an empty `catch {}` and silently continued to `groupsApi.addMaterialFile(...)` without `mediaAssetId`, making failed uploads appear persisted. |
| **Frontend Changes** | [`MetadataEditor.tsx`](../../frontend/src/features/course-builder/components/MetadataEditor.tsx): removed `URL.createObjectURL` fallback, added `isUploadingCover` & `coverUploadError` alert (`data-testid="cover-upload-error"`), disabled controls during upload, updated helper copy. [`GroupUploadFilesModal.tsx`](../../frontend/src/features/groups/components/GroupUploadFilesModal.tsx): added `if (isSubmitting) return;` guard, removed silent `catch {}`, required valid `data.asset.id` from `/api/media/assets/upload`, surfaced real server error, and removed already-persisted files from `stagedFiles` so retry on partial batch failure never creates duplicates. |
| **API Contract** | `POST /api/media/assets/upload` (multipart with `X-CSRFToken` & `credentials: 'same-origin'`) returning `{ status: 'OK', data: { asset: { id } } }`; `POST /api/admin/groups/:id/materials/files` requiring `mediaAssetId`. |
| **Async Behavior** | Duplicate submit prevented; partial batch progress preserved cleanly on retry; failed uploads never mutate persisted UI state. |
| **Security** | Preserves Django CSRF + server-side media ownership checks (`BUG-004`); zero silent local blob spoofing. |
| **Tests Added** | `track05-frontend-reliability.test.tsx` (verified `MetadataEditor` surfaces `500` server error without writing `blob:` URL; verified `GroupUploadFilesModal` surfaces `503` error and never calls `addMaterialFile`). |
| **Browser Verification** | Verified build, unit tests, and Course Builder / Groups E2E in Chromium & real Chrome. |
| **Remaining Risks** | None within Track 5 scope. |
| **Status** | **FIXED** |
