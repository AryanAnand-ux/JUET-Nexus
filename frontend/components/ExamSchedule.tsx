"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ExamScheduleResponse } from "@/types";
import {
  Clock,
  MapPin,
  Hash,
  BookOpen,
} from "lucide-react";
import {
  cleanSubjectName,
  getExamTiming,
  hasExplicitTime,
  parseExamDateTime,
} from "@/lib/portalExam";

export interface ExamScheduleProps {
  schedule: ExamScheduleResponse;
  courseMap?: Record<string, string>;
}

/** Re-render status badges in long-lived tabs without polling ERP data. */
function useExamNow(): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const update = () => {
      if (typeof document === "undefined" || !document.hidden) setNow(Date.now());
    };
    const interval = window.setInterval(update, 60 * 1000);
    document?.addEventListener?.("visibilitychange", update);
    return () => {
      window.clearInterval(interval);
      document?.removeEventListener?.("visibilitychange", update);
    };
  }, []);

  return now;
}

function formatDate(dateStr: string): string {
  if (!dateStr) return "";
  try {
    const parsed = parseExamDateTime(dateStr);
    if (!parsed || isNaN(parsed.getTime())) return dateStr;
    return parsed.toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
}

function formatTime(startStr: string, endStr?: string): string {
  if (!startStr && !endStr) return "";

  // If endStr already contains a formatted human range like "12:00 pm to 01:30 pm"
  if (endStr && /\s+(?:to|–|-)\s+/i.test(endStr) && /\d{1,2}:\d{2}/.test(endStr)) {
    return endStr;
  }

  const bracketMatch = startStr && startStr.match(/\(([^)]+)\)/);
  if (bracketMatch) {
    return bracketMatch[1];
  }

  if (startStr && !hasExplicitTime(startStr) && endStr && hasExplicitTime(endStr)) {
    return endStr;
  }

  if (!startStr || !hasExplicitTime(startStr)) {
    return "";
  }

  try {
    const start = parseExamDateTime(startStr);
    if (!start || isNaN(start.getTime())) return "";

    const startTimeStr = start.toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    if (endStr && hasExplicitTime(endStr)) {
      const end = parseExamDateTime(endStr);
      if (end && !isNaN(end.getTime())) {
        const endTimeStr = end.toLocaleTimeString("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        });
        return `${startTimeStr} – ${endTimeStr}`;
      }
    }
    return startTimeStr;
  } catch {
    return "";
  }
}

function getExamStatus(timing: ReturnType<typeof getExamTiming>) {
  if (!timing) return null;
  if (timing.completed) {
    return {
      label: "Completed",
      variant:
        "bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-slate-400 border-gray-200 dark:border-slate-700",
    };
  }
  if (timing.diffDays === 0) {
    return {
      label: "Today",
      variant:
        "bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-800 animate-pulse",
    };
  }
  if (timing.diffDays === 1) {
    return {
      label: "Tomorrow",
      variant:
        "bg-neutral-100 dark:bg-neutral-800 text-[var(--ink-strong)] border-neutral-300 dark:border-neutral-600",
    };
  }
  return {
    label: `In ${timing.diffDays} days`,
    variant:
      "bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800",
  };
}

function formatRoomCode(raw?: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    const code = trimmed.slice(0, colonIdx).trim();
    if (code) return code;
  }
  return trimmed;
}

