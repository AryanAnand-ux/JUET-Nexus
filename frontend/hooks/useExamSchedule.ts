"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { postEncrypted } from "@/lib/portalClient";
import {
  fetchExamSchedule,
  type ExamMetadataCache,
} from "@/lib/portalExam";
import { loadSession } from "@/lib/session";
import { isAuthError, toUiError } from "@/lib/errors";
import {
  getCached,
  hydrateFeatureCacheFromIdb,
  sessionCacheKey,
  setCached,
} from "@/lib/featureCache";
import type { ExamScheduleResponse, ExamSemester } from "@/types";

export interface ExamScheduleState {
  data: ExamScheduleResponse | null;
  isLoading: boolean;
  isRefreshing: boolean;
  cachedAt: number | null;
  error: { message: string; code?: string } | null;
}

export interface ExamSelectionInput {
  semesterId: string;
  /** Omitted when a new semester is applied; the ERP default event is used. */
  eventId?: string;
}

interface Selection {
  registrationId: string | null;
  eventId: string | null;
}

const EXAM_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (timetables rarely change)
const EXAM_METADATA_TTL_MS = 6 * 60 * 60 * 1000;

const cachedSemestersByEnrollment = new Map<
  string,
  { semesters: ExamSemester[]; ts: number }
>();
const metadataByRegistration = new Map<string, ExamMetadataCache>();
const inFlightExamPromises = new Map<string, Promise<ExamScheduleResponse>>();

export function clearExamCache(enrollment?: string | null): void {
  const target = enrollment?.trim().toUpperCase();
  if (target) {
    cachedSemestersByEnrollment.delete(target);
    const metaPrefix = `${target}:`;
    for (const k of metadataByRegistration.keys()) {
      if (k.startsWith(metaPrefix)) {
        metadataByRegistration.delete(k);
      }
    }
    const flightPrefix = `${target}.`;
    for (const k of inFlightExamPromises.keys()) {
      if (k.startsWith(flightPrefix)) {
        inFlightExamPromises.delete(k);
      }
    }
    return;
  }

  cachedSemestersByEnrollment.clear();
  metadataByRegistration.clear();
  inFlightExamPromises.clear();
}

function examCacheKey(
  enrollment: string,
  registrationId?: string | null,
  eventId?: string | null
): string {
  return sessionCacheKey(
    "exam",
    enrollment,
    registrationId || "default",
    eventId || "default"
  );
}

/** Pre-change key, kept only so existing cached schedules are not lost. */
function legacyExamCacheKey(enrollment: string, eventId?: string | null): string {
  return sessionCacheKey("exam", enrollment, eventId || "default");
}

function readInitialExamEntry(): { data: ExamScheduleResponse; ts: number } | null {
  const session = loadSession();
  if (!session?.enrollment) return null;
  const current = getCached<ExamScheduleResponse>(examCacheKey(session.enrollment));
  if (current) return { data: current.data, ts: current.ts };
  const legacy = getCached<ExamScheduleResponse>(
    legacyExamCacheKey(session.enrollment)
  );
  return legacy ? { data: legacy.data, ts: legacy.ts } : null;
}

function isFresh(timestamp: number, ttl = EXAM_METADATA_TTL_MS): boolean {
  return timestamp > 0 && Date.now() - timestamp < ttl;
}

