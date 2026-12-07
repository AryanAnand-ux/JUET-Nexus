export type DashboardTabId = "attendance" | "performance" | "exam" | "settings";

export const DASHBOARD_NAV_LABELS: Record<DashboardTabId, string> = {
  attendance: "Attendance",
  performance: "Performance",
  exam: "Exams",
  settings: "Settings",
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
  if (itemId === "performance") {
    return (
      pathname === "/dashboard/performance" ||
      pathname.startsWith("/dashboard/performance/") ||
      pathname === "/dashboard/grades" ||
      pathname.startsWith("/dashboard/grades/")
    );
  }
  return pathname === `/dashboard/${itemId}` || pathname.startsWith(`/dashboard/${itemId}/`);
}
