"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { getPortal, postPortal } from "@/lib/portalClient";
import { eligibleGradeCards, fetchGradeCard, mergeSemesterGpa } from "@/lib/portalGrades";
import { fetchSemesters, fetchStudentProfile } from "@/lib/portalDashboard";
import { getStudentSemesters } from "@/lib/studentSemesters";
import { loadSession } from "@/lib/session";
import { isAuthError, toUiError } from "@/lib/errors";
import {
  getCached,
  hydrateFeatureCacheFromIdb,
  sessionCacheKey,
  setCached,
} from "@/lib/featureCache";
import type { GradeCardResponse } from "@/types";

export interface GradesState {
  data: GradeCardResponse[] | null;
  isLoading: boolean;
  isRefreshing: boolean;
  cachedAt: number | null;
  error: { message: string; code?: string } | null;
}

const GRADES_CACHE_TTL_MS = 10 * 60 * 1000;
const inFlightGradesByEnrollment = new Map<string, Promise<GradeCardResponse[]>>();

export function clearGradesCache(enrollment?: string | null): void {
  if (enrollment) {
    inFlightGradesByEnrollment.delete(enrollment.trim().toUpperCase());
    return;
  }
  inFlightGradesByEnrollment.clear();
}

export function useGrades(enabled = true) {
  const isMountedRef = useRef(true);
  const [state, setState] = useState<GradesState>(() => {
    const session = loadSession();
    if (session?.enrollment) {
      const entry = getCached<GradeCardResponse[]>(
        sessionCacheKey("grades", session.enrollment, "v4")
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

    const key = sessionCacheKey("grades", session.enrollment, "v4");
    let entry = getCached<GradeCardResponse[]>(key);
    if (!entry) {
      await hydrateFeatureCacheFromIdb(session.enrollment);
      entry = getCached<GradeCardResponse[]>(key);
    }

    if (!force && entry && Date.now() - entry.ts < GRADES_CACHE_TTL_MS) {
      setState({
        data: entry.data,
        isLoading: false,
        isRefreshing: false,
        cachedAt: entry.ts,
        error: null,
      });
      return;
    }

    if (
      !force &&
      entry?.data &&
      typeof navigator !== "undefined" &&
      navigator.onLine === false
    ) {
      setState({
        data: entry.data,
        isLoading: false,
        isRefreshing: false,
        cachedAt: entry.ts,
        error: null,
      });
      return;
    }

    try {
      setState((prev) => ({
        ...prev,
        data: prev.data ?? entry?.data ?? null,
        cachedAt: prev.cachedAt ?? entry?.ts ?? null,
        isLoading: !prev.data && !entry?.data,
        isRefreshing: true,
        error: null,
      }));

      const enrollmentKey = session.enrollment.trim().toUpperCase();
      let promise = !force ? inFlightGradesByEnrollment.get(enrollmentKey) : undefined;
      if (!promise) {
        const transport = { getPortal, postPortal };
        const resultSemestersPromise = fetchStudentProfile(transport, session.instituteid)
          .then((studentProfile) =>
            fetchSemesters(transport, {
              instituteid: session.instituteid,
              studentid: studentProfile.studentid,
              name: studentProfile.name,
              enrollmentno: studentProfile.enrollment,
              stynumber: studentProfile.stynumber,
            })
          )
          .catch(() => null);

        const nextPromise = Promise.allSettled([
          fetchGradeCard(transport, session),
          getStudentSemesters(session, force),
          resultSemestersPromise,
        ]).then(([gradeResult, profileResult, semestersResult]) => {
          if (profileResult.status === "rejected") throw profileResult.reason;
          if (gradeResult.status === "rejected") throw gradeResult.reason;
          const { currentSemester, registrations } = profileResult.value;
          const cards = eligibleGradeCards(gradeResult.value, currentSemester, registrations);
          const semesters =
            semestersResult.status === "fulfilled" && semestersResult.value
              ? semestersResult.value.semesters
              : [];
          return mergeSemesterGpa(cards, semesters);
        }).finally(() => {
          if (inFlightGradesByEnrollment.get(enrollmentKey) === nextPromise) {
            inFlightGradesByEnrollment.delete(enrollmentKey);
          }
        });
        promise = nextPromise;
        inFlightGradesByEnrollment.set(enrollmentKey, nextPromise);
      }
      const responseData = await promise;

      if (!isMountedRef.current || loadSession()?.enrollment?.trim().toUpperCase() !== enrollmentKey) {
        return;
      }

      setCached(key, responseData);

      setState({
        data: responseData,
        isLoading: false,
        isRefreshing: false,
        cachedAt: Date.now(),
        error: null,
      });
    } catch (error: unknown) {
      if (!isMountedRef.current || loadSession()?.enrollment !== session.enrollment) return;
      const isOffline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      if ((!force || isOffline) && entry?.data) {
        setState({
          data: entry.data,
          isLoading: false,
          isRefreshing: false,
          cachedAt: entry.ts,
          error: null,
        });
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
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [fetchGrades]);

  const syncEntry = (() => {
    if (state.data || typeof window === "undefined") return null;
    const session = loadSession();
    if (!session?.enrollment) return null;
    return getCached<GradeCardResponse[]>(
      sessionCacheKey("grades", session.enrollment, "v3")
    );
  })();

  return {
    ...state,
    data: state.data ?? syncEntry?.data ?? null,
    isLoading: state.data || syncEntry ? false : state.isLoading,
    refresh: () => fetchGrades(true),
  };
}
