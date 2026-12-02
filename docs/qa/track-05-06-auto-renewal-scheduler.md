# Track 5 — BUG-019 (Frontend): `useAutoRenewalScheduler` Hardening

> **Document ID:** `track-05-06-auto-renewal-scheduler`
> **Bug ID:** `BUG-019` (Frontend Portion Only)
> **Date:** 2026-12-02

---

| Field | Details |
| :--- | :--- |
| **Bug ID** | `BUG-019` (Frontend Portion; backend already fixed in Sprint 2 / Track 4) |
| **Feature** | Application-level renewal check hook (`useAutoRenewalScheduler.ts`) |
| **Root Cause** | (1) Defaulted `enabled = true` without opt-in; (2) Permanent lock bug (`if (isMounted) { isExecutingRef.current = false; }`) left `isExecutingRef` permanently `true` if unmounted mid-flight (e.g., StrictMode remount); (3) Unthrottled `visibilitychange` fired bursts on rapid tab switches; (4) Continued polling after `401`/`403` session expiry. |
| **Frontend Changes** | [`useAutoRenewalScheduler.ts`](../../frontend/src/features/groups/hooks/useAutoRenewalScheduler.ts): changed default `enabled = false`, unconditionally released `isExecutingRef.current = false` in `finally`, added `30s` `AUTO_RENEWAL_VISIBILITY_COOLDOWN_MS` throttle on `visibilitychange`, added `runEpochRef` supersession guard, halted polling immediately on `401`/`403` errors, and guaranteed `clearInterval` + `removeEventListener` cleanup on unmount/disable. |
| **API Contract** | `POST /api/admin/groups/check-all-due-renewals` (gated by `AppLayout.tsx` to `developer | super_admin | admin`). |
| **Async Behavior** | StrictMode-safe, unmount-safe, cooldown-throttled, and auth-expiry-aware. |
| **Security** | Stops immediately on `401`/`403` without spamming unauthorized endpoints. |
| **Tests Added** | `track05-frontend-reliability.test.tsx` (disabled default, mid-flight unmount lock release on remount, `401` halt). |
| **Browser Verification** | Verified in Chromium & real Chrome Admin/Super Admin sessions. |
| **Remaining Risks** | None within Track 5 scope. |
| **Status** | **FIXED** |
