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
  matchesAssessment,
  type AssessmentType,
  summarizeMarks,
  type MarkItem,
} from "@/lib/marksHelpers";
import { ClipboardList } from "lucide-react";
import { FilterPills } from "./FilterPills";

export const ASSESSMENT_OPTIONS: { id: AssessmentType; label: string; fullLabel: string }[] = [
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
          <h2
            className="truncate text-sm font-extrabold uppercase tracking-[0.08em] text-[var(--ink-strong)]"
            title={title}
          >
            {title}
          </h2>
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

  const allItems = useMemo<MarkItem[]>(() => {
    const components = detailedMarks.flatMap((course) => course.components.map((component) => ({
      subject: course.subject,
      code: course.code,
      obtained: component.obtained,
      max: component.max > 0 ? component.max : undefined,
      assessmentName: component.name,
    })));
    if (components.length) return components;
    return (performance.recentMarks ?? []).map((mark) => ({
      subject: mark.subject, code: mark.code, assessmentName: mark.event,
      obtained: mark.marks, max: mark.max,
    }));
  }, [detailedMarks, performance.recentMarks]);

  const assessmentItems = useMemo(() => allItems.filter((item) =>
    matchesAssessment(item.assessmentName ?? "", selectedAssessment)
  ), [allItems, selectedAssessment]);

  const summary = useMemo(() => summarizeMarks(assessmentItems), [assessmentItems]);

  const subjectGroups = useMemo(() => {
    const groups = new Map<string, { subject: string; code?: string; items: MarkItem[] }>();
    for (const item of assessmentItems) {
      const key = (item.code || item.subject).trim().toLowerCase() || item.subject;
      let group = groups.get(key);
      if (!group) {
        group = { subject: item.subject, code: item.code, items: [] };
        groups.set(key, group);
      }
      group.items.push(item);
    }
    return Array.from(groups.values());
  }, [assessmentItems]);

  const hasAnyMarks =
    allItems.length > 0;
  const filterLabel =
    ASSESSMENT_OPTIONS.find((option) => option.id === selectedAssessment)?.fullLabel ??
    selectedAssessment;

  return (
    <>
      {performance.marksPartial && (
        <p className="mb-3 text-sm text-[var(--ink-muted)]">The portal could not confirm every assessment. Totals use the marks shown.</p>
      )}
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
            <ClipboardList aria-hidden="true" className="h-5 w-5 text-[var(--ink-muted)]" />
          </div>
          <p className="text-sm font-semibold text-[var(--ink-strong)]">No marks published yet</p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-[var(--ink-muted)]">
            The university portal has not released evaluation marks for this semester.
          </p>
        </section>
      ) : assessmentItems.length === 0 ? (
        <section className="rounded-2xl border border-[var(--line-subtle)] bg-[var(--surface-card)] p-8 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--line-subtle)] bg-[var(--surface-subtle)]">
            <ClipboardList aria-hidden="true" className="h-5 w-5 text-[var(--ink-muted)]" />
          </div>
          <p className="text-sm font-semibold text-[var(--ink-strong)]">
            No marks published for {filterLabel}
          </p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-[var(--ink-muted)]">
            The university portal has not released results for this evaluation yet.
          </p>
        </section>
      ) : selectedAssessment !== "ALL" ? (
        assessmentItems.map((item, index) => (
          <ScoreCard
            key={`${item.code || item.subject}-${item.assessmentName || index}`}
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