export function useExamSchedule(enabled = true) {
  const [state, setState] = useState<ExamScheduleState>(() => {
    const initial = readInitialExamEntry();
    return initial
      ? { data: initial.data, isLoading: false, isRefreshing: false, cachedAt: initial.ts, error: null }
      : { data: null, isLoading: true, isRefreshing: false, cachedAt: null, error: null };
  });

  // Explicit selections made by the user. Null means "use the ERP default".
  const [selection, setSelection] = useState<Selection>(() => {
    const initial = readInitialExamEntry();
    return {
      registrationId: initial?.data.registrationid ?? null,
      eventId: initial?.data.exameventid ?? null,
    };
  });

  // Resolved values from the last successful ERP response. Used as fallbacks
  // so the first load does not need a second fetch just to learn the default.
  const resolvedRef = useRef<Selection>({
    registrationId: selection.registrationId,
    eventId: selection.eventId,
  });
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const fetchSchedule = useCallback(
    async (force = false) => {
      if (!enabled) return;
      const reqId = ++requestIdRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const session = loadSession();
      if (!session?.token || !session?.instituteid) {
        if (reqId !== requestIdRef.current || controller.signal.aborted) return;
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

      const registrationId =
        selection.registrationId ?? resolvedRef.current.registrationId ?? undefined;
      const eventId = selection.eventId ?? resolvedRef.current.eventId ?? undefined;

      const key = examCacheKey(session.enrollment, registrationId, eventId);
      const flightKey = force ? `${key}:force` : key;
      let entry = force
        ? null
        : getCached<ExamScheduleResponse>(key) ??
          getCached<ExamScheduleResponse>(
            legacyExamCacheKey(session.enrollment, eventId)
          );

      if (!force && !entry) {
        await hydrateFeatureCacheFromIdb(session.enrollment);
        entry =
          getCached<ExamScheduleResponse>(key) ??
          getCached<ExamScheduleResponse>(
            legacyExamCacheKey(session.enrollment, eventId)
          );
      }

      if (!force && entry && Date.now() - entry.ts < EXAM_CACHE_TTL_MS) {
        setState({
          data: entry.data,
          isLoading: false,
          isRefreshing: false,
          cachedAt: entry.ts,
          error: null,
        });
        return;
      }

      // When offline with cached data (even if stale), serve it without failing.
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

        let promise = !force ? inFlightExamPromises.get(flightKey) : undefined;
        if (!promise) {
          const enrollmentKey = session.enrollment.trim().toUpperCase();
          const metaKey = registrationId ? `${enrollmentKey}:${registrationId}` : null;
          const metadata = metaKey ? metadataByRegistration.get(metaKey) : undefined;
          const freshMetadata =
            metadata && isFresh(metadata.ts ?? 0) ? metadata : undefined;
          const semEntry = cachedSemestersByEnrollment.get(enrollmentKey);
          const freshSemesters =
            semEntry && isFresh(semEntry.ts) ? semEntry.semesters : undefined;

          let nextPromise!: Promise<ExamScheduleResponse>;
          const evictOnAbort = () => {
            if (inFlightExamPromises.get(flightKey) === nextPromise) {
              inFlightExamPromises.delete(flightKey);
            }
          };
          controller.signal.addEventListener("abort", evictOnAbort, { once: true });

          nextPromise = fetchExamSchedule(
            { postEncrypted: (path, payload) => postEncrypted(path, payload, { signal: controller.signal }) },
            session,
            {
              registrationid: registrationId,
              exameventid: eventId,
              cachedSemesters: freshSemesters,
              cachedMetadata: freshMetadata,
              force,
              onSemestersResolved: (semesters) => {
                cachedSemestersByEnrollment.set(enrollmentKey, {
                  semesters,
                  ts: Date.now(),
                });
              },
              onMetadataResolved: (meta) => {
                metadataByRegistration.set(`${enrollmentKey}:${meta.registrationid}`, {
                  ...meta,
                  ts: Date.now(),
                });
              },
            }
          ).finally(() => {
            controller.signal.removeEventListener("abort", evictOnAbort);
            if (inFlightExamPromises.get(flightKey) === nextPromise) {
              inFlightExamPromises.delete(flightKey);
            }
          });

          promise = nextPromise;
          inFlightExamPromises.set(flightKey, nextPromise);
        }

        const responseData = await promise;
        if (reqId !== requestIdRef.current || controller.signal.aborted) {
          return;
        }
        resolvedRef.current = {
          registrationId: responseData.registrationid ?? null,
          eventId: responseData.exameventid ?? null,
        };
        setCached(key, responseData);
        if (!selection.registrationId && !selection.eventId) {
          setCached(examCacheKey(session.enrollment), responseData);
        }
        if (responseData.registrationid && responseData.exameventid) {
          setCached(
            examCacheKey(
              session.enrollment,
              responseData.registrationid,
              responseData.exameventid
            ),
            responseData
          );
        }

        setState({
          data: responseData,
          isLoading: false,
          isRefreshing: false,
          cachedAt: Date.now(),
          error: null,
        });
      } catch (error: unknown) {
        if (reqId !== requestIdRef.current || controller.signal.aborted) {
          return;
        }
        const isOffline =
          typeof navigator !== "undefined" && navigator.onLine === false;
        // Keep displaying cached exam schedule silently on offline or background refresh failures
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
            error: {
              message: "Exam schedule temporarily unavailable from portal.",
              code: "SESSION_RENEWING",
            },
            isLoading: false,
            isRefreshing: false,
          }));
          return;
        }

        setState((prev) => ({
          ...prev,
          error: toUiError(error, "Failed to fetch exam schedule"),
          isLoading: false,
          isRefreshing: false,
        }));
      }
    },
    [selection, enabled]
  );

  useEffect(() => {
    void fetchSchedule(false);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [fetchSchedule]);

  useEffect(() => {
    const handleOnline = () => {
      void fetchSchedule(false);
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [fetchSchedule]);

  /**
   * Apply a semester/exam-type selection. Changing semester invalidates the
   * previous exam-type choice because exam event IDs are semester-scoped.
   */
  const applySelection = useCallback((next: ExamSelectionInput) => {
    const semesterChanged = next.semesterId !== resolvedRef.current.registrationId;
    const nextEventId = semesterChanged
      ? null
      : next.eventId || resolvedRef.current.eventId;

    if (!semesterChanged && nextEventId === resolvedRef.current.eventId) return;

    resolvedRef.current = {
      registrationId: next.semesterId,
      eventId: nextEventId,
    };
    setSelection({
      registrationId: next.semesterId,
      eventId: nextEventId,
    });
  }, []);

  const selectSemester = useCallback(
    (semesterId: string) => applySelection({ semesterId }),
    [applySelection]
  );

  const selectEvent = useCallback(
    (eventId: string) => {
      const semesterId = resolvedRef.current.registrationId;
      if (!semesterId) return;
      applySelection({ semesterId, eventId });
    },
    [applySelection]
  );

  const refresh = useCallback(() => fetchSchedule(true), [fetchSchedule]);

  const syncInitial = !state.data ? readInitialExamEntry() : null;

  return {
    ...state,
    data: state.data ?? syncInitial?.data ?? null,
    cachedAt: state.cachedAt ?? syncInitial?.ts ?? null,
    isLoading: state.data || syncInitial ? false : state.isLoading,
    selectedSemesterId:
      selection.registrationId ?? state.data?.registrationid ?? syncInitial?.data.registrationid ?? "",
    selectedEventId:
      selection.eventId ?? state.data?.exameventid ?? syncInitial?.data.exameventid ?? "",
    applySelection,
    selectSemester,
    selectEvent,
    refresh,
  };
}
