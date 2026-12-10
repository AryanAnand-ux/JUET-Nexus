"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { Settings, RefreshCw, WifiOff } from "lucide-react";
import {
  DASHBOARD_NAV_LABELS,
  MobileBottomNav,
  isDashboardNavActive,
  type DashboardTabId,
} from "./MobileBottomNav";
import { handleTabListKeyDown } from "@/hooks/useDialogFocusTrap";
import { PwaInstallBanner } from "./PwaInstallBanner";
import { useAttendancePrefetch } from "@/hooks/useAttendancePrefetch";
import { getCached, sessionCacheKey } from "@/lib/featureCache";

export interface DashboardLayoutProps {
  children: React.ReactNode;
  studentName: string;
  enrollment: string;
  attendanceRecords?: import("@/types").AttendanceRecord[];
  onRefresh?: () => void;
  isRefreshing?: boolean;
  activeTab?: DashboardTabId;
  onTabChange?: (tab: DashboardTabId) => void;
  lastSyncedAt?: Date | number | null;
}

interface SyncButtonProps {
  variant: "desktop" | "mobile";
  sidebarCollapsed?: boolean;
  onRefresh: () => void;
  isRefreshing: boolean;
  prefetchStatus: import("@/hooks/useAttendancePrefetch").AttendancePrefetchStatus;
}

const SyncButtonWithPrefetch: React.FC<SyncButtonProps> = ({
  variant,
  sidebarCollapsed = false,
  onRefresh,
  isRefreshing,
  prefetchStatus,
}) => {
  const isSyncing = isRefreshing || prefetchStatus.isPrefetching;

  const syncLabel = prefetchStatus.isPrefetching && prefetchStatus.total > 0
    ? `Syncing ${prefetchStatus.completed}/${prefetchStatus.total}`
    : isSyncing
      ? "Refreshing…"
      : "Refresh";

  if (variant === "mobile") {
    return (
      <button
        type="button"
        onClick={onRefresh}
        disabled={isSyncing}
        aria-busy={isSyncing}
        aria-label={syncLabel}
        title={syncLabel}
        className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-strong)] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors active:scale-95 disabled:opacity-50 touch-manipulation cursor-pointer"
      >
        <RefreshCw
          aria-hidden="true"
          className={clsx(
            "w-4 h-4 transition-transform duration-500 text-[var(--ink-strong)]",
            isSyncing && "animate-spin"
          )}
        />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={isSyncing}
      aria-busy={isSyncing}
      className={clsx(
        "w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13px] font-medium transition-colors text-[var(--ink-muted)] hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-[var(--ink-strong)]",
        sidebarCollapsed && "justify-center"
      )}
      title={sidebarCollapsed ? syncLabel : undefined}
    >
      <RefreshCw className={clsx("w-4 h-4 shrink-0 transition-transform duration-500", isSyncing && "animate-spin")} />
      {!sidebarCollapsed && (
        <span className="truncate flex-1">{syncLabel}</span>
      )}
    </button>
  );
};

