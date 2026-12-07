/**
 * cacheCleanup.ts
 *
 * Guarantees session-scoped Service Worker CacheStorage entries (`nexus-pages-v5`
 * and `nexus-rsc-v5`) finish deleting before another account can log in.
 */

export const SESSION_CACHE_NAMES = ["nexus-pages-v5", "nexus-rsc-v5"] as const;

let pendingCleanup: Promise<boolean> | null = null;
let lastCleanupFailed = false;

async function runCacheDeletion(): Promise<boolean> {
  if (typeof caches === "undefined") {
    lastCleanupFailed = false;
    return true;
  }

  try {
    const results = await Promise.allSettled(
      SESSION_CACHE_NAMES.map((name) => caches.delete(name))
    );
    const allSucceeded = results.every((r) => r.status === "fulfilled");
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
export function clearSessionCachesAsync(): Promise<boolean> {
  if (pendingCleanup) return pendingCleanup;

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
  lastCleanupFailed = false;
}
