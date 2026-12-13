"use client";

/**
 * Mounted in the dashboard layout to keep the CampusLynx JWT alive across subpages.
 */

import { useEffect } from "react";
import { loadSession } from "@/lib/session";
import { useSessionKeepAlive } from "@/hooks/useSessionKeepAlive";

export function DashboardSessionKeeper() {
  useSessionKeepAlive(true);
  // A different account in another tab must also replace this tab's mounted student data.
  useEffect(() => {
    const owner = loadSession()?.enrollment.trim().toUpperCase();
    const checkOwner = () => {
      const active = loadSession()?.enrollment.trim().toUpperCase();
      if (active !== owner) window.location.replace(active ? "/dashboard" : "/login");
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "juet.session" || event.key === null) checkOwner();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", checkOwner);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", checkOwner);
    };
  }, []);
  return null;
}
