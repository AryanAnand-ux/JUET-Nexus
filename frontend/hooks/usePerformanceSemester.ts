"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { UseDashboardReturn } from "./useDashboard";
import { fetchSemesterMarks } from "@/lib/portalDashboard";
import { getBuffer, getEncrypted, postEncrypted } from "@/lib/portalClient";
import { getCached, hydrateCacheKeyFromIdb, isFresh, requestFeature, sessionCacheKey } from "@/lib/featureCache";
import { SessionExpiredError, toUiError } from "@/lib/errors";
import { loadSession } from "@/lib/session";

type Marks = Awaited<ReturnType<typeof fetchSemesterMarks>>;

export function usePerformanceSemester(dashboard: UseDashboardReturn, enrollment: string | null, enabled: boolean) {
  const [choice, setChoice] = useState<{ enrollment: string; id: string }>();
  const registrations = dashboard.data?.marksRegistrations;
  const latest = registrations?.[0];
  const selected = (choice?.enrollment === enrollment && registrations?.find(r => r.registrationid === choice?.id)) || latest;
  const historical = enabled && selected && selected.registrationid !== latest?.registrationid;
  const key = historical && enrollment ? sessionCacheKey("marks", enrollment, selected.registrationid) : "";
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
      const cached = await hydrateCacheKeyFromIdb<Marks>(key, enrollment);
      if (request !== version.current) return false;
      if (!force && cached && (isFresh(cached) || !navigator.onLine)) return true;
      const result = await requestFeature(key, async signal => {
        const session = loadSession();
        if (session?.enrollment.trim().toUpperCase() !== enrollment.trim().toUpperCase() || !session?.token) {
          throw new SessionExpiredError();
        }
        const marks = await fetchSemesterMarks({
          getEncrypted,
          postEncrypted: (path, payload) => postEncrypted(path, payload, { signal }),
          getBuffer: path => getBuffer(path, { signal }),
        }, session, { registrationid: id, registrationcode: code, registrationdesc: description });
        if (signal.aborted || loadSession()?.enrollment !== session.enrollment) throw new SessionExpiredError();
        return marks;
      });
      return !result.marksPartial;
    } catch (error) {
      if (request === version.current) setStatus({ key, loading: false, error: toUiError(error, "Could not load this semester's marks.") });
      return false;
    } finally {
      if (request === version.current) setStatus(prev => prev?.loading ? { ...prev, loading: false } : prev);
    }
  }, [key, id, code, description, enrollment]);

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

  const cache = key ? getCached<Marks>(key) : null;
  const error = status?.key === key ? status.error : null;
  const data = dashboard.data;
  return {
    ...dashboard,
    ...(key && data ? {
      data: { ...data, detailedMarks: cache?.data.detailedMarks ?? [], performance: {
        ...data.performance,
        recentMarks: cache?.data.recentMarks ?? [],
        marksRegistrationId: id,
        marksSemester: code || description || id,
        marksPartial: cache?.data.marksPartial,
        marksFetchedAt: cache?.ts,
      } },
      error,
      isLoading: !cache && !error,
      isRefreshing: status?.key === key && status.loading,
      invalidateCache: () => load(true),
      refresh: async () => { await load(true); },
    } : {}),
    registrations,
    selectedId: selected?.registrationid,
    selectSemester: (id: string) => { if (enrollment) setChoice({ enrollment, id }); },
  };
}
