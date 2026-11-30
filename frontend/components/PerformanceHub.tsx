/**
 * Performance Hub Component
 * Marks & Evaluations with canvas-level score cards, live filters, a compact
 * summary, and exam / subject grouping views.
 */

"use client";

import React, { useState, useMemo } from "react";
import type { PerformanceData, DetailedCourseMarks } from "@/types";
import {
  formatMarkValue,
  groupMarksBySubject,
  summarizeMarks,
  sumComponentMaxima,
  type MarkItem,
} from "@/lib/marksHelpers";
import { ClipboardList } from "lucide-react";
import {
  selectAssessmentComponent,
  type AssessmentType,
} from "@/lib/assessmentMapping";
import { FilterPills } from "./FilterPills";

export { matchesAssessment } from "@/lib/assessmentMapping";
export type { AssessmentType } from "@/lib/assessmentMapping";

export const ASSESSMENT_OPTIONS: {
  id: AssessmentType;
  label: string;
  fullLabel: string;
}[] = [
  { id: "ALL", label: "All", fullLabel: "All Evaluations" },
  { id: "T1", label: "T1", fullLabel: "Test 1 (T1)" },
  { id: "P1", label: "P1", fullLabel: "Practical 1 (P1)" },
  { id: "T2", label: "T2", fullLabel: "Test 2 (T2)" },
  { id: "P2", label: "P2", fullLabel: "Practical 2 (P2)" },
  { id: "T3", label: "T3", fullLabel: "Test 3 (T3)" },
];

export interface PerformanceHubProps {
  performance: PerformanceData;
  detailedMarks?: DetailedCourseMarks[];
}

type ViewMode = "exam" | "subject";

function examLabelFor(item: MarkItem, assessment: AssessmentType): string {
  const name = item.assessmentName?.trim();
  if (name) return name.toUpperCase();
  if (assessment !== "ALL") {
    return (
      ASSESSMENT_OPTIONS.find((option) => option.id === assessment)?.fullLabel ?? assessment
    ).toUpperCase();
  }
  return "MARKS";
}

function cardMetaFor(item: MarkItem, assessment: AssessmentType): string {
  const tag = examLabelFor(item, assessment);
  const code = item.code?.trim().toUpperCase();
  return code ? `${code} · ${tag}` : tag;
}

interface ScoreCardProps {
  title: string;
  meta: string;
  obtained?: number | null;
  max?: number | null;
  children?: React.ReactNode;
}

/** A single canvas-level score card. */
const ScoreCard: React.FC<ScoreCardProps> = ({ title, meta, obtained, max, children }) => {
  return (
    <section className="mb-3 rounded-2xl border border-[var(--line-subtle)] bg-[var(--surface-card)] shadow-none transition-colors hover:border-[var(--ink-muted)]">
      <div className="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h4
            className="truncate text-sm font-extrabold uppercase tracking-[0.08em] text-[var(--ink-strong)]"
            title={title}
          >
            {title}
          </h4>
          <p
            className="mt-1 truncate font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-muted)] tabular-nums"
            title={meta}
          >
            {meta}
          </p>
        </div>

        <span className="shrink-0 rounded-full border border-[var(--line-subtle)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-extrabold text-[var(--ink-strong)] tabular-nums">
          <strong>{formatMarkValue(obtained)}</strong>
          <span className="ml-1 font-semibold text-[var(--ink-muted)]">
            / {formatMarkValue(max)}
          </span>
        </span>
      </div>

      {children}
    </section>
  );
};

