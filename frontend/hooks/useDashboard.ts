/**
 * useDashboard Hook
 * Fetch and manage dashboard data via CampusLynx One-Hop transport.
 *
 * Uses localStorage + in-memory snapshot (`sharedData`) for instant rendering,
 * refreshing only on login, app reopen (`visibilitychange`), or explicit user refresh.
 * If an auth failure occurs while cached data is shown, silently retries
 * (up to MAX_SILENT_RETRIES) while session recovery completes before surfacing an error.
 */

"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { markSessionFresh } from "@/hooks/useSessionKeepAlive";
import { seedExamEventsCache } from "@/hooks/useExamSchedule";
import { portalTransportFor } from "@/lib/portalClient";
import {
  clearPortalDashboardSessionState,
  fetchAttendanceOverview,
  fetchPerformanceExtras,
} from "@/lib/portalDashboard";
import { loadSession } from "@/lib/session";
import {
  getCached,
  hydrateCacheKeyFromIdb,
  hydrateFeatureCacheFromIdb,
  sessionCacheKey,
  setCached,
} from "@/lib/featureCache";
import { SessionExpiredError, isAuthError, toUiError } from "@/lib/errors";
import type { DashboardResponse } from "@/types";

export interface DashboardState {
  data: DashboardResponse | null;
  isLoading: boolean;
  isRefreshing: boolean;
  error: { message: string; code?: string } | null;
  cached: boolean;
  ttl: number;
  cachedAt: Date | null;
}

export interface UseDashboardReturn extends DashboardState {
  refresh: () => Promise<void>;
  invalidateCache: () => Promise<boolean>;
}

const LEGACY_STORAGE_KEY_PREFIX = "juet_dashboard_cache_v3_";

/** Minimum interval between auto-refreshes triggered by app reopen (ms). */
const AUTO_REFRESH_THROTTLE_MS = 5 * 60 * 1000;
let lastAutoRefreshAt = 0;

/** Silent retries before we surface a 401 error banner when cached data is shown. */
const MAX_SILENT_RETRIES = 2;

/** Back-off between silent retries (ms). */
const SILENT_RETRY_DELAY_MS = 4_000;

let sharedData: {
  enrollment: string;
  data: DashboardResponse;
  fetchedAt: Date;
} | null = null;

let inFlightDashboardPromise: Promise<{ data: any; cacheHeader: any; fetchedAt: Date; ttl: number }> | null = null;
let inFlightEnrollment: string | null = null;
let dashboardRequestVersion = 0;

/** Clears the cross-page snapshot (used on manual cache invalidation and logout). */
export function clearSharedDashboard(enrollment?: string | null) {
  if (sharedData && (!enrollment || sharedData.enrollment === enrollment.toUpperCase())) {
    sharedData = null;
  }
}

/**
 * Read cached dashboard snapshot from in-memory snapshot or `featureCache`
 * (with one-time migration from legacy `juet_dashboard_cache_v3_*`).
 */
export function readCachedDashboard(
  enrollment: string | null,
  options?: { updateShared?: boolean }
): { data: DashboardResponse; fetchedAt: Date } | null {
  if (typeof window === "undefined" || !enrollment) return null;

  const key = enrollment.trim().toUpperCase();
  if (!key || loadSession()?.enrollment.trim().toUpperCase() !== key) return null;
  const shouldUpdateShared = options?.updateShared !== false;

  // Fast path: if sharedData already holds data for this enrollment, skip lookup.
  if (sharedData && sharedData.enrollment === key) {
    return { data: sharedData.data, fetchedAt: sharedData.fetchedAt };
  }

  const featureEntry = getCached<DashboardResponse>(
    sessionCacheKey("dashboard", key)
  );
  if (featureEntry?.data?.student?.enrollment?.trim().toUpperCase() === key) {
    const fetchedAt = new Date(featureEntry.ts);
    if (shouldUpdateShared) {
      sharedData = { enrollment: key, data: featureEntry.data, fetchedAt };
    }
    return { data: featureEntry.data, fetchedAt };
  }

  try {
    const legacyKey = `${LEGACY_STORAGE_KEY_PREFIX}${key}`;
    const raw = localStorage.getItem(legacyKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.data?.student?.enrollment?.trim().toUpperCase() === key) {
        const fetchedAt = parsed.fetchedAt ? new Date(parsed.fetchedAt) : new Date();
        if (shouldUpdateShared) {
          setCached(sessionCacheKey("dashboard", key), parsed.data as DashboardResponse);
          localStorage.removeItem(legacyKey);
          sharedData = {
            enrollment: key,
            data: parsed.data,
            fetchedAt,
          };
        }
        return { data: parsed.data, fetchedAt };
      }
    }
  } catch {}
  return null;
}

