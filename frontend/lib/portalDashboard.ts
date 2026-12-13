/**
 * CampusLynx dashboard provider.
 *
 * Assembles the shared `DashboardResponse` contract from the portal's JSON
 * endpoints so the frontend never knows which backend served it. Every request
 * shape below was taken from the portal's own Angular bundle
 * (`/studentportal/main.*.js`), not guessed, and the parser tests exercise representative response shapes.
 *
 * Endpoint map (all POST unless noted):
 *   studentInfo     /studentsgpacgpa/loadData
 *                     body { instituteid } -> response.studentInfo[0]
 *                     { name, enrollmentno, branchdesc, stynumber, studentid }
 *   registrations   /studentcommonsontroller/getsemestercode-exammarks
 *                     (see fetchLatestRegistration in ./attendance)
 *   attendance      /StudentClassAttendance/getstudentattendancedetail
 *                     (see fetchAttendanceSummary in ./attendance)
 *   marks           /studentsexamview/getstudent-exammarks
 *                     body { instituteid, registrationid, companyid }
 *                     -> response.viewmarksbystudent[]
 *   semesters       /studentsgpacgpa/checkIfstudentmasterexist
 *                     body { instituteid, studentid, name, enrollmentno }
 *                     -> response.studentlov.currentsemester, then
 *                   /studentsgpacgpa/getallsemesterdata
 *                     body { instituteid, studentid, stynumber: currentsemester }
 *                     -> response.semesterList[] { stynumber, sgpa, cgpa, ... }
 *   notices         GET /token/marqeelist -> response.text[]
 *
 * Known gaps, stated plainly rather than faked:
 *   - `getallsemesterdata` answered 500 (SQLGrammarException) for the captured
 *     student with bundle-exact bodies, so `performance.semesters` is usually
 *     empty and SGPA/CGPA read 0. The frontend renders an "unavailable" state
 *     for that case instead of fake zeros. If the portal answers, the rows map
 *     normally -- nothing here needs to change.
 *   - The marquee carries plain strings only (no dates, no links), so notices
 *     degrade to `{ title, date: "", link: "" }`. The portal has no noticeboard.
 *   - The portal exposes no per-subject credits, so `courses[].credits` is 0.
 *     The courses page hides its credits UI when every course reports 0.
 *   - `getstudent-personalinformation` answered 400 with both bundle-exact
 *     bodies, so it is not called; `loadData` already yields name/enrollment/
 *     branch, which is all the contract needs.
 */


import type {
  AttendanceRecord,
  DashboardResponse,
  DetailedCourseMarks,
  ExamEvent,
  NoticeRecord,
  MarksRegistration,
  PerformanceData,
  RegisteredCourse,
  SemesterRecord,
  StudentInfo,
} from "@/types";
import { PortalError, isAuthError } from "./errors.ts";
import {
  fetchAttendanceSummary,
  fetchRegistrationsOrdered,
  parseDetailLink,
  type PortalRegistration,
} from "./portalAttendance.ts";
import { normalizeExamEvents, parseExamDateTime } from "./portalExam.ts";

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

const LOAD_DATA_PATH = "/studentsgpacgpa/loadData";
const MASTER_CHECK_PATH = "/studentsgpacgpa/checkIfstudentmasterexist";
const ALL_SEMESTERS_PATH = "/studentsgpacgpa/getallsemesterdata";
const EXAM_MARKS_PATH = "/studentsexamview/getstudent-exammarks";
const MARQUEE_PATH = "/token/marqeelist";

const unsupportedAllSemesters = new Set<string>();
const preferredRegistrationByEnrollment = new Map<string, string>();

export function clearPortalDashboardSessionState(enrollment?: string): void {
  if (enrollment) {
    preferredRegistrationByEnrollment.delete(enrollment.trim().toUpperCase());
    return;
  }
  unsupportedAllSemesters.clear();
  preferredRegistrationByEnrollment.clear();
}

/** Transport the provider needs: JSON POST plus authenticated GET / PDF buffer. */
export interface DashboardTransport {
  postEncrypted(path: string, payload: Record<string, unknown>): Promise<unknown>;
  getEncrypted(path: string): Promise<unknown>;
  getBuffer?(path: string): Promise<Uint8Array>;
}

// ---------------------------------------------------------------------------
// Raw portal shapes (all fields optional -- the portal is not our schema)
// ---------------------------------------------------------------------------

interface PortalStudentInfoRow {
  name?: unknown;
  enrollmentno?: unknown;
  branchdesc?: unknown;
  branchcode?: unknown;
  stynumber?: unknown;
  studentid?: unknown;
}

interface PortalSemesterRow {
  stynumber?: unknown;
  sgpa?: unknown;
  cgpa?: unknown;
  course_credits?: unknown;
  coursecredits?: unknown;
  credits?: unknown;
  earned_credit?: unknown;
  earnedcredits?: unknown;
  earned?: unknown;
}

