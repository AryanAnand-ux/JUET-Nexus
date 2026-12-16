// Kept separate from React hooks to prevent circular dependencies
// and client/server module evaluation errors.

import { postPortal } from "@/lib/portalClient";
import { parseDetailLink, fetchAttendanceDetail } from "@/lib/portalAttendance";
import { idbDeleteForEnrollment, idbGet, idbSet } from "@/lib/offlineDb";
import { registerIdbHydrationHandler } from "@/lib/featureCache";
import { loadSession } from "@/lib/session";
import type {
  AttendanceDetailItem,
  AttendanceDetailsResponse,
  AttendanceRecord,
} from "@/types";

export interface CacheItem {
  data: AttendanceDetailsResponse;
  timestamp: number;
  checksum?: string;
}

export interface ComponentCacheItem {
  logs: AttendanceDetailItem[];
  timestamp: number;
  checksum?: string;
}

/**
 * Compute a lightweight checksum from a subject's summary percentages.
 * If the portal's summary percentages haven't changed, the underlying day-by-day
 * logs haven't changed either — allowing prefetch to skip redundant network calls.
 */
export function computeAttendanceChecksum(record: Pick<
  AttendanceRecord,
  "percentage" | "lecturePercent" | "tutorialPercent" | "practicalPercent"
>): string {
  return `${record.percentage}|${record.lecturePercent}|${record.tutorialPercent}|${record.practicalPercent}`;
}

export const detailsMemoryCache = new Map<string, CacheItem>();

export const componentMemoryCache = new Map<string, ComponentCacheItem>();

registerIdbHydrationHandler((record) => {
  if (!record.key.startsWith("att_detail:")) return;
  const cacheKey = record.key.slice("att_detail:".length);
  const payload = record.data as {
    data?: AttendanceDetailsResponse;
    timestamp?: number;
    checksum?: string;
  } | null;
  if (!payload?.data || typeof payload.timestamp !== "number") return;
  const current = detailsMemoryCache.get(cacheKey);
  if (!current || payload.timestamp > current.timestamp) {
    detailsMemoryCache.set(cacheKey, {
      data: payload.data,
      timestamp: payload.timestamp,
      checksum: payload.checksum,
    });
  }
});

export const inFlightDetailsRequests = new Map<string, Promise<AttendanceDetailsResponse>>();
const inFlightAbortState = new Map<
  Promise<AttendanceDetailsResponse>,
  { controller: AbortController; totalWaiters: number }
>();
let attendanceCacheGeneration = 0;

export const CLIENT_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (persist historical logs across sessions)
export const CLIENT_STALE_THRESHOLD_MS = 15 * 60 * 1000; // Fallback threshold (used only when portal-day check can't apply)

/**
 * Returns the Unix timestamp (ms) of the most recent 2:00 AM IST boundary.
 * JUET commits attendance data at 2:00 AM IST each day. Any cached entry
 * fetched *after* this boundary is fully fresh for the rest of the portal day.
 */
export function getPortalDayStart(): number {
  const now = new Date();
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);

  // Today's 2 AM IST as a UTC timestamp
  const boundary = new Date(
    Date.UTC(
      istNow.getUTCFullYear(),
      istNow.getUTCMonth(),
      istNow.getUTCDate()
    ) -
      IST_OFFSET_MS +
      2 * 60 * 60 * 1000
  );

  if (now.getTime() < boundary.getTime()) {
    boundary.setUTCDate(boundary.getUTCDate() - 1);
  }

  return boundary.getTime();
}

export function isCachedOnCurrentPortalDay(timestamp: number): boolean {
  return timestamp >= getPortalDayStart();
}

function resolveUserScope(enrollment?: string | null): string {
  return (
    enrollment ||
    loadSession()?.enrollment ||
    (typeof window !== "undefined" ? localStorage.getItem("enrollment") : null) ||
    "default"
  )
    .trim()
    .toUpperCase();
}

export function getMemoryCacheKey(
  subject: string,
  link: string,
  enrollment?: string | null
): string {
  return `${resolveUserScope(enrollment)}:${subject}:${link}`;
}

export function getAttendanceStorageKey(
  subject: string,
  link: string,
  enrollment?: string | null
): string {
  const user = resolveUserScope(enrollment);
  return `juet_att_detail_${user}_${encodeURIComponent(subject)}_${encodeURIComponent(link)}`;
}

