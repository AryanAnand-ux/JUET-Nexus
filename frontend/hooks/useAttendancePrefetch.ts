"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { AttendanceRecord } from "@/types";
import { PortalError, SessionExpiredError } from "@/lib/errors";
import { hydrateFeatureCacheFromIdb } from "@/lib/featureCache";
import {
  computeAttendanceChecksum,
  fetchAttendanceDetailDirect,
  getStoredAttendanceDetail,
} from "@/utils/attendanceCache";
import { readCachedDashboard } from "@/hooks/useDashboard";

export interface AttendancePrefetchStatus {
  isPrefetching: boolean;
  total: number;
  completed: number;
  failed: number;
}

const MAX_CONCURRENT_PREFETCH = 3; // Stay safely within browser socket pools when subjects have L/T/P components
const INITIAL_PREFETCH_DELAY_MS = 500; // Let Phase 2 marks/CGPA extras start uncontested
const PHASE2_WAIT_FALLBACK_MS = 1500; // Max extra wait if Phase 2 marks/events is still in flight
const PREFETCH_FAILURE_COOLDOWN_MS = 120_000; // Cooldown before auto-retrying a timed-out/failed subject
const MAX_PREFETCH_ATTEMPTS_PER_SESSION = 2;
const TASK_STAGGER_MS = 0;

// Module-level guard so navigating between routes does NOT re-trigger prefetch;
// only fresh app open, login, or an explicit dashboard refresh (`juet:dashboard-updated`)
// resets this.
let completedPrefetchEnrollment: string | null = null;
let completedPrefetchSignature: string | null = null;
const activeExtrasEnrollments = new Set<string>();
const failedPrefetchBySubject = new Map<string, { count: number; lastFailedAt: number }>();

if (typeof window !== "undefined") {
  window.addEventListener("juet:dashboard-extras-start", (event: Event) => {
    const enr = (event as CustomEvent<{ enrollment?: string } | undefined>).detail?.enrollment?.trim().toUpperCase();
    if (enr) activeExtrasEnrollments.add(enr);
  });
  window.addEventListener("juet:dashboard-extras-done", (event: Event) => {
    const enr = (event as CustomEvent<{ enrollment?: string } | undefined>).detail?.enrollment?.trim().toUpperCase();
    if (enr) activeExtrasEnrollments.delete(enr);
  });
}

export function clearPrefetchState(): void {
  completedPrefetchEnrollment = null;
  completedPrefetchSignature = null;
  activeExtrasEnrollments.clear();
  failedPrefetchBySubject.clear();
  publishPendingSubjects(new Set());
}

export function shouldPrefetchAttendanceRecord(record: AttendanceRecord): boolean {
  if (typeof record.detailLink !== "string" || record.detailLink.trim().length === 0) {
    return false;
  }
  return (
    record.percentage > 0 ||
    (record.lecturePercent ?? 0) > 0 ||
    (record.tutorialPercent ?? 0) > 0 ||
    (record.practicalPercent ?? 0) > 0
  );
}

function waitForPhase2IfActive(
  enrollmentKey: string,
  signal: AbortSignal
): Promise<void> {
  if (typeof window === "undefined" || !activeExtrasEnrollments.has(enrollmentKey)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    if (signal.aborted || !activeExtrasEnrollments.has(enrollmentKey)) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(fallbackTimer);
      window.removeEventListener("juet:dashboard-extras-done", onDone);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const onDone = (event: Event) => {
      const enr = (event as CustomEvent<{ enrollment?: string } | undefined>).detail?.enrollment?.trim().toUpperCase();
      if (!enr || enr === enrollmentKey) {
        finish();
      }
    };
    const fallbackTimer = setTimeout(finish, PHASE2_WAIT_FALLBACK_MS);
    window.addEventListener("juet:dashboard-extras-done", onDone);
    signal.addEventListener("abort", finish, { once: true });
  });
}

// Live set of subjects currently queued/fetching in background prefetch
let currentPendingSubjects = new Set<string>();
const pendingListeners = new Set<(subjects: Set<string>) => void>();

function publishPendingSubjects(next: Set<string>): void {
  currentPendingSubjects = next;
  pendingListeners.forEach((listener) => listener(next));
}

export function subscribePrefetchSubjects(
  listener: (subjects: Set<string>) => void
): () => void {
  pendingListeners.add(listener);
  listener(currentPendingSubjects);
  return () => {
    pendingListeners.delete(listener);
  };
}

