export function shouldRefreshDashboardOnNavigation(
  navigationType: string | null | undefined
): boolean {
  return navigationType !== "back_forward";
}
