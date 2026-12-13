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
import { postEncrypted, getEncrypted, getBuffer } from "@/lib/portalClient";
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
import { PortalError, SessionExpiredError, isAuthError, toUiError } from "@/lib/errors";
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

interface DashboardFetchResult {
  marks: Promise<boolean>;
  data: DashboardResponse;
  cacheHeader: string;
  fetchedAt: Date;
  ttl: number;
}

let inFlightDashboardPromise: Promise<DashboardFetchResult> | null = null;
let inFlightEnrollment: string | null = null;
let dashboardGeneration = 0;
const inFlightExtras = new Map<string, Promise<boolean>>();

/** Clears the cross-page snapshot (used on manual cache invalidation and logout). */
export function clearSharedDashboard(enrollment?: string | null) {
  dashboardGeneration++;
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
  if (!key) return null;
  const shouldUpdateShared = options?.updateShared !== false;

  // Fast path: if sharedData already holds data for this enrollment, skip lookup.
  if (sharedData && sharedData.enrollment === key) {
    return { data: sharedData.data, fetchedAt: sharedData.fetchedAt };
  }

  const featureEntry = getCached<DashboardResponse>(
    sessionCacheKey("dashboard", key)
  );
  if (featureEntry?.data.student?.enrollment?.trim().toUpperCase() === key) {
    const fetchedAt = new Date(featureEntry.ts);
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

export function useDashboard(enrollment: string | null, waitForMarks = false): UseDashboardReturn {
  /** Tracks silent 401 retries so we don't immediately show the error banner. */
  const silentRetryCount = useRef(0);
  const silentRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Tracks data availability via ref so it can be read safely in callbacks
   * without stale closures or side-effects inside setState updaters.
   */
  const hasDataRef = useRef(false);

  const [state, setState] = useState<DashboardState>(() => {
    const cached = readCachedDashboard(enrollment, { updateShared: false });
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
      const cached = readCachedDashboard(enrollment, { updateShared: false });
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

  /**
   * Fetch dashboard data.
   *
   * @param isRetry  Suppresses duplicate auto-retry for 503 RELOGIN_FAILED.
   * @param isSilent When true, a 401 with cached data triggers a silent retry
   *                 instead of showing the error banner.
   */
  const fetchDashboard = useCallback(async (_isRetry = false, isSilent = false, forceFresh = false) => {
    // No-op when enrollment isn't loaded yet — the parent component sets it
    // asynchronously from localStorage, so null is the expected initial value.
    if (!enrollment) return false;
    const key = enrollment.trim().toUpperCase();
    const generation = dashboardGeneration;
    const cacheKey = `${generation}:${key}`;
    const active = () => loadSession()?.enrollment?.trim().toUpperCase() === key &&
      generation === dashboardGeneration;
    if (!active()) return false;
    const pendingMarks = inFlightExtras.get(cacheKey);
    if (waitForMarks && pendingMarks) return pendingMarks;

    try {
      // Show loading skeleton if no data yet; otherwise mark as background refreshing
      if (!isSilent) {
        setState((prev) => ({ ...prev, isLoading: !prev.data, isRefreshing: true, error: null }));
      } else {
        setState((prev) => ({ ...prev, isRefreshing: true }));
      }

      let responsePayload: DashboardFetchResult;

      // In-flight promise deduplication: avoid duplicate network requests if a fetch is already running
      // A manual refresh joins the same live request for this enrollment.
      if (inFlightDashboardPromise && inFlightEnrollment === cacheKey) {
        responsePayload = await inFlightDashboardPromise;
      } else {
        if (forceFresh) {
          clearPortalDashboardSessionState(key);
        }
        inFlightEnrollment = cacheKey;
        const currentPromise = (async () => {
          const session = loadSession();
          if (!session?.token || !session?.instituteid) {
            throw new SessionExpiredError();
          }
          const transport = { postEncrypted, getEncrypted, getBuffer };
          const args = {
            instituteid: session.instituteid,
            companyid: session.companyid,
            username: session.username || session.enrollment,
          };

          // Phase 1 (Fast Path): fetch profile + attendance overview immediately (~700ms)
          const overview = await fetchAttendanceOverview(transport, args);
          if (!active() || overview.profile.enrollment.trim().toUpperCase() !== key) throw new SessionExpiredError();
          const fetchedAt = new Date();

          // Preserve previously cached performance/marks while background extras load
          const existing = readCachedDashboard(key);
          const latest = overview.dashboard.marksRegistrations[0];
          const sameSemester = existing?.data.performance.marksRegistrationId === latest.registrationid;
          const initialData: DashboardResponse = {
            ...overview.dashboard,
            performance: sameSemester && existing ? existing.data.performance : overview.dashboard.performance,
            detailedMarks: sameSemester && existing?.data?.detailedMarks?.length
              ? existing.data.detailedMarks
              : overview.dashboard.detailedMarks,
          };

          // Phase 2 (Deferred): fetch marks & semester SGPA in background without blocking Attendance
          if (!inFlightExtras.has(cacheKey)) {
            try {
              window.dispatchEvent(
                new CustomEvent("juet:dashboard-extras-start", { detail: { enrollment: key } })
              );
            } catch {}
            const pending = fetchPerformanceExtras(
              transport,
              args,
              overview.profile,
              latest
            )
              .then((extras) => {
                if (!active()) return false;
                if (extras.examEvents?.length) {
                  seedExamEventsCache(key, extras.examEvents);
                }
                const merged: DashboardResponse = {
                  ...overview.dashboard,
                  performance: { ...extras.performance, marksFetchedAt: Date.now() },
                  detailedMarks: extras.detailedMarks,
                };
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
                return !extras.performance.marksPartial;
              })
              .catch((cause: unknown) => {
                if (!active()) return false;
                const status = cause instanceof PortalError ? cause.httpStatus : undefined;
                const error = cause instanceof PortalError && (isAuthError(cause) ||
                  cause.code === "NETWORK_ERROR" || cause.code === "REQUEST_TIMEOUT")
                  ? toUiError(cause, "Could not refresh marks.")
                  : { message: status
                    ? `The marks request failed (HTTP ${status}). Please try again.`
                    : "Could not retrieve marks for the available registrations. Please try again." };
                try {
                  window.dispatchEvent(
                    new CustomEvent("juet:dashboard-extras-done", { detail: { enrollment: key, error } })
                  );
                } catch {}
                return false;
              })
              .finally(() => { inFlightExtras.delete(cacheKey); });
            inFlightExtras.set(cacheKey, pending);
          }

          return { marks: inFlightExtras.get(cacheKey)!, data: initialData, cacheHeader: "miss", fetchedAt, ttl: 300 };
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

      if (!active()) return false;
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
        isRefreshing: waitForMarks,
        error: null,
      }));

      if (process.env.NODE_ENV === "development") {
        console.log(
          `[Dashboard] Fetched (${cacheHeader === "hit" ? "cached" : "fresh"})`
        );
      }
      return waitForMarks ? await responsePayload.marks : true;
    } catch (error: unknown) {
      if (!active()) return false;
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
            void fetchDashboard(false, true);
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
    return false;
  }, [enrollment, waitForMarks]);

  /**
   * Manually invalidate cache & re-fetch fresh data directly from CampusLynx
   */
  const invalidateCache = useCallback(async (): Promise<boolean> => {
    if (!enrollment) return false;

    try {
      setState((prev) => ({ ...prev, isLoading: !prev.data, isRefreshing: true, error: null }));
      return (await fetchDashboard(false, false, true)) === true;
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

    // If in-memory snapshot already exists, the user is navigating between pages
    // within the already-open app — serve it immediately without re-fetching.
    if (
      sharedData &&
      sharedData.enrollment === key &&
      (!waitForMarks || (sharedData.data.marksRegistrations?.length && sharedData.data.performance.marksFetchedAt) ||
        inFlightExtras.has(`${dashboardGeneration}:${key}`))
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
        fetchDashboard(false, true);
      }
      return;
    }

    const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
    if (isOnline) {
      // Start fresh network fetch immediately without waiting on IndexedDB open/scan.
      lastAutoRefreshAt = Date.now();
      void fetchDashboard(false, true);
    }

    // Concurrently perform an O(1) lookup for the dashboard snapshot in IndexedDB so
    // cached data renders immediately if it arrives before the network response, then warm remaining keys.
    void (async () => {
      const idbDash = await hydrateCacheKeyFromIdb<DashboardResponse>(
        sessionCacheKey("dashboard", key),
        key
      );
      if (cancelled) return;

      if (idbDash?.data.student?.enrollment?.trim().toUpperCase() === key) {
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
  }, [fetchDashboard, enrollment, waitForMarks]);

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
          fetchDashboard(false, true);
        }
      }
    };

    const handleOnline = () => {
      lastAutoRefreshAt = Date.now();
      fetchDashboard(false, true);
    };

    const handleExtrasDone = (e: Event) => {
      const detail = (e as CustomEvent<{ enrollment?: string; data?: DashboardResponse; fetchedAt?: Date; error?: DashboardState["error"] }>).detail;
      if (detail?.enrollment && detail.enrollment !== enrollment.toUpperCase()) return;
      setState((prev) => ({
        ...prev,
        error: waitForMarks ? detail?.error ?? null : prev.error,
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
  }, [enrollment, fetchDashboard, waitForMarks]);

  const refresh = useCallback(async () => { await fetchDashboard(); }, [fetchDashboard]);
  const ownedData = state.data?.student.enrollment?.trim().toUpperCase() === enrollment?.trim().toUpperCase() ? state.data : null;
  const syncCached =
    !ownedData && enrollment
      ? readCachedDashboard(enrollment, { updateShared: false })
      : null;

  return {
    ...state,
    data: ownedData ?? syncCached?.data ?? null,
    cached: ownedData ? state.cached : Boolean(syncCached),
    cachedAt: state.cachedAt ?? syncCached?.fetchedAt ?? null,
    isLoading: ownedData || syncCached ? false : state.isLoading,
    isRefreshing: state.isRefreshing || Boolean(waitForMarks && enrollment && inFlightExtras.has(`${dashboardGeneration}:${enrollment.trim().toUpperCase()}`)),
    refresh,
    invalidateCache,
  };
}

