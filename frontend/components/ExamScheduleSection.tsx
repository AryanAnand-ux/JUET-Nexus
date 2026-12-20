"use client";

import React from "react";
import { SemesterHeading } from "./SemesterHeading";
import type { ExamScheduleResponse, MarksRegistration } from "@/types";
import { ErrorBanner } from "@/components/ErrorBanner";
import { ExamFilterChips } from "@/components/ExamFilterChips";
import { ExamSchedule } from "@/components/ExamSchedule";
import { Typing } from "@/components/loading-ui/typing";

export interface ExamScheduleSectionProps {
  currentSemester?: string;
  currentRegistration?: MarksRegistration;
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
  currentSemester,
  currentRegistration,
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
  const availableSemesters = examData?.availableSemesters ?? [];
  const availableEvents = examData?.availableEvents ?? [];
  const activeSemesterId = selectedSemesterId || examData?.registrationid || "";

  return (
    <div className="space-y-4 sm:space-y-6">
      <div>
        {backLink}
        <SemesterHeading
          title="Exam Schedule"
          as={headingAs}
          currentSemester={examData?.currentSemester ?? currentSemester}
          currentRegistration={currentRegistration}
          registrations={availableSemesters}
          selectedId={activeSemesterId}
          selectSemester={onSelectSemester}
          disabled={isLoading}
        />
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
      ) : !error ? (
        <div className="rounded-3xl border border-dashed border-[var(--line-subtle)] bg-[var(--surface-card)] p-8 text-center sm:p-12">
          <h2 className="text-base font-bold text-[var(--ink-strong)]">
            No Exam Data Found
          </h2>
          <p className="text-xs text-[var(--ink-muted)] mt-1">
            Could not retrieve exam schedule for the current session.
          </p>
        </div>
      ) : null}
    </div>
  );
};