const PerformanceHubComponent: React.FC<PerformanceHubProps> = ({
  performance,
  detailedMarks = [],
}) => {
  const [selectedAssessment, setSelectedAssessment] = useState<AssessmentType>("ALL");
  const [viewMode, setViewMode] = useState<ViewMode>("exam");

  const courseIndex = useMemo(() => {
    const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const byLower = new Map<string, DetailedCourseMarks>();
    const byClean = new Map<string, DetailedCourseMarks>();
    for (const m of detailedMarks || []) {
      byLower.set(m.subject.trim().toLowerCase(), m);
      byClean.set(clean(m.subject), m);
    }
    return { byLower, byClean, clean };
  }, [detailedMarks]);

  const assessmentItems = useMemo<MarkItem[]>(() => {
    const findCourse = (subject: string) =>
      courseIndex.byLower.get(subject.trim().toLowerCase()) ||
      courseIndex.byClean.get(courseIndex.clean(subject));

    if (selectedAssessment === "ALL") {
      // Prefer individual exam components when available: they power both views
      // and prevent the same mark being counted twice.
      const componentRows: MarkItem[] = [];
      for (const course of detailedMarks || []) {
        for (const component of course.components || []) {
          componentRows.push({
            subject: course.subject,
            code: course.code,
            obtained: component.obtained,
            max: component.max,
            assessmentName: component.name,
          });
        }
      }
      if (componentRows.length > 0) return componentRows;

      if (performance.recentMarks && performance.recentMarks.length > 0) {
        return performance.recentMarks.map((mark) => {
          const matchingCourse = findCourse(mark.subject);
          return {
            subject: mark.subject,
            code: mark.code || matchingCourse?.code,
            obtained: mark.marks,
            max: mark.max,
            assessmentName: mark.event || undefined,
          };
        });
      }
      return (detailedMarks || []).map((m) => ({
        subject: m.subject,
        code: m.code,
        obtained: m.total,
        max: sumComponentMaxima(m.components),
      }));
    }

    // Specific evaluation: T1, P1, T2, P2, T3
    const matched: MarkItem[] = [];

    for (const course of detailedMarks || []) {
      if (!course.components || course.components.length === 0) continue;
      const comp = selectAssessmentComponent(
        course.components,
        selectedAssessment
      );

      if (comp) {
        matched.push({
          subject: course.subject,
          code: course.code,
          obtained: comp.obtained,
          max: comp.max,
          assessmentName: comp.name,
        });
      }
    }

    // Use recent marks only when detailed marks produced no matches.
    if (matched.length === 0 && performance.recentMarks && performance.recentMarks.length > 0) {
      for (const mark of performance.recentMarks) {
        const recentComponent = selectAssessmentComponent(
          [{ name: mark.event || "" }],
          selectedAssessment
        );
        if (!recentComponent) continue;

        const matchingCourse = findCourse(mark.subject);
        matched.push({
          subject: mark.subject,
          code: mark.code || matchingCourse?.code,
          obtained: mark.marks,
          max: mark.max,
          assessmentName: mark.event || "T1",
        });
      }
    }

    return matched;
  }, [selectedAssessment, performance.recentMarks, detailedMarks, courseIndex]);

  const summary = useMemo(() => summarizeMarks(assessmentItems), [assessmentItems]);

  const subjectGroups = useMemo(() => {
    return groupMarksBySubject(assessmentItems);
  }, [assessmentItems]);

  const hasAnyMarks =
    (performance.recentMarks && performance.recentMarks.length > 0) || detailedMarks.length > 0;
  const filterLabel =
    ASSESSMENT_OPTIONS.find((option) => option.id === selectedAssessment)?.fullLabel ??
    selectedAssessment;

  return (
    <>
      {/* Two-column live summary */}
      <section className="mb-3 grid grid-cols-2 overflow-hidden rounded-2xl border border-[var(--line-subtle)] bg-[var(--surface-card)]">
        <div className="border-r border-[var(--line-subtle)] px-4 py-3.5 sm:px-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--ink-muted)]">
            Total Scored
          </p>
          <p className="mt-1 text-lg font-extrabold tabular-nums text-[var(--ink-strong)] sm:text-xl">
            {formatMarkValue(summary.scored)}
            <span className="ml-1.5 text-sm font-semibold text-[var(--ink-muted)] sm:text-base">
              / {formatMarkValue(summary.maximum)}
            </span>
          </p>
        </div>
        <div className="px-4 py-3.5 sm:px-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--ink-muted)]">
            Overall Percentage
          </p>
          <p className="mt-1 text-lg font-extrabold tabular-nums text-[var(--ink-strong)] sm:text-xl">
            {summary.percentage === null ? "—" : `${formatMarkValue(summary.percentage)}%`}
          </p>
        </div>
      </section>

      {/* View toggle — active option is high-contrast inverted */}
      <div className="mb-3">
        <div
          role="group"
          aria-label="Marks view"
          className="inline-flex rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-subtle)] p-1"
        >
          {(["exam", "subject"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              aria-pressed={viewMode === mode}
              className={`rounded-lg border px-3.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                viewMode === mode
                  ? "border-[var(--ink-strong)] bg-[var(--ink-strong)] text-[var(--surface-page)]"
                  : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-strong)]"
              }`}
            >
              {mode === "exam" ? "By Exam" : "By Subject"}
            </button>
          ))}
        </div>
      </div>

      {/* Horizontal filter pills — shared universal design with Exam */}
      <FilterPills
        options={ASSESSMENT_OPTIONS.map((option) => ({
          id: option.id,
          label: option.label,
          title: option.fullLabel,
        }))}
        selectedId={selectedAssessment}
        onSelect={setSelectedAssessment}
        className="mb-4"
      />

      {!hasAnyMarks ? (
        <section className="rounded-2xl border border-[var(--line-subtle)] bg-[var(--surface-card)] p-8 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--line-subtle)] bg-[var(--surface-subtle)]">
            <ClipboardList className="h-5 w-5 text-[var(--ink-muted)]" />
          </div>
          <p className="text-sm font-semibold text-[var(--ink-strong)]">No marks published yet</p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-[var(--ink-muted)]">
            The university portal has not released evaluation marks for the current semester.
          </p>
        </section>
      ) : assessmentItems.length === 0 ? (
        <section className="rounded-2xl border border-[var(--line-subtle)] bg-[var(--surface-card)] p-8 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--line-subtle)] bg-[var(--surface-subtle)]">
            <ClipboardList className="h-5 w-5 text-[var(--ink-muted)]" />
          </div>
          <p className="text-sm font-semibold text-[var(--ink-strong)]">
            No marks published for {filterLabel}
          </p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-[var(--ink-muted)]">
            The university portal has not released results for this evaluation yet.
          </p>
        </section>
      ) : viewMode === "exam" ? (
        assessmentItems.map((item, index) => (
          <ScoreCard
            key={`${item.code || item.subject}-${item.assessmentName || "mark"}-${index}`}
            title={item.subject}
            meta={cardMetaFor(item, selectedAssessment)}
            obtained={item.obtained}
            max={item.max}
          />
        ))
      ) : (
        subjectGroups.map((group) => {
          const groupSummary = summarizeMarks(group.items);
          const percentageLabel =
            groupSummary.percentage === null
              ? "OVERALL —"
              : `${formatMarkValue(groupSummary.percentage)}% OVERALL`;
          const code = group.code?.trim().toUpperCase();

          return (
            <ScoreCard
              key={`${group.subject}-${group.code || ""}`}
              title={group.subject}
              meta={code ? `${code} · ${percentageLabel}` : percentageLabel}
              obtained={groupSummary.scored}
              max={groupSummary.maximum}
            >
              <div className="divide-y divide-[var(--line-subtle)] border-t border-[var(--line-subtle)]">
                {group.items.map((item, index) => (
                  <div
                    key={`${item.assessmentName || "mark"}-${index}`}
                    className="flex items-center justify-between gap-3 px-4 py-2 sm:px-5"
                  >
                    <span className="truncate font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-muted)] tabular-nums">
                      {examLabelFor(item, selectedAssessment)}
                    </span>
                    <span className="shrink-0 text-xs font-extrabold text-[var(--ink-strong)] tabular-nums">
                      {formatMarkValue(item.obtained)}
                      <span className="ml-1 font-semibold text-[var(--ink-muted)]">
                        / {formatMarkValue(item.max)}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </ScoreCard>
          );
        })
      )}
    </>
  );
};

export const PerformanceHub = React.memo(PerformanceHubComponent);
PerformanceHub.displayName = "PerformanceHub";
