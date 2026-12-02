# Track 5 — AuthContext Boot Timing & Session Race-Condition Hardening

> **Document ID:** `track-05-07-auth-context-boot-timing`
> **Scope:** `AuthContext.tsx` Boot Initialization & Stale-Request Race Protection
> **Date:** 2026-12-02

---

| Field | Details |
| :--- | :--- |
| **Bug ID** | Track 5 Approved Work (`AuthContext` Boot Timing) |
| **Feature** | Session Hydration, Boot Loading Barrier, Login/Logout Race Protection (`AuthContext.tsx`) |
| **Root Cause** | (1) Unconditional `3,000 ms` `safetyTimer` cleared `isLoading = false` while `/api/auth/me` (`AbortSignal.timeout(10000)`) was still pending (3–10s window), causing premature unauthenticated redirects to `/login` for valid Django sessions. (2) Unguarded `finally { setIsLoading(false); }` in `revalidateSession` (prod & dev), `login`, and `logout` allowed a superseded older request finishing late to prematurely clear `isLoading` while a newer auth operation was in flight. |
| **Frontend Changes** | [`AuthContext.tsx`](../../frontend/src/core/auth/AuthContext.tsx): aligned `safetyTimer` to `12,000 ms` (strictly exceeding the `10,000 ms` `/api/auth/me` timeout) so `/api/auth/me` always settles before the safety net fires; guarded all four `finally { setIsLoading(false); }` blocks with `if (opId === authOpSeqRef.current)` alongside existing `sessionEpoch` checks. |
| **API Contract** | `GET /api/auth/me`, `POST /api/auth/login`, `POST /api/auth/logout` (Django HttpOnly cookies + CSRF). |
| **Async Behavior** | Monotonic `authOpSeqRef` + `sessionEpoch` prevent any superseded request from mutating `user`, `error`, `logoutStatus`, or `isLoading`. |
| **Security** | Django remains sole source of truth; Developer account preserved via server-side auth; `USR_DEV_001` tampering rejected (`403`); all 6 Test Cards preserved in Staging and stripped in Production. |
| **Tests Added / Verified** | Pure Vitest suite (`developer-surface-protection.test.tsx`, `sprint01-security-remediation.test.tsx`, `track05-frontend-reliability.test.tsx`) + live Playwright `auth-and-security.spec.ts` (all 5 auth/cookie/reload/logout/Test Cards/tampering tests in Chromium & real Chrome). |
| **Browser Verification** | Verified live in Playwright Chromium and real Google Chrome against Django (`config.settings.production`) + Microsoft SQL Server. |
| **Remaining Risks** | None within Track 5 scope. |
| **Status** | **FIXED** |
