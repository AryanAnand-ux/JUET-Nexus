import { parseExamDateTime } from "./portalExam.ts";
import type {
  AttendanceRecord,
  AttendanceDetailItem,
  AttendanceDetailsResponse,
} from "@/types";
import { PortalError, NetworkError, RequestTimeoutError } from "./errors.ts";

export interface PortalSubjectRow {
  subjectid?: string;
  /** Display string, e.g. "NANO SCIENCE(PH303)". */
  subjectcode?: string;
  individualsubjectcode?: string;
  /** Combined lecture+tutorial percentage (portal's spelling). */
  LTpercantage?: number;
  Lpercentage?: number;
  Tpercentage?: number;
  Ppercentage?: number;
  Lsubjectcomponentid?: string;
  Tsubjectcomponentid?: string;
  Psubjectcomponentid?: string;
  [key: string]: unknown;
}

export interface PortalLogRow {
  datetime?: string;
  present?: string;
  classtype?: string;
  attendanceby?: string;
  [key: string]: unknown;
}

export interface PortalRegistration {
  registrationid?: string;
  registrationcode?: string;
  registrationdesc?: string;
  registrationdatefrom?: number;
  registrationdateto?: number | string;
  [key: string]: unknown;
}

export interface AttendanceContext {
  instituteid: string;
  stynumber: string;
  registrationid: string;
  registrationcode: string;
}

export interface SubjectComponents {
  L?: string;
  T?: string;
  P?: string;
}

export interface SubjectRef {
  subject: string;
  subjectid: string;
  individualsubjectcode: string;
  components: SubjectComponents;
}

export interface AttendanceTransport {
  postPortal(
    path: string,
    payload: Record<string, unknown>,
    options?: { timeout?: number; signal?: AbortSignal }
  ): Promise<unknown>;
}

// Portal endpoints are named opposite to what they return.
const SUBJECT_LIST_PATH = "/StudentClassAttendance/getstudentattendancedetail";
const CLASS_LOG_PATH = "/StudentClassAttendance/getstudentsubjectpersentage";
const SEMESTERCODES_PATH = "/studentcommonsontroller/getsemestercode-exammarks";

const DETAIL_SCHEME = "campuslynx://attendance/detail?";

const COMPONENT_TYPES: Array<{ key: keyof SubjectComponents; label: string }> = [
  { key: "L", label: "Lecture" },
  { key: "T", label: "Tutorial" },
  { key: "P", label: "Practical" },
];

function safeFloat(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? n : 0;
}

function isTransientNetworkError(err: unknown): boolean {
  if (err instanceof RequestTimeoutError) return false;
  if (err instanceof NetworkError) return true;
  if (err instanceof PortalError && err.code === "NETWORK_ERROR") return true;
  const msg =
    err instanceof Error
      ? err.message
      : String((err as { message?: unknown })?.message ?? "");
  return /network|offline|unreachable|ECONN|reset/i.test(msg);
}
function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Parse DD/MM/YYYY into a YYYYMMDD sort key using arithmetic (avoids timezone shifts; 0 if unparseable). */
export function parseDateForSort(dateStr: string): number {
  const match = String(dateStr).match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (!match) return 0;
  const day   = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const year  = parseInt(match[3], 10);
  if (day < 1 || day > 31 || month < 1 || month > 12 || year < 2000) return 0;
  return year * 10000 + month * 100 + day;
}

/** Strip trailing parenthesised subject code, e.g. "NANO SCIENCE(PH303)" -> "NANO SCIENCE". */
export function displaySubjectName(raw: string): string {
  const cleaned = String(raw ?? "").trim().replace(/\s+/g, " ");
  return cleaned.replace(/\s*\([^()]*\)\s*$/, "");
}

