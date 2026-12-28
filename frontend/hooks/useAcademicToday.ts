"use client";

import { useEffect, useState } from "react";
import { academicToday } from "@/lib/academicCalendar";

// The academic day changes at midnight IST, independently of portal sync times.
export function useAcademicToday(): string {
  const [today, setToday] = useState(() => academicToday());

  useEffect(() => {
    let timer: number | undefined;
    const sync = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      const day = academicToday(now);
      setToday(day);
      const nextMidnight = Date.parse(`${day}T00:00:00+05:30`) + 86_400_000;
      timer = window.setTimeout(sync, nextMidnight - now);
    };

    sync();
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return today;
}
