import type { MarksRegistration } from "@/types";
import { getCached, isFresh, requestFeature, sessionCacheKey } from "./featureCache";
import { fetchRegistrationsOrdered } from "./portalAttendance";
import { getPortal, postPortal } from "./portalClient";
import { fetchAttendanceContext, marksRegistrations } from "./portalDashboard";
import { loadSession, type JuetSession } from "./session";
import { SessionExpiredError } from "./errors";

export interface StudentSemesters {
  currentSemester: string;
  registrations: MarksRegistration[];
}

export function getStudentSemesters(session: JuetSession, force: boolean): Promise<StudentSemesters> {
  const key = sessionCacheKey("semesters", session.enrollment);
  const cached = getCached<StudentSemesters>(key);
  if (!force && cached && isFresh(cached)) return Promise.resolve(cached.data);
  return requestFeature(key, async signal => {
    const transport = { getPortal, postPortal: (path: string, body: Record<string, unknown>) => postPortal(path, body, { signal }) };
    const [context, terms] = await Promise.allSettled([
      fetchAttendanceContext(transport, session, session),
      fetchRegistrationsOrdered(transport, session.instituteid),
    ]);
    if (context.status === "rejected") throw context.reason;
    if (terms.status === "rejected") throw terms.reason;
    const { profile } = context.value;
    if (profile.enrollment.toUpperCase() !== session.enrollment.toUpperCase() || loadSession()?.enrollment !== session.enrollment) throw new SessionExpiredError();
    return { currentSemester: profile.stynumber, registrations: marksRegistrations(terms.value) };
  });
}
