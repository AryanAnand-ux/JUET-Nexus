"use client";

import React, { useEffect, useState, useMemo, Suspense } from "react";
import Link from "next/link";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { useAttendanceDetails } from "@/hooks/useAttendanceDetails";
import { readCachedDashboard } from "@/hooks/useDashboard";
import { calculateBunkStatus } from "@/utils/bunkHelpers";
import { useAttendanceTarget } from "@/context/AttendanceTargetContext";
import { logoutAndRedirect } from "@/utils/logout";
import { hydrateFeatureCacheFromIdb } from "@/lib/featureCache";
import { loadSession } from "@/lib/session";
import { Typing } from "@/components/loading-ui/typing";
import { AlertTriangle, Clock, Lock, RefreshCw, Calendar, Minus, Plus, RotateCcw } from "lucide-react";

function safeDecodeSubject(val: string | string[] | undefined): string {
  const str = Array.isArray(val) ? val[0] : val;
  if (!str) return "Subject Details";
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

function SubjectDetailContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();

  const rawId =
    (params?.id as string | string[] | undefined) ??
    searchParams.get("id") ??
    undefined;
  const subjectName = safeDecodeSubject(rawId);
  const detailLink = searchParams.get("link");
  const hasSubjectTarget = Boolean(rawId || detailLink);

  // Preserve explicit 0% from URL params.
  const parseOptionalPct = (raw: string | null): number | null => {
    if (raw === null || raw === "") return null;
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : null;
  };
  const urlPct = parseOptionalPct(searchParams.get("pct"));
  const urlLp = parseOptionalPct(searchParams.get("lp"));
  const urlTp = parseOptionalPct(searchParams.get("tp"));
  const urlPp = parseOptionalPct(searchParams.get("pp"));

  const [enrollment, setEnrollment] = useState<string | null>(null);
  const [studentName, setStudentName] = useState<string>("");
  const [recoveredLink, setRecoveredLink] = useState<string | null>(null);
  const [recoveredPct, setRecoveredPct] = useState<number | null>(null);
  const [recoveredLp, setRecoveredLp] = useState<number | null>(null);
  const [recoveredTp, setRecoveredTp] = useState<number | null>(null);
  const [recoveredPp, setRecoveredPp] = useState<number | null>(null);

  const activeDetailLink = detailLink || recoveredLink;
  const activePct = urlPct ?? recoveredPct ?? 0;
  const activeLp = urlLp ?? recoveredLp ?? 0;
  const activeTp = urlTp ?? recoveredTp ?? 0;
  const activePp = urlPp ?? recoveredPp ?? 0;

  const { attendanceTarget: targetPercentage } = useAttendanceTarget();
  const [extraAttends, setExtraAttends] = useState(0);
  const [extraBunks, setExtraBunks] = useState(0);
  const [retroFixes, setRetroFixes] = useState(0);

  const { data, isLoading, isRetrying, cachedAt, error, fetchDetails } = useAttendanceDetails(
    subjectName,
    activeDetailLink
  );

  useEffect(() => {
    const session = loadSession();
    if (!session?.token || !session?.enrollment) {
      router.replace("/login");
      return;
    }
    const stored = session.enrollment;
    setEnrollment(stored);
    setStudentName(readCachedDashboard(stored)?.data.student.name || session.name || stored);

    // If detailLink was not provided in the URL query string (direct visit or bookmark),
    // recover from dashboard cache (hydrating IndexedDB first if localStorage missed).
    if (detailLink || !rawId) return;

    let cancelled = false;

    const applyDashboardAttendance = (cached: ReturnType<typeof readCachedDashboard>) => {
      if (cached?.data?.student?.name) {
        setStudentName(cached.data.student.name);
      }
      const attendance = cached?.data?.attendance;
      if (!Array.isArray(attendance)) return false;
      const match = attendance.find(
        (r: { subject?: string; detailLink?: string }) =>
          r.subject &&
          (r.subject.toLowerCase() === subjectName.toLowerCase() ||
            r.subject.toLowerCase().includes(subjectName.toLowerCase()) ||
            subjectName.toLowerCase().includes(r.subject.toLowerCase()))
      );
      if (match && match.detailLink) {
        setRecoveredLink(match.detailLink);
        if (match.percentage !== undefined) setRecoveredPct(match.percentage);
        if (match.lecturePercent !== undefined) setRecoveredLp(match.lecturePercent);
        if (match.tutorialPercent !== undefined) setRecoveredTp(match.tutorialPercent);
        if (match.practicalPercent !== undefined) setRecoveredPp(match.practicalPercent);
        return true;
      }
      return false;
    };

    try {
      const syncCached = readCachedDashboard(stored);
      if (syncCached && applyDashboardAttendance(syncCached)) {
        return;
      }
    } catch { }

    void (async () => {
      await hydrateFeatureCacheFromIdb(stored);
      if (cancelled) return;
      try {
        applyDashboardAttendance(readCachedDashboard(stored));
      } catch { }
    })();

    return () => {
      cancelled = true;
    };
  }, [router, detailLink, rawId, subjectName]);

  useEffect(() => {
    if (enrollment && activeDetailLink) fetchDetails();
  }, [enrollment, activeDetailLink, fetchDetails]);

  // Authoritative API percentage takes precedence over URL param (preserves 0%).
  const hasApiPct =
    typeof data?.percentage === "number" &&
    Number.isFinite(data.percentage) &&
    data.percentage >= 0;
  const hasExplicitPct = hasApiPct || urlPct !== null || recoveredPct !== null;
  const officialPct = hasApiPct ? data!.percentage : activePct;

  // The headline ring must match the dashboard exactly. The portal computes its
  // official percentage (`LTpercantage`) over a held-count the day-by-day logs
  // do not always reproduce (extra/makeup classes count toward "present" but not
  // "held"; the log endpoint also omits a class here and there), so deriving the
  // ring from raw log counts showed a different figure than the tracker. Anchor
  // the baseline to the official percentage instead: back out an attended count
  // from it across the log-derived held count, keeping it fractional so the
  // rest-state ring equals the official figure to the decimal. Simulation then
  // moves from that truth.
  const logHeld = data?.classesHeld ?? 0;
  const logAttended = data?.classesAttended ?? 0;
  const hasDetailData = logHeld > 0;
  const baseHeld = logHeld;
  const baseAttended =
    baseHeld > 0 && hasExplicitPct ? (officialPct / 100) * baseHeld : logAttended;

  // Practical logs only stay out of the counts when L/T classes exist too
  // (practical-only subjects are counted in full).
  const { practicalsExcluded, recordedAbsences } = useMemo(() => {
    const logs = data?.logs;
    if (!logs || logs.length === 0) {
      return { practicalsExcluded: false, recordedAbsences: 0 };
    }
    const hasP = logs.some((l) => l.type === "Practical");
    const hasLT = logs.some((l) => l.type === "Lecture" || l.type === "Tutorial");
    const excluded = hasP && hasLT;
    let absences = 0;
    for (const l of logs) {
      if (l.status === "Absent" && !(excluded && l.type === "Practical")) {
        absences++;
      }
    }
    return { practicalsExcluded: excluded, recordedAbsences: absences };
  }, [data?.logs]);
  const fixes = Math.min(retroFixes, recordedAbsences);
  const attendedCount = baseAttended + extraAttends + fixes;
  const totalCount = baseHeld + extraAttends + extraBunks;

  if (!enrollment) return null;

  if (!hasSubjectTarget) {
    return (
      <DashboardLayout studentName={studentName} enrollment={enrollment}>
        <div className="rounded-3xl border border-dashed border-[var(--line-subtle)] bg-[var(--surface-card)] p-8 sm:p-12 text-center space-y-3">
          <Calendar aria-hidden="true" className="w-10 h-10 text-[var(--ink-muted)] mx-auto" />
          <h1 className="text-lg font-bold text-[var(--ink-strong)]">
            No subject selected
          </h1>
          <p className="text-xs text-[var(--ink-muted)] max-w-sm mx-auto">
            Select a course from your Attendance dashboard to view its daily log and attendance calculator.
          </p>
          <div className="pt-2">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ink-strong)] px-4 py-2 text-xs font-bold text-[var(--surface-page)] hover:opacity-90 transition-opacity"
            >
              Back
            </Link>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  const handleAttend = () => {
    setExtraAttends((prev) => prev + 1);
  };

  const handleBunk = () => {
    setExtraBunks((prev) => prev + 1);
  };

  const undoAttend = () => {
    setExtraAttends((prev) => (prev > 0 ? prev - 1 : 0));
  };

  const undoBunk = () => {
    setExtraBunks((prev) => (prev > 0 ? prev - 1 : 0));
  };

  const resetSimulation = () => {
    setExtraAttends(0);
    setExtraBunks(0);
    setRetroFixes(0);
  };

  const displayPercent = totalCount > 0 ? Math.min(100, (attendedCount / totalCount) * 100) : officialPct;
  const isMeetingTarget = displayPercent >= targetPercentage;
  const isModified = extraAttends > 0 || extraBunks > 0 || fixes > 0;
  const formatPct = (val: number) => (val % 1 === 0 ? val.toFixed(0) : val.toFixed(1));
  const displayPctLabel = `${formatPct(displayPercent)}%`;
  const officialPctLabel = `${formatPct(officialPct)}%`;
  const ringCircumference = 2 * Math.PI * 26;
  const ringOffset = ringCircumference * (1 - Math.min(100, Math.max(0, displayPercent)) / 100);

  const getStatusBadgeColor = (percent: number) => {
    if (percent >= Math.min(100, targetPercentage + 10))
      return "bg-green-100 text-green-700 border-green-200 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800";
    if (percent >= targetPercentage)
      return "bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800";
    return "bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800";
  };

  let actionText = "";
  if (totalCount > 0) {
    const bunkStatus = calculateBunkStatus(attendedCount, totalCount, targetPercentage);
    if (bunkStatus.status === "critical") {
      if (bunkStatus.count === Infinity) {
        actionText = "It is impossible to reach 100% attendance.";
      } else {
        actionText = `Attend ${bunkStatus.count} consecutive class${bunkStatus.count !== 1 ? "es" : ""} to reach ${targetPercentage}%.`;
      }
    } else {
      actionText = bunkStatus.count > 0
        ? `You can safely miss ${bunkStatus.count} more class${bunkStatus.count !== 1 ? "es" : ""}.`
        : `You cannot miss any more classes without dropping below ${targetPercentage}%.`;
    }
  }

  return (
    <DashboardLayout
      studentName={studentName}
      enrollment={enrollment}
      onRefresh={activeDetailLink ? () => fetchDetails(true) : undefined}
      isRefreshing={isLoading || isRetrying}
      lastSyncedAt={cachedAt}
    >
      <div className="mb-6">
        <button
          onClick={() => router.push("/dashboard")}
          className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--ink-muted)] hover:text-[var(--accent-text)] transition-colors mb-3 inline-flex items-center gap-1.5"
        >
          ← Back
        </button>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex-1 min-w-0 pr-2">
            <h1 className="text-xl sm:text-3xl font-editorial-italic font-normal text-[var(--ink-strong)] tracking-normal break-words leading-snug">
              {subjectName}
            </h1>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className={`inline-flex items-center px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-widest border ${getStatusBadgeColor(officialPct)}`}>
              {officialPct % 1 === 0 ? officialPct.toFixed(0) : officialPct.toFixed(1)}% Overall
            </span>
            {activeLp > 0 && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wider surface-card text-[var(--ink-muted)]">
                L: {activeLp}%
              </span>
            )}
            {activeTp > 0 && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wider surface-card text-[var(--ink-muted)]">
                T: {activeTp}%
              </span>
            )}
            {activePp > 0 && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wider surface-card text-[var(--ink-muted)]">
                P: {activePp}%
              </span>
            )}
          </div>
        </div>
      </div>



      <div className="space-y-6">
        <section
          aria-label="Attendance Calculator"
          className="w-full rounded-[16px] border border-[#3D4A42] bg-[#171D19] px-4 py-3.5 sm:px-6 sm:py-4"
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            {/* Summary Row: Compact Ring + Live Counts + Status */}
            <div className="flex items-center justify-between gap-3 min-w-0">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                <div className="relative w-14 h-14 sm:w-16 sm:h-16 shrink-0 flex items-center justify-center">
                  <svg className="w-14 h-14 sm:w-16 sm:h-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                    <circle
                      cx="32"
                      cy="32"
                      r="26"
                      fill="none"
                      strokeWidth="6"
                      className="stroke-[#252B28]"
                    />
                    <circle
                      cx="32"
                      cy="32"
                      r="26"
                      fill="none"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                      className={`transition-[stroke-dashoffset,stroke] duration-200 ease-out ${isMeetingTarget ? "stroke-[#68DBA9]" : "stroke-[#FFB3AE]"
                        }`}
                    />
                  </svg>
                  <span className="absolute text-xs sm:text-sm font-bold text-[#DEE4DE] tabular-nums select-none">
                    {displayPctLabel}
                  </span>
                </div>

                <div className="flex flex-col gap-0.5 sm:gap-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm sm:text-base font-semibold text-[#DEE4DE]">
                      Attendance Calculator
                    </h2>
                    {isModified && (
                      <span className="rounded-full bg-[#252B28] text-[#BCCAC0] px-2 py-0.5 text-[11px] font-medium tabular-nums">
                        {officialPctLabel} → {displayPctLabel}
                      </span>
                    )}
                  </div>

                  {totalCount > 0 ? (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm">
                      <span className="text-[#BCCAC0] tabular-nums">
                        {Math.round(attendedCount)} / {totalCount} attended
                      </span>
                      {actionText && (
                        <>
                          <span className="text-[#3D4A42]" aria-hidden="true">·</span>
                          <span className={`font-medium ${isMeetingTarget ? "text-[#68DBA9]" : "text-[#FFB3AE]"}`}>
                            {actionText}
                          </span>
                        </>
                      )}
                    </div>
                  ) : !hasDetailData && isLoading ? (
                    <div className="flex items-center gap-2 text-xs text-[#BCCAC0]">
                      <Typing size="xs" duration={0.8} className="text-[#68DBA9]" />
                      <span>Loading class counts from portal…</span>
                    </div>
                  ) : !hasDetailData && !activeDetailLink ? (
                    <p className="text-xs text-[#BCCAC0]">
                      Daily log unavailable — showing overall percentage only.
                    </p>
                  ) : null}

                  {practicalsExcluded && (
                    <p className="text-[11px] text-[#BCCAC0]">
                      Practicals excluded from overall %, matching your portal.
                    </p>
                  )}
                </div>
              </div>

              {totalCount > 0 && (
                <button
                  type="button"
                  onClick={resetSimulation}
                  disabled={!isModified}
                  aria-label="Reset calculator"
                  title="Reset calculator"
                  className={`lg:hidden inline-flex items-center justify-center rounded-full p-2 text-[#BCCAC0] hover:bg-[#252B28] hover:text-[#DEE4DE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] transition-colors shrink-0 cursor-pointer ${!isModified ? "opacity-40 pointer-events-none" : ""
                    }`}
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Steppers + Desktop Reset */}
            {totalCount > 0 && (
              <div className="grid grid-cols-3 lg:flex lg:flex-wrap lg:items-center gap-2 sm:gap-3 shrink-0">
                {/* Attend */}
                <div className="flex flex-col lg:flex-row items-center lg:gap-2 rounded-[12px] border border-[#3D4A42] bg-[#1B211D] p-1.5 lg:px-2.5 lg:py-1.5 gap-1">
                  <span className="text-xs font-medium text-[#68DBA9] lg:px-1">Attend</span>
                  <div className="w-full lg:w-auto flex items-center justify-between lg:justify-start gap-1">
                    <button
                      type="button"
                      onClick={undoAttend}
                      disabled={extraAttends <= 0}
                      aria-label="Remove an attended class"
                      className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] bg-[#252B28] text-[#BCCAC0] hover:text-[#DEE4DE] hover:bg-[#343B37] active:scale-95 transition-all disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span className="w-6 text-center text-sm font-medium text-[#DEE4DE] tabular-nums">
                      {extraAttends}
                    </span>
                    <button
                      type="button"
                      onClick={handleAttend}
                      aria-label="Add an attended class"
                      className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] bg-[#28513E] text-[#68DBA9] hover:bg-[#25A475] hover:text-[#002114] active:scale-95 transition-all cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Skip */}
                <div className="flex flex-col lg:flex-row items-center lg:gap-2 rounded-[12px] border border-[#3D4A42] bg-[#1B211D] p-1.5 lg:px-2.5 lg:py-1.5 gap-1">
                  <span className="text-xs font-medium text-[#FFB3AE] lg:px-1">Skip</span>
                  <div className="w-full lg:w-auto flex items-center justify-between lg:justify-start gap-1">
                    <button
                      type="button"
                      onClick={undoBunk}
                      disabled={extraBunks <= 0}
                      aria-label="Remove a skipped class"
                      className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] bg-[#252B28] text-[#BCCAC0] hover:text-[#DEE4DE] hover:bg-[#343B37] active:scale-95 transition-all disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span className="w-6 text-center text-sm font-medium text-[#DEE4DE] tabular-nums">
                      {extraBunks}
                    </span>
                    <button
                      type="button"
                      onClick={handleBunk}
                      aria-label="Add a skipped class"
                      className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] bg-[#93000A] text-[#FFDAD6] hover:bg-[#DD706B] active:scale-95 transition-all cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Fix Absent */}
                <div
                  className="flex flex-col lg:flex-row items-center lg:gap-2 rounded-[12px] border border-[#3D4A42] bg-[#1B211D] p-1.5 lg:px-2.5 lg:py-1.5 gap-1"
                  title="Marked absent by mistake?"
                >
                  <span className="text-xs font-medium text-[#A4D0B8] lg:px-1 whitespace-nowrap">Fix Absent</span>
                  <div className="w-full lg:w-auto flex items-center justify-between lg:justify-start gap-1">
                    <button
                      type="button"
                      onClick={() => setRetroFixes((n) => Math.max(0, n - 1))}
                      disabled={fixes <= 0}
                      aria-label="Correct one fewer absence"
                      className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] bg-[#252B28] text-[#BCCAC0] hover:text-[#DEE4DE] hover:bg-[#343B37] active:scale-95 transition-all disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span className="min-w-[2.25rem] text-center text-sm font-medium text-[#DEE4DE] tabular-nums">
                      {fixes}/{recordedAbsences}
                    </span>
                    <button
                      type="button"
                      onClick={() => setRetroFixes((n) => Math.min(recordedAbsences, n + 1))}
                      disabled={fixes >= recordedAbsences}
                      aria-label="Correct one more absence"
                      className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] bg-[#28513E] text-[#97C2AA] hover:bg-[#25A475] hover:text-[#002114] active:scale-95 transition-all disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Desktop Reset */}
                <button
                  type="button"
                  onClick={resetSimulation}
                  disabled={!isModified}
                  aria-label="Reset calculator"
                  title="Reset calculator"
                  className={`hidden lg:inline-flex items-center justify-center rounded-full p-2 text-[#BCCAC0] hover:bg-[#252B28] hover:text-[#DEE4DE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] transition-colors cursor-pointer ${!isModified ? "opacity-40 pointer-events-none" : ""
                    }`}
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </section>

        <SubjectDailyLogPanel
          data={data}
          isLoading={isLoading}
          isRetrying={isRetrying}
          error={error}
          detailLink={activeDetailLink}
          onRetry={() => fetchDetails(true)}
          onLogin={() => logoutAndRedirect(router)}
        />
      </div>
    </DashboardLayout>
  );
}

interface SubjectDailyLogPanelProps {
  data: import("@/types").AttendanceDetailsResponse | null;
  isLoading: boolean;
  isRetrying: boolean;
  error: { message: string; code?: string } | null;
  detailLink: string | null;
  onRetry: () => void;
  onLogin: () => void;
}

const SubjectDailyLogPanel = React.memo(function SubjectDailyLogPanel({
  data,
  isLoading,
  isRetrying,
  error,
  detailLink,
  onRetry,
  onLogin,
}: SubjectDailyLogPanelProps) {
  const [logFilter, setLogFilter] = useState<"all" | "present" | "absent">("all");

  const { presentCount, absentCount, parsedLogs } = useMemo(() => {
    const rawLogs = data?.logs ?? [];
    let present = 0;
    let absent = 0;
    const parsed = rawLogs.map((log) => {
      if (log.status === "Present") present++;
      else if (log.status === "Absent") absent++;
      const match = log.date.match(/^(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})(?:\s*\((.*?)\))?/);
      return {
        log,
        displayDate: match ? match[1] : log.date,
        displayTime: match ? match[2]?.replace(/\s+/g, " ") : undefined,
      };
    });
    return { presentCount: present, absentCount: absent, parsedLogs: parsed };
  }, [data?.logs]);

  const filteredLogs = useMemo(() => {
    if (logFilter === "all") return parsedLogs;
    const target = logFilter === "present" ? "Present" : "Absent";
    return parsedLogs.filter((entry) => entry.log.status === target);
  }, [parsedLogs, logFilter]);

  const totalLogs = data?.logs?.length ?? 0;

  return (
    <div className="xl:col-span-2 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-2">
        <h2 className="text-xl font-editorial-italic font-normal text-[var(--ink-strong)] flex items-center gap-2">
          <span>Day-by-Day Log</span>
          {(isRetrying || (isLoading && data)) && (
            <RefreshCw aria-hidden="true" className="w-3.5 h-3.5 animate-spin text-accent-primary shrink-0" />
          )}
        </h2>

        {totalLogs > 0 && (
          <div
            role="group"
            aria-label="Filter attendance log"
            className="flex items-center gap-1 bg-[var(--surface-subtle)] border border-[var(--line-subtle)] p-1 rounded-xl w-fit"
          >
            <button
              type="button"
              aria-pressed={logFilter === "all"}
              onClick={() => setLogFilter("all")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold font-sans transition-colors ${logFilter === "all"
                ? "bg-[var(--surface-card)] text-[var(--ink-strong)] shadow-card"
                : "text-[var(--ink-muted)] hover:text-[var(--ink-strong)]"
                }`}
            >
              All ({totalLogs})
            </button>
            <button
              type="button"
              aria-pressed={logFilter === "present"}
              onClick={() => setLogFilter("present")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold font-sans transition-colors ${logFilter === "present"
                ? "bg-[var(--surface-card)] text-emerald-600 shadow-card"
                : "text-[var(--ink-muted)] hover:text-green-600 dark:hover:text-green-400"
                }`}
            >
              Present ({presentCount})
            </button>
            <button
              type="button"
              aria-pressed={logFilter === "absent"}
              onClick={() => setLogFilter("absent")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold font-sans transition-colors ${logFilter === "absent"
                ? "bg-[var(--surface-card)] text-rose-600 shadow-card"
                : "text-[var(--ink-muted)] hover:text-red-600 dark:hover:text-red-400"
                }`}
            >
              Absent ({absentCount})
            </button>
          </div>
        )}
      </div>

      {isLoading && !data ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between p-4 rounded-2xl bg-[var(--surface-subtle)] border border-[var(--line-subtle)]">
            <div className="flex items-center gap-3">
              <Typing size="sm" duration={0.85} className="text-[var(--accent-text)]" />
              <span className="text-xs font-semibold text-[var(--ink-muted)]">
                {isRetrying
                  ? "Re-connecting to CampusLynx..."
                  : "Fetching attendance logs from CampusLynx..."}
              </span>
            </div>
            <span className="text-[10px] font-medium text-[var(--ink-muted)] animate-pulse hidden sm:inline">
              Live ERP Sync
            </span>
          </div>

          <div className="surface-card rounded-2xl overflow-hidden shadow-card">
            <div className="bg-[var(--surface-subtle)] border-b border-[var(--line-subtle)] grid grid-cols-3 p-4">
              <div className="h-3 w-16 bg-[var(--line-subtle)] rounded animate-pulse" />
              <div className="h-3 w-16 bg-[var(--line-subtle)] rounded animate-pulse" />
              <div className="h-3 w-16 bg-[var(--line-subtle)] rounded animate-pulse justify-self-end sm:justify-self-start" />
            </div>
            <div className="divide-y divide-[var(--line-subtle)]">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="grid grid-cols-3 p-4 items-center gap-4 animate-pulse">
                  <div className="h-4 w-28 bg-[var(--surface-subtle)] rounded-lg" />
                  <div className="h-4 w-20 bg-[var(--surface-subtle)] rounded-lg" />
                  <div className="h-6 w-20 bg-[var(--surface-subtle)] rounded-full justify-self-end sm:justify-self-start" />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : error && !data ? (
        <div className="border border-red-200/80 dark:border-red-900/40 rounded-2xl bg-red-50/60 dark:bg-red-950/20 p-6 sm:p-8 text-center shadow-card space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto shadow-sm">
            {error.code === "SESSION_EXPIRED" ? (
              <Lock className="w-6 h-6" />
            ) : error.code === "ATTENDANCE_TIMEOUT" ? (
              <Clock className="w-6 h-6" />
            ) : (
              <AlertTriangle className="w-6 h-6" />
            )}
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h4 className="text-base font-bold text-[var(--ink-strong)] font-sans">
              {error.code === "SESSION_EXPIRED"
                ? "Session Expired"
                : error.code === "ATTENDANCE_TIMEOUT"
                  ? "Request Timed Out"
                  : "Unable to Load Attendance Log"}
            </h4>
            <p className="text-xs sm:text-sm text-[var(--ink-muted)] leading-relaxed">
              {error.message}
            </p>
          </div>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              onClick={onRetry}
              disabled={isLoading || isRetrying}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold bg-[var(--surface-card)] text-[var(--ink-strong)] border border-[var(--line-subtle)] rounded-xl shadow-card hover:bg-[var(--surface-subtle)] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRetrying ? "animate-spin" : ""}`} />
              <span>{isRetrying ? "Retrying..." : "Retry Loading"}</span>
            </button>
            {error.code === "SESSION_EXPIRED" && (
              <button
                onClick={onLogin}
                className="px-5 py-2.5 text-xs font-bold bg-accent-primary text-white rounded-xl shadow-card hover:bg-accent-primary/90 transition-colors cursor-pointer"
              >
                Log In Again
              </button>
            )}
          </div>
        </div>
      ) : totalLogs > 0 ? (
        <div className="surface-card rounded-2xl overflow-x-auto shadow-card">
          {error && (
            <div className="p-3 bg-amber-500/10 border-b border-amber-500/20 text-amber-700 dark:text-amber-400 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 shrink-0" />
                <span>CampusLynx is busy. Showing latest cached logs.</span>
              </div>
              <button
                onClick={onRetry}
                disabled={isRetrying}
                className="font-bold underline hover:no-underline shrink-0 cursor-pointer"
              >
                {isRetrying ? "Retrying..." : "Refresh"}
              </button>
            </div>
          )}
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[var(--surface-subtle)] border-b border-[var(--line-subtle)]">
                <th className="p-3 sm:p-4 metric-label">
                  Date
                </th>
                <th className="p-3 sm:p-4 metric-label">
                  Type
                </th>
                <th className="p-3 sm:p-4 metric-label text-right sm:text-left">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={3} className="p-8 text-center text-sm font-medium text-[var(--ink-muted)] font-sans">
                    No logs match the selected filter.
                  </td>
                </tr>
              ) : (
                filteredLogs.map(({ log, displayDate, displayTime }, i) => (
                  <tr
                    key={`${log.date}-${log.type}-${i}`}
                    className={`border-b border-[var(--line-subtle)] transition-colors last:border-0 ${log.status === "Absent"
                      ? "bg-red-500/[0.08] hover:bg-red-500/[0.14]"
                      : "hover:bg-[var(--surface-subtle)]"
                      }`}
                  >
                    <td className="p-3 sm:p-4 text-xs sm:text-sm font-semibold text-[var(--ink-strong)]">
                      <div className="flex flex-col">
                        <span className="font-semibold text-[var(--ink-strong)] whitespace-nowrap">{displayDate}</span>
                        {displayTime && (
                          <span className="text-[10px] font-normal text-[var(--ink-muted)] whitespace-nowrap">
                            {displayTime}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3 sm:p-4 text-xs sm:text-sm text-[var(--ink-muted)] font-medium">
                      {log.type}
                    </td>
                    <td className="p-3 sm:p-4 text-right sm:text-left">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border whitespace-nowrap ${log.status === "Present"
                          ? "bg-green-500/10 text-green-700 dark:text-green-400 border-green-500/20"
                          : "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20"
                          }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${log.status === "Present" ? "bg-green-500" : "bg-red-500"
                          }`} />
                        {log.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="border border-[var(--line-subtle)] rounded-2xl bg-[var(--surface-card)] p-8 text-center shadow-card space-y-3">
          <div className="w-10 h-10 rounded-full bg-[var(--surface-subtle)] text-[var(--ink-muted)] flex items-center justify-center mx-auto">
            <Calendar className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[var(--ink-strong)]">
              No attendance records found
            </p>
            <p className="text-xs text-[var(--ink-muted)] max-w-sm mx-auto">
              {detailLink
                ? "The campus portal reports no individual class entries for this course yet."
                : "Daily attendance log is not available for this subject."}
            </p>
          </div>
          {detailLink && (
            <button
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink-strong)] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Check again</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export function SubjectDetailView() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen min-h-[100dvh] items-center justify-center bg-[var(--surface-page)] font-sans">
          <div className="flex flex-col items-center gap-3 text-center">
            <Typing size="lg" duration={0.85} className="text-[var(--accent-text)]" />
            <p className="text-sm font-semibold text-[var(--ink-muted)]">Loading subject…</p>
          </div>
        </div>
      }
    >
      <SubjectDetailContent />
    </Suspense>
  );
}
