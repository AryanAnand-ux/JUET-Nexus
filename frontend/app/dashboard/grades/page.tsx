"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { ErrorBanner } from "@/components/ErrorBanner";
import { useHydrated } from "@/hooks/useHydrated";
import { useGrades } from "@/hooks/useGrades";
import { loadSession } from "@/lib/session";
import { GradeCard } from "@/components/GradeCard";
import { logoutAndRedirect } from "@/utils/logout";
import { ArrowLeft, Award } from "lucide-react";
import Link from "next/link";
import { Typing } from "@/components/loading-ui/typing";

const LoadingSkeleton: React.FC = () => (
  <div className="space-y-6">
    <div className="flex flex-col items-center justify-center gap-3 py-8 text-[var(--ink-muted)]">
      <Typing size="lg" duration={0.9} className="text-[var(--accent-text)]" />
      <p className="text-sm font-medium tracking-wide animate-pulse">Loading your grades…</p>
    </div>
    <div className="flex gap-2">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="h-9 w-24 rounded-2xl bg-[var(--surface-subtle)] border border-[var(--line-subtle)] animate-pulse" />
      ))}
    </div>
    <div className="h-44 rounded-3xl bg-[var(--surface-subtle)] border border-[var(--line-subtle)] animate-pulse" />
    <div className="h-80 rounded-2xl bg-[var(--surface-subtle)] border border-[var(--line-subtle)] animate-pulse" />
  </div>
);

export default function GradesPage() {
  const router = useRouter();
  const isHydrated = useHydrated();
  const [enrollment, setEnrollment] = useState<string | null>(null);

  const activeEnrollment = isHydrated
    ? enrollment || loadSession()?.enrollment || null
    : null;

  useEffect(() => {
    if (!isHydrated) return;
    const session = loadSession();
    if (!session?.token || !session?.enrollment) {
      router.replace("/login");
    } else {
      setEnrollment(session.enrollment);
    }
  }, [router, isHydrated]);

  const { data: gradesData, isLoading, isRefreshing, cachedAt, offlineCopy, error, refresh } = useGrades(
    Boolean(activeEnrollment)
  );

  const studentName = isHydrated && typeof window !== "undefined"
    ? loadSession()?.name || "Student"
    : "Student";

  if (!activeEnrollment) return null;

  return (
    <DashboardLayout
      studentName={studentName}
      enrollment={activeEnrollment}
      onRefresh={refresh}
      isRefreshing={isLoading || isRefreshing}
      lastSyncedAt={cachedAt}
    >
      <div className="space-y-6">
        <div>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ink-body)] hover:text-[var(--ink-strong)] transition-colors w-fit mb-2"
          >
            <ArrowLeft aria-hidden="true" className="w-4 h-4" />
            <span>Back to Dashboard</span>
          </Link>
          <h1 className="text-2xl font-editorial-italic font-normal text-[var(--ink-strong)] flex items-center gap-2.5">
            Gradebook
            <Award aria-hidden="true" className="w-5 h-5 text-[var(--ink-strong)]" />
          </h1>
        </div>

        {offlineCopy && <p role="status" className="text-sm text-[var(--ink-muted)]">You are offline. Showing your saved grade card.</p>}

        {error && (
          <ErrorBanner
            error={error}
            onRetry={() => refresh()}
            onLogin={error.code === "SESSION_EXPIRED" ? () => logoutAndRedirect(router) : undefined}
          />
        )}

        {isLoading && !gradesData ? (
          <LoadingSkeleton />
        ) : gradesData ? (
          <GradeCard grades={gradesData} />
        ) : error ? null : (
          <div className="rounded-3xl border border-dashed border-[var(--line-subtle)] bg-[var(--surface-card)] p-12 text-center">
            <Award aria-hidden="true" className="w-12 h-12 text-[var(--ink-muted)] opacity-50 mx-auto mb-3" />
            <h2 className="text-base font-bold text-[var(--ink-strong)]">
              No Grade Data Found
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-1">
              Could not retrieve grade records for this student.
            </p>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
