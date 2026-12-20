"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { ExamScheduleSection } from "@/components/ExamScheduleSection";
import { useHydrated } from "@/hooks/useHydrated";
import { useExamSchedule } from "@/hooks/useExamSchedule";
import { readCachedDashboard } from "@/hooks/useDashboard";
import { loadSession } from "@/lib/session";
import { logoutAndRedirect } from "@/utils/logout";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Typing } from "@/components/loading-ui/typing";

export default function ExamPage() {
  const router = useRouter();
  const isHydrated = useHydrated();
  const [enrollment, setEnrollment] = useState<string | null>(null);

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

  const {
    data: examData,
    isLoading,
    isRefreshing,
    cachedAt,
    error,
    refresh,
    selectedSemesterId,
    selectedEventId,
    selectSemester,
    selectEvent,
  } = useExamSchedule(Boolean(activeEnrollment));

  // Read cached studentName & courseMap synchronously without triggering a dashboard fetch.
  const { studentName, courseMap, dashboardData } = React.useMemo(() => {
    const map: Record<string, string> = {};
    let name = "Student";
    if (!isHydrated || typeof window === "undefined" || !activeEnrollment) {
      return { studentName: name, courseMap: map };
    }
    const sessionName = loadSession()?.name;
    if (sessionName) name = sessionName;
    const dashboardData = readCachedDashboard(activeEnrollment)?.data;
    try {
      if (dashboardData) {
        if (dashboardData?.student?.name) name = dashboardData.student.name;
        if (Array.isArray(dashboardData?.courses)) {
          for (const c of dashboardData.courses) {
            if (c.code && c.title) {
              map[String(c.code).toUpperCase()] = c.title;
            }
          }
        }
        if (Array.isArray(dashboardData?.attendance)) {
          for (const a of dashboardData.attendance) {
            if (a.subject && a.detailLink) {
              const match = String(a.detailLink).match(/code=([^&]+)/);
              if (match && match[1]) {
                const code = decodeURIComponent(match[1]).toUpperCase();
                map[code] = a.subject;
              }
            }
          }
        }
      }
    } catch {
    }
    return { studentName: name, courseMap: map, dashboardData };
  }, [isHydrated, activeEnrollment]);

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

  return (
    <DashboardLayout
      studentName={studentName}
      enrollment={activeEnrollment}
      onRefresh={refresh}
      isRefreshing={isLoading || isRefreshing}
      lastSyncedAt={cachedAt}
    >
      <ExamScheduleSection
        currentSemester={dashboardData?.student.semester}
        currentRegistration={dashboardData?.marksRegistrations?.[0]}
        examData={examData}
        isLoading={isLoading}
        isRefreshing={isRefreshing}
        error={error}
        courseMap={courseMap}
        selectedSemesterId={selectedSemesterId}
        selectedEventId={selectedEventId}
        onSelectSemester={selectSemester}
        onSelectEvent={selectEvent}
        onRetry={() => refresh()}
        onLogin={() => logoutAndRedirect(router)}
        headingAs="h1"
        backLink={
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink-strong)] transition-colors w-fit mb-2"
          >
            <ArrowLeft aria-hidden="true" className="w-4 h-4" />
            <span>Back to Dashboard</span>
          </Link>
        }
      />
    </DashboardLayout>
  );
}
