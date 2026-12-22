"use client";

import { useEffect } from "react";

/**
 * Dark mode is the application theme across all routes.
 */
export function ThemeEnforcer() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("dark");
    root.style.colorScheme = "dark";

    // Retired preference from the previous light/dark toggle.
    try {
      window.localStorage.removeItem("theme-mode");
    } catch {
      /* ignore */
    }
  }, []);

  return null;
}
