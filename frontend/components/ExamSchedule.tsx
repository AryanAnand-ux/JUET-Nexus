"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ExamScheduleResponse } from "@/types";
import {
  Clock,
  MapPin,
  Hash,
  BookOpen,
  ChevronDown,
} from "lucide-react";
import {
  cleanSubjectName,
  parseExamDateTime,
} from "@/lib/portalExam";

import { examTimeline } from "@/lib/examTimeline";

export interface ExamScheduleProps {
  schedule: ExamScheduleResponse;
  courseMap?: Record<string, string>;
}

function hasExplicitTime(str: string): boolean {
  if (!str) return false;
  // Exclude midnight-placeholder ISO timestamps like T00:00 or T00:00:00 — these are date-only entries.
  const withoutMidnight = str.replace(/T00:00(?::00)?(?:\.\d+)?Z?/gi, "");
  return /T\d{1,2}:\d{2}|(?:\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?\b)/i.test(withoutMidnight);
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
  const [now, setNow] = useState(Date.now);
  const timeline = useMemo(() => examTimeline(schedule.items, now), [schedule.items, now]);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setTimeout(update, Math.max(0, timeline.nextChange - Date.now()));
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [timeline.nextChange]);

  const preparedItems = useMemo(() => {
    return (schedule.items || []).map((item, index) => ({
      item,
      paperNum: index + 1,
      cleanedSubject: cleanSubjectName(item.subject, courseMap),
      roomLabel: formatRoomCode(item.roomcode),
      status: timeline.labels[index],
      next: index === timeline.nextIndex,
      dateStr: formatDate(item.datetime),
      timeStr: formatTime(item.datetime, item.datetimeupto),
    }));
  }, [schedule.items, courseMap, timeline]);

  const active = preparedItems.filter(row => row.status !== "Completed");
  const completed = preparedItems.filter(row => row.status === "Completed");
  const grid = "grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3";
  const renderCard = ({ item, paperNum, cleanedSubject, roomLabel, status, dateStr, timeStr, next }: typeof preparedItems[number]) => (
    <div
      key={`${item.subject}-${item.datetime}-${item.seatno}-${paperNum}`}
      className={`relative flex flex-col justify-between rounded-2xl border p-4 shadow-card sm:p-5 ${next
        ? "border-brand-500 bg-brand-50 ring-1 ring-brand-500 dark:bg-brand-950/30"
        : "border-[var(--line-subtle)] bg-[var(--surface-card)]"}`}
    >
      <div>
        {/* Top tags row */}
        <div className="flex items-center justify-between gap-2 mb-3">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--surface-subtle)] text-[var(--ink-muted)] border border-[var(--line-subtle)]">
            <BookOpen aria-hidden="true" className="w-3 h-3" />
            {next ? "Next exam" : `Paper ${paperNum}`}
          </span>

          {status && (
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${status === "Today" || status === "In progress"
                ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                : "border-[var(--line-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-muted)]"}`}
            >
              {status}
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
            <Clock aria-hidden="true" className="w-4 h-4 text-[var(--ink-strong)] shrink-0" />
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
  );

  const scheduledCount = preparedItems.length;
  const hasNoExamTypes = (schedule.availableEvents?.length ?? 0) === 0;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Exam Items Grid */}
      {scheduledCount === 0 ? (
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
          {active.length > 0 && <div className={grid}>{active.map(renderCard)}</div>}
          {completed.length > 0 && (
            <details key={JSON.stringify([schedule.registrationid, schedule.exameventid, schedule.semester, schedule.event])}
              className="group rounded-2xl border border-[var(--line-subtle)] bg-[var(--surface-card)]">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-semibold text-[var(--ink-strong)] focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
                Completed exams ({completed.length})
                <ChevronDown aria-hidden="true" className="size-4 transition-transform duration-200 ease-out group-open:rotate-180" />
              </summary>
              <div className={`${grid} p-4 pt-1`}>{completed.map(renderCard)}</div>
            </details>
          )}
        </>
      )}
    </div>
  );
};
