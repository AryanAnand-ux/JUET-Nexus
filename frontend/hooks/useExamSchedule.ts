"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { portalTransportFor } from "@/lib/portalClient";
import {
  fetchExamSchedule,
  scheduleMatches,
  type ExamMetadataCache,
} from "@/lib/portalExam";
import { loadSession } from "@/lib/session";
import { isAuthError, toUiError } from "@/lib/errors";
import {
  getCached,
  hydrateCacheKeyFromIdb,
  sessionCacheKey,
  setCached,
} from "@/lib/featureCache";
import type { ExamEvent, ExamScheduleResponse, ExamSemester } from "@/types";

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
let examCacheGeneration = 0;

interface PersistedExamMetadata {
  semesters?: { list: ExamSemester[]; ts: number };
  eventsByReg?: Record<
    string,
    { semester: string; availableEvents: ExamEvent[]; ts: number }
  >;
}

function examMetaCacheKey(enrollment: string): string {
  return sessionCacheKey("exam_meta", enrollment);
}

function seedMetadataFromSchedule(
  enrollmentKey: string,
  schedule: ExamScheduleResponse | undefined,
  ts: number
): void {
  if (!schedule) return;
  if (
    Array.isArray(schedule.availableSemesters) &&
    schedule.availableSemesters.length > 0 &&
    !cachedSemestersByEnrollment.has(enrollmentKey)
  ) {
    cachedSemestersByEnrollment.set(enrollmentKey, {
      semesters: schedule.availableSemesters,
      ts,
    });
  }
  if (
    schedule.registrationid &&
    Array.isArray(schedule.availableEvents) &&
    schedule.availableEvents.length > 0
  ) {
    const metaKey = `${enrollmentKey}:${schedule.registrationid}`;
    if (!metadataByRegistration.has(metaKey)) {
      metadataByRegistration.set(metaKey, {
        registrationid: schedule.registrationid,
        semester: schedule.semester,
        availableEvents: schedule.availableEvents,
        ts,
      });
    }
  }
}

function loadPersistedExamMeta(enrollmentKey: string): void {
  const cached = getCached<PersistedExamMetadata>(examMetaCacheKey(enrollmentKey));
  if (!cached?.data) return;
  const meta = cached.data;
  if (meta.semesters?.list?.length && !cachedSemestersByEnrollment.has(enrollmentKey)) {
    cachedSemestersByEnrollment.set(enrollmentKey, {
      semesters: meta.semesters.list,
      ts: meta.semesters.ts,
    });
  }
  if (meta.eventsByReg) {
    for (const [regId, ev] of Object.entries(meta.eventsByReg)) {
      const metaKey = `${enrollmentKey}:${regId}`;
      if (!metadataByRegistration.has(metaKey) && ev.availableEvents?.length) {
        metadataByRegistration.set(metaKey, {
          registrationid: regId,
          semester: ev.semester,
          availableEvents: ev.availableEvents,
          ts: ev.ts,
        });
      }
    }
  }
}

function persistExamMeta(enrollmentKey: string): void {
  const semesters = cachedSemestersByEnrollment.get(enrollmentKey);
  const eventsByReg: NonNullable<PersistedExamMetadata["eventsByReg"]> = {};
  const prefix = `${enrollmentKey}:`;
  for (const [k, v] of metadataByRegistration.entries()) {
    if (k.startsWith(prefix) && v.availableEvents.length > 0) {
      eventsByReg[k.slice(prefix.length)] = {
        semester: v.semester,
        availableEvents: v.availableEvents,
        ts: v.ts ?? Date.now(),
      };
    }
  }
  setCached<PersistedExamMetadata>(examMetaCacheKey(enrollmentKey), {
    semesters: semesters ? { list: semesters.semesters, ts: semesters.ts } : undefined,
    eventsByReg,
  });
}

