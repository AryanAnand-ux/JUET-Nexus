export type DashboardTabId = "attendance" | "performance" | "grades" | "exam" | "settings";

export const DASHBOARD_NAV_LABELS: Record<DashboardTabId, string> = {
  attendance: "Attendance",
  performance: "Performance",
  grades: "Grades",
  exam: "Exams",
  settings: "Settings",
};

export const DASHBOARD_NAV_HREFS: Record<DashboardTabId, string> = {
  attendance: "/dashboard",
  performance: "/dashboard#performance",
  grades: "/dashboard/grades",
  exam: "/dashboard#exam",
  settings: "/dashboard#settings",
};

export function isDashboardNavActive(
  itemId: DashboardTabId,
  pathname: string,
  activeTab?: DashboardTabId
): boolean {
  if (activeTab) return activeTab === itemId;
  if (itemId === "attendance") {
    return pathname === "/dashboard" || pathname.startsWith("/dashboard/subject");
  }
  return pathname === `/dashboard/${itemId}` || pathname.startsWith(`/dashboard/${itemId}/`);
}
