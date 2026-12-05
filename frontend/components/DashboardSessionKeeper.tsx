"use client";

/**
 * Mounted in the dashboard layout to keep the CampusLynx JWT alive across subpages.
 */

import { useSessionKeepAlive } from "@/hooks/useSessionKeepAlive";

export function DashboardSessionKeeper() {
  useSessionKeepAlive(true);
  return null;
}
