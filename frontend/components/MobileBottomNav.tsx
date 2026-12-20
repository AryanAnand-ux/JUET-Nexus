"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CheckCircle2,
  TrendingUp,
  Award,
  CalendarCheck,
  Settings,
} from "lucide-react";
import { handleTabListKeyDown } from "@/hooks/useDialogFocusTrap";

import {
  DASHBOARD_NAV_HREFS,
  DASHBOARD_NAV_LABELS,
  isDashboardNavActive,
  type DashboardTabId,
} from "@/utils/dashboardNav";

export type { DashboardTabId };
export { DASHBOARD_NAV_LABELS, isDashboardNavActive };

interface NavItem {
  id: DashboardTabId;
  href: string;
  label: string;
  icon: React.ReactNode;
}

export function MobileBottomNav({
  activeTab,
  onTabChange,
}: {
  activeTab?: DashboardTabId;
  onTabChange?: (tab: DashboardTabId) => void;
} = {}) {
  const pathname = usePathname();

  const navItems: NavItem[] = [
    {
      id: "attendance",
      href: DASHBOARD_NAV_HREFS.attendance,
      label: DASHBOARD_NAV_LABELS.attendance,
      icon: <CheckCircle2 className="w-5 h-5" />,
    },
    {
      id: "performance",
      href: DASHBOARD_NAV_HREFS.performance,
      label: DASHBOARD_NAV_LABELS.performance,
      icon: <TrendingUp className="w-5 h-5" />,
    },
    {
      id: "grades",
      href: DASHBOARD_NAV_HREFS.grades,
      label: DASHBOARD_NAV_LABELS.grades,
      icon: <Award className="w-5 h-5" />,
    },
    {
      id: "exam",
      href: DASHBOARD_NAV_HREFS.exam,
      label: DASHBOARD_NAV_LABELS.exam,
      icon: <CalendarCheck className="w-5 h-5" />,
    },
    {
      id: "settings",
      href: DASHBOARD_NAV_HREFS.settings,
      label: DASHBOARD_NAV_LABELS.settings,
      icon: <Settings className="w-5 h-5" />,
    },
  ];

  return (
    <nav
      aria-label="Mobile Navigation"
      className="fixed bottom-0 left-0 right-0 z-40 md:hidden bg-[var(--surface-card)]/95 backdrop-blur-md border-t border-[var(--line-subtle)] shadow-elevated px-2 pt-1.5 pb-[max(0.6rem,env(safe-area-inset-bottom))] transition-colors duration-200"
    >
      <div
        role={onTabChange ? "tablist" : undefined}
        className="grid grid-cols-5 items-center max-w-lg mx-auto"
      >
        {navItems.map((item) => {
          const isActive = isDashboardNavActive(item.id, pathname, activeTab);

          const className = `flex flex-col items-center justify-center py-1.5 px-0 sm:px-1 min-w-0 min-h-[48px] rounded-xl transition-colors duration-150 relative touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)] ${isActive
              ? "text-brand-600 dark:text-white font-bold"
              : "text-[var(--ink-muted)] hover:text-[var(--ink-strong)] font-medium"
            }`;

          const content = (
            <>
              <div
                aria-hidden="true"
                className={`p-1 rounded-lg transition-all ${isActive ? "bg-brand-50 dark:bg-neutral-800 scale-105" : ""
                  }`}
              >
                {item.icon}
              </div>
              <span className="max-w-full break-words text-center text-[10px] tracking-tight mt-0.5">{item.label}</span>
              {isActive && (
                <span className="absolute bottom-0 w-1.5 h-1.5 rounded-full bg-brand-600 dark:bg-white" />
              )}
            </>
          );

          if (onTabChange && item.id !== "grades") {
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onTabChange(item.id)}
                onKeyDown={(e) => handleTabListKeyDown(e, "horizontal")}
                className={className}
              >
                {content}
              </button>
            );
          }

          return (
            <Link
              key={item.id}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={className}
            >
              {content}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
