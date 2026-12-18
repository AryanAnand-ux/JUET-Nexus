"use client";

import { useState } from "react";
import type { GradeCardResponse } from "@/types";
import { SemesterHeading } from "./SemesterHeading";
import { SummaryMetrics } from "./SummaryMetrics";

export function GradeCard({ grades }: { grades: GradeCardResponse[] }) {
  const [selectedId, setSelectedId] = useState("");
  const options = grades.map(card => ({
    registrationid: card.semester,
    registrationdesc: `Sem ${card.semester}`,
  }));
  const card = grades.find(grade => grade.semester === selectedId) ?? grades[0];
  if (!card) return <p className="py-6 text-sm text-[var(--ink-muted)]">No grade cards have been published yet.</p>;

  const subjects = card.subjects;
  const credits = subjects.length && subjects.every(s => s.credits != null)
    ? subjects.reduce((sum, s) => sum + (s.credits ?? 0), 0) : "—";
  const cleared = subjects.filter(s => s.status.toLowerCase() === "pass" ||
    (s.grade && s.status.toLowerCase() !== "fail" && !["F", "FAIL", "AB"].includes(s.grade.toUpperCase()))).length;
  const metrics = [
    ["SGPA", card.sgpa ? card.sgpa.toFixed(2) : "—"],
    ["CGPA", card.cgpa ? card.cgpa.toFixed(2) : "—"],
    ["Credits", credits],
    ["Courses cleared", cleared + " / " + subjects.length],
  ] as const;

  return (
    <section className="space-y-4 text-[var(--ink-strong)]">
      <SemesterHeading title="Gradebook" as="h1" currentSemester={String(grades.length)} registrations={options} selectedId={card.semester}
        selectSemester={setSelectedId} />
      <SummaryMetrics metrics={metrics} />
      <table className="w-full table-fixed text-left text-xs sm:text-sm">
        <caption className="sr-only">Course grades for {card.semester}</caption>
        <thead className="border-b border-[var(--line-subtle)] text-[var(--ink-muted)]">
          <tr>{["Course", "Credits", "Grade", "Grade point"].map(label =>
            <th scope="col" key={label} className="w-[17%] px-1 py-2 text-right font-medium first:w-[49%] first:text-left">{label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-[var(--line-subtle)] tabular-nums">
          {subjects.map((s, index) => <tr key={s.subjectcode + "-" + index}>
            <th scope="row" className="break-words px-1 py-2.5 pr-2 font-medium">{s.subjectdesc || "Untitled course"}
              <span className="block text-xs font-normal text-[var(--ink-muted)]">{s.subjectcode}</span>
            </th>
            <td className="px-1 text-right">{s.credits ?? "—"}</td>
            <td className="px-1 text-right font-semibold">{s.grade || "—"}</td>
            <td className="px-1 text-right">{s.gradepoint || (s.status.toLowerCase() === "fail" ? 0 : "—")}</td>
          </tr>)}
          {!subjects.length && <tr><td colSpan={4} className="py-6 text-center text-[var(--ink-muted)]">
            No course grades have been published yet.
          </td></tr>}
        </tbody>
      </table>
    </section>
  );
}
