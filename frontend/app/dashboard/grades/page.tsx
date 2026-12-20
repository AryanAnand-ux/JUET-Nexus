"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { ErrorBanner } from "@/components/ErrorBanner";
import { useHydrated } from "@/hooks/useHydrated";
import { readCachedDashboard } from "@/hooks/useDashboard";
import { useGrades } from "@/hooks/useGrades";
import { loadSession } from "@/lib/session";
import { GradeCard } from "@/components/GradeCard";
import { logoutAndRedirect } from "@/utils/logout";
import { Award } from "lucide-react";
import { Typing } from "@/components/loading-ui/typing";

const LoadingSkeleton: React.FC = () => (
  <div className="space-y-6">
    <div className="flex flex-col items-center justify-center gap-3 py-8 text-[var(--ink-muted)]">
      <Typing size="lg" duration={0.9} className="text-[var(--accent-text)]" />
      <p className="text-sm font-medium tracking-wide animate-pulse">Loading your grades…</p>
    </div>
    <div className="h-20 bg-[var(--surface-subtle)] animate-pulse" />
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

  const { data: gradesData, isLoading, isRefreshing, cachedAt, error, refresh } = useGrades(
    Boolean(activeEnrollment)
  );

  if (!isHydrated) {
    return (
      <DashboardLayout studentName="Student" enrollment="">
        <LoadingSkeleton />
      </DashboardLayout>
    );
  }

  if (!activeEnrollment) return null;
  const studentName = readCachedDashboard(activeEnrollment)?.data.student.name || "Student";

  return (
    <DashboardLayout
      studentName={studentName}
      enrollment={activeEnrollment}
      onRefresh={refresh}
      isRefreshing={isLoading || isRefreshing}
      lastSyncedAt={cachedAt}
    >
      <div className="space-y-6">
        {!gradesData?.length && <h1 className="section-title flex items-center gap-2.5">
            Gradebook
            <Award aria-hidden="true" className="w-5 h-5 text-brand-600" />
          </h1>}

        {error && (
          <ErrorBanner
            error={error}
            onRetry={() => refresh()}
            onLogin={() => logoutAndRedirect(router)}
          />
        )}

        {isLoading && !gradesData ? (
          <LoadingSkeleton />
        ) : gradesData ? (
          <GradeCard grades={gradesData} />
        ) : (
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
