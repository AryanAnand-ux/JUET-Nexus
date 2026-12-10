"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { portalTransportFor } from "@/lib/portalClient";
import { loadGradebook } from "@/lib/gradebook";
import { fetchGradeCard } from "@/lib/portalGrades";
import { loadSession } from "@/lib/session";
import { isAuthError, toUiError } from "@/lib/errors";
import {
  getCached,
  sessionCacheKey,
} from "@/lib/featureCache";
import type { GradeCardResponse } from "@/types";

export interface GradesState {
  data: GradeCardResponse[] | null;
  isLoading: boolean;
  isRefreshing: boolean;
  cachedAt: number | null;
  offlineCopy?: boolean;
  error: { message: string; code?: string } | null;
}

export function useGrades(enabled = true) {
  const isMountedRef = useRef(true);
  const [state, setState] = useState<GradesState>(() => {
    const session = loadSession();
    if (session?.enrollment) {
      const entry = getCached<GradeCardResponse[]>(
        sessionCacheKey("grades", session.enrollment)
      );
      if (entry) {
        return {
          data: entry.data,
          isLoading: false,
          isRefreshing: false,
          cachedAt: entry.ts,
          error: null,
        };
      }
    }
    return {
      data: null,
      isLoading: true,
      isRefreshing: false,
      cachedAt: null,
      error: null,
    };
  });

  const fetchGrades = useCallback(async (force = false) => {
    if (!enabled) return;
    const session = loadSession();
    if (!session?.token || !session?.instituteid) {
      if (!isMountedRef.current) return;
      setState((prev) => ({
        ...prev,
        error: {
          message: "Session expired. Please log in again.",
          code: "SESSION_EXPIRED",
        },
        isLoading: false,
        isRefreshing: false,
      }));
      return;
    }

    const transport = portalTransportFor(session.enrollment);
    const isCurrent = () => isMountedRef.current && transport.isCurrent();
    let hasSnapshot = false;
    try {
      setState(prev => ({ ...prev, isRefreshing: true, error: null }));
      const snapshot = await loadGradebook(
        session.enrollment, force, isCurrent,
        signal => fetchGradeCard({
          postEncrypted: (path, payload) => transport.postEncrypted(path, payload, { signal }),
        }, session),
        (data, ts) => {
          hasSnapshot = true;
          setState(prev => ({ ...prev, data, cachedAt: ts, isLoading: false }));
        }
      );
      if (!isCurrent()) return;
      setState({
        data: snapshot.data, cachedAt: snapshot.ts, isLoading: false,
        isRefreshing: false, error: null, offlineCopy: snapshot.offline,
      });
    } catch (error: unknown) {
      if (!isCurrent()) return;
      const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      if (isOffline && !force && hasSnapshot) {
        setState(prev => ({ ...prev, isLoading: false, isRefreshing: false, offlineCopy: isOffline }));
        return;
      }

      if (isAuthError(error)) {
        setState((prev) => ({
          ...prev,
          error: prev.data && isOffline
            ? null
            : {
                message: "Grade card temporarily unavailable from portal.",
                code: "SESSION_RENEWING",
              },
          isLoading: false,
          isRefreshing: false,
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        error: prev.data && isOffline
          ? null
          : toUiError(error, "Failed to fetch grade card"),
        isLoading: false,
        isRefreshing: false,
      }));
    }
  }, [enabled]);

  useEffect(() => {
    isMountedRef.current = true;
    fetchGrades();
    return () => {
      isMountedRef.current = false;
    };
  }, [fetchGrades]);

  useEffect(() => {
    const handleOnline = () => {
      void fetchGrades(false);
    };
    const handleOffline = () => {
      setState(prev => ({ ...prev, offlineCopy: Boolean(prev.data) }));
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [fetchGrades]);

  const syncEntry = (() => {
    if (state.data || typeof window === "undefined") return null;
    const session = loadSession();
    if (!session?.enrollment) return null;
    return getCached<GradeCardResponse[]>(
      sessionCacheKey("grades", session.enrollment)
    );
  })();

  return {
    ...state,
    data: state.data ?? syncEntry?.data ?? null,
    isLoading: state.data || syncEntry ? false : state.isLoading,
    refresh: () => fetchGrades(true),
  };
}
