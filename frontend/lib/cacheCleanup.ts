/**
 * cacheCleanup.ts
 *
 * Guarantees session-scoped Service Worker CacheStorage entries (`nexus-pages-v5`
 * and `nexus-rsc-v5`) finish deleting before another account can log in.
 */

import { idbDeleteForEnrollment } from "./offlineDb.ts";

export const SESSION_CACHE_NAMES = ["nexus-pages-v5", "nexus-rsc-v5"] as const;

let pendingCleanup: Promise<boolean> | null = null;
let lastCleanupFailed = false;
const pendingAcademicDeletes = new Map<string | null, Promise<boolean>>();

async function runCacheDeletion(): Promise<boolean> {
  try {
    const academicDeletes = Array.from(pendingAcademicDeletes.entries());
    const results = await Promise.allSettled([
      ...academicDeletes.map(async ([enrollment, deletion]) => {
        const ok = await deletion;
        if (ok && pendingAcademicDeletes.get(enrollment) === deletion) {
          pendingAcademicDeletes.delete(enrollment);
        }
        return ok;
      }),
      ...(typeof caches === "undefined" ? [] : SESSION_CACHE_NAMES.map(async (name) => {
        await caches.delete(name);
        return true;
      })),
    ]);
    const allSucceeded = results.every((r) => r.status === "fulfilled" && r.value);
    lastCleanupFailed = !allSucceeded;
    return allSucceeded;
  } catch {
    lastCleanupFailed = true;
    return false;
  }
}

/**
 * Start (or join) deletion of session-scoped CacheStorage caches.
 * Never swallows errors silently: returns `false` if any cache failed to delete.
 */
export function clearSessionCachesAsync(
  enrollment?: string | null,
  academicCleanup?: Promise<boolean>
): Promise<boolean> {
  if (academicCleanup) pendingAcademicDeletes.set(enrollment ?? null, academicCleanup);
  if (pendingCleanup) {
    return academicCleanup ? pendingCleanup.then(() => clearSessionCachesAsync()) : pendingCleanup;
  }
  if (lastCleanupFailed) {
    for (const key of pendingAcademicDeletes.keys()) {
      pendingAcademicDeletes.set(key, idbDeleteForEnrollment(key));
    }
  }

  const promise = runCacheDeletion().finally(() => {
    if (pendingCleanup === promise) {
      pendingCleanup = null;
    }
  });
  pendingCleanup = promise;
  return promise;
}

/**
 * Awaits any in-flight logout CacheStorage cleanup and retries if a prior attempt
 * failed. Returns `true` only once session caches are verified clear.
 */
export async function ensureSessionCachesCleaned(): Promise<boolean> {
  if (pendingCleanup) {
    const ok = await pendingCleanup;
    if (ok) return true;
  }
  if (lastCleanupFailed) {
    return clearSessionCachesAsync();
  }
  return true;
}

/** Test-only reset for isolated unit test runs. */
export function _resetCacheCleanupStateForTests(): void {
  pendingCleanup = null;
  pendingAcademicDeletes.clear();
  lastCleanupFailed = false;
}
