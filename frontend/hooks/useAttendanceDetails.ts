"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { PortalError, SessionExpiredError } from "@/lib/errors";
import type { AttendanceDetailsResponse } from "@/types";

export interface AttendanceDetailsState {
  data: AttendanceDetailsResponse | null;
  isLoading: boolean;
  isRetrying: boolean;
  cachedAt: number | null;
  error: { message: string; code?: string } | null;
}

import {
  getMemoryCacheKey,
  getStoredAttendanceDetail,
  fetchAttendanceDetailDirect,
  hydrateAttendanceDetailFromIdb,
  inFlightDetailsRequests,
} from "@/utils/attendanceCache";
import { loadSession } from "@/lib/session";

export function useAttendanceDetails(
  subject: string,
  link: string | null
) {
  const [state, setState] = useState<AttendanceDetailsState>(() => {
    if (!subject || !link) {
      return {
        data: null,
        isLoading: false,
        isRetrying: false,
        cachedAt: null,
        error: null,
      };
    }

    const cached = getStoredAttendanceDetail(subject, link);
    if (cached) {
      return {
        data: cached.data,
        isLoading: false,
        isRetrying: false,
        cachedAt: cached.timestamp,
        error: null,
      };
    }

    return {
      data: null,
      isLoading: true,
      isRetrying: false,
      cachedAt: null,
      error: null,
    };
  });

  const abortControllerRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  const fetchDetails = useCallback(
    async (isRetry = false) => {
      if (!subject || !link) {
        setState((prev) => ({
          ...prev,
          error: { message: "Missing subject details link" },
          isLoading: false,
          isRetrying: false,
        }));
        return;
      }

      if (inFlightRef.current && !isRetry) return;
      const reqId = ++requestIdRef.current;
      const enrollment =
        loadSession()?.enrollment ??
        (typeof window !== "undefined" ? localStorage.getItem("enrollment") : null);

      // Check client cache (including targeted O(1) IndexedDB lookup) if not retrying
      if (!isRetry) {
        let cached = getStoredAttendanceDetail(subject, link, enrollment);
        const cacheKey = getMemoryCacheKey(subject, link, enrollment);
        if (!cached && !inFlightDetailsRequests.has(cacheKey)) {
          cached = await hydrateAttendanceDetailFromIdb(subject, link, enrollment);
          if (!mountedRef.current || reqId !== requestIdRef.current) {
            return;
          }
        }
        if (cached) {
          // Immediately display cached data
          setState((prev) => ({
            ...prev,
            data: cached.data,
            cachedAt: cached.timestamp,
            isLoading: false,
            isRetrying: false,
            error: null,
          }));

          // If cache is fresh OR we are offline, serve cached data without failing
          if (
            !cached.isStale ||
            (typeof navigator !== "undefined" && navigator.onLine === false)
          ) {
            return;
          }
        }
      }

      // Avoid overlapping requests in the same component
      if (inFlightRef.current && !isRetry) {
        return;
      }

      // Cancel previous component controller
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      inFlightRef.current = true;

      // Only show full loading spinner if we have no existing cached data to display
      setState((prev) => ({
        ...prev,
        isLoading: !prev.data,
        isRetrying: isRetry,
        error: null,
      }));

      try {
        const responseData = await fetchAttendanceDetailDirect(
          subject,
          link,
          enrollment,
          isRetry,
          controller.signal,
          undefined,
          undefined,
          isRetry
        );

        if (!mountedRef.current || reqId !== requestIdRef.current || controller.signal.aborted || loadSession()?.enrollment !== enrollment) return;
        setState({
          data: responseData,
          cachedAt: Date.now(),
          isLoading: false,
          isRetrying: false,
          error: null,
        });
      } catch (error: unknown) {
        const e = error as { name?: string; code?: string; message?: string };
        if (!mountedRef.current || reqId !== requestIdRef.current || e?.name === "AbortError" || controller.signal.aborted) {
          return;
        }

        if (
          error instanceof SessionExpiredError ||
          (error instanceof PortalError && error.httpStatus === 401)
        ) {
          setState((prev) => ({
            ...prev,
            error: {
              message: "Your session has expired. Please log in again to view attendance logs.",
              code: "SESSION_EXPIRED",
            },
            isLoading: false,
            isRetrying: false,
          }));
          return;
        }

        const isTimeout =
          e?.code === "REQUEST_TIMEOUT" ||
          /timeout/i.test(e?.message || "");

        if (isTimeout) {
          setState((prev) => ({
            ...prev,
            error: {
              message:
                "The attendance service timed out. The university portal may be under heavy load. Tap retry to try again.",
              code: "ATTENDANCE_TIMEOUT",
            },
            isLoading: false,
            isRetrying: false,
          }));
          return;
        }

        const isOffline =
          typeof navigator !== "undefined" && navigator.onLine === false;
        const isNetworkError =
          e?.code === "NETWORK_ERROR" || /failed to fetch|network/i.test(e?.message || "");

        const userMessage = isNetworkError || isOffline
          ? "Unable to reach the server. Please check your internet connection."
          : e?.message ||
            "Unable to load attendance logs at this time. Please try again.";

        setState((prev) => ({
          ...prev,
          error:
            prev.data && (isOffline || isNetworkError)
              ? null
              : {
                  message: userMessage,
                  code: e?.code || "ATTENDANCE_FETCH_FAILED",
                },
          isLoading: false,
          isRetrying: false,
        }));
      } finally {
        if (abortControllerRef.current === controller) {
          inFlightRef.current = false;
        }
      }
    },
    [subject, link]
  );

  useEffect(() => {
    mountedRef.current = true;
    const handleOnline = () => {
      if (subject && link) {
        void fetchDetails(false);
      }
    };
    window.addEventListener("online", handleOnline);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("online", handleOnline);
      // Abort in-flight requests on unmount
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [fetchDetails, subject, link]);

  return {
    ...state,
    fetchDetails,
  };
}