function isSlowOrSaveDataConnection(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as any).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === "slow-2g" || conn.effectiveType === "2g";
}

/**
 * useAttendancePrefetch
 * Automatically preloads detailed day-by-day attendance logs for all current-semester
 * courses in the background with concurrency control, smart prioritization, and deduplication.
 */
export function useAttendancePrefetch(
  attendanceRecords: AttendanceRecord[] | undefined,
  enrollment: string | null,
  enabled = true
): AttendancePrefetchStatus {
  const [status, setStatus] = useState<AttendancePrefetchStatus>({
    isPrefetching: false,
    total: 0,
    completed: 0,
    failed: 0,
  });

  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeEnrollmentRef = useRef<string | null>(null);
  const isRunningRef = useRef<boolean>(false);
  const latestEligibleRef = useRef<AttendanceRecord[]>([]);

  const normalizedEnrollment = enrollment ? enrollment.trim().toUpperCase() : null;

  // Resolve eligible records from prop or local dashboard cache, keyed by a
  // deterministic content signature so background refreshes with identical
  // percentages do not abort and restart an active prefetch run.
  const { eligibleRecords, recordsSignature } = useMemo(() => {
    if (!normalizedEnrollment) {
      return { eligibleRecords: [] as AttendanceRecord[], recordsSignature: "" };
    }
    let records = attendanceRecords;
    if (!records || records.length === 0) {
      const cached = readCachedDashboard(normalizedEnrollment, { updateShared: false });
      if (Array.isArray(cached?.data?.attendance) && cached.data.attendance.length > 0) {
        records = cached.data.attendance;
      }
    }
    if (!records || records.length === 0) {
      return { eligibleRecords: [] as AttendanceRecord[], recordsSignature: "" };
    }
    const eligible = records.filter(shouldPrefetchAttendanceRecord);
    const sig = eligible
      .map((r) => `${r.subject}|${r.detailLink}|${computeAttendanceChecksum(r)}`)
      .join("||");
    return { eligibleRecords: eligible, recordsSignature: sig };
  }, [attendanceRecords, normalizedEnrollment]);

  latestEligibleRef.current = eligibleRecords;

  // Only force re-scan when the user triggers an explicit refresh; content
  // changes already update `recordsSignature` automatically.
  useEffect(() => {
    if (!enabled) return;

    const handleDashboardUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ force?: boolean } | undefined>).detail;
      if (detail?.force) {
        completedPrefetchEnrollment = null;
        completedPrefetchSignature = null;
        failedPrefetchBySubject.clear();
        setRefreshTrigger((prev) => prev + 1);
      }
    };

    window.addEventListener("juet:dashboard-updated", handleDashboardUpdated);

    return () => {
      window.removeEventListener("juet:dashboard-updated", handleDashboardUpdated);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !normalizedEnrollment || !recordsSignature || isSlowOrSaveDataConnection()) return;

    const currentEligible = latestEligibleRef.current;
    if (currentEligible.length === 0) return;

    if (
      completedPrefetchEnrollment === normalizedEnrollment &&
      completedPrefetchSignature === recordsSignature &&
      refreshTrigger === 0
    ) {
      return;
    }

    // Abort prior run if enrollment changed
    if (abortControllerRef.current && activeEnrollmentRef.current !== normalizedEnrollment) {
      abortControllerRef.current.abort();
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    activeEnrollmentRef.current = normalizedEnrollment;
    isRunningRef.current = true;

    const timer = setTimeout(async () => {
      if (controller.signal.aborted) return;

      await waitForPhase2IfActive(normalizedEnrollment, controller.signal);
      if (controller.signal.aborted) return;

      // Hydrate IndexedDB attendance details before classifying cache hits vs misses
      await hydrateFeatureCacheFromIdb(normalizedEnrollment);
      if (controller.signal.aborted) return;

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        isRunningRef.current = false;
        return;
      }
      // Classify records by cache status (respecting per-session failure cooldowns)
      const missingCache: AttendanceRecord[] = [];
      const staleCache: AttendanceRecord[] = [];
      const now = Date.now();
      let skippedByCooldown = false;

      currentEligible.forEach((record) => {
        const failKey = `${normalizedEnrollment}:${record.detailLink}`;
        const failEntry = failedPrefetchBySubject.get(failKey);
        if (
          failEntry &&
          (failEntry.count >= MAX_PREFETCH_ATTEMPTS_PER_SESSION ||
            now - failEntry.lastFailedAt < PREFETCH_FAILURE_COOLDOWN_MS)
        ) {
          skippedByCooldown = true;
          return;
        }
        const cached = getStoredAttendanceDetail(
          record.subject,
          record.detailLink!,
          normalizedEnrollment
        );
        const currentChecksum = computeAttendanceChecksum(record);
        if (!cached) {
          missingCache.push(record);
        } else if (cached.checksum !== currentChecksum) {
          // Re-fetch whenever summary percentages changed (or legacy entry lacks checksum)
          staleCache.push(record);
        }
      });

      // Priority queue: courses with NO cache first, then courses with stale cache
      const queue = [...missingCache, ...staleCache];

      if (queue.length === 0) {
        if (!skippedByCooldown) {
          completedPrefetchEnrollment = normalizedEnrollment;
          completedPrefetchSignature = recordsSignature;
        }
        publishPendingSubjects(new Set());
        setStatus({
          isPrefetching: false,
          total: currentEligible.length,
          completed: currentEligible.length,
          failed: 0,
        });
        isRunningRef.current = false;
        return;
      }

      const pendingSet = new Set(queue.map((r) => r.subject));
      publishPendingSubjects(pendingSet);

      setStatus({
        isPrefetching: true,
        total: queue.length,
        completed: 0,
        failed: 0,
      });

      let queueIndex = 0;
      let completedCount = 0;
      let failedCount = 0;
      let sessionExpired = false;

      // Worker consuming tasks from queue
      const worker = async () => {
        while (queueIndex < queue.length && !controller.signal.aborted && !sessionExpired) {
          const currentIndex = queueIndex++;
          const item = queue[currentIndex];
          if (!item || !item.detailLink) continue;

          const failKey = `${normalizedEnrollment}:${item.detailLink}`;
          try {
            // Pass abortUnderlyingOnCancel = false so navigating to a subject
            // detail page lets the in-flight request complete & deduplicate
            await fetchAttendanceDetailDirect(
              item.subject,
              item.detailLink,
              normalizedEnrollment,
              true,
              controller.signal,
              computeAttendanceChecksum(item),
              undefined,
              false,
              false
            );
            failedPrefetchBySubject.delete(failKey);
            completedCount++;
          } catch (err: unknown) {
            if (!(err instanceof Error && err.name === "AbortError")) {
              const prev = failedPrefetchBySubject.get(failKey);
              failedPrefetchBySubject.set(failKey, {
                count: (prev?.count ?? 0) + 1,
                lastFailedAt: Date.now(),
              });
            }
            failedCount++;
            if (
              err instanceof SessionExpiredError ||
              (err instanceof PortalError && err.httpStatus === 401)
            ) {
              sessionExpired = true;
            }
          } finally {
            pendingSet.delete(item.subject);
            publishPendingSubjects(new Set(pendingSet));
            if (!controller.signal.aborted) {
              setStatus((prev) => ({
                ...prev,
                completed: completedCount,
                failed: failedCount,
              }));
            }
          }

          // Small stagger between tasks to keep network connection healthy
          if (TASK_STAGGER_MS > 0 && !controller.signal.aborted) {
            await new Promise((r) => setTimeout(r, TASK_STAGGER_MS));
          }
        }
      };

      const workerCount = Math.min(MAX_CONCURRENT_PREFETCH, queue.length);
      const workers = Array.from({ length: workerCount }, () => worker());

      await Promise.allSettled(workers);

      if (!controller.signal.aborted) {
        if (!skippedByCooldown && failedCount === 0) {
          completedPrefetchEnrollment = normalizedEnrollment;
          completedPrefetchSignature = recordsSignature;
        }
        publishPendingSubjects(new Set());
        setStatus((prev) => ({
          ...prev,
          isPrefetching: false,
        }));
        isRunningRef.current = false;
      }
    }, INITIAL_PREFETCH_DELAY_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
      publishPendingSubjects(new Set());
      setStatus((prev) => ({
        ...prev,
        isPrefetching: false,
      }));
      isRunningRef.current = false;
    };
  }, [recordsSignature, normalizedEnrollment, refreshTrigger, enabled]);

  return status;
}
