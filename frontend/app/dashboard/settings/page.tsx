"use client";

/**
 * Standalone Settings route. Uses the authenticated session and the existing
 * dashboard cache/api hook for profile data; no student details are hardcoded.
 */

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { SettingsPanel } from "@/components/SettingsPanel";
import { Typing } from "@/components/loading-ui/typing";
import { useDashboard } from "@/hooks/useDashboard";
import { useHydrated } from "@/hooks/useHydrated";
import { loadSession } from "@/lib/session";
import { logoutAndRedirect } from "@/utils/logout";

export default function SettingsPage() {
  const router = useRouter();
  const isHydrated = useHydrated();
  const [enrollment, setEnrollment] = useState<string | null>(null);
  const [isRefreshingData, setIsRefreshingData] = useState(false);

  const session = useMemo(() => (isHydrated ? loadSession() : null), [isHydrated]);
  const activeEnrollment = isHydrated
    ? enrollment || session?.enrollment || null
    : null;

  useEffect(() => {
    if (!isHydrated) return;
    const stored = loadSession();
    if (!stored?.token || !stored.enrollment) {
      router.replace("/login");
      return;
    }
    setEnrollment(stored.enrollment);
  }, [router, isHydrated]);

  const { data, cachedAt, isLoading, isRefreshing, invalidateCache } =
    useDashboard(activeEnrollment);

  const handleLogout = () => logoutAndRedirect(router);

  const handleRefresh = async () => {
    if (isRefreshingData || isRefreshing || isLoading) return;
    setIsRefreshingData(true);
    await invalidateCache();
    setIsRefreshingData(false);
  };

  if (!activeEnrollment) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-page)] font-nunito">
        <div className="flex flex-col items-center gap-3 text-center">
          <Typing size="lg" duration={0.85} className="text-[var(--ink-strong)]" />
          <p className="text-sm font-semibold text-[var(--ink-muted)]">Checking session...</p>
        </div>
      </div>
    );
  }

  return (
    <DashboardLayout
      studentName={data?.student.name || session?.name || "Student"}
      enrollment={data?.student.enrollment || activeEnrollment}
      attendanceRecords={data?.attendance}
      onRefresh={handleRefresh}
      isRefreshing={isRefreshingData || isLoading || isRefreshing}
      lastSyncedAt={cachedAt}
    >
      <div className="mx-auto w-full max-w-lg">
        <h1 className="mb-6 text-2xl font-editorial-italic font-normal text-[var(--ink-strong)]">
          Settings
        </h1>
        <SettingsPanel
          studentName={data?.student.name || session?.name}
          enrollment={data?.student.enrollment || activeEnrollment}
          branch={data?.student.branch || session?.branch}
          semester={data?.student.semester ?? session?.semester}
          lastSyncedAt={cachedAt}
          onLogout={handleLogout}
        />
      </div>
    </DashboardLayout>
  );
}