export const ExamSchedule: React.FC<ExamScheduleProps> = ({
  schedule,
  courseMap,
}) => {
  const now = useExamNow();

  const preparedItems = useMemo(() => (schedule.items || []).map((item, index) => {
    const timing = getExamTiming(item, now);
    return {
      item,
      paperNum: index + 1,
      cleanedSubject: cleanSubjectName(item.subject, courseMap),
      roomLabel: formatRoomCode(item.roomcode),
      timing,
      status: getExamStatus(timing),
      dateStr: formatDate(item.datetime),
      timeStr: formatTime(item.datetime, item.datetimeupto),
    };
  }), [schedule.items, courseMap, now]);

  const remaining = preparedItems.filter(({ timing }) => !timing?.completed);
  const completed = preparedItems.filter(({ timing }) => timing?.completed);
  const nextAt = Math.min(...remaining.map(({ timing }) => timing?.nextAt ?? Infinity));
  const next = remaining.find(({ timing }) => timing?.nextAt === nextAt);
  const hasNoExamTypes = (schedule.availableEvents?.length ?? 0) === 0;

  const renderGrid = (items: typeof preparedItems) => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
      {items.map(
        ({ item, paperNum, cleanedSubject, roomLabel, status, dateStr, timeStr }) => (
          <div
            key={`${item.subject}-${item.datetime}-${item.seatno}-${paperNum}`}
            className={`group relative flex flex-col justify-between rounded-2xl border ${paperNum === next?.paperNum ? "border-brand-500" : "border-[var(--line-subtle)] hover:border-neutral-300 dark:hover:border-neutral-600"} bg-[var(--surface-card)] p-4 shadow-card hover:shadow-elevated transition-colors duration-200 sm:p-5`}
          >
            <div>
              {/* Top tags row */}
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--surface-subtle)] text-[var(--ink-muted)] border border-[var(--line-subtle)]">
                  <BookOpen aria-hidden="true" className="w-3 h-3" />
                  Paper {paperNum}
                </span>

                {paperNum === next?.paperNum && (
                  <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-brand-700 dark:bg-brand-950 dark:text-brand-300">
                    NEXT EXAM
                  </span>
                )}
                {status && (
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${status.variant}`}
                  >
                    {status.label}
                  </span>
                )}
              </div>

              {/* Subject Name */}
              <h2 className="text-base font-semibold text-[var(--ink-strong)] break-words leading-snug transition-colors">
                {cleanedSubject}
              </h2>

              {/* Date & Time */}
              <div className="mt-3.5 space-y-2 text-xs text-[var(--ink-muted)]">
                <div className="flex items-center gap-2">
                  <span>{dateStr || "Date to be announced"}</span>
                </div>

                <div className="flex items-center gap-2">
                  <Clock aria-hidden="true" className="w-4 h-4 text-brand-600 shrink-0" />
                  <span>{timeStr || "Timing to be announced"}</span>
                </div>
              </div>
            </div>

            {/* Venue & Seat Footer */}
            <div className="mt-5 pt-3.5 border-t border-[var(--line-subtle)] flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)] sm:text-xs">
              <div className="flex min-w-0 items-center gap-1.5 font-semibold text-[var(--ink-strong)]">
                <MapPin aria-hidden="true" className="w-3.5 h-3.5 shrink-0 text-rose-500" />
                <span className="truncate">Room: {roomLabel || "TBA"}</span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5 font-semibold text-[var(--ink-strong)]">
                <Hash aria-hidden="true" className="w-3.5 h-3.5 text-amber-500" />
                <span>Seat: {item.seatno || "TBA"}</span>
              </div>
            </div>
          </div>
        )
      )}
    </div>
  );

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Exam Items Grid */}
      {preparedItems.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--line-subtle)] bg-[var(--surface-card)] p-8 text-center sm:p-12">
          <h2 className="text-lg font-bold text-[var(--ink-strong)]">
            {hasNoExamTypes ? "No Examination Types Available" : "No Exams Scheduled"}
          </h2>
          <p className="mt-2 text-sm text-[var(--ink-muted)] max-w-sm mx-auto">
            {hasNoExamTypes
              ? "CampusLynx has not published any exam types for this semester yet."
              : `No timetable entries were returned for ${schedule.event || "the selected examination"}.`}
          </p>
        </div>
      ) : (
        <>
          {remaining.length ? renderGrid(remaining) : (
            <p className="text-sm text-[var(--ink-muted)]">All exams for this selection are completed.</p>
          )}
          {completed.length > 0 && (
            <details key={JSON.stringify([schedule.registrationid, schedule.exameventid])}>
              <summary className="mb-3 w-fit cursor-pointer rounded text-sm font-semibold text-[var(--ink-strong)]">
                Completed Exams ({completed.length})
              </summary>
              {renderGrid(completed)}
            </details>
          )}
        </>
      )}
    </div>
  );
};
