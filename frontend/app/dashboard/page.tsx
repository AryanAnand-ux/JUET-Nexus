"use client";

/**
 * Dashboard Page (Tab Keep-Alive Shell)
 *
 * Mounts Attendance immediately and keeps visited tabs (Performance, Exam
 * Schedule, Settings) alive with `hidden` so switching tabs is instantaneous
 * and preserves scroll & component state.
 */

import React, { useEffect, useState, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import type { MarksRegistration } from "@/types";
import type { DashboardTabId } from "@/components/MobileBottomNav";
import { AttendanceTracker } from "@/components/AttendanceTracker";
import { ErrorBanner } from "@/components/ErrorBanner";
import { ExamScheduleSection } from "@/components/ExamScheduleSection";
import { SemesterHeading } from "@/components/SemesterHeading";
import { PerformanceHub } from "@/components/PerformanceHub";
import { usePerformanceSemester } from "@/hooks/usePerformanceSemester";
import { useDashboard } from "@/hooks/useDashboard";
import { useExamSchedule } from "@/hooks/useExamSchedule";
import { useHydrated } from "@/hooks/useHydrated";
import { logoutAndRedirect } from "@/utils/logout";
import { loadSession } from "@/lib/session";
import { SettingsPanel } from "@/components/SettingsPanel";
import { useAttendanceTarget } from "@/context/AttendanceTargetContext";
import { Typing } from "@/components/loading-ui/typing";

const VALID_TABS: DashboardTabId[] = ["attendance", "performance", "exam", "settings"];

function tabFromHash(): DashboardTabId {
  if (typeof window === "undefined") return "attendance";
  const h = window.location.hash.slice(1) as DashboardTabId;
  return VALID_TABS.includes(h) ? h : "attendance";
}

const LoadingSkeleton: React.FC<{ label?: string }> = ({
  label = "Loading your dashboard…",
}) => (
  <div className="space-y-6">
    <div className="flex flex-col items-center justify-center gap-4 py-16 text-[var(--ink-muted)]">
      <Typing size="lg" duration={0.9} className="text-[var(--accent-text)]" />
      <p className="text-sm font-semibold font-nunito tracking-wide animate-pulse">
        {label}
      </p>
    </div>
    {[1, 2, 3].map((i) => (
      <div
        key={i}
        className="border border-[var(--line-subtle)] bg-[var(--surface-subtle)] rounded-2xl h-[280px] animate-pulse"
      />
    ))}
  </div>
);

/** Lazy-mounted Exam tab panel (only fetches when Exam tab is first visited). */
const ExamTabPanel: React.FC<{
  currentSemester?: string;
  currentRegistration?: MarksRegistration;
  courseMap: Record<string, string>;
  onLogin: () => void;
  isActive?: boolean;
}> = ({ currentSemester, currentRegistration, courseMap, onLogin, isActive = false }) => {
  const {
    data: examData,
    isLoading,
    isRefreshing,
    error,
    refresh,
    selectedSemesterId,
    selectedEventId,
    selectSemester,
    selectEvent,
  } = useExamSchedule();

  return (
    <ExamScheduleSection
      currentSemester={currentSemester}
      currentRegistration={currentRegistration}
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
      onLogin={onLogin}
      headingAs={isActive ? "h1" : "h2"}
    />
  );
};

export default function DashboardPage() {
  const router = useRouter();
  const isHydrated = useHydrated();
  const [enrollment, setEnrollment] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DashboardTabId>("attendance");
  const [visited, setVisited] = useState<Set<DashboardTabId>>(
    () => new Set<DashboardTabId>(["attendance"])
  );
  const { attendanceTarget } = useAttendanceTarget();

  // Sync initial hash + listen for browser back/forward hash changes
  useEffect(() => {
    const initial = tabFromHash();
    setActiveTab(initial);
    setVisited((prev) => {
      if (prev.has(initial)) return prev;
      const next = new Set(prev);
      next.add(initial);
      return next;
    });

    const onHash = () => {
      const nextTab = tabFromHash();
      setActiveTab(nextTab);
      setVisited((prev) => {
        if (prev.has(nextTab)) return prev;
        const next = new Set(prev);
        next.add(nextTab);
        return next;
      });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const handleTabChange = useCallback((nextTab: DashboardTabId) => {
    setActiveTab(nextTab);
    setVisited((prev) => {
      if (prev.has(nextTab)) return prev;
      const next = new Set(prev);
      next.add(nextTab);
      return next;
    });
    if (typeof window !== "undefined") {
      const targetHash = nextTab === "attendance" ? "" : `#${nextTab}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState(
          null,
          "",
          `${window.location.pathname}${window.location.search}${targetHash}`
        );
      }
    }
  }, []);

  const activeEnrollment = isHydrated
    ? enrollment || loadSession()?.enrollment || null
    : null;

  const dashboard = useDashboard(activeEnrollment, activeTab === "performance");
  const {
    data,
    isLoading,
    isRefreshing,
    error,
    refresh,
    invalidateCache,
    cachedAt,
    registrations, selectedId, selectSemester,
  } = usePerformanceSemester(dashboard, activeEnrollment, activeTab === "performance");

  const hasMarksSnapshot = Boolean(data?.performance.marksFetchedAt || data?.performance.recentMarks?.length || data?.detailedMarks?.length);
  const loadingMarks = (isLoading || isRefreshing) && !hasMarksSnapshot;
  const [isRefreshingData, setIsRefreshingData] = useState(false);

  const handleRefresh = async () => {
    if (isRefreshingData || isRefreshing || isLoading) return;
    setIsRefreshingData(true);
    await invalidateCache();
    setIsRefreshingData(false);
  };

  useEffect(() => {
    const session = loadSession();
    if (session?.token && session?.enrollment) {
      setEnrollment(session.enrollment);
    } else {
      router.replace("/login");
    }
  }, [router]);

  const handleLogout = () => logoutAndRedirect(router);

  const courseMap = useMemo(() => {
    const map: Record<string, string> = {};
    if (Array.isArray(data?.courses)) {
      for (const c of data.courses) {
        if (c.code && c.title) {
          map[String(c.code).toUpperCase()] = c.title;
        }
      }
    }
    return map;
  }, [data]);

  if (!activeEnrollment) {
    return (
      <div className="min-h-screen bg-[var(--surface-page)] flex items-center justify-center font-nunito">
        <div className="flex flex-col items-center gap-3 text-center">
          <Typing size="lg" duration={0.85} className="text-accent-primary" />
          <p className="text-sm font-semibold text-[var(--ink-muted)]">Checking session...</p>
        </div>
      </div>
    );
  }

  const totalAttended = data?.attendance.reduce((sum, r) => sum + r.classesAttended, 0) || 0;
  const totalHeld = data?.attendance.reduce((sum, r) => sum + r.classesHeld, 0) || 0;
  const overallPct = totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0;

  return (
    <DashboardLayout
      studentName={data?.student.name || "Student"}
      enrollment={data?.student.enrollment || activeEnrollment}
      attendanceRecords={data?.attendance}
      onRefresh={handleRefresh}
      isRefreshing={isRefreshingData || isLoading || isRefreshing}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      lastSyncedAt={activeTab === "performance"
        ? (data?.performance.marksFetchedAt ? new Date(data.performance.marksFetchedAt) : null)
        : cachedAt}
    >
      {/* Tab 1: Attendance (always mounted) */}
      <div hidden={activeTab !== "attendance"}>
        {activeTab === "attendance" && <h1 className="sr-only">Attendance Overview</h1>}
        {error && <ErrorBanner error={error} onRetry={refresh} onLogin={() => logoutAndRedirect(router)} />}

        {isLoading && !data ? (
          <LoadingSkeleton />
        ) : data ? (
          <div className="space-y-6">
            {totalHeld > 0 && (
              <div className="bg-[var(--surface-card)] border border-[var(--line-subtle)] rounded-[24px] p-6 shadow-card flex flex-col md:flex-row items-center justify-between gap-6 transition-colors">
                <div className="flex items-center gap-5 w-full md:w-auto">
                  <div className={`w-16 h-16 rounded-2xl flex items-center justify-center shrink-0 text-2xl font-extrabold tabular-nums ${
                    overallPct >= attendanceTarget
                      ? "border border-[var(--ink-strong)] bg-[var(--ink-strong)] text-[var(--surface-page)]"
                      : overallPct >= Math.max(0, attendanceTarget - 5)
                      ? "border border-[var(--line-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-strong)]"
                      : "border border-[var(--line-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-muted)]"
                  }`}>
                    {overallPct % 1 === 0 ? overallPct.toFixed(0) : overallPct.toFixed(1)}%
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-bold text-[var(--ink-strong)]">Overall Attendance</h2>
                      <span className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full uppercase tracking-[0.14em] ${
                        overallPct >= attendanceTarget
                          ? "bg-[var(--ink-strong)] text-[var(--surface-page)]"
                          : overallPct >= Math.max(0, attendanceTarget - 5)
                          ? "bg-[var(--surface-subtle)] text-[var(--ink-strong)]"
                          : "bg-[var(--surface-subtle)] text-[var(--ink-muted)]"
                      }`}>
                        {overallPct >= attendanceTarget
                          ? "Good Standing"
                          : overallPct >= Math.max(0, attendanceTarget - 5)
                          ? "Caution Zone"
                          : "Critical"}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink-muted)] mt-1.5">
                      {totalAttended} of {totalHeld} total classes attended across all enrolled courses
                    </p>
                  </div>
                </div>
              </div>
            )}

            <AttendanceTracker
              attendanceRecords={data.attendance}
              isRefreshing={isRefreshingData || isLoading || isRefreshing}
            />
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--line-subtle)] bg-[var(--surface-card)] p-8 text-center shadow-card">
            <h2 className="text-lg font-bold text-[var(--ink-strong)]">
              Your dashboard is temporarily unavailable
            </h2>
            <p className="mt-2 text-sm text-[var(--ink-muted)] max-w-md mx-auto">
              We could not reach the university portal. You can retry connecting or sign in again.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => refresh()}
                className="rounded-xl bg-accent-primary px-5 py-2.5 text-sm font-bold text-white hover:bg-accent-primary/90 shadow-card active:scale-95 transition"
              >
                Try Reconnecting
              </button>
              <button
                type="button"
                onClick={() => logoutAndRedirect(router)}
                className="rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-card)] px-4 py-2.5 text-sm font-semibold text-[var(--ink-body)] hover:bg-[var(--surface-subtle)] active:scale-95 transition"
              >
                Sign in again
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Tab 2: Performance (keep-alive once visited) */}
      {visited.has("performance") && (
        <div hidden={activeTab !== "performance"}>
          <div className="mb-8">
            <SemesterHeading
              title="Academic Performance"
              currentSemester={data?.student.semester}
              currentRegistration={registrations?.[0]}
              registrations={registrations}
              selectedId={selectedId}
              selectSemester={selectSemester}
              as={activeTab === "performance" ? "h1" : "h2"}
            />
          </div>
          {error && <ErrorBanner error={error} onRetry={refresh} onLogin={() => logoutAndRedirect(router)} />}
          {loadingMarks && (
            <LoadingSkeleton label="Loading performance data…" />
          )}
          {data && (
            <div hidden={loadingMarks || Boolean(error && !hasMarksSnapshot)}>
              <PerformanceHub
                performance={data.performance}
                detailedMarks={data.detailedMarks}
              />
            </div>
          )}
          {!data && !loadingMarks && !error && (
            <div className="border border-[var(--line-subtle)] rounded-[24px] bg-[var(--surface-card)] p-12 text-center shadow-card">
              <p className="text-sm text-[var(--ink-muted)]">
                No academic performance data available for this semester.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Exam Schedule (keep-alive once visited) */}
      {visited.has("exam") && (
        <div hidden={activeTab !== "exam"}>
          <ExamTabPanel
            currentSemester={data?.student.semester}
            currentRegistration={data?.marksRegistrations?.[0]}
            courseMap={courseMap}
            onLogin={() => logoutAndRedirect(router)}
            isActive={activeTab === "exam"}
          />
        </div>
      )}

      {/* Tab 4: Settings (keep-alive once visited) */}
      {visited.has("settings") && (
        <div hidden={activeTab !== "settings"}>
          <div className="mx-auto w-full max-w-lg">
            {activeTab === "settings" ? (
              <h1 className="text-2xl font-editorial-italic font-normal text-[var(--ink-strong)] mb-6">
                Settings
              </h1>
            ) : (
              <h2 className="text-2xl font-editorial-italic font-normal text-[var(--ink-strong)] mb-6">
                Settings
              </h2>
            )}
            <SettingsPanel
              studentName={data?.student.name}
              enrollment={data?.student.enrollment || activeEnrollment}
              branch={data?.student.branch}
              semester={data?.student.semester}
              lastSyncedAt={cachedAt}
              onLogout={handleLogout}
            />
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