function writeCachedDashboard(
  enrollment: string,
  data: DashboardResponse,
  fetchedAt = new Date()
): void {
  const key = enrollment.trim().toUpperCase();
  if (!key) return;
  if (typeof window !== "undefined") {
    setCached(sessionCacheKey("dashboard", key), data);
  }
  sharedData = { enrollment: key, data, fetchedAt };
}

export function useDashboard(enrollment: string | null): UseDashboardReturn {
  /** Tracks silent 401 retries so we don't immediately show the error banner. */
  const silentRetryCount = useRef(0);
  const silentRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Tracks data availability via ref so it can be read safely in callbacks
   * without stale closures or side-effects inside setState updaters.
   */
  const hasDataRef = useRef(false);

  const [state, setState] = useState<DashboardState>(() => {
    const cached = readCachedDashboard(enrollment);
    if (cached) {
      hasDataRef.current = true;
      return {
        data: cached.data,
        isLoading: false,
        isRefreshing: false,
        error: null,
        cached: true,
        ttl: 0,
        cachedAt: cached.fetchedAt,
      };
    }
    return {
      data: null,
      isLoading: true,
      isRefreshing: false,
      error: null,
      cached: false,
      ttl: 0,
      cachedAt: null,
    };
  });

  // Keep hasDataRef in sync with state across renders
  useEffect(() => {
    hasDataRef.current = state.data !== null;
  }, [state.data]);

  // Hydrate immediately when enrollment becomes available after initial render
  useEffect(() => {
    if (enrollment && !state.data) {
      const cached = readCachedDashboard(enrollment);
      if (cached) {
        setState((prev) => ({
          ...prev,
          data: cached.data,
          cached: true,
          cachedAt: cached.fetchedAt,
          isLoading: false,
          error: null, // Clear any transient error from the enrollment=null phase
        }));
      }
    }
  }, [enrollment, state.data]);

  const fetchDashboard = useCallback(async (isSilent = false, forceFresh = false) => {
    // No-op when enrollment isn't loaded yet — the parent component sets it
    // asynchronously from localStorage, so null is the expected initial value.
    if (!enrollment) return;
    const transport = portalTransportFor(enrollment.toUpperCase());
    if (!transport.isCurrent()) return;

    let requestVersion = dashboardRequestVersion;
    try {
      // Show loading skeleton if no data yet; otherwise mark as background refreshing
      if (!isSilent) {
        setState((prev) => ({ ...prev, isLoading: !prev.data, isRefreshing: true, error: null }));
      } else {
        setState((prev) => ({ ...prev, isRefreshing: true }));
      }

      const key = enrollment.toUpperCase();
      let responsePayload: { data: any; cacheHeader: any; fetchedAt: Date; ttl: number };

      // In-flight promise deduplication: avoid duplicate network requests if a fetch is already running
      // unless forceFresh is requested (e.g. after manual cache invalidation).
      if (!forceFresh && inFlightDashboardPromise && inFlightEnrollment === key) {
        responsePayload = await inFlightDashboardPromise;
      } else {
        if (forceFresh) {
          clearPortalDashboardSessionState(key);
        }
        requestVersion = ++dashboardRequestVersion;
        inFlightEnrollment = key;
        const currentPromise = (async () => {
          const session = loadSession();
          if (!session?.token || !session?.instituteid) {
            throw new SessionExpiredError();
          }
          const args = {
            instituteid: session.instituteid,
            companyid: session.companyid,
            enrollment: session.enrollment,
            username: session.username || session.enrollment,
          };

          // Phase 1 (Fast Path): fetch profile + attendance overview immediately (~700ms)
          const overview = await fetchAttendanceOverview(transport, args);
          if (!transport.isCurrent()) throw new SessionExpiredError();
          const fetchedAt = new Date();

          // Preserve previously cached performance/marks while background extras load
          const snapshot = readCachedDashboard(key);
          const existing = snapshot?.data.registrationId === overview.dashboard.registrationId ? snapshot : null;
          const initialData: DashboardResponse = {
            ...overview.dashboard,
            performance:
              existing?.data?.performance?.semesters?.length ||
              existing?.data?.performance?.recentMarks?.length
                ? existing.data.performance
                : overview.dashboard.performance,
            detailedMarks: existing?.data?.detailedMarks?.length
              ? existing.data.detailedMarks
              : overview.dashboard.detailedMarks,
          };

          // Phase 2 (Deferred): fetch marks & semester SGPA in background without blocking Attendance
          if (requestVersion === dashboardRequestVersion) {
            try {
              window.dispatchEvent(
                new CustomEvent("juet:dashboard-extras-start", { detail: { enrollment: key } })
              );
            } catch {}
            void fetchPerformanceExtras(
              transport,
              args,
              overview.profile,
              overview.registrations
            )
              .then((extras) => {
                if (!transport.isCurrent() || requestVersion !== dashboardRequestVersion) {
                  return;
                }
                if (extras.examEvents?.length) {
                  seedExamEventsCache(key, extras.examEvents);
                }
                const merged: DashboardResponse = {
                  ...overview.dashboard,
                  performance: extras.performance.marksStatus === "unavailable" ? {
                    ...extras.performance, marksSemester: initialData.performance.marksSemester,
                    recentMarks: initialData.performance.recentMarks,
                  } : extras.performance,
                  detailedMarks: extras.performance.marksStatus === "unavailable" ? initialData.detailedMarks : extras.detailedMarks,
                };
                if (!extras.semestersAvailable) {
                  merged.performance = { ...merged.performance, semesters: initialData.performance.semesters,
                    cgpa: initialData.performance.cgpa, currentSgpa: initialData.performance.currentSgpa };
                }
                const updatedAt = new Date();
                writeCachedDashboard(key, merged, updatedAt);
                setState((prev) => ({
                  ...prev,
                  data: merged,
                  cachedAt: updatedAt,
                }));
                try {
                  window.dispatchEvent(
                    new CustomEvent("juet:dashboard-extras-done", {
                      detail: { enrollment: key, data: merged, fetchedAt: updatedAt },
                    })
                  );
                } catch {}
              })
              .catch(() => {
                if (!transport.isCurrent() || requestVersion !== dashboardRequestVersion) return;
                // Non-fatal: attendance is already rendered
                try {
                  window.dispatchEvent(
                    new CustomEvent("juet:dashboard-extras-done", { detail: { enrollment: key } })
                  );
                } catch {}
              })
              .finally(() => {
                if (!transport.isCurrent() || requestVersion !== dashboardRequestVersion) return;
                setState((prev) => ({ ...prev, isRefreshing: false }));
              });
          }

          return { data: initialData, cacheHeader: "miss", fetchedAt, ttl: 300 };
        })();
        inFlightDashboardPromise = currentPromise;

        try {
          responsePayload = await currentPromise;
        } finally {
          if (inFlightDashboardPromise === currentPromise) {
            inFlightDashboardPromise = null;
            inFlightEnrollment = null;
          }
        }
      }

      if (!transport.isCurrent() || requestVersion !== dashboardRequestVersion) return;
      const { data, cacheHeader, fetchedAt, ttl } = responsePayload;

      if (typeof window !== "undefined" && enrollment && data) {
        writeCachedDashboard(enrollment, data, fetchedAt);
        try {
          window.dispatchEvent(
            new CustomEvent("juet:dashboard-updated", { detail: { data, force: forceFresh } })
          );
        } catch {}
      }

      // Successful fetch — reset silent retry counter and keep-alive timer
      silentRetryCount.current = 0;
      markSessionFresh();

      setState((prev) => ({
        ...prev,
        data,
        cached: cacheHeader === "hit",
        ttl: ttl || 0,
        cachedAt: fetchedAt,
        isLoading: false,
        // Attendance overview is complete; keep Phase 2 extras quiet without keeping attendance cards spinning.
        isRefreshing: false,
        error: null,
      }));

      if (process.env.NODE_ENV === "development") {
        console.log(
          `[Dashboard] Fetched (${cacheHeader === "hit" ? "cached" : "fresh"})`
        );
      }
      return true;
    } catch (error: unknown) {
      if (!transport.isCurrent() || requestVersion !== dashboardRequestVersion) return;
      if (isAuthError(error)) {
        if (
          hasDataRef.current &&
          typeof navigator !== "undefined" &&
          navigator.onLine === false
        ) {
          setState((prev) => ({
            ...prev,
            error: null,
            isLoading: false,
            isRefreshing: false,
          }));
          return;
        }
        if (hasDataRef.current && silentRetryCount.current < MAX_SILENT_RETRIES) {
          silentRetryCount.current += 1;
          setState((prev) => ({ ...prev, isLoading: false, isRefreshing: false }));
          if (silentRetryTimerRef.current) clearTimeout(silentRetryTimerRef.current);
          silentRetryTimerRef.current = setTimeout(() => {
            silentRetryTimerRef.current = null;
            void fetchDashboard(true);
          }, SILENT_RETRY_DELAY_MS);
          return;
        }

        silentRetryCount.current = 0;
        setState((prev) => ({
          ...prev,
          error: {
            message: prev.data
              ? "We could not reconnect to the portal. Your last synced records are still shown."
              : "We could not reconnect to the portal. Please try again.",
            code: "SESSION_RENEWING",
          },
          isLoading: false,
          isRefreshing: false,
        }));
        return;
      }

      const errCode = (error as { code?: string; message?: string })?.code;
      const errMsg = (error as { message?: string })?.message || "";
      const isConnectivityError =
        (typeof navigator !== "undefined" && navigator.onLine === false) ||
        errCode === "NETWORK_ERROR" ||
        /failed to fetch|network/i.test(errMsg);

      if (hasDataRef.current && isConnectivityError) {
        setState((prev) => ({
          ...prev,
          error: null,
          isLoading: false,
          isRefreshing: false,
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        error: toUiError(error, "Failed to fetch dashboard"),
        isLoading: false,
        isRefreshing: false,
      }));
    }
  }, [enrollment]);

  /**
   * Manually invalidate cache & re-fetch fresh data directly from CampusLynx
   */
  const invalidateCache = useCallback(async (): Promise<boolean> => {
    if (!enrollment) return false;

    try {
      setState((prev) => ({ ...prev, isLoading: !prev.data, isRefreshing: true, error: null }));
      return (await fetchDashboard(false, true)) === true;
    } catch (error: unknown) {
      console.error("[Dashboard] Cache invalidation error:", error);
      setState((prev) => ({
        ...prev,
        isLoading: false,
        isRefreshing: false,
        error: toUiError(error, "Failed to sync portal data"),
      }));
      return false;
    }
  }, [enrollment, fetchDashboard]);

  /**
   * Fetch on mount and enrollment change.
   *
   * Serves in-memory/localStorage cached data immediately and refreshes once on
   * fresh app open / login; navigating between routes reuses `sharedData`.
   */
  useEffect(() => {
    // Wait for enrollment to be loaded from localStorage by the parent component.
    // Without this guard, the first render (enrollment = null) would trigger a
    // pointless fetchDashboard() that returns immediately.
    if (!enrollment) return;

    const key = enrollment.toUpperCase();

    // Both disk-restored and in-memory snapshots are available immediately.
    if (
      sharedData &&
      sharedData.enrollment === key &&
      Boolean(sharedData.data)
    ) {
      const fresh = sharedData;
      setState((prev) => ({
        ...prev,
        data: fresh.data,
        cached: true,
        cachedAt: fresh.fetchedAt,
        isLoading: false,
        error: null,
      }));
      const now = Date.now();
      if (now - fresh.fetchedAt.getTime() >= AUTO_REFRESH_THROTTLE_MS &&
          now - lastAutoRefreshAt >= AUTO_REFRESH_THROTTLE_MS &&
          navigator.onLine !== false) {
        lastAutoRefreshAt = now;
        void fetchDashboard(true);
      }
      return;
    }

    let cancelled = false;

    // Fresh app open / reload with localStorage cache: show cached data
    // immediately and refresh once in the background (when online).
    const cached = readCachedDashboard(enrollment);
    if (cached) {
      setState((prev) => ({
        ...prev,
        data: cached.data,
        cached: true,
        cachedAt: cached.fetchedAt,
        isLoading: false,
        error: null,
      }));

      // Still warm IndexedDB attendance details in the background for offline sub-pages.
      void hydrateFeatureCacheFromIdb(key);

      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        lastAutoRefreshAt = Date.now();
        fetchDashboard(true);
      }
      return;
    }

    const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
    if (isOnline) {
      // Start fresh network fetch immediately without waiting on IndexedDB open/scan.
      lastAutoRefreshAt = Date.now();
      void fetchDashboard(true);
    }

    // Concurrently perform an O(1) lookup for the dashboard snapshot in IndexedDB so
    // cached data renders immediately if it arrives before the network response, then warm remaining keys.
    void (async () => {
      const idbDash = await hydrateCacheKeyFromIdb<DashboardResponse>(
        sessionCacheKey("dashboard", key),
        key
      );
      if (cancelled) return;

      if (idbDash?.data) {
        if (loadSession()?.enrollment?.trim().toUpperCase() !== key) return;
        const fetchedAt = new Date(idbDash.ts);
        if (
          !sharedData ||
          sharedData.enrollment !== key ||
          idbDash.ts > sharedData.fetchedAt.getTime()
        ) {
          sharedData = { enrollment: key, data: idbDash.data, fetchedAt };
        }
        setState((prev) => {
          if (prev.data && !prev.cached) return prev;
          return {
            ...prev,
            data: prev.data ?? idbDash.data,
            cached: true,
            cachedAt: prev.cachedAt ?? fetchedAt,
            isLoading: false,
            error: null,
          };
        });
      } else if (!isOnline) {
        setState((prev) => ({
          ...prev,
          isLoading: false,
          isRefreshing: false,
        }));
      }

      void hydrateFeatureCacheFromIdb(key);
    })();

    return () => {
      cancelled = true;
    };
  }, [fetchDashboard, enrollment]);

  /**
   * Auto-refresh when the app/tab becomes visible again or connectivity returns
   */
  useEffect(() => {
    if (!enrollment) return;

    const handleVisible = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        (typeof navigator === "undefined" || navigator.onLine !== false)
      ) {
        const now = Date.now();
        if (now - lastAutoRefreshAt > AUTO_REFRESH_THROTTLE_MS) {
          lastAutoRefreshAt = now;
          fetchDashboard(true);
        }
      }
    };

    const handleOnline = () => {
      lastAutoRefreshAt = Date.now();
      fetchDashboard(true);
    };

    const handleExtrasDone = (e: Event) => {
      const detail = (e as CustomEvent<{ enrollment?: string; data?: DashboardResponse; fetchedAt?: Date }>).detail;
      if (detail?.enrollment && detail.enrollment !== enrollment.toUpperCase()) return;
      setState((prev) => ({
        ...prev,
        data: detail?.data ?? prev.data,
        cachedAt: detail?.fetchedAt ?? prev.cachedAt,
        isRefreshing: false,
      }));
    };

    document.addEventListener("visibilitychange", handleVisible);
    window.addEventListener("online", handleOnline);
    window.addEventListener("juet:dashboard-extras-done", handleExtrasDone);

    return () => {
      document.removeEventListener("visibilitychange", handleVisible);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("juet:dashboard-extras-done", handleExtrasDone);
      if (silentRetryTimerRef.current) {
        clearTimeout(silentRetryTimerRef.current);
        silentRetryTimerRef.current = null;
      }
    };
  }, [enrollment, fetchDashboard]);

  const syncCached =
    !state.data && enrollment
      ? readCachedDashboard(enrollment, { updateShared: false })
      : null;

  return {
    ...state,
    data: state.data ?? syncCached?.data ?? null,
    cached: state.data ? state.cached : Boolean(syncCached),
    cachedAt: state.cachedAt ?? syncCached?.fetchedAt ?? null,
    isLoading: state.data || syncCached ? false : state.isLoading,
    refresh: async () => { await fetchDashboard(); },
    invalidateCache,
  };
}

