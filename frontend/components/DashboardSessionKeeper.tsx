"use client";

/**
 * Mounted in the dashboard layout to keep the CampusLynx JWT alive across subpages.
 */

import { useEffect } from "react";
import { watchDashboardEnrollment } from "@/lib/session";
import { useSessionKeepAlive } from "@/hooks/useSessionKeepAlive";

export function DashboardSessionKeeper() {
  useSessionKeepAlive(true);
  useEffect(() => watchDashboardEnrollment(() => window.location.reload()), []);
  return null;
}