export interface PortalMarkRow extends Record<string, unknown> {
  subjectcode?: unknown;
  subjectdesc?: unknown;
  eventcode?: unknown;
  exameventid?: unknown;
  fullmarks?: unknown;
  passingmarks?: unknown;
  obtainedmarks?: unknown;
  weightage?: unknown;
  obtainedWeightage?: unknown;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function text(value: unknown): string {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? n : 0;
}

function optionalNum(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function firstNumber(...values: unknown[]): number {
  for (const value of values) {
    const n = num(value);
    if (n !== 0 || value === 0) return n;
  }
  return 0;
}

/**
 * Unwrap a portal envelope, throwing a `PortalError` on anything that is not
 * `{ status: { responseStatus: "Success" }, response: {...} }`. A Failure that
 * merely reports missing records can be tolerated by passing
 * `tolerateNoRecords`, which returns `{}` instead of throwing for it.
 */
function extractDashboardResponse(
  payload: unknown,
  path: string,
  tolerateNoRecords = false
): Record<string, unknown> {
  const envelope = payload as
    | { status?: { responseStatus?: string; errors?: unknown }; response?: unknown }
    | null
    | undefined;
  const response = envelope?.response;
  if (envelope?.status?.responseStatus === "Success" && response && typeof response === "object") {
    return response as Record<string, unknown>;
  }
  if (tolerateNoRecords) {
    const errors = envelope?.status?.errors;
    const messages = Array.isArray(errors) ? errors : errors ? [errors] : [];
    if (messages.some((m) => /no .*found|no record|not found|no data/i.test(String(m)))) {
      return {};
    }
  }
  const errors = envelope?.status?.errors;
  throw new PortalError(
    `The portal refused ${path}${errors ? `: ${String(errors)}` : "."}`,
    422,
    payload
  );
}

// ---------------------------------------------------------------------------
// Student profile
// ---------------------------------------------------------------------------

export interface CampusLynxProfile extends StudentInfo {
  branchcode: string;
  stynumber: string;
  studentid: string;
}

/** First (and normally only) `studentInfo` row from `loadData`. */
export async function fetchStudentProfile(
  transport: DashboardTransport,
  instituteid: string
): Promise<CampusLynxProfile> {
  const response = extractDashboardResponse(
    await transport.postEncrypted(LOAD_DATA_PATH, { instituteid }),
    LOAD_DATA_PATH
  );
  const row = (Array.isArray(response.studentInfo)
    ? (response.studentInfo as PortalStudentInfoRow[])[0]
    : undefined) as PortalStudentInfoRow | undefined;
  if (!row || !text(row.enrollmentno)) {
    throw new PortalError("The portal returned no student profile.", 502);
  }
  return {
    name: text(row.name),
    enrollment: text(row.enrollmentno),
    branch: text(row.branchdesc),
    branchcode: text(row.branchcode),
    stynumber: text(row.stynumber),
    studentid: text(row.studentid),
  };
}

// ---------------------------------------------------------------------------
// Semesters / SGPA / CGPA
// ---------------------------------------------------------------------------

export function mapSemesterRow(row: PortalSemesterRow): SemesterRecord {
  return {
    semester: Math.trunc(num(row.stynumber)),
    sgpa: num(row.sgpa),
    cgpa: num(row.cgpa),
    credits: firstNumber(row.course_credits, row.coursecredits, row.credits),
    earnedCredits: firstNumber(row.earned_credit, row.earnedcredits, row.earned),
  };
}

/**
 * Semester list plus the current semester pointer. Returns `null` when the
 * portal has no result data for the student (the live capture saw a 500 here
 * with bundle-exact bodies), so the caller can degrade to an empty
 * performance section instead of failing the whole dashboard.
 */
export async function fetchSemesters(
  transport: DashboardTransport,
  args: { instituteid: string; studentid: string; name: string; enrollmentno: string }
): Promise<{ semesters: SemesterRecord[]; currentStynumber: string } | null> {
  if (args.studentid && unsupportedAllSemesters.has(args.studentid)) {
    return null;
  }

  let master: Record<string, unknown>;
  try {
    master = extractDashboardResponse(
      await transport.postEncrypted(MASTER_CHECK_PATH, {
        instituteid: args.instituteid,
        studentid: args.studentid,
        name: args.name,
        enrollmentno: args.enrollmentno,
      }),
      MASTER_CHECK_PATH
    );
  } catch {
    return null;
  }
  const currentStynumber = text(
    (master.studentlov as { currentsemester?: unknown } | undefined)?.currentsemester
  );

  let list: Record<string, unknown>;
  try {
    list = extractDashboardResponse(
      await transport.postEncrypted(ALL_SEMESTERS_PATH, {
        instituteid: args.instituteid,
        studentid: args.studentid,
        stynumber: currentStynumber,
      }),
      ALL_SEMESTERS_PATH
    );
  } catch (err) {
    if (err instanceof PortalError && err.httpStatus && err.httpStatus >= 500 && args.studentid) {
      unsupportedAllSemesters.add(args.studentid);
    }
    return null;
  }
  const rows = Array.isArray(list.semesterList)
    ? (list.semesterList as PortalSemesterRow[])
    : [];
  return {
    semesters: rows.map(mapSemesterRow).filter((r) => r.semester > 0),
    currentStynumber,
  };
}

// ---------------------------------------------------------------------------
// Marks
// ---------------------------------------------------------------------------

const GET_EVENTS_PATH = "/studentcommonsontroller/getstudentexamevents";

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return out;
}

function indexOfAscii(haystack: Uint8Array, needle: string, from = 0): number {
  const nLen = needle.length;
  outer: for (let i = from; i <= haystack.length - nLen; i++) {
    for (let j = 0; j < nLen; j++) {
      if (haystack[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

async function inflateBytes(
  rawData: Uint8Array,
  format: "deflate" | "deflate-raw"
): Promise<Uint8Array> {
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  const writePromise = writer
    .write(new Uint8Array(rawData) as unknown as BufferSource)
    .catch(() => {});
  const closePromise = writer.close().catch(() => {});
  const ab = await new Response(ds.readable).arrayBuffer();
  await Promise.all([writePromise, closePromise]);
  return new Uint8Array(ab);
}

function decodePdfHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length < 2 || clean.length % 2 !== 0) return "";
  const buf = hexToBytes(clean);
  const hasBom = buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff;
  const looksUtf16Be = buf.length >= 2 && buf[0] === 0x00 && buf[1] >= 0x20;
  if (hasBom || looksUtf16Be) {
    const start = hasBom ? 2 : 0;
    let out = "";
    for (let i = start; i + 1 < buf.length; i += 2) {
      out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
    }
    return out;
  }
  return bytesToLatin1(buf);
}

/** Read a balanced PDF literal `( ... )` starting at `openIdx`, honoring backslash escapes. */
function readPdfLiteral(src: string, openIdx: number): { value: string; nextIdx: number } {
  let out = "";
  let depth = 1;
  let i = openIdx + 1;
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === "\\") {
      const next = src[i + 1];
      if (next !== undefined) {
        if (next === "n") out += "\n";
        else if (next === "r") out += "\r";
        else if (next === "t") out += "\t";
        else if (next === "(" || next === ")" || next === "\\") out += next;
        else out += next;
        i += 2;
        continue;
      }
    }
    if (ch === "(") {
      depth++;
      out += ch;
    } else if (ch === ")") {
      depth--;
      if (depth > 0) out += ch;
    } else {
      out += ch;
    }
    i++;
  }
  return { value: out, nextIdx: i };
}

function extractLinesFromPdfStream(stream: string): string[] {
  const lines: string[] = [];
  let inArray = false;
  let arrayLine = "";
  let pendingToken = "";
  let i = 0;

  while (i < stream.length) {
    const ch = stream[i];
    if (ch === "(") {
      const { value, nextIdx } = readPdfLiteral(stream, i);
      if (inArray) {
        arrayLine += value;
      } else {
        pendingToken = value;
      }
      i = nextIdx;
      continue;
    }
    if (ch === "<" && stream[i + 1] !== "<") {
      const close = stream.indexOf(">", i + 1);
      if (close !== -1) {
        const hexBody = stream.slice(i + 1, close);
        const decoded = /^[0-9a-fA-F\s]+$/.test(hexBody) ? decodePdfHex(hexBody) : "";
        if (inArray) {
          arrayLine += decoded;
        } else {
          pendingToken = decoded;
        }
        i = close + 1;
        continue;
      }
    }
    if (ch === "[") {
      inArray = true;
      arrayLine = "";
      i++;
      continue;
    }
    if (ch === "]" && inArray) {
      inArray = false;
      let j = i + 1;
      while (j < stream.length && /\s/.test(stream[j])) j++;
      if (stream.startsWith("TJ", j)) {
        if (arrayLine.trim()) lines.push(arrayLine.trim());
        arrayLine = "";
        i = j + 2;
        continue;
      }
      arrayLine = "";
      i++;
      continue;
    }
    if (!inArray && pendingToken) {
      if (stream.startsWith("Tj", i)) {
        if (pendingToken.trim()) lines.push(pendingToken.trim());
        pendingToken = "";
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '"') {
        if (pendingToken.trim()) lines.push(pendingToken.trim());
        pendingToken = "";
        i++;
        continue;
      }
      if (!/\s/.test(ch)) {
        pendingToken = "";
      }
    }
    i++;
  }
  return lines;
}

export async function extractTextFromPdf(pdfBuffer: Uint8Array): Promise<string> {
  const contentStreams: string[] = [];
  let pos = 0;
  while (pos < pdfBuffer.length) {
    const streamStart = indexOfAscii(pdfBuffer, "stream", pos);
    if (streamStart === -1) break;

    let dataStart = streamStart + 6;
    if (pdfBuffer[dataStart] === 0x0d && pdfBuffer[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (pdfBuffer[dataStart] === 0x0a || pdfBuffer[dataStart] === 0x0d) {
      dataStart += 1;
    }

    const streamEnd = indexOfAscii(pdfBuffer, "endstream", dataStart);
    if (streamEnd === -1) break;

    // Strip only the PDF stream delimiter. A compressed checksum may itself end in whitespace or NUL.
    let dataEnd = streamEnd;
    if (pdfBuffer[dataEnd - 1] === 0x0a) dataEnd--;
    if (pdfBuffer[dataEnd - 1] === 0x0d) dataEnd--;
    const rawData = pdfBuffer.subarray(dataStart, dataEnd);

    if (rawData.length >= 2 && rawData[0] === 0x78) {
      try {
        const decompressed = await inflateBytes(rawData, "deflate");
        contentStreams.push(bytesToLatin1(decompressed));
      } catch {
        contentStreams.push(bytesToLatin1(rawData));
      }
    } else {
      try {
        const decompressedRaw = await inflateBytes(rawData, "deflate-raw");
        contentStreams.push(bytesToLatin1(decompressedRaw));
      } catch {
        contentStreams.push(bytesToLatin1(rawData));
      }
    }
    pos = streamEnd + 9;
  }

  const allText: string[] = [];
  for (const stream of contentStreams) {
    allText.push(...extractLinesFromPdfStream(stream));
  }
  return allText.join("\n");
}

export function parsePdfMarks(rawText: string, onTable?: (events: string[], complete: boolean) => void): PortalMarkRow[] {
  if (!rawText) return [];
  const lines = rawText
    // Narrow OM/FM columns can wrap "18.0/" and "35.0" onto separate PDF text lines.
    .replace(/^(\s*(?:-?\d+(?:\.\d+)?|AB|Absent)\s*\/)\s*\n\s*(-?\d+(?:\.\d+)?)\s*$/gim, "$1$2")
    .split("\n")
    .map((l) => l.replace(/\\([()])/g, "$1").trim())
    .filter((l) => l.length > 0 && l !== "\u00a0");

  const isScoreCell = (line: string) =>
    /^-?\d+(?:\.\d+)?\s*\/\s*-?\d+(?:\.\d+)?$/.test(line) ||
    line === "-" ||
    line === "--" ||
    /^(?:ab|absent|na|n\/a)(?:\s*\/\s*\d+(?:\.\d+)?)?$/i.test(line);
  const isMarker = (line: string) => /om\s*\/\s*fm/i.test(line) || /ow\s*\/\s*wt/i.test(line) || /^obtained/i.test(line) || /^max/i.test(line) || /^weight/i.test(line);
  const isFooter = (line: string) => /^legend$/i.test(line) || /^description/i.test(line) || /^note[:\s]/i.test(line) || /^page\s+\d+/i.test(line);

  let subjCodeIdx = lines.findIndex((l) => /subject\s*code/i.test(l));
  if (subjCodeIdx === -1) {
    subjCodeIdx = lines.findIndex((l) => /^subject$/i.test(l) || /^course\s*code$/i.test(l) || /^subject\s*name/i.test(l));
  }
  if (subjCodeIdx === -1) return [];

  // A printed report can repeat the table header after each page footer.
  const headers = lines.flatMap((line, index) => line === lines[subjCodeIdx] ? [index] : []);
  if (headers.length > 1) {
    return headers.flatMap((start, i) => parsePdfMarks(lines.slice(start, headers[i + 1]).join("\n"), onTable));
  }

  // Event labels appear after subject header and before score/header markers.
  const events: string[] = [];
  let idx = subjCodeIdx + 1;
  while (idx < lines.length) {
    const line = lines[idx];
    if (isMarker(line) || isScoreCell(line)) break;
    if (isFooter(line)) return [];
    if (!/^(?:subject|course)(?:\s+name)?$/i.test(line)) events.push(line);
    idx++;
  }
  if (events.length === 0) return [];

  while (idx < lines.length && isMarker(lines[idx])) idx++;

  type SubjectBlock = { labels: string[]; cells: string[] };
  const blocks: SubjectBlock[] = [];
  let current: SubjectBlock | null = null;
  const cellsNeeded = events.length * 2;
  let complete = true;

  const flush = () => {
    if (!current) return;
    if (current.cells.length !== cellsNeeded) complete = false;
    if (current.cells.length > 0) {
      while (current.cells.length < cellsNeeded) current.cells.push("-");
      blocks.push(current);
    }
    current = null;
  };

  for (let i = idx; i < lines.length; i++) {
    const line = lines[i];
    if (isFooter(line)) break;
    if (isMarker(line)) continue;

    if (isScoreCell(line)) {
      if (!current) {
        complete = false;
        // orphan score cell; ignore
        continue;
      }
      if (current.cells.length >= cellsNeeded) {
        flush();
        // if somehow another score appears immediately after a full block, drop it
        continue;
      }
      current.cells.push(line);
      if (current.cells.length >= cellsNeeded) flush();
      continue;
    }

    // Non-score, non-marker text: subject label/name/code (or noise)
    if (!current) {
      current = { labels: [line], cells: [] };
      continue;
    }
    if (current.cells.length === 0) {
      current.labels.push(line);
      continue;
    }
    if (current.cells.length < cellsNeeded) {
      // New subject started before previous completed; pad and move on.
      flush();
      current = { labels: [line], cells: [] };
      continue;
    }
    flush();
    current = { labels: [line], cells: [] };
  }
  flush();

  const rows: PortalMarkRow[] = [];
  for (const block of blocks) {
    let subjectdesc = "";
    let subjectcode = "";

    for (const label of block.labels) {
      const trimmed = label.trim();
      if (!trimmed) continue;

      const onlyCode = trimmed.match(/^\(([A-Z0-9_./-]+)\)$/i);
      if (onlyCode) {
        subjectcode = onlyCode[1].trim();
        continue;
      }

      const embedded = trimmed.match(/^(.*?)[\s]*\(([A-Z0-9_./-]+)\)\s*$/);
      if (embedded) {
        const namePart = embedded[1].trim();
        const codePart = embedded[2].trim();
        if (!subjectcode && /^[A-Z0-9]{2,}/i.test(codePart)) subjectcode = codePart;
        if (namePart) subjectdesc = subjectdesc ? `${subjectdesc} ${namePart}` : namePart;
        continue;
      }

      if (!subjectcode && /^[A-Z0-9]{2,}[A-Z0-9._/-]*$/i.test(trimmed) && trimmed.length <= 20 && /\d/.test(trimmed) && !/\s/.test(trimmed)) {
        subjectcode = trimmed;
        continue;
      }

      subjectdesc = subjectdesc ? `${subjectdesc} ${trimmed}` : trimmed;
    }

    subjectdesc = subjectdesc.trim();
    subjectcode = subjectcode.trim();
    if (!subjectdesc && !subjectcode) continue;

    for (let e = 0; e < events.length; e++) {
      const omFm = block.cells[e * 2] ?? "-";
      const owWt = block.cells[e * 2 + 1] ?? "-";
      const [obtained, max] = omFm.split("/").map(optionalNum);
      const [obtainedWeightage, weightage] = owWt.split("/").map(optionalNum);
      if (obtained === undefined && (!/^--?$/.test(omFm) || obtainedWeightage === undefined)) continue;

      rows.push({
        subjectcode: subjectcode || subjectdesc,
        subjectdesc: subjectdesc || subjectcode,
        eventcode: events[e],
        fullmarks: max,
        obtainedmarks: obtained,
        weightage,
        obtainedWeightage,
      });
    }
  }

  onTable?.(events, complete && blocks.length > 0);
  return rows;
}

function findMarkRowsDeep(payload: unknown): PortalMarkRow[] {
  const seen = new Set<any>();
  const out: PortalMarkRow[] = [];

  function visit(node: unknown, depth: number) {
    if (!node || depth > 6) return;
    if (typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      if (node.length > 0) {
        const objects = node.filter((x) => x && typeof x === "object" && !Array.isArray(x)) as Record<string, unknown>[];
        if (objects.length > 0) {
          const score = (o: Record<string, unknown>) =>
            (o.subjectcode || o.subjectCode || o.subjectdesc || o.subjectDesc || o.subject ? 1 : 0) +
            (getMarkField(o, "obtainedmarks", "marks", "obtained", "obtainedWeightage") != null ? 1 : 0) +
            (o.eventcode || o.eventCode || o.exameventid || o.examEventId || o.event ? 1 : 0);
          const plausible = objects.filter((o) => score(o) >= 2);
          if (plausible.length > 0) out.push(...(plausible as unknown as PortalMarkRow[]));
        }
      }
      for (const item of node) visit(item, depth + 1);
      return;
    }

    const obj = node as Record<string, unknown>;
    const priorityKeys = ["viewmarksbystudent", "studentMarks", "studentmarks", "marks", "subjectMarks", "exammarks"];
    for (const k of priorityKeys) {
      if (Array.isArray(obj[k])) visit(obj[k], depth + 1);
    }
    for (const value of Object.values(obj)) visit(value, depth + 1);
  }

  visit(payload, 0);
  return out;
}

function extractMarkRowsFromPayload(rawResponse: unknown, path: string): PortalMarkRow[] {
  if ((rawResponse as { status?: { responseStatus?: string } })?.status?.responseStatus === "Failure") {
    extractDashboardResponse(rawResponse, path, true);
    return [];
  }
  try {
    const response = extractDashboardResponse(rawResponse, path, true);
    const direct = (response as any).viewmarksbystudent;
    if (Array.isArray(direct)) return direct.filter(row => row && typeof row === "object");
    const deep = findMarkRowsDeep(response);
    if (deep.length > 0) return deep;
  } catch {
    // fall through to deep scan on raw payload
  }
  const deepRaw = findMarkRowsDeep(rawResponse);
  return deepRaw;
}

function assessmentKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ")
    .replace(/^(?:TEST|T)[ _-]*(\d+)$/, "T$1")
    .replace(/^(?:PRACTICAL|P)[ _-]*(\d+)$/, "P$1");
}

export async function fetchMarkRows(
  transport: DashboardTransport,
  args: {
    instituteid: string;
    registrationid: string;
    companyid: string;
    registrationcode?: string;
    enrollment?: string;
    onIncomplete?: () => void;
    onEventsDiscovered?: (events: ExamEvent[]) => void;
  }
): Promise<PortalMarkRow[]> {
  const pdfRows: PortalMarkRow[] = [];
  const reportEvents = new Set<string>();
  let reportIntact = true;
  const jsonRows: PortalMarkRow[] = [];

  // Strategy 1 (PDF), Strategy 2 (base JSON), and Strategy 3a primary events query
  // run concurrently to avoid 3 sequential portal round-trips on cold sync.
  const eventPayloadVariants: Record<string, unknown>[] = [
    { instituteid: args.instituteid, registationid: args.registrationid, registrationid: args.registrationid },
    { instituteid: args.instituteid, registrationid: args.registrationid },
    { instituteid: args.instituteid, registationid: args.registrationid },
    ...(args.registrationcode ? [{ instituteid: args.instituteid, registrationid: args.registrationid, registrationcode: args.registrationcode }] : []),
  ];

  const [pdfSettled, baseJsonSettled, primaryEventSettled] = await Promise.allSettled([
    transport.getBuffer && args.registrationcode
      ? transport.getBuffer(`/studentsexamview/printstudent-exammarks/${args.instituteid}/${args.registrationid}/${args.registrationcode}`)
      : Promise.resolve(null),
    transport.postEncrypted(EXAM_MARKS_PATH, {
      instituteid: args.instituteid,
      registrationid: args.registrationid,
      companyid: args.companyid,
    }),
    transport.postEncrypted(GET_EVENTS_PATH, eventPayloadVariants[0]),
  ]);

  if (pdfSettled.status === "fulfilled" && pdfSettled.value && pdfSettled.value.length > 0) {
    try {
      const rawText = await extractTextFromPdf(pdfSettled.value);
      const reportRows = parsePdfMarks(rawText, (events, complete) => {
        if (!complete) reportIntact = false;
        for (const event of events) reportEvents.add(assessmentKey(event));
      });
      if (reportRows.length > 0) {
        pdfRows.push(...reportRows);
      }
    } catch {
      // PDF parse failed, rely on JSON strategies
    }
  }

  // An unavailable report cannot confirm an empty marks table when JSON is also empty.
  const reportError = pdfSettled.status === "rejected" ? pdfSettled.reason : undefined;
  let marksError: unknown = baseJsonSettled.status === "rejected" ? baseJsonSettled.reason : undefined;
  if (baseJsonSettled.status === "fulfilled" && baseJsonSettled.value) {
    try {
      const baseRows = extractMarkRowsFromPayload(baseJsonSettled.value, EXAM_MARKS_PATH);
      if (baseRows.length > 0) {
        jsonRows.push(...baseRows);
      }
    } catch (error) {
      marksError = error;
    }
  }

  // Strategy 3: Multi-event query.
  const knownEventIds = new Set<string>();
  const eventNames = new Map<string, string>();
  const seenEventKeys = new Set<object>();

  const addEventId = (id: unknown) => {
    const s = String(id ?? "").trim();
    if (s) knownEventIds.add(s);
  };

  const collectEventIdsDeep = (payload: unknown, depth = 0) => {
    if (!payload || depth > 6) return;
    if (typeof payload !== "object") return;
    const key = payload as any;
    if (seenEventKeys.has(key)) return;
    seenEventKeys.add(key);

    if (Array.isArray(payload)) {
      for (const item of payload) collectEventIdsDeep(item, depth + 1);
      return;
    }
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      const lk = k.toLowerCase();
      if ((lk === "exameventid" || lk === "eventid") && (typeof v === "string" || typeof v === "number")) {
        const sv = String(v).trim();
        if (/^[A-Z0-9_-]{5,}$/i.test(sv)) addEventId(sv);
      }
      collectEventIdsDeep(v, depth + 1);
    }
  };

  const consumeEventResponse = (eventRes: any) => {
    const normalizedEvents = normalizeExamEvents(eventRes);
    if (normalizedEvents.length > 0) {
      for (const ev of normalizedEvents) eventNames.set(ev.exameventid, ev.exameventdesc);
      args.onEventsDiscovered?.(normalizedEvents);
    }

    const rawEvents =
      eventRes?.response?.eventcode?.examevent ||
      eventRes?.response?.eventcode ||
      eventRes?.response?.examevent ||
      eventRes?.response?.events ||
      eventRes?.eventcode?.examevent ||
      [];

    if (Array.isArray(rawEvents)) {
      for (const ev of rawEvents) {
        addEventId(ev?.exameventid ?? ev?.eventid ?? ev?.id);
      }
    }
    collectEventIdsDeep(eventRes);
  };

  if (primaryEventSettled.status === "fulfilled" && primaryEventSettled.value) {
    consumeEventResponse(primaryEventSettled.value);
  }

  // Fallback variants only if the primary events query rejected (e.g. schema mismatch),
  // not when it succeeded with 200/204 and simply had no events for this semester.
  if (knownEventIds.size === 0 && primaryEventSettled.status === "rejected") {
    let eventsAvailable = false;
    for (let i = 1; i < eventPayloadVariants.length; i++) {
      try {
        const eventRes = (await transport.postEncrypted(GET_EVENTS_PATH, eventPayloadVariants[i])) as any;
        consumeEventResponse(eventRes);
        eventsAvailable = true;
        if (knownEventIds.size > 0) break;
      } catch {
        // Tolerant
      }
    }
    if (!eventsAvailable) marksError ??= primaryEventSettled.reason;
  }

  // 3b: Track events already returned in baseJson so Step 3c avoids duplicate EXAM_MARKS_PATH calls
  const alreadyQueriedEventIds = new Set<string>();
  const incompleteEventIds = new Set<string>();
  for (const row of jsonRows) {
    const id = String(
      (row as any).exameventid ?? (row as any).examEventId ?? (row as any).eventid ?? ""
    ).trim();
    if (id) {
      if (readScore(row)) alreadyQueriedEventIds.add(id);
      else incompleteEventIds.add(id);
      addEventId(id);
    }
  }

  // 3c: For each remaining event ID not yet covered by baseJson, query marks
  // Bound simultaneous requests while still checking every uncovered event.
  const failedEventIds: string[] = [];
  const pendingEventIds = [...knownEventIds].filter((id) => !alreadyQueriedEventIds.has(id) || incompleteEventIds.has(id));
  for (let i = 0; i < pendingEventIds.length; i += 3) {
    const perEventPromises = pendingEventIds.slice(i, i + 3).map(async (exameventid) => {
      const rawRes = await transport.postEncrypted(EXAM_MARKS_PATH, {
        instituteid: args.instituteid,
        registrationid: args.registrationid,
        companyid: args.companyid,
        exameventid,
      });
      return extractMarkRowsFromPayload(rawRes, EXAM_MARKS_PATH).map(row => ({ ...row, exameventid: row.exameventid ?? exameventid }));
    });

    const perEventResults = await Promise.allSettled(perEventPromises);
    for (const [offset, res] of perEventResults.entries()) {
      if (res.status === "rejected") {
        marksError = res.reason;
        failedEventIds.push(pendingEventIds[i + offset]);
      }
      if (res.status === "fulfilled" && res.value.length > 0) {
        jsonRows.push(...res.value);
      }
    }
  }

  // Build subject description -> subject code lookup from JSON rows so PDF rows
  // (which may lack parenthesized subject codes) normalize to the same code.
  const norm = (s: unknown) => String(s ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  const descToCode = new Map<string, string>();
  for (const row of jsonRows) {
    const r = row as Record<string, unknown>;
    const code = norm(getMarkField(r, "subjectcode", "code"));
    const desc = norm(getMarkField(r, "subjectdesc", "subjectname", "subject"));
    if (code && desc && code !== desc) {
      if (!descToCode.has(desc)) descToCode.set(desc, code);
      else if (descToCode.get(desc) !== code) descToCode.set(desc, "");
    }
  }

  // Enrich PDF rows with known subject codes before deduplication.
  const enrichedPdfRows = pdfRows.map((row) => {
    const r = row as Record<string, unknown>;
    const code = norm(r.subjectcode);
    const desc = norm(r.subjectdesc);
    const mappedCode = descToCode.get(desc) || descToCode.get(code);
    if (mappedCode && (!code || code === desc)) {
      return { ...row, subjectcode: mappedCode };
    }
    return row;
  }).filter(row => !(norm(row.subjectcode) === norm(row.subjectdesc) && descToCode.get(norm(row.subjectdesc)) === ""));

  // Prefer usable JSON scores. A title alone cannot identify two coded courses.
  const seenKeys = new Set<string>();
  const deduped: PortalMarkRow[] = [];
  for (const row of [...jsonRows, ...enrichedPdfRows]) {
    const score = readScore(row);
    const absent = /^(?:ab|absent)$/i.test(text(getMarkField(row, "obtainedmarks", "marks", "obtained")));
    if (!score && !absent) continue;
    const subject = norm(getMarkField(row, "subjectcode", "code") || getMarkField(row, "subjectdesc", "subjectname", "subject"));
    if (!subject) continue;
    const id = text(getMarkField(row, "exameventid", "eventid"));
    const event = markEvent(row) || eventNames.get(id) || id;
    const key = JSON.stringify([subject, assessmentKey(event)]);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    if (score) deduped.push(event ? { ...row, eventcode: event } : row);
  }
  if (marksError) {
    if (!deduped.length) throw marksError;
    const reportCoversFailures = reportIntact && pdfRows.length > 0 && failedEventIds.every(id =>
      reportEvents.has(assessmentKey(eventNames.get(id) || id))
    );
    const allEventsFetched = eventNames.size > 0 && failedEventIds.length === 0;
    if (!reportCoversFailures && !allEventsFetched) args.onIncomplete?.();
  }
  if (!deduped.length && reportError && reportError.httpStatus !== 404) throw reportError;
  return deduped;
}

function getMarkField(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) return row[key];
    const lower = key.toLowerCase();
    for (const rk of Object.keys(row)) {
      if (rk.toLowerCase() === lower && row[rk] !== undefined && row[rk] !== null) {
        return row[rk];
      }
    }
  }
  return undefined;
}

function markEvent(row: PortalMarkRow): string {
  return text(getMarkField(row, "eventcode", "eventdesc",
    "exameventdesc", "exameventcode", "examevent", "event", "eventname", "test", "testname", "assessment"));
}

function readScore(row: PortalMarkRow) {
  const fields = row;
  const raw = getMarkField(fields, "obtainedmarks", "marks", "obtained");
  const obtained = optionalNum(raw);
  if (obtained !== undefined) {
    return { marks: obtained, max: optionalNum(getMarkField(fields, "fullmarks", "maxmarks")) };
  }
  // Explicit absence or other nonnumeric raw result takes precedence over a weighted zero.
  if (text(raw)) return undefined;
  const weighted = optionalNum(getMarkField(fields, "obtainedWeightage"));
  if (weighted !== undefined) return { marks: weighted, max: optionalNum(getMarkField(fields, "weightage")) };
}

export function mapRecentMarks(rows: PortalMarkRow[]): NonNullable<PerformanceData["recentMarks"]> {
  return rows.flatMap((row) => {
    const fields = row;
    const code = text(getMarkField(fields, "subjectcode", "code"));
    const subject = text(getMarkField(fields, "subjectdesc", "subjectname", "subject")) || code;
    const score = readScore(row);
    return subject && score ? [{ subject, code: code || undefined, event: markEvent(row) || undefined, ...score }] : [];
  });
}

export function mapDetailedMarks(rows: PortalMarkRow[]): DetailedCourseMarks[] {
  return groupMarks(mapRecentMarks(rows));
}

function groupMarks(marks: NonNullable<PerformanceData["recentMarks"]>): DetailedCourseMarks[] {
  const bySubject = new Map<string, DetailedCourseMarks>();
  for (const mark of marks) {
    const code = mark.code || mark.subject;
    const key = code.toUpperCase();
    const course: DetailedCourseMarks = bySubject.get(key) ?? { code, subject: mark.subject, components: [], total: 0 };
    course.components.push({ name: mark.event || "Marks", obtained: mark.marks, max: mark.max ?? 0 });
    course.total += mark.marks;
    bySubject.set(key, course);
  }
  return [...bySubject.values()];
}

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

/**
 * The portal has no registered-subjects endpoint that answers for students, so
 * courses are derived from the attendance summary: one row per registered
 * subject. The subject code rides in the record's detailLink ref (the display
 * subject was normalised to the bare name); type is inferred from which
 * components the subject carries. Credits are not exposed anywhere, so they
 * stay 0 -- the courses page hides its credits UI when every course reports 0.
 */
export function coursesFromRecords(records: AttendanceRecord[]): RegisteredCourse[] {
  return records.map((record) => {
    const ref = parseDetailLink(record.detailLink);
    const code = ref?.individualsubjectcode || record.subject;
    // Infer from the ref's component ids, not the percentages: a subject with
    // no classes held yet reports 0% everywhere, which would otherwise read as
    // having no components at all.
    const components = ref?.components ?? {};
    let type: RegisteredCourse["type"] = "Unknown";
    if (components.L || components.T) type = "Theory";
    else if (components.P) {
      type = /project|internship|dissertation|thesis|training|seminar/i.test(record.subject)
        ? "Project"
        : "Practical";
    }
    return { code, title: record.subject, type, credits: 0 };
  });
}

// ---------------------------------------------------------------------------
// Notices (marquee)
// ---------------------------------------------------------------------------

/** The portal has no noticeboard; the login marquee is the only channel. */
export async function fetchNotices(transport: DashboardTransport): Promise<NoticeRecord[]> {
  let response: Record<string, unknown>;
  try {
    response = extractDashboardResponse(
      await transport.getEncrypted(MARQUEE_PATH),
      MARQUEE_PATH,
      /* tolerateNoRecords */ true
    );
  } catch {
    return [];
  }
  const lines = Array.isArray(response.text) ? response.text : [];
  return lines
    .map((line) => text(line))
    .filter(Boolean)
    .map((title) => ({ title, date: "", link: "" }));
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

export interface CampusLynxDashboardArgs {
  instituteid: string;
  companyid: string;
  username: string;
}

function orderCandidates(
  registrations: PortalRegistration[],
  enrollment?: string
): PortalRegistration[] {
  const candidates = registrations.slice(0, 2).filter((r) => r.registrationid);
  const key = enrollment?.trim().toUpperCase();
  const preferredId = key ? preferredRegistrationByEnrollment.get(key) : undefined;
  if (!preferredId) return candidates;
  const idx = candidates.findIndex((r) => r.registrationid === preferredId);
  if (idx <= 0) return candidates;
  return [candidates[idx], ...candidates.slice(0, idx), ...candidates.slice(idx + 1)];
}

/** The ERP list is already ordered by end date. Prefer a term that has started. */
export function marksRegistrations(registrations: PortalRegistration[], now = Date.now()): MarksRegistration[] {
  const available: MarksRegistration[] = [];
  const future: MarksRegistration[] = [];
  const seen = new Set<string>();
  for (const { registrationid, registrationcode, registrationdesc, registrationdatefrom } of registrations) {
    if (!registrationid || seen.has(registrationid)) continue;
    seen.add(registrationid);
    const start = Number(registrationdatefrom) || parseExamDateTime(String(registrationdatefrom ?? ""))?.getTime();
    const options = start && start > now ? future : available;
    options.push({ registrationid, registrationcode, registrationdesc });
  }
  return [...available, ...future];
}

export async function fetchSemesterMarks(
  transport: DashboardTransport,
  args: { instituteid: string; companyid: string },
  registration: MarksRegistration,
  onEventsDiscovered?: (events: ExamEvent[]) => void,
) {
  let marksPartial = false;
  const rows = await fetchMarkRows(transport, {
    instituteid: args.instituteid,
    companyid: args.companyid,
    registrationid: registration.registrationid,
    registrationcode: registration.registrationcode,
    onIncomplete: () => { marksPartial = true; },
    onEventsDiscovered,
  });
  const recentMarks = mapRecentMarks(rows);
  return {
    marksRegistrationId: registration.registrationid,
    marksSemester: registration.registrationcode || registration.registrationdesc || registration.registrationid,
    marksPartial,
    recentMarks,
    detailedMarks: groupMarks(recentMarks),
  };
}

export async function fetchAttendanceWithFallback(
  transport: DashboardTransport,
  instituteid: string,
  stynumber: string,
  registrations: PortalRegistration[],
  enrollment?: string
): Promise<AttendanceRecord[]> {
  const candidates = orderCandidates(registrations, enrollment);
  const key = enrollment?.trim().toUpperCase();
  const hasPreferred = Boolean(key && preferredRegistrationByEnrollment.get(key));

  // When a preferred registration is already cached, probe sequentially so it finishes in 1 RTT.
  // On a cold session with multiple candidates (e.g. inactive future semester sorted first),
  // probe candidates concurrently so empty registrations never add sequential blocking delay.
  if (!hasPreferred && candidates.length > 1) {
    const settled = await Promise.allSettled(
      candidates.map((reg) =>
        fetchAttendanceSummary(transport, {
          instituteid,
          stynumber,
          registrationid: reg.registrationid!,
          registrationcode: reg.registrationcode ?? "",
        })
      )
    );
    let lastError: unknown;
    for (let i = 0; i < settled.length; i++) {
      const result = settled[i];
      if (result.status === "fulfilled" && result.value.length > 0) {
        const reg = candidates[i];
        if (key && reg.registrationid) {
          preferredRegistrationByEnrollment.set(key, reg.registrationid);
        }
        return result.value;
      }
      if (result.status === "rejected") {
        if (isAuthError(result.reason)) {
          throw result.reason;
        }
        lastError = result.reason;
      }
    }
    if (lastError) throw lastError;
    return [];
  }

  let lastError: unknown;
  for (const reg of candidates) {
    try {
      const rows = await fetchAttendanceSummary(transport, {
        instituteid,
        stynumber,
        registrationid: reg.registrationid!,
        registrationcode: reg.registrationcode ?? "",
      });
      if (rows.length > 0) {
        if (key && reg.registrationid) {
          preferredRegistrationByEnrollment.set(key, reg.registrationid);
        }
        return rows;
      }
    } catch (err) {
      lastError = err;
    }
  }
  if (lastError) throw lastError;
  return [];
}

export interface AttendanceOverviewResult {
  dashboard: DashboardResponse & { marksRegistrations: MarksRegistration[] };
  profile: CampusLynxProfile;
}

/**
 * Fast path: fetches ONLY profile, registrations, attendance summary, and
 * marquee notices (~3 portal calls, <1s).
 * Marks & semesters are loaded separately via `fetchPerformanceExtras` so they
 * never block the Attendance view.
 */
export async function fetchAttendanceOverview(
  transport: DashboardTransport,
  args: CampusLynxDashboardArgs
): Promise<AttendanceOverviewResult> {
  const [profileSettled, regSettled, noticesSettled] = await Promise.allSettled([
    fetchStudentProfile(transport, args.instituteid),
    fetchRegistrationsOrdered(transport, args.instituteid),
    fetchNotices(transport),
  ]);

  if (profileSettled.status === "rejected") {
    throw profileSettled.reason;
  }
  const profile = profileSettled.value;

  if (regSettled.status === "rejected") {
    throw regSettled.reason;
  }
  const registrations = regSettled.value;
  const registration = registrations[0];
  if (!registration?.registrationid) {
    throw new PortalError("The portal returned no usable registration.", 502);
  }

  const notices = noticesSettled.status === "fulfilled" ? noticesSettled.value : [];
  const attendance = await fetchAttendanceWithFallback(
    transport,
    args.instituteid,
    profile.stynumber,
    registrations,
    profile.enrollment
  );

  return {
    profile,
    dashboard: {
      marksRegistrations: marksRegistrations(registrations),
      student: {
        name: profile.name,
        enrollment: profile.enrollment,
        branch: profile.branch,
        semester:
          profile.stynumber ||
          registration.registrationdesc ||
          registration.registrationcode ||
          undefined,
      },
      attendance,
      performance: {
        currentSgpa: 0,
        cgpa: 0,
        semesters: [],
        recentMarks: [],
      },
      notices,
      courses: coursesFromRecords(attendance),
      detailedMarks: [],
    },
  };
}

/**
 * Deferred path: fetches marks & semester SGPA/CGPA without blocking Attendance.
 */
export async function fetchPerformanceExtras(
  transport: DashboardTransport,
  args: CampusLynxDashboardArgs,
  profile: CampusLynxProfile,
  registration: MarksRegistration
): Promise<{
  performance: PerformanceData;
  detailedMarks: DetailedCourseMarks[];
  examEvents: Array<{
    registrationid: string;
    semester: string;
    availableEvents: ExamEvent[];
  }>;
}> {
  const discoveredExamEvents = new Map<
    string,
    { registrationid: string; semester: string; availableEvents: ExamEvent[] }
  >();

  const semesterPromise = Promise.race([
    fetchSemesters(transport, {
      instituteid: args.instituteid,
      studentid: profile.studentid,
      name: profile.name,
      enrollmentno: profile.enrollment,
    }),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500)),
  ]);

  const [marksSettled, semestersSettled] = await Promise.allSettled([
    fetchSemesterMarks(transport, args, registration, (availableEvents) => {
      discoveredExamEvents.set(registration.registrationid, {
        registrationid: registration.registrationid,
        semester: registration.registrationdesc || registration.registrationcode || registration.registrationid,
        availableEvents,
      });
    }),
    semesterPromise,
  ]);

  if (marksSettled.status === "rejected") throw marksSettled.reason;
  const { detailedMarks, ...marks } = marksSettled.value;
  const semesterInfo =
    semestersSettled.status === "fulfilled" ? semestersSettled.value : null;

  const semesters = semesterInfo?.semesters ?? [];
  const current =
    semesters.find((s) => String(s.semester) === semesterInfo?.currentStynumber) ??
    semesters[semesters.length - 1];

  return {
    performance: {
      currentSgpa: current?.sgpa ?? 0,
      cgpa: current?.cgpa ?? 0,
      semesters,
      ...marks,
    },
    detailedMarks,
    examEvents: Array.from(discoveredExamEvents.values()),
  };
}
