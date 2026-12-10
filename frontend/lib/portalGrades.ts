/**
 * CampusLynx Grade Card provider.
 *
 * Confirmed portal endpoints:
 * 1. POST /studentgradecard/getstudentinfo
 *    body: { instituteid }
 *    -> response.studentinfo[0] or response.studentInfo[0]
 *       { branchid, programid, stynumber, studentid, ... }
 *
 * 2. POST /studentgradecard/getregistrationList
 *    body: { instituteid }
 *    -> response.registrations[] { registrationid, registrationcode, registrationdesc }
 *
 * 3. POST /studentgradecard/showstudentgradecard
 *    body: { instituteid, registrationid, branchid, programid }
 *    -> response.gradecard[]
 *
 * Fallback (legacy):
 * 4. POST /studentgradecard/getstudentgradecard
 *    body: { instituteid, stynumber, studentid }
 *    -> response.gradecarddata[] or response.studentgradecard[]
 */

import type { GradeCardResponse, GradeSubject } from "@/types";
import { registrationTime } from "./portalExam.ts";
import { isAuthError, toPortalError, PortalError } from "./errors.ts";
import type { JuetSession } from "./session";

type PortalIdentity = JuetSession;

export interface GradeTransport {
  postEncrypted(path: string, payload: Record<string, unknown>): Promise<unknown>;
}

const GET_STUDENT_INFO_PATH = "/studentgradecard/getstudentinfo";
const GET_REGISTRATIONS_PATH = "/studentgradecard/getregistrationList";
const SHOW_GRADECARD_PATH = "/studentgradecard/showstudentgradecard";
const LOAD_DATA_PATH = "/studentsgpacgpa/loadData";
const GET_GRADECARD_PATH = "/studentgradecard/getstudentgradecard";

function num(val: unknown): number | null {
  const n = typeof val === "number" ? val : typeof val === "string" && val.trim() ? Number(val) : NaN;
  return Number.isFinite(n) ? n : null;
}

function text(val: unknown): string {
  return String(val ?? "").trim();
}

function parseGradeSubject(raw: any): GradeSubject {
  const grade = text(raw.grade || raw.grades || raw.gradeobtained || "");
  const rawStatus = text(raw.status || raw.resultstatus || raw.result || "");
  let status = rawStatus;
  if (!status) {
    if (["F", "FAIL", "AB"].includes(grade.toUpperCase())) {
      status = "Fail";
    } else if (["O", "A+", "A", "B+", "B", "C+", "C", "D", "P"].includes(grade.toUpperCase())) {
      status = "Pass";
    } else {
      status = "";
    }
  }

  return {
    subjectdesc: text(raw.subjectdesc || raw.subjectname || raw.subject || ""),
    subjectcode: text(raw.subjectcode || raw.subjectid || raw.code || ""),
    grade,
    gradepoint: num(raw.gradepoint ?? raw.grade_point ?? raw.gp),
    credits: num(raw.credits ?? raw.course_credits ?? raw.coursecredits ?? raw.credit),
    status,
  };
}

function extractGradeRawData(gradeRes: any): unknown {
  if (gradeRes?.status?.responseStatus === "Failure") {
    const error = toPortalError(gradeRes, 200);
    if (/^no (?:records?|data|grades?|result)(?: found| available)?[.!]?$/i.test(error.message.trim())) return [];
    throw error;
  }
  if (gradeRes && typeof gradeRes === "object" && !Object.keys(gradeRes).length) return [];
  if (!gradeRes?.response) throw new PortalError("Grade card missing from portal response.", 502);
  return (
    gradeRes?.response?.gradecard ||
    gradeRes?.response?.gradecarddata ||
    gradeRes?.response?.studentgradecard ||
    gradeRes?.response?.semesterdata ||
    gradeRes?.response
  );
}

function semesterSortRank(semesterLabel: string): number {
  const s = String(semesterLabel ?? "").trim().toUpperCase();
  // Pure numeric / "SEMESTER 8" / "S8"
  const semNumMatch = s.match(/^(?:SEM(?:ESTER)?\s*)?(\d{1,2})$/);
  if (semNumMatch) {
    return parseInt(semNumMatch[1], 10);
  }
  // CampusLynx registration labels such as "EVEN 2026" / "ODD 2025" / "2025-26 EVEN"
  const yearMatch = s.match(/(20\d{2})/);
  if (yearMatch) {
    const year = parseInt(yearMatch[1], 10);
    const termWeight = s.includes("EVEN") || s.includes("SUMMER") ? 2 : s.includes("ODD") ? 1 : 0;
    return year * 10 + termWeight;
  }
  return 0;
}