export function getStoredAttendanceDetail(
  subject: string,
  link: string,
  enrollment?: string | null
): { data: AttendanceDetailsResponse; isStale: boolean; checksum?: string; timestamp: number } | null {
  const cacheKey = getMemoryCacheKey(subject, link, enrollment);
  const now = Date.now();

  const mem = detailsMemoryCache.get(cacheKey);
  if (mem) {
    return {
      data: mem.data,
      isStale:
        !isCachedOnCurrentPortalDay(mem.timestamp) &&
        now - mem.timestamp > CLIENT_STALE_THRESHOLD_MS,
      checksum: mem.checksum,
      timestamp: mem.timestamp,
    };
  }

  if (typeof window === "undefined") return null;
  try {
    const key = getAttendanceStorageKey(subject, link, enrollment);
    const item = localStorage.getItem(key);
    if (!item) return null;

    const parsed = JSON.parse(item) as {
      data: AttendanceDetailsResponse;
      timestamp: number;
      checksum?: string;
    };
    if (!parsed || !parsed.data || typeof parsed.timestamp !== "number") return null;

    detailsMemoryCache.set(cacheKey, {
      data: parsed.data,
      timestamp: parsed.timestamp,
      checksum: parsed.checksum,
    });
    return {
      data: parsed.data,
      isStale:
        !isCachedOnCurrentPortalDay(parsed.timestamp) &&
        now - parsed.timestamp > CLIENT_STALE_THRESHOLD_MS,
      checksum: parsed.checksum,
      timestamp: parsed.timestamp,
    };
  } catch {
    return null;
  }
}

export async function hydrateAttendanceDetailFromIdb(
  subject: string,
  link: string,
  enrollment?: string | null
): Promise<{ data: AttendanceDetailsResponse; isStale: boolean; checksum?: string; timestamp: number } | null> {
  const syncCached = getStoredAttendanceDetail(subject, link, enrollment);
  if (syncCached) return syncCached;

  const user = resolveUserScope(enrollment);
  const cacheKey = getMemoryCacheKey(subject, link, enrollment);
  const gen = attendanceCacheGeneration;
  const record = await idbGet<{
    data?: AttendanceDetailsResponse;
    timestamp?: number;
    checksum?: string;
  }>(`att_detail:${cacheKey}`);

  if (!record || gen !== attendanceCacheGeneration) return null;
  if (record.enrollment !== user) return null;

  const payload = record.data;
  if (!payload?.data || typeof payload.timestamp !== "number") return null;

  const now = Date.now();
  if (now - payload.timestamp > CLIENT_CACHE_TTL_MS) return null;

  const current = detailsMemoryCache.get(cacheKey);
  if (!current || payload.timestamp > current.timestamp) {
    detailsMemoryCache.set(cacheKey, {
      data: payload.data,
      timestamp: payload.timestamp,
      checksum: payload.checksum,
    });
  }

  return {
    data: payload.data,
    isStale:
      !isCachedOnCurrentPortalDay(payload.timestamp) &&
      now - payload.timestamp > CLIENT_STALE_THRESHOLD_MS,
    checksum: payload.checksum,
    timestamp: payload.timestamp,
  };
}

export function setStoredAttendanceDetail(
  subject: string,
  link: string,
  data: AttendanceDetailsResponse,
  enrollment?: string | null,
  checksum?: string
): void {
  const user = resolveUserScope(enrollment);
  const cacheKey = getMemoryCacheKey(subject, link, enrollment);
  const now = Date.now();
  detailsMemoryCache.set(cacheKey, { data, timestamp: now, checksum });

  if (typeof window === "undefined") return;
  try {
    const key = getAttendanceStorageKey(subject, link, enrollment);
    localStorage.setItem(key, JSON.stringify({ data, timestamp: now, checksum }));
  } catch {
  }
  void idbSet(
    `att_detail:${cacheKey}`,
    user,
    { data, timestamp: now, checksum },
    now
  );
}

