/**
 * Shared logout utility (One-Hop Architecture)
 * Clears local session, encrypted credentials, and all feature caches.
 */

import { loadSession, clearSession, clearCredentials } from "@/lib/session";
import { cancelRefresh } from "@/lib/portalClient";
import { invalidateCacheGeneration } from "@/lib/featureCache";
import { clearSessionCachesAsync } from "@/lib/cacheCleanup";
import { clearAttendanceDetailCache } from "@/utils/attendanceCache";
import { clearSharedDashboard } from "@/hooks/useDashboard";
import { clearExamCache } from "@/hooks/useExamSchedule";
import { clearGradesCache } from "@/hooks/useGrades";
import { clearPrefetchState } from "@/hooks/useAttendancePrefetch";
import { resetKeepAliveState } from "@/hooks/useSessionKeepAlive";
import { clearPortalDashboardSessionState } from "@/lib/portalDashboard";

export function clearStoredSession(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(true);
  const currentEnrollment = loadSession()?.enrollment || localStorage.getItem("enrollment");
  cancelRefresh();
  resetKeepAliveState();
  clearPrefetchState();
  clearSession();
  clearCredentials();
  invalidateCacheGeneration(currentEnrollment);
  clearExamCache(currentEnrollment);
  clearGradesCache(currentEnrollment);
  clearPortalDashboardSessionState(currentEnrollment ?? undefined);
  localStorage.removeItem("dob");
  localStorage.removeItem("studentName");
  if (currentEnrollment) {
    const key = currentEnrollment.trim().toUpperCase();
    localStorage.removeItem(`juet_dashboard_cache_${key}`);
    localStorage.removeItem(`juet_dashboard_cache_v3_${key}`);
    clearSharedDashboard(key);
  } else {
    clearSharedDashboard();
  }
  clearAttendanceDetailCache(currentEnrollment);
  return clearSessionCachesAsync();
}

export async function logoutAndRedirect(router: { replace: (href: string) => void }): Promise<void> {
  await clearStoredSession();
  router.replace("/login");
}