function sortGradeCardsDescending(cards: GradeCardResponse[], dates?: Map<string, number>): GradeCardResponse[] {
  return [...cards].sort((a, b) => {
    const aDate = dates?.get(a.registrationid ?? "") ?? 0;
    const bDate = dates?.get(b.registrationid ?? "") ?? 0;
    if (aDate !== bDate) return bDate - aDate;
    const rankDiff = semesterSortRank(b.semester) - semesterSortRank(a.semester);
    if (rankDiff !== 0) return rankDiff;
    return 0;
  });
}

function parseGradeCardPayload(
  rawData: unknown,
  fallbackSemester = "Semester"
): GradeCardResponse[] {
  if (!rawData) {
    return [];
  }

  const results: GradeCardResponse[] = [];

  if (Array.isArray(rawData)) {
    const firstItem = rawData[0] as Record<string, any> | undefined;
    const isSemesterItem =
      firstItem &&
      (Array.isArray(firstItem.subjects) ||
        Array.isArray(firstItem.subjectlist) ||
        Array.isArray(firstItem.gradelist) ||
        Array.isArray(firstItem.gradecardlist));

    if (isSemesterItem) {
      for (const sem of rawData) {
        if (!sem) continue;
        const subList =
          sem.subjects || sem.subjectlist || sem.gradelist || sem.gradecardlist || [];
        const subjects: GradeSubject[] = Array.isArray(subList)
          ? subList.map(parseGradeSubject)
          : [];

        results.push({
          semester: text(sem.semester || sem.semesterdesc || sem.stynumber || fallbackSemester),
          sgpa: num(sem.sgpa),
          cgpa: num(sem.cgpa),
          subjects,
        });
      }
    } else {
      const groups = new Map<string, { sgpa: number | null; cgpa: number | null; subjects: GradeSubject[] }>();

      for (const row of rawData) {
        if (!row) continue;
        const semKey = text(row.semester || row.semesterdesc || row.stynumber || fallbackSemester);
        let group = groups.get(semKey);
        if (!group) {
          group = {
            sgpa: num(row.sgpa),
            cgpa: num(row.cgpa),
            subjects: [],
          };
          groups.set(semKey, group);
        } else {
          group.sgpa ??= num(row.sgpa);
          group.cgpa ??= num(row.cgpa);
        }
        group.subjects.push(parseGradeSubject(row));
      }

      for (const [semester, data] of groups.entries()) {
        results.push({
          semester,
          sgpa: data.sgpa,
          cgpa: data.cgpa,
          subjects: data.subjects,
        });
      }
    }
  } else if (typeof rawData === "object" && rawData !== null) {
    const obj = rawData as Record<string, any>;
    if (!Object.keys(obj).length) throw new PortalError("Grade card missing from portal response.", 502);
    if (!["subjects", "subjectlist", "gradelist", "sgpa", "cgpa"].some(key => key in obj)) {
      throw new PortalError("Unexpected grade card format.", 502);
    }
    const subList = obj.subjects || obj.subjectlist || obj.gradelist || [];
    const subjects: GradeSubject[] = Array.isArray(subList)
      ? subList.map(parseGradeSubject)
      : [];

    results.push({
      semester: text(obj.semester || obj.semesterdesc || obj.stynumber || fallbackSemester),
      sgpa: num(obj.sgpa),
      cgpa: num(obj.cgpa),
      subjects,
    });
  }

  return results.map(card => ({ ...card, publishedNumbers: true }));
}