function formatLastSynced(ts: Date | number | null | undefined): string | null {
  if (!ts) return null;
  const date = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `Today at ${time}`;
  const day = date.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${day}, ${time}`;
}

const OfflineBanner: React.FC<{
  enrollment: string;
  lastSyncedAt?: Date | number | null;
}> = ({ enrollment, lastSyncedAt }) => {
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    const sync = () => setIsOffline(navigator.onLine === false);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  if (!isOffline) return null;

  const fallbackTs =
    !lastSyncedAt && enrollment
      ? getCached(sessionCacheKey("dashboard", enrollment))?.ts ?? null
      : null;
  const formattedSync = formatLastSynced(lastSyncedAt ?? fallbackTs);

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-4 flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-700 dark:text-amber-300"
    >
      <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>
        You are offline — showing cached data
        {formattedSync ? ` (last synced ${formattedSync}).` : "."}
      </span>
    </div>
  );
};

export const DashboardLayout: React.FC<DashboardLayoutProps> = ({
  children,
  studentName,
  enrollment,
  attendanceRecords,
  onRefresh,
  isRefreshing = false,
  activeTab,
  onTabChange,
  lastSyncedAt,
}) => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const pathname = usePathname();
  // Only run background attendance detail prefetch on the active Attendance dashboard
  // view so Exam Schedule, Subject Detail, and Grades requests stay uncontested.
  const enablePrefetch =
    pathname === "/dashboard" && (!activeTab || activeTab === "attendance");
  const prefetchStatus = useAttendancePrefetch(
    attendanceRecords,
    enrollment,
    enablePrefetch
  );
  const sidebarRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);

  // Helper to get initials for avatar
  const getInitials = (name: string) => {
    if (!name) return "JN";
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return parts[0].substring(0, 2).toUpperCase();
  };

  const navItems: Array<{
    id: DashboardTabId;
    href: string;
    label: string;
    icon: React.ReactNode;
  }> = [
      {
        id: "attendance",
        href: "/dashboard",
        label: DASHBOARD_NAV_LABELS.attendance,
        icon: (
          <svg aria-hidden="true" className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ),
      },
      {
        id: "performance",
        href: "/dashboard#performance",
        label: DASHBOARD_NAV_LABELS.performance,
        icon: (
          <svg aria-hidden="true" className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
          </svg>
        ),
      },
      {
        id: "exam",
        href: "/dashboard#exam",
        label: DASHBOARD_NAV_LABELS.exam,
        icon: (
          <svg aria-hidden="true" className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        ),
      },
      {
        id: "settings",
        href: "/dashboard#settings",
        label: DASHBOARD_NAV_LABELS.settings,
        icon: <Settings aria-hidden="true" className="w-5 h-5 shrink-0" />,
      },
    ];

  return (
    <div className="flex h-screen supports-[height:100dvh]:h-[100dvh] bg-[var(--surface-page)] font-nunito overflow-hidden transition-colors duration-200">

      {/* Sidebar Panel */}
      <aside
        ref={sidebarRef}
        className={clsx(
          "hidden md:flex fixed inset-y-0 left-0 z-50 md:static flex-col bg-[var(--surface-card)] border-r border-[var(--line-subtle)] transition-[width] duration-200 ease-out",
          // Desktop/tablet sidebar state — changes via the explicit toggle button
          sidebarCollapsed ? "md:w-20" : "md:w-56 lg:w-64"
        )}
      >
        {/* Brand Header */}
        <div className={clsx(
          "border-b border-[var(--line-subtle)] flex items-center justify-between transition-[padding] duration-200 ease-out",
          sidebarCollapsed ? "p-4 justify-center" : "p-6"
        )}>
          {!sidebarCollapsed ? (
            <div className="flex items-center gap-3 min-w-0">
              <img src="/icon-192x192.png" alt="" className="h-9 w-9 rounded-xl shrink-0" />
              <span className="font-nunito text-xl font-extrabold tracking-tight text-[var(--ink-strong)] truncate">
                JUET <span className="text-[var(--ink-strong)]">Nexus</span>
              </span>
            </div>
          ) : (
            <img src="/icon-192x192.png" alt="JUET Nexus" className="h-10 w-10 rounded-xl" />
          )}
        </div>

        {/* User Card */}
        <div className={clsx(
          "border-b border-[var(--line-subtle)] transition-[padding] duration-200 ease-out",
          sidebarCollapsed ? "p-4 text-center" : "p-6"
        )}>
          {sidebarCollapsed ? (
            <div className="flex flex-col items-center">
              <div className="w-10 h-10 rounded-full bg-[var(--surface-subtle)] border border-[var(--line-subtle)] text-[var(--ink-strong)] font-bold flex items-center justify-center text-sm shadow-sm" title={studentName}>
                {getInitials(studentName)}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-brand-100 dark:bg-brand-500/20 text-[var(--ink-strong)] font-bold flex items-center justify-center text-sm shrink-0 shadow-sm">
                {getInitials(studentName)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[var(--ink-strong)] truncate" title={studentName}>
                  {studentName}
                </p>
                {enrollment && (
                  <p className="text-xs text-[var(--ink-muted)] truncate font-mono">
                    {enrollment}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 p-4 overflow-y-auto" aria-label="Dashboard sections">
          <div
            role={onTabChange ? "tablist" : undefined}
            aria-orientation={onTabChange ? "vertical" : undefined}
            className="space-y-1.5"
          >
            {navItems.map((item) => {
              const isActive = isDashboardNavActive(item.id, pathname, activeTab);
              const cls = clsx(
                "w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13px] font-medium tracking-wide transition-all text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)]",
                isActive
                  ? "bg-midnight dark:bg-neutral-800 text-white shadow-sm"
                  : "text-[var(--ink-muted)] hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-[var(--ink-strong)]",
                sidebarCollapsed && "justify-center"
              );
              if (onTabChange) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => onTabChange(item.id)}
                    onKeyDown={(e) => handleTabListKeyDown(e, "vertical")}
                    className={cls}
                    title={sidebarCollapsed ? item.label : undefined}
                  >
                    {item.icon}
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              }
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cls}
                  title={sidebarCollapsed ? item.label : undefined}
                >
                  {item.icon}
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}
          </div>
        </nav>

        {/* Footer: Refresh + explicit collapse toggle (Desktop/Tablet sidebar) */}
        <div className="border-t border-[var(--line-subtle)] p-4 hidden md:block space-y-3">
          {onRefresh && (
            <SyncButtonWithPrefetch
              variant="desktop"
              sidebarCollapsed={sidebarCollapsed}
              onRefresh={onRefresh}
              isRefreshing={isRefreshing}
              prefetchStatus={prefetchStatus}
            />
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            className="w-full min-h-[44px] flex items-center justify-center py-2 px-3 rounded-xl text-[var(--ink-muted)] hover:text-[var(--ink-strong)] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            <svg
              aria-hidden="true"
              className={clsx("w-5 h-5 transition-transform duration-300", sidebarCollapsed && "rotate-180")}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
            </svg>
          </button>
        </div>
      </aside>

      {/* Main Workspace Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Mobile Top Header */}
        <header className="md:hidden flex items-center justify-between px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] bg-[var(--surface-card)] border-b border-[var(--line-subtle)] shrink-0 z-20">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon-192x192.png" alt="" className="h-7 w-7 rounded-lg shrink-0" />
            <span className="font-nunito text-base font-extrabold tracking-tight text-[var(--ink-strong)] truncate">
              JUET <span className="text-[var(--ink-strong)]">Nexus</span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {enrollment && (
              <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-[var(--surface-subtle)] text-[var(--ink-muted)] border border-[var(--line-subtle)]">
                {enrollment}
              </span>
            )}
            {onRefresh && (
              <SyncButtonWithPrefetch
                variant="mobile"
                onRefresh={onRefresh}
                isRefreshing={isRefreshing}
                prefetchStatus={prefetchStatus}
              />
            )}
          </div>
        </header>

        {/* Content body */}
        <main id="main-content" tabIndex={-1} className="flex-1 overflow-auto bg-[var(--surface-page)] p-4 md:p-6 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:pb-6 touch-scroll-momentum transition-colors duration-200">
          <div ref={contentRef} className={clsx("max-w-7xl mx-auto", !onTabChange && "panel-enter")}>
            <OfflineBanner enrollment={enrollment} lastSyncedAt={lastSyncedAt} />
            <PwaInstallBanner />
            {children}
          </div>
        </main>
      </div>

      {/* Fixed bottom navigation for mobile */}
      <MobileBottomNav activeTab={activeTab} onTabChange={onTabChange} />
    </div>
  );
};

DashboardLayout.displayName = "DashboardLayout";
