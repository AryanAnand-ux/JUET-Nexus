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

export function _resetCacheCleanupStateForTests(): void {
  pendingCleanup = null;
  lastCleanupFailed = false;
}