export async function fetchGradeCard(
  transport: GradeTransport,
  identity: PortalIdentity
): Promise<GradeCardResponse[]> {
  // Step 1: fetch student info and registration list concurrently
  let stynumber = "";
  let studentid = "";
  let branchid = "";
  let programid = "";
  let cardFailure: unknown;
  let registrations: Array<Record<string, unknown>> = [];

  const [infoResult, regResult] = await Promise.allSettled([
    transport.postEncrypted(GET_STUDENT_INFO_PATH, {
      instituteid: identity.instituteid,
    }),
    transport.postEncrypted(GET_REGISTRATIONS_PATH, {
      instituteid: identity.instituteid,
    }),
  ]);

  if (infoResult.status === "fulfilled") {
    const infoRes = infoResult.value as any;
    const infoList =
      infoRes?.response?.studentinfo ||
      infoRes?.response?.studentInfo ||
      infoRes?.response?.studentList;

    if (Array.isArray(infoList) && infoList.length > 0) {
      const info = infoList[0];
      stynumber = text(info.stynumber || info.semester || "");
      studentid = text(info.studentid || info.id || "");
      branchid = text(info.branchid || info.branch_id || "");
      programid = text(info.programid || info.program_id || "");
    }
  } else if (isAuthError(infoResult.reason)) {
    throw infoResult.reason;
  }

  if (regResult.status === "fulfilled") {
    const regRes = regResult.value as any;
    if (Array.isArray(regRes?.response?.registrations)) {
      registrations = regRes.response.registrations as Array<Record<string, unknown>>;
    }
  } else if (isAuthError(regResult.reason)) {
    throw regResult.reason;
  }

  // Step 2: official bundle flow — showstudentgradecard per registration (capped at 3 concurrent)
  if (branchid && programid && registrations.length > 0) {
    try {
      const eligibleRegs = registrations.filter((r) => text(r?.registrationid));
      const cardResults: Array<PromiseSettledResult<GradeCardResponse[]>> = new Array(
        eligibleRegs.length
      );
      let cursor = 0;
      const workerCount = Math.min(3, eligibleRegs.length);

      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < eligibleRegs.length) {
            const idx = cursor++;
            const reg = eligibleRegs[idx];
            try {
              const registrationid = text(reg.registrationid);
              const fallbackSem = text(
                reg.registrationdesc || reg.registrationcode || "Semester"
              );
              const cardRes = (await transport.postEncrypted(SHOW_GRADECARD_PATH, {
                instituteid: identity.instituteid,
                registrationid,
                branchid,
                programid,
              })) as any;
              cardResults[idx] = {
                status: "fulfilled",
                value: parseGradeCardPayload(extractGradeRawData(cardRes), fallbackSem).map(card => ({ ...card, registrationid })),
              };
            } catch (reason) {
              cardResults[idx] = { status: "rejected", reason };
            }
          }
        })
      );

      const combined: GradeCardResponse[] = [];
      const emptyCards: GradeCardResponse[] = [];
      for (const [idx, res] of cardResults.entries()) {
        if (res.status === "fulfilled" && res.value.length > 0) {
          combined.push(...res.value);
        } else if (res.status === "fulfilled") {
          const reg = eligibleRegs[idx];
          emptyCards.push({ registrationid: text(reg.registrationid), semester: text(reg.registrationdesc || reg.registrationcode || reg.registrationid),
            subjects: [], sgpa: null, cgpa: null, publishedNumbers: true });
        } else if (
          res.status === "rejected" &&
          isAuthError(res.reason)
        ) {
          throw res.reason;
        } else if (res.status === "rejected") {
          cardFailure ??= res.reason;
          const reg = eligibleRegs[idx];
          combined.push({ registrationid: text(reg.registrationid), semester: text(reg.registrationdesc || reg.registrationcode || reg.registrationid),
            unavailable: true, subjects: [], sgpa: null, cgpa: null });
        }
      }
      if (eligibleRegs.length && cardResults.every(result => result.status === "fulfilled") && !combined.length && !stynumber) return [];
      if (combined.some(card => !card.unavailable)) {
        const dates = new Map(eligibleRegs.map(reg => [text(reg.registrationid), registrationTime(reg.registrationdateto) || registrationTime(reg.registrationdatefrom)]));
        return sortGradeCardsDescending([...combined, ...emptyCards], dates);
      }
    } catch (err) {
      if (isAuthError(err)) {
        throw err;
      }
      // Fall through to legacy getstudentgradecard fallback
    }
  }

  // Fallback to loadData if student info wasn't resolved
  if (!studentid || !stynumber) {
    try {
      const loadRes = (await transport.postEncrypted(LOAD_DATA_PATH, {
        instituteid: identity.instituteid,
      })) as any;

      const loadRow = loadRes?.response?.studentInfo?.[0];
      if (loadRow) {
        if (!stynumber) stynumber = text(loadRow.stynumber);
        if (!studentid) studentid = text(loadRow.studentid);
      }
    } catch (err) {
      if (isAuthError(err)) {
        throw err;
      }
      // Keep best-effort studentid / stynumber
    }
  }

  if (!studentid) {
    studentid = identity.memberid || text(identity.userid || "");
  }

  if (!studentid || !stynumber) {
    throw new PortalError("Student or semester information unavailable for the grade card.", 502);
  }
  // Step 3 (fallback): fetch grade card via legacy endpoint
  const gradeRes = (await transport.postEncrypted(GET_GRADECARD_PATH, {
    instituteid: identity.instituteid,
    stynumber,
    studentid,
  })) as any;

  const cards = parseGradeCardPayload(extractGradeRawData(gradeRes));
  if (cardFailure && !cards.length) throw cardFailure;
  return sortGradeCardsDescending(cards);
}
