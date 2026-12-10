"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CheckCircle2,
  TrendingUp,
  CalendarCheck,
  Settings,
} from "lucide-react";
import { handleTabListKeyDown } from "@/hooks/useDialogFocusTrap";

import {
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
      href: "/dashboard",
      label: DASHBOARD_NAV_LABELS.attendance,
      icon: <CheckCircle2 className="w-5 h-5" />,
    },
    {
      id: "performance",
      href: "/dashboard#performance",
      label: DASHBOARD_NAV_LABELS.performance,
      icon: <TrendingUp className="w-5 h-5" />,
    },
    {
      id: "exam",
      href: "/dashboard#exam",
      label: DASHBOARD_NAV_LABELS.exam,
      icon: <CalendarCheck className="w-5 h-5" />,
    },
    {
      id: "settings",
      href: "/dashboard#settings",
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
        className="grid grid-cols-4 items-center max-w-lg mx-auto"
      >
        {navItems.map((item) => {
          const isActive = isDashboardNavActive(item.id, pathname, activeTab);

          const className = `flex flex-col items-center justify-center py-1.5 px-1 min-h-[48px] rounded-xl transition-colors duration-150 relative touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)] ${isActive
              ? "text-[var(--ink-strong)] dark:text-white font-bold"
              : "text-[var(--ink-muted)] hover:text-[var(--ink-strong)] font-medium"
            }`;

          const content = (
            <>
              <div
                aria-hidden="true"
                className={`p-1 rounded-lg transition-[background-color,transform] duration-150 ease-out ${isActive ? "bg-brand-50 dark:bg-neutral-800 scale-105" : ""
                  }`}
              >
                {item.icon}
              </div>
              <span className="text-[10px] tracking-tight mt-0.5">{item.label}</span>
              <span aria-hidden="true" className={`absolute bottom-0 size-1.5 rounded-full bg-brand-600 dark:bg-white transition-opacity duration-150 ${isActive ? "opacity-100" : "opacity-0"}`} />
            </>
          );

          if (onTabChange) {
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
