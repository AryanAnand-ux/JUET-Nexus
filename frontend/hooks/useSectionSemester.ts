"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { UseDashboardReturn } from "./useDashboard";
import { fetchSemesterMarks } from "@/lib/portalDashboard";
import { getBuffer, getPortal, postPortal } from "@/lib/portalClient";
import { getCached, hydrateCacheKeyFromIdb, isFresh, requestFeature, sessionCacheKey } from "@/lib/featureCache";
import { SessionExpiredError, toUiError } from "@/lib/errors";
import { loadSession } from "@/lib/session";
import { fetchAttendanceSummary, parseDetailLink } from "@/lib/portalAttendance";
import { eligibleRegistrations } from "@/lib/portalExam";
import type { AttendanceRecord } from "@/types";

type Marks = Awaited<ReturnType<typeof fetchSemesterMarks>>;

export function useSectionSemester(dashboard: UseDashboardReturn, enrollment: string | null, enabled: boolean, section: "marks" | "attendance" = "marks") {
  const [choices, setChoices] = useState<Partial<Record<typeof section, { enrollment: string; id: string }>>>({});
  const choice = choices[section];
  const data = dashboard.data;
  const currentSemester = data?.student.semester;
  const anchor = data?.marksRegistrations?.[0];
  const attendance = section === "attendance";
  const rows = attendance ? data?.attendanceRegistrations : data?.marksRegistrations;
  const registrations = eligibleRegistrations(rows ?? [], currentSemester, anchor);
  const loadedId = attendance ? parseDetailLink(data?.attendance[0]?.detailLink)?.registrationid ?? registrations[0]?.registrationid : anchor?.registrationid;
  const selected = (choice?.enrollment === enrollment && registrations.find(r => r.registrationid === choice?.id))
    || registrations.find(r => r.registrationid === loadedId) || registrations[0];
  const historical = enabled && selected && selected.registrationid !== loadedId;
  const key = historical && enrollment ? sessionCacheKey(section, enrollment, selected.registrationid) : "";
  const id = selected?.registrationid;
  const code = selected?.registrationcode;
  const description = selected?.registrationdesc;
  const version = useRef<symbol | null>(null);
  const [status, setStatus] = useState<{ key: string; loading: boolean; error: UseDashboardReturn["error"] }>();

  const load = useCallback(async (force = false) => {
    if (!key || !id || !enrollment) return false;
    const request = Symbol();
    version.current = request;
    setStatus({ key, loading: true, error: null });
    try {
      const cached = await hydrateCacheKeyFromIdb<Marks | AttendanceRecord[]>(key, enrollment);
      if (request !== version.current) return false;
      if (!force && cached && (isFresh(cached) || !navigator.onLine)) return true;
      const result = await requestFeature(key, async signal => {
        const session = loadSession();
        if (session?.enrollment.trim().toUpperCase() !== enrollment.trim().toUpperCase() || !session?.token) {
          throw new SessionExpiredError();
        }
        const transport = {
          getPortal,
          postPortal: (path: string, payload: Record<string, unknown>) => postPortal(path, payload, { signal }),
          getBuffer: (path: string) => getBuffer(path, { signal }),
        };
        const result = attendance
          ? await fetchAttendanceSummary(transport, { instituteid: session.instituteid, registrationid: id, registrationcode: code ?? "", stynumber: currentSemester! })
          : await fetchSemesterMarks(transport, session, { registrationid: id, registrationcode: code, registrationdesc: description });
        if (signal.aborted || loadSession()?.enrollment !== session.enrollment) throw new SessionExpiredError();
        return result;
      });
      return Array.isArray(result) || !result.marksPartial;
    } catch (error) {
      if (request === version.current) setStatus({ key, loading: false, error: toUiError(error, "Could not load this semester.") });
      return false;
    } finally {
      if (request === version.current) setStatus(prev => prev?.loading ? { ...prev, loading: false } : prev);
    }
  }, [key, id, code, description, enrollment, attendance, currentSemester]);

  useEffect(() => {
    if (!key) return;
    const revalidate = () => { if (!document.hidden) void load(); };
    void load();
    window.addEventListener("online", revalidate);
    document.addEventListener("visibilitychange", revalidate);
    return () => {
      version.current = null;
      window.removeEventListener("online", revalidate);
      document.removeEventListener("visibilitychange", revalidate);
    };
  }, [key, load]);

  const cache = key && !attendance ? getCached<Marks>(key) : null;
  const attendanceCache = key && attendance ? getCached<AttendanceRecord[]>(key) : null;
  const error = status?.key === key ? status.error : null;
  return {
    ...dashboard,
    ...(key && data ? {
      data: attendance ? { ...data, attendance: attendanceCache?.data ?? [] } : { ...data, detailedMarks: cache?.data.detailedMarks ?? [], performance: {
        ...data.performance,
        recentMarks: cache?.data.recentMarks ?? [],
        marksRegistrationId: id,
        marksSemester: code || description || id,
        marksPartial: cache?.data.marksPartial,
        marksFetchedAt: cache?.ts,
      } },
      error,
      isLoading: !cache && !attendanceCache && !error,
      isRefreshing: status?.key === key && status.loading,
      invalidateCache: () => load(true),
      refresh: async () => { await load(true); },
    } : {}),
    registrations,
    selectedId: selected?.registrationid,
    selectSemester: (id: string) => { if (enrollment) setChoices(prev => ({ ...prev, [section]: { enrollment, id } })); },
  };
}
