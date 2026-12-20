"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { ErrorBanner } from "@/components/ErrorBanner";
import { logoutAndRedirect } from "@/utils/logout";
import { SemesterHeading } from "@/components/SemesterHeading";
import { PerformanceHub } from "@/components/PerformanceHub";
import { useSectionSemester } from "@/hooks/useSectionSemester";
import { useDashboard } from "@/hooks/useDashboard";
import { useHydrated } from "@/hooks/useHydrated";
import { loadSession } from "@/lib/session";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Typing } from "@/components/loading-ui/typing";
import { useToast } from "@/context/ToastContext";

const LoadingSkeleton: React.FC = () => (
  <div className="space-y-6">
    <div className="flex flex-col items-center justify-center gap-3 py-8 text-[var(--ink-muted)]">
      <Typing size="lg" duration={0.9} className="text-[var(--accent-text)]" />
      <p className="text-sm font-medium tracking-wide animate-pulse">Loading performance data…</p>
    </div>
    <div className="border border-[var(--line-subtle)] bg-[var(--surface-subtle)] rounded-[24px] h-[350px] animate-pulse shadow-card" />
  </div>
);

export default function PerformancePage() {
  const router = useRouter();
  const isHydrated = useHydrated();
  const [enrollment, setEnrollment] = React.useState<string | null>(null);

  const activeEnrollment = isHydrated
    ? enrollment || loadSession()?.enrollment || null
    : null;

  useEffect(() => {
    if (!isHydrated) return;
    const session = loadSession();
    if (!session?.token || !session?.enrollment) {
      router.replace("/login");
    } else {
      setEnrollment(session.enrollment);
    }
  }, [router, isHydrated]);

  const dashboard = useDashboard(activeEnrollment, true);
  const { data, isLoading, isRefreshing, error, invalidateCache, registrations, selectedId, selectSemester } =
    useSectionSemester(dashboard, activeEnrollment, true);
  const toast = useToast();
  const [isSyncing, setIsSyncing] = React.useState(false);

  const handleSync = async () => {
    if (isSyncing || isLoading) return;
    setIsSyncing(true);
    const success = await invalidateCache();
    setIsSyncing(false);
    if (success) {
      toast.success("Academic standings synced successfully");
    } else {
      toast.error("Failed to sync academic standings. Please try again.");
    }
  };

  if (!activeEnrollment) {
    return (
      <div className="min-h-screen min-h-[100dvh] bg-[var(--surface-page)] flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3 text-center">
          <Typing size="lg" duration={0.85} className="text-[var(--accent-text)]" />
          <p className="text-sm font-semibold text-[var(--ink-muted)]">Checking session...</p>
        </div>
      </div>
    );
  }

  const sessionName = loadSession()?.name;
  const hasResults = Boolean(data?.performance.marksFetchedAt || data?.performance.recentMarks?.length || data?.detailedMarks?.length);
  const loadingMarks = (isLoading || isRefreshing) && !hasResults;

  return (
    <DashboardLayout
      studentName={data?.student.name || sessionName || "Student"}
      enrollment={activeEnrollment}
      attendanceRecords={data?.attendance}
      onRefresh={handleSync}
      isRefreshing={isSyncing || isLoading || isRefreshing}
      lastSyncedAt={data?.performance.marksFetchedAt ? new Date(data.performance.marksFetchedAt) : null}
    >
      <div className="flex items-center gap-2 mb-2">
        <Link
          href="/dashboard"
          className="text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink-strong)] flex items-center gap-1 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Attendance
        </Link>
      </div>
      <div className="mb-8">
        <SemesterHeading
          title="Academic Performance"
          currentSemester={data?.student.semester}
          currentRegistration={data?.marksRegistrations?.[0]}
          registrations={registrations}
          selectedId={selectedId}
          selectSemester={selectSemester}
        />
      </div>

      {error && (
        <ErrorBanner
          error={error}
          onRetry={handleSync}
          onLogin={() => logoutAndRedirect(router)}
        />
      )}

      {loadingMarks && (
        <LoadingSkeleton />
      )}
      {data && (
        <div hidden={loadingMarks || Boolean(error && !hasResults)}>
          <PerformanceHub performance={data.performance} detailedMarks={data.detailedMarks} />
        </div>
      )}
      {!data && !loadingMarks && !error && (
        <div className="border border-[var(--line-subtle)] rounded-[24px] bg-[var(--surface-card)] p-12 text-center shadow-card">
          <p className="text-sm text-[var(--ink-muted)]">
            No academic performance data available for this semester.
          </p>
        </div>
      )}
    </DashboardLayout>
  );
}
