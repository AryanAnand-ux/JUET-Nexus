/**
 * Attendance Tracker Component
 * Real-time course-wise attendance tracker with safe skips, thresholds, and drill-downs.
 */

"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import type { AttendanceRecord } from "@/types";
import { getStoredAttendanceDetail } from "@/utils/attendanceCache";
import { isBelowAttendanceTarget } from "@/lib/attendanceTarget";
import { calculateBunkStatus } from "@/utils/bunkHelpers";
import { getDisplayableAttendanceComponents } from "@/lib/attendanceComponents";
import { useAttendanceTarget } from "@/context/AttendanceTargetContext";
import { subscribePrefetchSubjects } from "@/hooks/useAttendancePrefetch";
import { Loader2 } from "lucide-react";

export interface AttendanceTrackerProps {
  attendanceRecords: AttendanceRecord[];
  enrollment: string;
  isRefreshing?: boolean;
}

export const AttendanceTracker: React.FC<AttendanceTrackerProps> = ({
  attendanceRecords,
  enrollment,
  isRefreshing = false,
}) => {
  const { attendanceTarget } = useAttendanceTarget();
  const [navigatingSubject, setNavigatingSubject] = useState<string | null>(null);
  const [pendingPrefetchSubjects, setPendingPrefetchSubjects] = useState<Set<string>>(
    () => new Set()
  );

  useEffect(() => {
    return subscribePrefetchSubjects(setPendingPrefetchSubjects);
  }, []);

  // Safety reset so "Opening..." never stays stuck if navigation is cancelled or restored from bfcache
  useEffect(() => {
    if (!navigatingSubject) return;
    const timer = setTimeout(() => setNavigatingSubject(null), 6000);
    const handlePageShow = () => setNavigatingSubject(null);
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [navigatingSubject]);

  const getRingColor = (percentage: number | null): string => {
    if (percentage == null) {
      return "text-neutral-300 dark:text-neutral-700";
    }
    if (percentage >= Math.min(100, attendanceTarget + 10)) return "text-emerald-500";
    if (percentage >= attendanceTarget) return "text-amber-500";
    return "text-rose-600";
  };

  const flagged = new Set(attendanceRecords.filter(record => {
    if (record.percentage == null || record.percentage >= attendanceTarget) return false;
    const held = record.classesHeld > 0 ? record.classesHeld : record.detailLink
      ? getStoredAttendanceDetail(record.subject, record.detailLink, enrollment)?.data.classesHeld
      : undefined;
    return isBelowAttendanceTarget(record.percentage, attendanceTarget, held);
  }));

  return (
    <div className="font-sans">
      <h2 className="mb-4 border-b border-[var(--line-subtle)] pb-3 text-lg font-bold text-[var(--ink-strong)]">
        <span className="font-editorial-italic text-2xl text-[var(--ink-strong)] font-normal">
          Attendance
        </span>
      </h2>
      {attendanceRecords.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-sm text-[var(--ink-muted)]">
            No attendance records have been published for this registration.
          </p>
        </div>
      ) : (
        <>
          {/* Overall Stats Cards — compact */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3 mb-4 sm:mb-6">
            <div className="bg-[var(--surface-subtle)] border border-[var(--line-subtle)] hover:border-[var(--ink-muted)] rounded-2xl p-3 sm:p-4 shadow-card transition-all hover:scale-[1.01] duration-300">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-muted)] mb-1">
                Enrolled Courses
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold text-[var(--ink-strong)] tracking-tight">
                {attendanceRecords.length}
              </p>
            </div>
            <div className="bg-[var(--surface-subtle)] border border-[var(--line-subtle)] hover:border-[var(--ink-muted)] rounded-2xl p-3 sm:p-4 shadow-card transition-all hover:scale-[1.01] duration-300">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-muted)] mb-1">
                Attention Required (&lt;{attendanceTarget}%)
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--ink-strong)]">
                {flagged.size}
              </p>
            </div>
          </div>

          {/* Subject-wise Attendance */}
          <div className="space-y-3 sm:space-y-4">
            {attendanceRecords.map((record) => {
              const radius = 35;
              const circumference = 2 * Math.PI * radius;
              const strokeDashoffset =
                circumference - (Math.min(100, record.percentage ?? 0) / 100) * circumference;
              
              const belowTarget = flagged.has(record);
              const ringColor = getRingColor(!belowTarget && (record.percentage ?? 0) < attendanceTarget ? null : record.percentage);

              const formattedPct = record.percentage == null ? "—" : `${
                record.percentage % 1 === 0
                  ? record.percentage.toFixed(0)
                  : record.percentage.toFixed(1)
              }%`;

              const skipInfo = (() => {
                if (record.classesHeld <= 0) {
                  return null;
                }
                const bunkStatus = calculateBunkStatus(
                  record.classesAttended,
                  record.classesHeld,
                  attendanceTarget
                );
                if (bunkStatus.status === "critical") {
                  return {
                    text: `Must attend next ${bunkStatus.count} class${bunkStatus.count > 1 ? "es" : ""}`,
                    className: "text-[var(--ink-muted)] border-[var(--line-subtle)] bg-[var(--surface-subtle)]",
                  };
                }
                return {
                  text: bunkStatus.count > 0 
                    ? `Safe to miss ${bunkStatus.count} class${bunkStatus.count > 1 ? "es" : ""}`
                    : "Caution: Cannot miss any classes",
                  className: bunkStatus.count > 0
                    ? "border-[var(--ink-strong)] bg-[var(--ink-strong)] text-[var(--surface-page)]"
                    : "text-[var(--ink-strong)] border-[var(--line-subtle)] bg-[var(--surface-subtle)]",
                };
              })();

              const activeComponents = getDisplayableAttendanceComponents(record);

              return (
                <Link
                  href={`/dashboard/subject?id=${encodeURIComponent(record.subject)}${record.detailLink ? `&link=${encodeURIComponent(record.detailLink)}` : ''}`}
                  key={record.detailLink || record.subject}
                  onClick={() => setNavigatingSubject(record.subject)}
                  className="group relative block bg-[var(--surface-card)] hover:bg-[var(--surface-subtle)] border border-[var(--line-subtle)] hover:border-[var(--ink-muted)] rounded-[20px] p-3.5 sm:p-5 transition-colors duration-200 hover:shadow-elevated active:scale-[0.995] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                  {/* Unified Responsive Layout: single SVG + metrics DOM shared across mobile and desktop */}
                  <div className="grid grid-cols-[72px_1fr] md:grid-cols-[96px_1fr] gap-x-3 gap-y-3 md:gap-x-6 md:gap-y-3 items-center">
                    {/* Circular Progress Indicator */}
                    <div className="relative w-[72px] h-[72px] md:w-24 md:h-24 flex items-center justify-center shrink-0 bg-[var(--surface-subtle)] border border-[var(--line-subtle)] rounded-full">
                      <svg aria-hidden="true" viewBox="0 0 96 96" className="transform -rotate-90 w-[72px] h-[72px] md:w-24 md:h-24">
                        <circle
                          cx="48"
                          cy="48"
                          r={radius}
                          stroke="#EAEAEC"
                          className="dark:stroke-[#2C2C2C]"
                          strokeWidth="7"
                          fill="transparent"
                        />
                        <circle
                          cx="48"
                          cy="48"
                          r={radius}
                          stroke="currentColor"
                          strokeWidth="7"
                          fill="transparent"
                          strokeDasharray={circumference}
                          strokeDashoffset={strokeDashoffset}
                          strokeLinecap="round"
                          className={`transition-[stroke-dashoffset] duration-700 ${ringColor}`}
                        />
                      </svg>
                      <div className="absolute inset-0 flex items-center justify-center p-1 md:p-2 text-center pointer-events-none">
                        <span className={`${formattedPct.length >= 5 ? "text-xs md:text-xl font-bold tracking-tight" : "text-sm md:text-2xl font-extrabold"} text-[var(--ink-strong)] leading-none tabular-nums select-none`}>
                          {formattedPct}
                        </span>
                      </div>
                    </div>

                    {/* Course Info Column */}
                    <div className="min-w-0 flex flex-col justify-center">
                      {/* Title & Loading Spinner */}
                      <div className="flex items-center justify-between gap-2 md:gap-4 mb-1.5 md:mb-2">
                        <h3 className="text-sm md:text-base font-semibold text-[var(--ink-strong)] leading-snug break-words flex-1 min-w-0">
                          {record.subject}
                        </h3>
                        {(navigatingSubject === record.subject ||
                          isRefreshing ||
                          pendingPrefetchSubjects.has(record.subject)) && (
                          <div className="flex items-center justify-end gap-1.5 md:gap-2 shrink-0">
                            <span
                              aria-label={
                                navigatingSubject === record.subject
                                  ? "Opening subject"
                                  : "Refreshing attendance"
                              }
                              className={`rounded-full text-[10px] font-semibold text-[var(--ink-muted)] bg-[var(--surface-subtle)] flex items-center ${
                                navigatingSubject === record.subject
                                  ? "px-2 md:px-2.5 py-0.5 md:py-1 gap-1 md:gap-1.5"
                                  : "p-1 md:p-1.5"
                              }`}
                            >
                              <Loader2 aria-hidden="true" className="w-2.5 h-2.5 md:w-3 md:h-3 animate-spin" />
                              {navigatingSubject === record.subject && <span>Opening...</span>}
                            </span>
                          </div>
                        )}
                      </div>

                      {belowTarget && (
                        <p className="text-xs font-semibold text-rose-700 dark:text-rose-400">Below {attendanceTarget}% target</p>
                      )}

                      {/* Active L / T / P percentages, inline below the course name */}
                      {activeComponents.length > 0 && (
                        <div className="mb-1.5 md:mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] md:text-xs tabular-nums">
                          {activeComponents.map((component) => (
                            <span key={component.key} className="text-[var(--ink-muted)] font-medium">
                              {component.key}{" "}
                              <strong className="font-bold text-[var(--ink-strong)] ml-0.5">
                                {component.value.toFixed(0)}%
                              </strong>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Quick-Info Skip Indicator */}
                      {skipInfo && (
                        <div className="flex items-center">
                          <span className={`px-2 md:px-2.5 py-0.5 md:py-1 rounded-lg md:rounded-xl text-[11px] md:text-xs font-medium border ${skipInfo.className}`}>
                            {skipInfo.text}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};

AttendanceTracker.displayName = "AttendanceTracker";