export function clearAttendanceDetailCache(enrollment?: string | null): void {
  attendanceCacheGeneration += 1;
  const target = enrollment?.trim().toUpperCase();
  if (target) {
    const memPrefix = `${target}:`;
    for (const k of detailsMemoryCache.keys()) {
      if (k.startsWith(memPrefix)) {
        detailsMemoryCache.delete(k);
      }
    }
    for (const k of componentMemoryCache.keys()) {
      if (k.startsWith(memPrefix)) {
        componentMemoryCache.delete(k);
      }
    }
    for (const [k, promise] of inFlightDetailsRequests.entries()) {
      if (k.startsWith(memPrefix)) {
        inFlightAbortState.get(promise)?.controller.abort();
        inFlightAbortState.delete(promise);
        inFlightDetailsRequests.delete(k);
      }
    }
    void idbDeleteForEnrollment(target);
  } else {
    detailsMemoryCache.clear();
    componentMemoryCache.clear();
    for (const state of inFlightAbortState.values()) {
      state.controller.abort();
    }
    inFlightAbortState.clear();
    inFlightDetailsRequests.clear();
    void idbDeleteForEnrollment();
  }

  if (typeof window === "undefined") return;
  try {
    const prefix = target ? `juet_att_detail_${target}_` : "juet_att_detail_";
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
  }
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

export async function fetchAttendanceDetailDirect(
  subject: string,
  link: string,
  enrollment?: string | null,
  isRefresh = false,
  signal?: AbortSignal,
  checksum?: string,
  timeoutMs?: number,
  skipInFlightDedupe = false,
  abortUnderlyingOnCancel = true
): Promise<AttendanceDetailsResponse> {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }

  const cacheKey = getMemoryCacheKey(subject, link, enrollment);

  if (!isRefresh) {
    const cached = getStoredAttendanceDetail(subject, link, enrollment);
    if (cached && ((checksum && cached.checksum === checksum) || !cached.isStale)) {
      return cached.data;
    }
  }

  const awaitSharedPromise = (sharedPromise: Promise<AttendanceDetailsResponse>) => {
    const abortEntry = inFlightAbortState.get(sharedPromise);
    if (!abortEntry) {
      return raceWithAbort(sharedPromise, signal);
    }

    abortEntry.totalWaiters += 1;
    let released = false;
    const onCallerAbort = () => {
      if (released) return;
      released = true;
      abortEntry.totalWaiters -= 1;
      if (abortUnderlyingOnCancel && abortEntry.totalWaiters <= 0) {
        abortEntry.controller.abort();
      }
    };

    if (signal) {
      signal.addEventListener("abort", onCallerAbort, { once: true });
    }

    return raceWithAbort(sharedPromise, signal).finally(() => {
      if (signal) {
        signal.removeEventListener("abort", onCallerAbort);
      }
      if (!released) {
        released = true;
        abortEntry.totalWaiters -= 1;
      }
    });
  };

  const existingPromise = inFlightDetailsRequests.get(cacheKey);
  if (existingPromise && !skipInFlightDedupe) {
    return awaitSharedPromise(existingPromise);
  }

  if (existingPromise && skipInFlightDedupe) {
    inFlightAbortState.get(existingPromise)?.controller.abort();
  }

  const user = resolveUserScope(enrollment);
  const requestGen = attendanceCacheGeneration;
  const internalController = new AbortController();
  let fetchPromise!: Promise<AttendanceDetailsResponse>;
  fetchPromise = (async () => {
    try {
      const ref = parseDetailLink(link);
      if (!ref) {
        throw new Error("Invalid attendance detail link");
      }
      const responseData = await fetchAttendanceDetail(
        {
          postPortal: (path, payload, options) =>
            postPortal(path, payload, {
              timeout: timeoutMs ?? options?.timeout,
              signal: options?.signal ?? internalController.signal,
            }),
        },
        ref,
        {
          subject,
          subjectid: ref.subjectid,
          individualsubjectcode: ref.individualsubjectcode,
          components: ref.components,
          officialPercentage: ref.officialPercentage,
        },
        {
          signal: internalController.signal,
          bypassComponentCache: skipInFlightDedupe,
          componentCache: {
            get(compKey) {
              const entry = componentMemoryCache.get(`${user}:${compKey}`);
              if (!entry) return undefined;
              const fresh =
                isCachedOnCurrentPortalDay(entry.timestamp) ||
                Date.now() - entry.timestamp <= CLIENT_STALE_THRESHOLD_MS;
              if (!fresh) return undefined;
              if (checksum && entry.checksum && entry.checksum !== checksum) {
                return undefined;
              }
              return entry.logs;
            },
            set(compKey, logs) {
              if (requestGen !== attendanceCacheGeneration || internalController.signal.aborted) {
                return;
              }
              componentMemoryCache.set(`${user}:${compKey}`, {
                logs,
                timestamp: Date.now(),
                checksum,
              });
            },
          },
        }
      );
      if (requestGen === attendanceCacheGeneration && !internalController.signal.aborted) {
        setStoredAttendanceDetail(subject, link, responseData, enrollment, checksum);
      }
      return responseData;
    } finally {
      inFlightAbortState.delete(fetchPromise);
      if (inFlightDetailsRequests.get(cacheKey) === fetchPromise) {
        inFlightDetailsRequests.delete(cacheKey);
      }
    }
  })();

  inFlightAbortState.set(fetchPromise, {
    controller: internalController,
    totalWaiters: 0,
  });
  inFlightDetailsRequests.set(cacheKey, fetchPromise);
  return awaitSharedPromise(fetchPromise);
}