/** Split comma-separated component ids so cmpidkey receives one entry each. */
function componentIdsFor(raw: string): string[] {
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

function extractResponse(payload: unknown, path: string): Record<string, unknown> {
  const envelope = payload as any;
  const response = envelope?.response;
  if (
    envelope?.status?.responseStatus === "Success" &&
    response &&
    typeof response === "object"
  ) {
    return response as Record<string, unknown>;
  }

  const is401 =
    envelope?.status === 401 ||
    envelope?.error === "Unauthorized" ||
    (envelope?.status?.errors && /unauthorized|session expired/i.test(String(envelope.status.errors)));

  const errors = envelope?.status?.errors ?? envelope?.error ?? envelope?.message;
  throw new PortalError(
    `The portal refused ${path}${errors ? `: ${String(errors)}` : "."}`,
    is401 ? 401 : 502,
    payload
  );
}

/**
 * The portal answers a component with no classes held with a Failure envelope
 * (e.g. "NO Attendance Found") rather than an empty list; match on message so
 * genuine failures like expired tokens still throw.
 */
function isNoRecordsFailure(payload: unknown): boolean {
  const envelope = payload as any;
  const errors = envelope?.status?.errors ?? envelope?.errors ?? envelope?.status?.message ?? envelope?.message;
  const messages = Array.isArray(errors) ? errors : errors ? [errors] : [];
  return messages.some((message) =>
    /no attendance|no record|no data|no subject|not found|records? not available/i.test(String(message))
  );
}

/** Map summary percentages; raw class counts stay 0 until derived from day-by-day logs. */
export function mapAttendanceSummary(
  rows: PortalSubjectRow[],
  ctx: AttendanceContext
): AttendanceRecord[] {
  const records: AttendanceRecord[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const subject = displaySubjectName(String(row.subjectcode ?? ""));
    if (!subject) continue;
    const codePart = String(row.individualsubjectcode ?? row.subjectid ?? "")
      .trim()
      .toUpperCase();
    const namePart = subject.toLowerCase().replace(/[^a-z0-9]/g, "");
    const normKey = codePart ? `${codePart}:${namePart}` : namePart;
    if (seen.has(normKey)) continue;
    seen.add(normKey);

    const lecturePercent = round1(safeFloat(row.Lpercentage));
    const tutorialPercent = round1(safeFloat(row.Tpercentage));
    const practicalPercent = round1(safeFloat(row.Ppercentage));
    const hasLT = Boolean(row.Lsubjectcomponentid || row.Tsubjectcomponentid);
    const overallPercentage = hasLT
      ? round1(safeFloat(row.LTpercantage))
      : (practicalPercent > 0 ? practicalPercent : round1(safeFloat(row.LTpercantage)));

    records.push({
      subject,
      percentage: overallPercentage,
      lecturePercent,
      tutorialPercent,
      practicalPercent,
      classesHeld: 0,
      classesAttended: 0,
      safeBunksLeft: 0,
      detailLink: buildDetailLink(ctx, {
        L: row.Lsubjectcomponentid,
        T: row.Tsubjectcomponentid,
        P: row.Psubjectcomponentid,
        subjectid: row.subjectid,
        individualsubjectcode: row.individualsubjectcode,
        percentage: overallPercentage,
      }),
    });
  }

  return records;
}

export function buildDetailLink(
  ctx: AttendanceContext,
  subject: {
    subjectid?: string;
    individualsubjectcode?: string;
    L?: string;
    T?: string;
    P?: string;
    percentage?: number;
  }
): string {
  const params = new URLSearchParams({
    subjectid: subject.subjectid ?? "",
    code: subject.individualsubjectcode ?? "",
    reg: ctx.registrationid,
    regcode: ctx.registrationcode,
    sty: ctx.stynumber,
    inst: ctx.instituteid,
  });
  if (subject.percentage !== undefined) params.set("pct", String(subject.percentage));
  if (subject.L) params.set("l", subject.L);
  if (subject.T) params.set("t", subject.T);
  if (subject.P) params.set("p", subject.P);
  return `${DETAIL_SCHEME}${params.toString()}`;
}

export interface ParsedDetailRef extends AttendanceContext {
  subjectid: string;
  individualsubjectcode: string;
  components: SubjectComponents;
  officialPercentage?: number;
}

export function parseDetailLink(link: string | null | undefined): ParsedDetailRef | null {
  if (!link || !link.startsWith(DETAIL_SCHEME)) return null;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const q = url.searchParams;
  const subjectid = q.get("subjectid") ?? "";
  const registrationid = q.get("reg") ?? "";
  const registrationcode = q.get("regcode") ?? "";
  const stynumber = q.get("sty") ?? "";
  const instituteid = q.get("inst") ?? "";
  if (!subjectid || !registrationid) return null;
  const components: SubjectComponents = {};
  const l = q.get("l");
  const t = q.get("t");
  const p = q.get("p");
  if (l) components.L = l;
  if (t) components.T = t;
  if (p) components.P = p;
  const pctStr = q.get("pct");
  const officialPercentage = pctStr !== null ? safeFloat(pctStr) : undefined;
  return {
    subjectid,
    individualsubjectcode: q.get("code") ?? "",
    registrationid,
    registrationcode,
    stynumber,
    instituteid,
    components,
    officialPercentage,
  };
}

/** Returns null for rows without Present/Absent status (skips duty leave etc. rather than guessing). */
export function mapAttendanceLog(
  row: PortalLogRow,
  type: string
): AttendanceDetailItem | null {
  const date = String(row.datetime ?? "").trim();
  const rawPresent = row.present ?? (row as any).attendance ?? (row as any).status;
  const rawStatus = String(rawPresent ?? "").trim().toLowerCase();
  if (!date || !rawStatus) return null;

  const isPresent =
    rawStatus === "present" ||
    rawStatus === "p" ||
    rawStatus.startsWith("pres");
  const isAbsent =
    rawStatus === "absent" ||
    rawStatus === "a" ||
    rawStatus.startsWith("abs");
  if (!isPresent && !isAbsent) return null;

  return {
    date,
    status: isPresent ? "Present" : "Absent",
    type,
  };
}

export async function fetchRegistrationsOrdered(
  transport: AttendanceTransport,
  instituteid: string
): Promise<PortalRegistration[]> {
  const response = extractResponse(
    await transport.postPortal(SEMESTERCODES_PATH, { instituteid }),
    SEMESTERCODES_PATH
  );
  const list = Array.isArray(response.semestercode)
    ? (response.semestercode as PortalRegistration[])
    : [];
  const withIds = list.filter((r) => r?.registrationid);
  if (!withIds.length) {
    throw new PortalError(
      `The portal returned no semestercode registrations for ${SEMESTERCODES_PATH}.`,
      502
    );
  }
  const endTime = (reg: PortalRegistration) => {
    const value = reg.registrationdateto;
    if (!value) return 0;
    return Number(value) || parseExamDateTime(String(value))?.getTime() || 0;
  };
  return withIds.sort((a, b) => endTime(b) - endTime(a));
}

export async function fetchLatestRegistration(
  transport: AttendanceTransport,
  instituteid: string
): Promise<PortalRegistration> {
  const ordered = await fetchRegistrationsOrdered(transport, instituteid);
  return ordered[0];
}

export async function fetchAttendanceSummary(
  transport: AttendanceTransport,
  ctx: AttendanceContext
): Promise<AttendanceRecord[]> {
  const makeCall = () =>
    transport.postPortal(SUBJECT_LIST_PATH, {
      instituteid: ctx.instituteid,
      stynumber: ctx.stynumber,
      registrationid: ctx.registrationid,
      registrationcode: ctx.registrationcode,
    });

  let payload: unknown;
  try {
    payload = await makeCall();
  } catch (err: any) {
    // Retry once on transient socket/network resets, but NOT on timeouts
    // (retrying a 15s timeout doubles the wait to 30s).
    if (isTransientNetworkError(err)) {
      try {
        payload = await makeCall();
      } catch (retryErr: unknown) {
        throw retryErr;
      }
    } else {
      throw err;
    }
  }

  if (isNoRecordsFailure(payload)) {
    return [];
  }

  const response = extractResponse(payload, SUBJECT_LIST_PATH);
  const rows = Array.isArray(response.studentattendancelist)
    ? (response.studentattendancelist as PortalSubjectRow[])
    : [];
  return mapAttendanceSummary(rows, ctx);
}

export interface ComponentLogCache {
  get(componentKey: string): AttendanceDetailItem[] | undefined;
  set(componentKey: string, logs: AttendanceDetailItem[]): void;
}

export async function fetchAttendanceDetail(
  transport: AttendanceTransport,
  ctx: AttendanceContext,
  subject: SubjectRef & { officialPercentage?: number },
  options?: {
    signal?: AbortSignal;
    componentCache?: ComponentLogCache;
    bypassComponentCache?: boolean;
  }
): Promise<AttendanceDetailsResponse> {
  const logs: AttendanceDetailItem[] = [];

  const activeComponents = COMPONENT_TYPES.filter(
    ({ key }) => Boolean(subject.components[key])
  );

  const componentPromises = activeComponents.map(async ({ key, label }) => {
    const componentid = subject.components[key]!;
    const compKey = `${ctx.registrationid}:${subject.subjectid}:${key}:${componentid}`;
    if (!options?.bypassComponentCache) {
      const cachedLogs = options?.componentCache?.get(compKey);
      if (cachedLogs) {
        return cachedLogs;
      }
    }

    const makeRequest = () =>
      transport.postPortal(
        CLASS_LOG_PATH,
        {
          instituteid: ctx.instituteid,
          subjectid: subject.subjectid,
          registrationid: ctx.registrationid,
          cmpidkey: componentIdsFor(componentid).map((subjectcomponentid) => ({ subjectcomponentid })),
          subjectcode: subject.individualsubjectcode,
          registrationcode: ctx.registrationcode,
        },
        options?.signal ? { signal: options.signal } : undefined
      );

    let payload: unknown;
    try {
      payload = await makeRequest();
    } catch (err: any) {
      if (options?.signal?.aborted || err?.name === "AbortError") {
        throw err;
      }
      if (err instanceof PortalError && err.httpStatus === 404) {
        options?.componentCache?.set(compKey, []);
        return [];
      }
      if (isTransientNetworkError(err)) {
        try {
          payload = await makeRequest();
        } catch (retryErr: any) {
          if (options?.signal?.aborted || retryErr?.name === "AbortError") {
            throw retryErr;
          }
          if (retryErr instanceof PortalError && retryErr.httpStatus === 404) {
            options?.componentCache?.set(compKey, []);
            return [];
          }
          throw retryErr;
        }
      } else {
        throw err;
      }
    }
    // A component with no classes ever held comes back as a Failure, not an
    // empty list. That is zero attendance, not a broken request.
    const response = isNoRecordsFailure(payload) ? {} : extractResponse(payload, CLASS_LOG_PATH);
    const rows = Array.isArray(response.studentAttdsummarylist)
      ? (response.studentAttdsummarylist as PortalLogRow[])
      : [];
    const compLogs: AttendanceDetailItem[] = [];
    for (const row of rows) {
      const mapped = mapAttendanceLog(row, label);
      if (mapped) compLogs.push(mapped);
    }
    options?.componentCache?.set(compKey, compLogs);
    return compLogs;
  });

  const results = await Promise.allSettled(componentPromises);

  const errors: any[] = [];
  let successCount = 0;

  for (let i = 0; i < results.length; i++) {
    const res = results[i];
    if (res.status === "fulfilled") {
      logs.push(...res.value);
      successCount++;
    } else {
      errors.push(res.reason);
      console.warn(
        `[AttendanceDetail] Component fetch failed for ${activeComponents[i].label}:`,
        res.reason?.message || res.reason
      );
    }
  }

  // Fail if any component failed so partial logs are never cached or shown as complete
  if (errors.length > 0) {
    throw errors[0] || new Error("Failed to fetch attendance details");
  }

  // Sort merged logs newest-first; Array.sort stability preserves L→T→P order within the same date.
  logs.sort((a, b) => parseDateForSort(b.date) - parseDateForSort(a.date));

  // Match LTpercantage basis: exclude practicals from counts when L/T logs exist
  // (otherwise simulating an attended class appears to drop the percentage).
  const lectureOrTutorialLogs = logs.filter(
    (l) => l.type === "Lecture" || l.type === "Tutorial"
  );
  const countedLogs = lectureOrTutorialLogs.length > 0 ? lectureOrTutorialLogs : logs;

  const classesHeld = countedLogs.length;
  const classesAttended = countedLogs.filter((l) => l.status === "Present").length;
  const hasOfficial =
    typeof subject.officialPercentage === "number" &&
    Number.isFinite(subject.officialPercentage) &&
    subject.officialPercentage >= 0;
  const percentage = hasOfficial
    ? subject.officialPercentage!
    : classesHeld > 0
      ? round1((classesAttended / classesHeld) * 100)
      : 0;

  return {
    subject: subject.subject,
    classesHeld,
    classesAttended,
    percentage,
    logs,
  };
}
