import { DashboardLayout } from "@/components/DashboardLayout";
import { Typing } from "@/components/loading-ui/typing";

export default function GradesLoading() {
  return (
    <DashboardLayout studentName="Student" enrollment="">
      <div className="space-y-6">
        <div className="flex flex-col items-center justify-center gap-3 py-12 text-[var(--ink-muted)]">
          <Typing size="lg" duration={0.9} className="text-[var(--accent-text)]" />
          <p className="text-sm font-medium tracking-wide animate-pulse">
            Loading your grades…
          </p>
        </div>
        <div className="h-20 rounded-2xl bg-[var(--surface-subtle)] animate-pulse" />
        <div className="h-48 rounded-2xl bg-[var(--surface-subtle)] animate-pulse" />
      </div>
    </DashboardLayout>
  );
}
