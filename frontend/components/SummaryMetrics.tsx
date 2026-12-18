import type { ReactNode } from "react";

export function SummaryMetrics({ metrics }: { metrics: ReadonlyArray<readonly [string, ReactNode]> }) {
  const compact = metrics.length === 4;
  return (
    <dl className={`grid gap-px overflow-hidden rounded-2xl border border-[var(--line-subtle)] bg-[var(--line-subtle)] ${compact ? "grid-cols-[1fr_1fr_1fr_1.35fr] sm:grid-cols-4" : "grid-cols-2"}`}>
      {metrics.map(([label, value]) => (
        <div key={label} className={`flex min-w-0 flex-col bg-[var(--surface-card)] sm:px-5 ${compact ? "px-2 py-2.5 sm:py-3" : "px-4 py-3.5"}`}>
          <dt className={`text-[10px] font-semibold uppercase text-[var(--ink-muted)] ${compact ? "leading-tight tracking-wide" : "tracking-[0.16em]"}`}>{label}</dt>
          <dd className={`mt-auto pt-1 font-extrabold tabular-nums text-[var(--ink-strong)] sm:text-xl ${compact ? "whitespace-nowrap text-base" : "text-lg"}`}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
