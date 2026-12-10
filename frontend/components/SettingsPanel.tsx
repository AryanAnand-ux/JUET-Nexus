"use client";

/**
 * Shared settings UI used by both the embedded dashboard tab and the
 * standalone /dashboard/settings route.
 */

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut, Target, UserRound } from "lucide-react";
import { useAttendanceTarget } from "@/context/AttendanceTargetContext";
import { normalizeAttendanceTarget } from "@/lib/attendanceTarget";

export interface SettingsPanelProps {
  studentName?: string | null;
  enrollment?: string | null;
  branch?: string | null;
  semester?: string | number | null;
  lastSyncedAt?: Date | string | null;
  onLogout: () => void | Promise<void>;
}

const UNAVAILABLE = "Not available";

function displayValue(value?: string | null): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : UNAVAILABLE;
}

function formatSemester(value?: string | number | null): string {
  const raw = value === null || value === undefined ? "" : String(value).trim();
  if (!raw || raw === "0") return UNAVAILABLE;
  return /^\d+$/.test(raw) ? `Semester ${raw}` : raw;
}

function formatSyncTime(value?: Date | string | null): string {
  if (!value) return UNAVAILABLE;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return UNAVAILABLE;
  return date.toLocaleString();
}

function initials(name: string): string {
  if (name === UNAVAILABLE) return "—";
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return parts[0]?.slice(0, 2).toUpperCase() || "—";
}

const ProfileField: React.FC<{ label: string; value: string; mono?: boolean }> = ({
  label,
  value,
  mono = false,
}) => (
  <div className="min-w-0">
    <dt className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--ink-muted)]">
      {label}
    </dt>
    <dd
      className={`mt-1 text-sm font-semibold leading-snug text-[var(--ink-strong)] break-words ${mono ? "font-mono tabular-nums" : ""
        }`}
    >
      {value}
    </dd>
  </div>
);

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  studentName,
  enrollment,
  branch,
  semester,
  lastSyncedAt,
  onLogout,
}) => {
  const router = useRouter();
  const { attendanceTarget, setAttendanceTarget } = useAttendanceTarget();
  const [draftTarget, setDraftTarget] = useState(String(attendanceTarget));
  const [saveStatus, setSaveStatus] = useState<{ error: boolean; text: string } | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    router.prefetch("/login");
  }, [router]);

  useEffect(() => {
    setDraftTarget(String(attendanceTarget));
  }, [attendanceTarget]);

  useEffect(() => {
    setSaveStatus(null);
  }, [draftTarget]);

  const name = displayValue(studentName);
  const rollNumber = displayValue(enrollment);
  const branchLabel = displayValue(branch);
  const semesterLabel = formatSemester(semester);

  const handleSaveTarget = () => {
    const parsed = normalizeAttendanceTarget(draftTarget);
    if (parsed === null) {
      setSaveStatus({ error: true, text: "Enter a target between 1 and 100." });
      return;
    }
    setAttendanceTarget(parsed);
    setSaveStatus({ error: false, text: `Saved. Attendance target is now ${parsed}%.` });
  };

  const handleLogoutClick = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      await onLogout();
    } catch {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Profile */}
      <section className="rounded-[24px] border border-[var(--line-subtle)] bg-[var(--surface-card)] p-5 shadow-card">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-strong)] flex items-center justify-center text-sm font-extrabold shrink-0">
            {initials(name)}
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[var(--ink-strong)] truncate">{name}</h3>
            <p className="text-[11px] text-[var(--ink-muted)] flex items-center gap-1.5">
              <UserRound className="w-3 h-3 shrink-0" /> Signed-in student profile
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-3">
          <ProfileField label="Roll Number" value={rollNumber} mono />
          <ProfileField label="Branch" value={branchLabel} />
          <ProfileField label="Current Semester" value={semesterLabel} />
        </dl>
      </section>

      {/* Preferences */}
      <section className="overflow-hidden rounded-[24px] border border-[var(--line-subtle)] bg-[var(--surface-card)] divide-y divide-[var(--line-subtle)] shadow-card">
        <div className="px-5 py-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-muted)] flex items-center justify-center shrink-0">
                <Target className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--ink-strong)]">
                  Default Attendance Target
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <label className="relative">
                <span className="sr-only">Attendance target percentage</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100}
                  step={1}
                  value={draftTarget}
                  onChange={(event) => setDraftTarget(event.target.value)}
                  className="w-20 min-h-11 md:min-h-0 rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-subtle)] px-3 py-2 pr-7 text-base md:text-sm font-bold text-[var(--ink-strong)] tabular-nums focus:outline-none"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ink-muted)] pointer-events-none">
                  %
                </span>
              </label>
              <button
                type="button"
                onClick={handleSaveTarget}
                className="min-h-11 md:min-h-0 rounded-xl bg-accent-primary px-4 py-2 text-xs font-bold text-white shadow-card transition hover:bg-accent-hover active:scale-95 cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>

          {saveStatus && (
            <p
              role="status"
              className={`mt-2 text-[11px] font-semibold ${saveStatus.error ? "text-rose-500 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"
                }`}
            >
              {saveStatus.text}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={handleLogoutClick}
          disabled={isLoggingOut}
          aria-busy={isLoggingOut}
          className="w-full flex items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-60 cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
            <LogOut className={`w-5 h-5 ${isLoggingOut ? "animate-pulse" : ""}`} />
          </div>
          <span className="text-sm font-semibold text-rose-600 dark:text-rose-400 flex-1">
            {isLoggingOut ? "Signing out…" : "Logout"}
          </span>
        </button>
      </section>

      <footer className="border-t border-[var(--line-subtle)] pt-4 flex items-center justify-between gap-3">
        <p className="text-xs text-[var(--ink-muted)]">
          Last synced: {formatSyncTime(lastSyncedAt)}
        </p>
        <div className="flex items-center gap-2 text-[11px] text-[var(--ink-muted)] opacity-75">
          <span>made with ♥</span>
          <a
            href="https://github.com/AryanAnand-ux/JUET-Nexus"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="JUET Nexus GitHub repository"
            className="inline-flex items-center text-[var(--ink-muted)] hover:text-[var(--ink-strong)] transition-colors"
          >
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              className="h-3.5 w-3.5"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
              />
            </svg>
          </a>
        </div>
      </footer>
    </div>
  );
};

SettingsPanel.displayName = "SettingsPanel";
