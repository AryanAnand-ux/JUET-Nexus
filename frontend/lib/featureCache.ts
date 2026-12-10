/**
 * featureCache.ts
 *
 * Three-layer SWR cache for portal data:
 *   Layer 1: in-memory Map (synchronous, zero-latency)
 *   Layer 2: localStorage (synchronous across reloads when within quota)
 *   Layer 3: IndexedDB (durable, high-capacity per-student offline store)
 *
 * Includes cross-tab `storage` listener and `AbortController`
 * tracking so logout immediately aborts in-flight requests and invalidates
 * all open tabs.
 */

import {
  idbDeleteForEnrollment,
  idbGet,
  idbGetAllForEnrollment,
  idbSet,
  type OfflineCacheRecord,
} from "./offlineDb.ts";

const STORAGE_PREFIX = "juet.cache.v1.";
/** Default stale time before a cached entry triggers a background revalidation. */
export const DEFAULT_STALE_MS = 5 * 60 * 1000; // 5 minutes

interface CacheEntry<T> {
  data: T;
  ts: number; // Date.now() when stored
}

// Layer 1: in-memory (fastest path)
const memCache = new Map<string, CacheEntry<unknown>>();

// Deduplication of in-flight network requests with AbortController tracking
const inFlight = new Map<
  string,
  { promise: Promise<unknown>; controller: AbortController }
>();

// Generation counter — incremented on logout to bust all keys
let cacheGeneration = 0;
let hydrationGeneration = 0;
let storageListenerBound = false;
const hydratingByEnrollment = new Map<string, Promise<boolean>>();
const hydratedEnrollments = new Set<string>();
const pendingAttRecordsByEnrollment = new Map<string, OfflineCacheRecord[]>();
const idbRecordHandlers = new Set<(record: OfflineCacheRecord) => void>();

export function registerIdbHydrationHandler(
  handler: (record: OfflineCacheRecord) => void
): () => void {
  idbRecordHandlers.add(handler);
  for (const records of pendingAttRecordsByEnrollment.values()) {
    for (const record of records) {
      handler(record);
    }
  }
  return () => {
    idbRecordHandlers.delete(handler);
  };
}

function extractEnrollmentFromKey(key: string): string | null {
  const dot = key.indexOf(".");
  if (dot <= 0) return null;
  const candidate = key.slice(0, dot).trim().toUpperCase();
  return candidate || null;
}

/**
 * Strip trailing `.g<number>` generation suffix so IndexedDB records survive
 * across app restarts regardless of in-memory generation counter.
 */
function canonicalIdbKey(key: string): string {
  return key.replace(/\.g\d+$/, "");
}

function currentGenKey(canonicalKey: string): string {
  return `${canonicalKey}.g${cacheGeneration}`;
}

