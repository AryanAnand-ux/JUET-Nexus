"use client";

import { useState, useEffect, useCallback } from "react";
import { postEncrypted } from "@/lib/portalClient";
import { fetchGradeCard } from "@/lib/portalGrades";
import { loadSession } from "@/lib/session";
import { isAuthenticationFailure, PortalError } from "@/lib/errors";
import { getCached, runInFlight, setCached, sessionCacheKey } from "@/lib/featureCache";
import type { GradeCardResponse } from "@/types";

export interface GradesState {
  data: GradeCardResponse[] | null;
  isLoading: boolean;
  isRefreshing: boolean;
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
          isRefreshing: false,
          error: null,
        };
      }
    }
    return {
      data: null,
      isLoading: true,
      isRefreshing: false,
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
          code: "NO_SESSION",
        },
        isLoading: false,
        isRefreshing: false,
      }));
      return;
    }

    const key = sessionCacheKey("grades", session.enrollment);
    const entry = getCached<GradeCardResponse[]>(key);
    if (!force && entry && Date.now() - entry.ts < GRADES_CACHE_TTL_MS) {
      setState({
        data: entry.data,
        isLoading: false,
        isRefreshing: false,
        error: null,
      });
      return;
    }

    try {
      setState((prev) => ({
        ...prev,
        data: prev.data ?? entry?.data ?? null,
        isLoading: !prev.data && !entry?.data,
        isRefreshing: Boolean(prev.data ?? entry?.data),
        error: null,
      }));

      const enrollmentKey = session.enrollment.trim().toUpperCase();
      const responseData = await runInFlight(inFlightGradesByEnrollment, enrollmentKey, () =>
        fetchGradeCard(
          { postEncrypted: (path, payload) => postEncrypted(path, payload) },
          session
        )
      );

      if (loadSession()?.enrollment?.trim().toUpperCase() !== enrollmentKey) {
        return;
      }

      setCached(key, responseData);

      setState({
        data: responseData,
        isLoading: false,
        isRefreshing: false,
        error: null,
      });
    } catch (error: unknown) {
      if (isAuthenticationFailure(error)) {
        setState((prev) => ({
          ...prev,
          error: {
            message: "Grade card temporarily unavailable from portal.",
            code: "SESSION_RENEWING",
          },
          isLoading: false,
          isRefreshing: false,
        }));
        return;
      }

      const errorMessage =
        error instanceof Error ? error.message : "Failed to fetch grade card";
      const errorCode = error instanceof PortalError ? error.code : undefined;

      setState((prev) => ({
        ...prev,
        error: { message: errorMessage, code: errorCode },
        isLoading: false,
        isRefreshing: false,
      }));
    }
  }, []);

  useEffect(() => {
    fetchGrades();
  }, [fetchGrades]);

  useEffect(() => {
    const handleOnline = () => void fetchGrades(true);
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [fetchGrades]);

  return {
    ...state,
    refresh: () => fetchGrades(true),
  };
}
