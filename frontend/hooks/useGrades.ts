"use client";

import { useState, useEffect, useCallback } from "react";
import { postEncrypted } from "@/lib/portalClient";
import { fetchGradeCard } from "@/lib/portalGrades";
import { loadSession } from "@/lib/session";
import { isAuthError, toUiError } from "@/lib/errors";
import { getCached, setCached, sessionCacheKey } from "@/lib/featureCache";
import type { GradeCardResponse } from "@/types";

export interface GradesState {
  data: GradeCardResponse[] | null;
  isLoading: boolean;
  error: { message: string; code?: string } | null;
}

const GRADES_CACHE_TTL_MS = 10 * 60 * 1000;
const inFlightGradesByEnrollment = new Map<string, Promise<GradeCardResponse[]>>();

export function useGrades() {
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
          error: null,
        };
      }
    }
    return {
      data: null,
      isLoading: true,
      error: null,
    };
  });

  const fetchGrades = useCallback(async (force = false) => {
    const session = loadSession();
    if (!session?.token || !session?.instituteid) {
      setState((prev) => ({
        ...prev,
        error: {
          message: "Session expired. Please log in again.",
          code: "SESSION_EXPIRED",
        },
        isLoading: false,
      }));
      return;
    }

    const key = sessionCacheKey("grades", session.enrollment);
    const entry = getCached<GradeCardResponse[]>(key);
    if (!force && entry && Date.now() - entry.ts < GRADES_CACHE_TTL_MS) {
      setState({
        data: entry.data,
        isLoading: false,
        error: null,
      });
      return;
    }

    try {
      setState((prev) => ({
        ...prev,
        data: prev.data ?? entry?.data ?? null,
        isLoading: !prev.data && !entry?.data,
        error: null,
      }));

      const enrollmentKey = session.enrollment.trim().toUpperCase();
      let promise = inFlightGradesByEnrollment.get(enrollmentKey);
      if (!promise) {
        promise = fetchGradeCard(
          { postEncrypted: (path, payload) => postEncrypted(path, payload) },
          session
        ).finally(() => {
          inFlightGradesByEnrollment.delete(enrollmentKey);
        });
        inFlightGradesByEnrollment.set(enrollmentKey, promise);
      }
      const responseData = await promise;

      if (loadSession()?.enrollment?.trim().toUpperCase() !== enrollmentKey) {
        return;
      }

      setCached(key, responseData);

      setState({
        data: responseData,
        isLoading: false,
        error: null,
      });
    } catch (error: unknown) {
      if (isAuthError(error)) {
        setState((prev) => ({
          ...prev,
          error: {
            message: "Grade card temporarily unavailable from portal.",
            code: "SESSION_RENEWING",
          },
          isLoading: false,
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        error: toUiError(error, "Failed to fetch grade card"),
        isLoading: false,
      }));
    }
  }, []);

  useEffect(() => {
    fetchGrades();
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
