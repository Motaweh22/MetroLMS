import { useEffect, useRef } from 'react';
import { groupsApi } from '../services/groupsApi';

/**
 * 5-minute interval (in milliseconds) for periodic automatic renewal evaluation.
 */
export const AUTO_RENEWAL_CHECK_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Minimum cooldown between visibility-triggered checks to prevent rapid tab-switch bursts.
 */
export const AUTO_RENEWAL_VISIBILITY_COOLDOWN_MS = 30 * 1000;

/**
 * Application-level hook that periodically triggers backend due-renewal checks
 * strictly while an authorized administrative session is active.
 *
 * Track 5 Hardening (`BUG-019` frontend):
 * - Opt-in (`enabled` defaults to `false`).
 * - Always releases `isExecutingRef` in `finally` (fixes permanent lock bug on StrictMode/unmount).
 * - Cooldown-throttles `visibilitychange` triggers (`30s`).
 * - Halts scheduling immediately on `401`/`403` responses (expired/revoked session).
 * - Cancels timers and event listeners cleanly on unmount or role/auth change.
 */
export function useAutoRenewalScheduler(enabled: boolean = false) {
  const isExecutingRef = useRef<boolean>(false);
  const lastCompletedAtRef = useRef<number>(0);
  const runEpochRef = useRef<number>(0);

  useEffect(() => {
    const epoch = ++runEpochRef.current;
    if (!enabled) {
      isExecutingRef.current = false;
      return;
    }

    let isMounted = true;
    let authHalted = false;

    const executeCheck = async (isVisibilityTrigger = false) => {
      if (!isMounted || authHalted || epoch !== runEpochRef.current) return;
      if (isExecutingRef.current) return;
      if (
        isVisibilityTrigger &&
        Date.now() - lastCompletedAtRef.current < AUTO_RENEWAL_VISIBILITY_COOLDOWN_MS
      ) {
        return;
      }

      isExecutingRef.current = true;
      try {
        await groupsApi.checkAllDueRenewals();
        if (isMounted && epoch === runEpochRef.current) {
          lastCompletedAtRef.current = Date.now();
        }
      } catch (err: unknown) {
        const status = (err as { status?: number })?.status;
        if (status === 401 || status === 403) {
          // Session expired or unauthorized — halt further polling until auth state changes
          authHalted = true;
        }
      } finally {
        // Always release lock even if unmounted mid-flight (prevents permanent lock on StrictMode remount)
        isExecutingRef.current = false;
      }
    };

    // 1. Initial check on authorized session activation
    void executeCheck(false);

    // 2. Periodic check every 5 minutes
    const intervalId = window.setInterval(() => {
      void executeCheck(false);
    }, AUTO_RENEWAL_CHECK_INTERVAL_MS);

    // 3. Cooldown-throttled visibility check when returning to tab
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void executeCheck(true);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isMounted = false;
      runEpochRef.current += 1;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled]);
}
