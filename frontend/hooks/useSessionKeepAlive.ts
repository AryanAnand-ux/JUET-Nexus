"use client";

import { useEffect, useRef, useCallback } from "react";
import { recoverPortalSession } from "@/lib/portalClient";

// Well within the ~15-minute portal token window
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

const REFRESH_THROTTLE_MS = 3 * 60 * 1000;

// Shared across every hook instance so two mounts cannot bypass the throttle.
let lastRefreshAttemptAt = 0;

// Prevents redundant refresh right after login.
export function markSessionFresh(): void {
  lastRefreshAttemptAt = Date.now();
}

export function resetKeepAliveState(): void {
  lastRefreshAttemptAt = 0;
}

export function useSessionKeepAlive(enabled: boolean) {
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isMounted = useRef(true);
  const inFlightRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!enabled || !isMounted.current || inFlightRef.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;

    const now = Date.now();
    if (now - lastRefreshAttemptAt < REFRESH_THROTTLE_MS) return;
    inFlightRef.current = true;

    try {
      const ok = await recoverPortalSession();
      if (ok) {
        lastRefreshAttemptAt = Date.now();
      }
    } catch (err) {
      // Ignore background refresh failures to avoid spontaneous logouts
      if (process.env.NODE_ENV === "development") {
        console.debug("[KeepAlive] Background refresh check:", err);
      }
    } finally {
      inFlightRef.current = false;
    }
  }, [enabled]);

  // Periodic refresh while visible (declared mount tracking first so StrictMode remounts cleanly)
  useEffect(() => {
    isMounted.current = true;
    if (!enabled) {
      return () => {
        isMounted.current = false;
      };
    }

    refresh();

    timerRef.current = setInterval(refresh, REFRESH_INTERVAL_MS);

    return () => {
      isMounted.current = false;
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled) return;

    const handleForeground = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        refresh();
      }
    };

    const handleFocus = () => {
      refresh();
    };

    document.addEventListener("visibilitychange", handleForeground);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("online", refresh);

    return () => {
      document.removeEventListener("visibilitychange", handleForeground);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("online", refresh);
    };
  }, [enabled, refresh]);
}