function ensureStorageListener(): void {
  if (
    storageListenerBound ||
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function"
  ) {
    return;
  }
  storageListenerBound = true;
  window.addEventListener("storage", (e: StorageEvent) => {
    if (!e.key) {
      memCache.clear();
    } else if (e.key === "juet.session" && !e.newValue) {
      let oldEnrollment: string | null = null;
      if (e.oldValue) {
        try {
          const parsed = JSON.parse(e.oldValue) as { enrollment?: string };
          if (typeof parsed?.enrollment === "string" && parsed.enrollment.trim()) {
            oldEnrollment = parsed.enrollment.trim().toUpperCase();
          }
        } catch {
          /* ignore malformed old session */
        }
      }
      if (oldEnrollment) {
        invalidateCacheGeneration(oldEnrollment);
      } else {
        memCache.clear();
        hydratedEnrollments.clear();
      }
    } else if (e.key.startsWith(STORAGE_PREFIX)) {
      memCache.delete(e.key.slice(STORAGE_PREFIX.length));
    }
  });
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function lsKey(key: string): string {
  return `${STORAGE_PREFIX}${key}`;
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Synchronous read: memory → localStorage. Returns null on miss. */
export function getCached<T>(key: string): CacheEntry<T> | null {
  ensureStorageListener();
  const mem = memCache.get(key);
  if (mem) return mem as CacheEntry<T>;
  try {
    const raw = safeStorage()?.getItem(lsKey(key));
    if (!raw) return null;
    const entry = JSON.parse(raw) as CacheEntry<T>;
    if (typeof entry?.ts !== "number") return null;
    memCache.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}

/** Write to all layers (memory, localStorage, and IndexedDB). */
export function setCached<T>(key: string, data: T): void {
  ensureStorageListener();
  const ts = Date.now();
  const entry: CacheEntry<T> = { data, ts };
  memCache.set(key, entry);
  try {
    safeStorage()?.setItem(lsKey(key), JSON.stringify(entry));
  } catch {
    // localStorage full — IndexedDB + memory remain available
  }
  const enrollment = extractEnrollmentFromKey(key);
  if (enrollment) {
    void idbSet(canonicalIdbKey(key), enrollment, data, ts);
  }
}

/**
 * Hydrate `memCache` (and registered listeners such as attendance details)
 * from IndexedDB for `enrollment` before attempting network requests.
 */
export async function hydrateFeatureCacheFromIdb(enrollment: string): Promise<boolean> {
  const key = enrollment.trim().toUpperCase();
  if (!key) return false;
  if (hydratedEnrollments.has(key)) return true;

  const existing = hydratingByEnrollment.get(key);
  if (existing) return existing;

  const gen = hydrationGeneration;
  const promise = idbGetAllForEnrollment(key)
    .then((records) => {
      if (gen !== hydrationGeneration) return false;
      let restored = false;
      const attRecords: OfflineCacheRecord[] = [];
      for (const record of records) {
        if (record.key.startsWith("att_detail:")) {
          attRecords.push(record);
          for (const handler of idbRecordHandlers) {
            handler(record);
          }
          restored = true;
          continue;
        }
        const memKey = currentGenKey(record.key);
        const current = memCache.get(memKey);
        if (!current || record.ts > current.ts) {
          memCache.set(memKey, { data: record.data, ts: record.ts });
          restored = true;
        }
      }
      if (attRecords.length > 0) {
        pendingAttRecordsByEnrollment.set(key, attRecords);
      }
      hydratedEnrollments.add(key);
      return restored;
    })
    .catch(() => false)
    .finally(() => {
      if (hydratingByEnrollment.get(key) === promise) {
        hydratingByEnrollment.delete(key);
      }
    });

  hydratingByEnrollment.set(key, promise);
  return promise;
}

/**
 * Targeted O(1) IndexedDB read for a single cache key when `localStorage` misses.
 * Avoids scanning every stored record (e.g. all attendance logs) on sub-page/dashboard loads.
 */
export async function hydrateCacheKeyFromIdb<T>(
  key: string,
  expectedEnrollment?: string
): Promise<CacheEntry<T> | null> {
  const expected = expectedEnrollment?.trim().toUpperCase();
  if (expected && extractEnrollmentFromKey(key) !== expected) return null;
  const existing = getCached<T>(key);
  if (existing) return existing;

  const gen = hydrationGeneration;
  const record = await idbGet<T>(canonicalIdbKey(key));
  if (!record || gen !== hydrationGeneration) return null;
  if (expected && record.enrollment !== expected) return null;

  const entry: CacheEntry<T> = { data: record.data, ts: record.ts };
  const current = getCached<T>(key);
  if (!current || entry.ts > current.ts) {
    memCache.set(key, entry);
    return entry;
  }
  return current;
}

/**
 * Request a feature value, deduplicating concurrent callers.
 * If a fetch for `key` is already in-flight, all callers share its result.
 */
export async function requestFeature<T>(
  key: string,
  run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) return existing.promise as Promise<T>;

  const gen = cacheGeneration;
  const controller = new AbortController();
  const entry = {
    controller,
    promise: run(controller.signal)
      .then((data) => {
        if (gen === cacheGeneration && !controller.signal.aborted) {
          setCached(key, data);
        }
        return data;
      })
      .finally(() => {
        if (inFlight.get(key) === entry) {
          inFlight.delete(key);
        }
      }),
  };

  inFlight.set(key, entry);
  return entry.promise;
}

/**
 * Build a namespaced cache key scoped to the user's enrollment and feature name.
 * Extra parts (e.g. semester, subject ID) are appended.
 */
export function sessionCacheKey(
  feature: string,
  enrollment: string,
  ...parts: string[]
): string {
  const extra = parts.length ? `.${parts.join(".")}` : "";
  return `${enrollment.toUpperCase()}.${feature}${extra}.g${cacheGeneration}`;
}

/**
 * Increment the generation counter, abort all in-flight fetches, and clear
 * in-memory cache. Called on logout.
 */
export function invalidateCacheGeneration(enrollment?: string | null): Promise<boolean> {
  hydrationGeneration++;
  const target = enrollment?.trim().toUpperCase();

  if (target) {
    const memPrefix = `${target}.`;
    const storagePrefix = `${STORAGE_PREFIX}${target}.`;

    hydratedEnrollments.delete(target);
    hydratingByEnrollment.delete(target);
    pendingAttRecordsByEnrollment.delete(target);

    for (const [k, req] of inFlight.entries()) {
      if (k.startsWith(memPrefix)) {
        req.controller.abort();
        inFlight.delete(k);
      }
    }
    for (const k of memCache.keys()) {
      if (k.startsWith(memPrefix)) {
        memCache.delete(k);
      }
    }

    const storage = safeStorage();
    if (storage) {
      try {
        const toRemove: string[] = [];
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (k && k.startsWith(storagePrefix)) {
            toRemove.push(k);
          }
        }
        for (const k of toRemove) {
          storage.removeItem(k);
        }
      } catch {
        /* ignore */
      }
    }
    return idbDeleteForEnrollment(target);
  }

  cacheGeneration++;
  hydratedEnrollments.clear();
  hydratingByEnrollment.clear();
  pendingAttRecordsByEnrollment.clear();
  for (const req of inFlight.values()) {
    req.controller.abort();
  }
  inFlight.clear();
  memCache.clear();
  const storage = safeStorage();
  if (storage) {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(STORAGE_PREFIX)) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) {
        storage.removeItem(k);
      }
    } catch {
      /* ignore */
    }
  }
  return idbDeleteForEnrollment();
}

/** True if the cache entry is fresh (within staleMs). */
export function isFresh(entry: CacheEntry<unknown>, staleMs = DEFAULT_STALE_MS): boolean {
  return Date.now() - entry.ts < staleMs;
}