export function seedExamEventsCache(
  enrollment: string,
  entries: Array<{
    registrationid: string;
    semester: string;
    availableEvents: ExamEvent[];
  }>
): void {
  const enrollmentKey = enrollment.trim().toUpperCase();
  if (!enrollmentKey || !Array.isArray(entries) || entries.length === 0) return;

  const now = Date.now();
  let updated = false;
  for (const entry of entries) {
    if (!entry.registrationid || entry.availableEvents.length === 0) continue;
    const metaKey = `${enrollmentKey}:${entry.registrationid}`;
    const existing = metadataByRegistration.get(metaKey);
    if (!existing || !isFresh(existing.ts ?? 0)) {
      metadataByRegistration.set(metaKey, {
        registrationid: entry.registrationid,
        semester: entry.semester,
        availableEvents: entry.availableEvents,
        ts: now,
      });
      updated = true;
    }
  }
  if (updated) {
    persistExamMeta(enrollmentKey);
  }
}

export function clearExamCache(enrollment?: string | null): void {
  examCacheGeneration += 1;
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
  const [selection, setSelection] = useState<Selection>({ registrationId: null, eventId: null });
  const resolvedRef = useRef<Selection>({ registrationId: null, eventId: null });
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  const fetchSchedule = useCallback(
    async (force = false) => {
      if (!enabled) return;
      const reqId = ++requestIdRef.current;
      const reqGen = examCacheGeneration;

      const session = loadSession();
      if (!session?.token || !session?.instituteid) {
        if (reqId !== requestIdRef.current || !mountedRef.current) return;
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

      const enrollmentKey = session.enrollment.trim().toUpperCase();
      const transport = portalTransportFor(session.enrollment);
      const registrationId = selection.registrationId ?? undefined;
      const eventId = selection.eventId ?? undefined;
      const key = examCacheKey(session.enrollment, registrationId, eventId);
      const legacyKey = legacyExamCacheKey(session.enrollment, eventId);
      let entry = force
        ? null
        : getCached<ExamScheduleResponse>(key) ??
          getCached<ExamScheduleResponse>(legacyKey);

      if (!force && !entry) {
        const [curIdb, legIdb] = await Promise.all([
          hydrateCacheKeyFromIdb<ExamScheduleResponse>(key, enrollmentKey),
          hydrateCacheKeyFromIdb<ExamScheduleResponse>(legacyKey, enrollmentKey),
          hydrateCacheKeyFromIdb<PersistedExamMetadata>(
            examMetaCacheKey(enrollmentKey),
            enrollmentKey
          ),
        ]);
        entry = curIdb ?? legIdb;
      } else if (!force && !getCached<PersistedExamMetadata>(examMetaCacheKey(enrollmentKey))) {
        await hydrateCacheKeyFromIdb<PersistedExamMetadata>(
          examMetaCacheKey(enrollmentKey),
          enrollmentKey
        );
        if (!transport.isCurrent() || reqId !== requestIdRef.current || !mountedRef.current || reqGen !== examCacheGeneration) {
          return;
        }
      }

      if (!transport.isCurrent() || reqId !== requestIdRef.current || !mountedRef.current || reqGen !== examCacheGeneration) {
        return;
      }

      if (entry && !scheduleMatches(entry.data, registrationId, eventId)) entry = null;

      // Seed semester/event metadata from persisted exam metadata or cached entry
      loadPersistedExamMeta(enrollmentKey);
      if (entry?.data) {
        seedMetadataFromSchedule(enrollmentKey, entry.data, entry.ts);
      }

      if (!force && entry && Date.now() - entry.ts < EXAM_CACHE_TTL_MS) {
        resolvedRef.current = { registrationId: entry.data.registrationid ?? null, eventId: entry.data.exameventid ?? null };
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
        resolvedRef.current = { registrationId: entry.data.registrationid ?? null, eventId: entry.data.exameventid ?? null };
        setState({
          data: entry.data,
          isLoading: false,
          isRefreshing: false,
          cachedAt: entry.ts,
          error: null,
        });
        return;
      }

      const effectiveRegId = registrationId;
      const effectiveEventId = eventId;
      const flightKey = force
        ? `${examCacheKey(session.enrollment, effectiveRegId, effectiveEventId)}:force`
        : examCacheKey(session.enrollment, effectiveRegId, effectiveEventId);

      try {
        setState((prev) => ({
          ...prev,
          data: prev.data ?? entry?.data ?? null,
          cachedAt: prev.cachedAt ?? entry?.ts ?? null,
          isLoading: !prev.data && !entry?.data,
          isRefreshing: true,
          error: null,
        }));

        let promise = !force
          ? inFlightExamPromises.get(flightKey) ?? inFlightExamPromises.get(key)
          : undefined;
        if (!promise) {
          const metaKey = effectiveRegId ? `${enrollmentKey}:${effectiveRegId}` : null;
          const metadata = metaKey ? metadataByRegistration.get(metaKey) : undefined;
          const freshMetadata =
            metadata && isFresh(metadata.ts ?? 0) ? metadata : undefined;
          const semEntry = cachedSemestersByEnrollment.get(enrollmentKey);
          const freshSemesters =
            semEntry && isFresh(semEntry.ts) ? semEntry.semesters : undefined;

          let nextPromise!: Promise<ExamScheduleResponse>;
          nextPromise = fetchExamSchedule(
            transport,
            session,
            {
              registrationid: effectiveRegId,
              exameventid: effectiveEventId,
              cachedSemesters: freshSemesters,
              cachedMetadata: freshMetadata,
              force,
              onSemestersResolved: (semesters) => {
                if (reqId !== requestIdRef.current || reqGen !== examCacheGeneration || !transport.isCurrent()) return;
                cachedSemestersByEnrollment.set(enrollmentKey, {
                  semesters,
                  ts: Date.now(),
                });
                persistExamMeta(enrollmentKey);
              },
              onMetadataResolved: (meta) => {
                if (reqId !== requestIdRef.current || reqGen !== examCacheGeneration || !transport.isCurrent()) return;
                metadataByRegistration.set(`${enrollmentKey}:${meta.registrationid}`, {
                  ...meta,
                  ts: Date.now(),
                });
                persistExamMeta(enrollmentKey);
              },
            }
          )
            .then((responseData) => {
              if (reqId === requestIdRef.current && reqGen === examCacheGeneration && transport.isCurrent()) {
                if (scheduleMatches(responseData, registrationId, eventId)) setCached(key, responseData);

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
              }
              return responseData;
            })
            .finally(() => {
              if (inFlightExamPromises.get(flightKey) === nextPromise) {
                inFlightExamPromises.delete(flightKey);
              }
            });

          promise = nextPromise;
          inFlightExamPromises.set(flightKey, nextPromise);
        }

        const responseData = await promise;
        if (
          !transport.isCurrent() || reqId !== requestIdRef.current ||
          !mountedRef.current ||
          reqGen !== examCacheGeneration
        ) {
          return;
        }
        resolvedRef.current = {
          registrationId: responseData.registrationid ?? null,
          eventId: responseData.exameventid ?? null,
        };

        setState({
          data: responseData,
          isLoading: false,
          isRefreshing: false,
          cachedAt: Date.now(),
          error: null,
        });
      } catch (error: unknown) {
        if (
          !transport.isCurrent() || reqId !== requestIdRef.current ||
          !mountedRef.current ||
          reqGen !== examCacheGeneration
        ) {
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
            error: isOffline ? null : toUiError(error, "Could not refresh the saved exam schedule"),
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
    mountedRef.current = true;
    void fetchSchedule(false);
    return () => {
      mountedRef.current = false;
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

    ++requestIdRef.current;
    setState({ data: null, isLoading: true, isRefreshing: false, cachedAt: null, error: null });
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

  const syncInitial = !selection.registrationId && !state.data ? readInitialExamEntry() : null;

  return {
    ...state,
    data: state.data ?? syncInitial?.data ?? null,
    cachedAt: state.cachedAt ?? syncInitial?.ts ?? null,
    isLoading: state.data || syncInitial ? false : state.isLoading,
    selectedSemesterId:
      state.data?.registrationid ?? selection.registrationId ?? syncInitial?.data.registrationid ?? "",
    selectedEventId:
      state.data?.exameventid ?? selection.eventId ?? syncInitial?.data.exameventid ?? "",
    applySelection,
    selectSemester,
    selectEvent,
    refresh,
  };
}
