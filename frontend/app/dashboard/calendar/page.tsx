"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileText, ArrowUpRight } from "lucide-react";
import { AcademicCalendar } from "@/components/AcademicCalendar";
import { DashboardLayout } from "@/components/DashboardLayout";
import { ACADEMIC_CALENDAR_PDF } from "@/data/academicCalendar2027";
import { useHydrated } from "@/hooks/useHydrated";
import { loadSession } from "@/lib/session";

export default function CalendarPage() {
  const router = useRouter();
  const hydrated = useHydrated();
  const session = hydrated ? loadSession() : null;
  const signedIn = Boolean(session?.token && session.enrollment);

  useEffect(() => {
    if (hydrated && !signedIn) router.replace("/login");
  }, [hydrated, signedIn, router]);

  if (!session || !signedIn) {
    return (
      <div role="status" className="grid min-h-[100dvh] place-items-center text-sm text-[var(--ink-muted)]">
        Checking session…
      </div>
    );
  }

  return (
    <DashboardLayout studentName={session.name || "Student"} enrollment={session.enrollment}>
      <div className="mx-auto max-w-6xl space-y-5">
        <header>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 text-xs">
            <Link href="/dashboard" className="inline-flex min-h-11 items-center gap-2 text-[var(--ink-muted)] hover:text-[var(--ink-strong)]">
              <ArrowLeft aria-hidden="true" className="size-4" />
              Dashboard
            </Link>
            <a
              href={ACADEMIC_CALENDAR_PDF}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-card)] px-3"
            >
              <FileText aria-hidden="true" className="size-4" />
              Official PDF
              <ArrowUpRight aria-hidden="true" className="size-3.5 text-[var(--ink-muted)]" />
              <span className="sr-only"> (opens in a new tab, requires internet)</span>
            </a>
          </div>
          <h1 className="section-title">Academic Calendar</h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">Even semester · January–July 2027</p>
        </header>
        <AcademicCalendar />
      </div>
    </DashboardLayout>
  );
}
