"use client";

import React from "react";
import type { ExamScheduleResponse } from "@/types";
import { ErrorBanner } from "@/components/ErrorBanner";
import { ExamFilterChips } from "@/components/ExamFilterChips";
import { ExamSchedule } from "@/components/ExamSchedule";
import { Typing } from "@/components/loading-ui/typing";

export interface ExamScheduleSectionProps {
  examData: ExamScheduleResponse | null;
  isLoading: boolean;
  isRefreshing?: boolean;
  error: { message: string; code?: string } | null;
  courseMap: Record<string, string>;
  selectedSemesterId: string;
  selectedEventId: string;
  onSelectSemester: (semesterId: string) => void;
  onSelectEvent: (eventId: string) => void;
  onRetry: () => void;
  onLogin?: () => void;
  backLink?: React.ReactNode;
  headingAs?: "h1" | "h2";
}

const ExamLoadingSkeleton: React.FC = () => (
  <div className="space-y-6">
    <div className="flex flex-col items-center justify-center gap-3 py-8 text-[var(--ink-muted)]">
      <Typing size="lg" duration={0.9} className="text-[var(--accent-text)]" />
      <p className="text-sm font-medium tracking-wide animate-pulse">
        Loading exam schedule…
      </p>
    </div>
    <div className="h-40 rounded-3xl bg-[var(--surface-subtle)] border border-[var(--line-subtle)] animate-pulse" />
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <div
          key={i}
          className="border border-[var(--line-subtle)] bg-[var(--surface-subtle)] rounded-2xl h-44 animate-pulse"
        />
      ))}
    </div>
  </div>
);

export const ExamScheduleSection: React.FC<ExamScheduleSectionProps> = ({
  examData,
  isLoading,
  isRefreshing = false,
  error,
  courseMap,
  selectedSemesterId,
  selectedEventId,
  onSelectSemester,
  onSelectEvent,
  onRetry,
  onLogin,
  backLink,
  headingAs = "h1",
}) => {
  const HeadingTag = headingAs;
  const availableSemesters = examData?.availableSemesters ?? [];
  const availableEvents = examData?.availableEvents ?? [];
  const activeSemesterId = selectedSemesterId || examData?.registrationid || "";

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-end justify-between gap-3">
        <div>
          {backLink}
          <HeadingTag className="text-2xl font-editorial-italic font-normal text-[var(--ink-strong)]">
            Exam Schedule
          </HeadingTag>
        </div>

        {availableSemesters.length > 1 ? (
          <div className="flex min-w-0 max-w-full items-center gap-2 self-start sm:self-auto">
            <label
              htmlFor="exam-semester-select"
              className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-muted)]"
            >
              Semester
            </label>
            <select
              id="exam-semester-select"
              aria-label="Semester"
              value={activeSemesterId}
              disabled={isLoading}
              onChange={(e) => onSelectSemester(e.target.value)}
              className="min-w-0 min-h-11 md:min-h-0 rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-card)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-strong)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)] disabled:opacity-60 cursor-pointer"
            >
              {availableSemesters.map((sem) => (
                <option key={sem.registrationid} value={sem.registrationid}>
                  {sem.registrationdesc || sem.registrationid}
                </option>
              ))}
            </select>
          </div>
        ) : availableSemesters.length === 1 ? (
          <span className="inline-flex max-w-full break-words rounded-full border border-[var(--line-subtle)] bg-[var(--surface-card)] px-3 py-1 text-[11px] font-semibold text-[var(--ink-muted)] self-start sm:self-auto">
            {availableSemesters[0].registrationdesc ||
              availableSemesters[0].registrationid}
          </span>
        ) : null}
      </div>

      {error && <ErrorBanner error={error} onRetry={onRetry} onLogin={onLogin} />}

      {examData && availableEvents.length > 0 && (
        <ExamFilterChips
          events={availableEvents}
          selectedEventId={selectedEventId}
          isLoading={isLoading}
          onSelect={onSelectEvent}
        />
      )}

      {isLoading && !examData ? (
        <ExamLoadingSkeleton />
      ) : examData ? (
        <ExamSchedule schedule={examData} courseMap={courseMap} />
      ) : error ? null : (
        <div className="rounded-3xl border border-dashed border-[var(--line-subtle)] bg-[var(--surface-card)] p-8 text-center sm:p-12">
          <h2 className="text-base font-bold text-[var(--ink-strong)]">
            No Exam Data Found
          </h2>
          <p className="text-xs text-[var(--ink-muted)] mt-1">
            Could not retrieve exam schedule for the current session.
          </p>
        </div>
      )}
    </div>
  );
};
