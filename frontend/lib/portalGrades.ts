import type { GradeCardResponse, GradeSubject, MarksRegistration, SemesterRecord } from "@/types";
import { isAuthError } from "./errors.ts";
import type { JuetSession } from "./session";
import { eligibleSemesterNumber } from "./portalExam.ts";

export function mergeSemesterGpa(
  cards: GradeCardResponse[],
  semesters: SemesterRecord[]
): GradeCardResponse[] {
  if (!semesters.length) return cards;
  const bySemester = new Map<string, SemesterRecord>();
  for (const sem of semesters) {
    if (sem.semester > 0) {
      bySemester.set(String(sem.semester), sem);
    }
  }
  return cards.map((card) => {
    const match = bySemester.get(String(card.semester).trim());
    if (!match) return card;
    return {
      ...card,
      sgpa: match.sgpa > 0 ? match.sgpa : card.sgpa,
      cgpa: match.cgpa > 0 ? match.cgpa : card.cgpa,
    };
  });
}

export function eligibleGradeCards(cards: GradeCardResponse[], currentSemester: string, registrations: MarksRegistration[]): GradeCardResponse[] {
  if (!/^[1-9]\d?$/.test(currentSemester)) throw new Error("The portal did not provide your current semester.");
  const current = Number(currentSemester);
  const bySemester = new Map<number, GradeCardResponse>();
  const byId = new Map(registrations.map(reg => [reg.registrationid, reg]));
  for (const card of cards) {
    const registration = byId.get(card.registrationId ?? "") ??
      { registrationid: card.registrationId ?? "", registrationcode: card.semester, registrationdesc: card.semester };
    const number = eligibleSemesterNumber(registration, currentSemester, registrations[0]);
    if (!number) continue;
    const existing = bySemester.get(number);
    if (!existing || (!existing.subjects.length && card.subjects.length)) bySemester.set(number, card);
  }
  return Array.from({ length: current }, (_, i) => {
    const number = current - i;
    return { ...(bySemester.get(number) ?? { subjects: [], sgpa: 0, cgpa: 0 }), semester: String(number) };
  });
}

type PortalIdentity = JuetSession;

export interface GradeTransport {
  postPortal(path: string, payload: Record<string, unknown>): Promise<unknown>;
}

const GET_STUDENT_INFO_PATH = "/studentgradecard/getstudentinfo";
const GET_REGISTRATIONS_PATH = "/studentgradecard/getregistrationList";
const SHOW_GRADECARD_PATH = "/studentgradecard/showstudentgradecard";
const LOAD_DATA_PATH = "/studentsgpacgpa/loadData";
const GET_GRADECARD_PATH = "/studentgradecard/getstudentgradecard";

function num(val: unknown): number {
  const n = typeof val === "number" ? val : parseFloat(String(val ?? ""));
  return Number.isFinite(n) ? n : 0;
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
    } else if (grade) {
      status = "Pass";
    } else {
      status = "";
    }
  }

  const credit = [raw.earnedcredit, raw.credits, raw.course_credits, raw.coursecredits, raw.credit]
    .find(value => (typeof value === "number" || typeof value === "string") &&
      text(value) !== "" && Number.isFinite(Number(value)) && Number(value) >= 0);
  return {
    subjectdesc: text(raw.subjectdesc || raw.subjectname || raw.subject || ""),
    subjectcode: text(raw.subjectcode || raw.subjectid || raw.code || ""),
    grade,
    gradepoint: num(raw.gradepoint ?? raw.grade_point ?? raw.gp),
    credits: credit === undefined ? null : Number(credit),
    status,
  };
}

function extractGradeRawData(gradeRes: any): unknown {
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
  const semNumMatch = s.match(/^(?:SEM(?:ESTER)?\s*)?(\d{1,2})$/);
  if (semNumMatch) {
    return parseInt(semNumMatch[1], 10);
  }
  const yearMatch = s.match(/(20\d{2})/);
  if (yearMatch) {
    const year = parseInt(yearMatch[1], 10);
    const termWeight = s.includes("ODD") ? 3 : s.includes("SUMMER") ? 2 : s.includes("EVE") ? 1 : 0;
    return year * 10 + termWeight;
  }
  return 0;
}

function sortGradeCardsDescending(cards: GradeCardResponse[]): GradeCardResponse[] {
  return [...cards].sort((a, b) => {
    const rankDiff = semesterSortRank(b.semester) - semesterSortRank(a.semester);
    if (rankDiff !== 0) return rankDiff;
    return 0;
  });
}

function parseGradeCardPayload(
  rawData: unknown,
  registrationLabel?: string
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
          semester: text(sem.semester || sem.semesterdesc || sem.stynumber || registrationLabel || "Semester"),
          sgpa: num(sem.sgpa),
          cgpa: num(sem.cgpa),
          subjects,
        });
      }
    } else {
      const groups = new Map<string, { sgpa: number; cgpa: number; subjects: GradeSubject[] }>();

      for (const row of rawData) {
        if (!row) continue;
        const semKey = text(registrationLabel || row.semester || row.semesterdesc || row.stynumber || "Semester");
        let group = groups.get(semKey);
        if (!group) {
          group = {
            sgpa: num(row.sgpa),
            cgpa: num(row.cgpa),
            subjects: [],
          };
          groups.set(semKey, group);
        } else {
          if (!group.sgpa && row.sgpa) group.sgpa = num(row.sgpa);
          if (!group.cgpa && row.cgpa) group.cgpa = num(row.cgpa);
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
    const subList = obj.subjects || obj.subjectlist || obj.gradelist || [];
    const subjects: GradeSubject[] = Array.isArray(subList)
      ? subList.map(parseGradeSubject)
      : [];

    results.push({
      semester: text(registrationLabel || obj.semester || obj.semesterdesc || obj.stynumber || "Semester"),
      sgpa: num(obj.sgpa),
      cgpa: num(obj.cgpa),
      subjects,
    });
  }

  return results;
}

export async function fetchGradeCard(
  transport: GradeTransport,
  identity: PortalIdentity
): Promise<GradeCardResponse[]> {
  let stynumber = "";
  let studentid = "";
  let branchid = "";
  let programid = "";
  let registrations: Array<Record<string, unknown>> = [];

  const [infoResult, regResult] = await Promise.allSettled([
    transport.postPortal(GET_STUDENT_INFO_PATH, {
      instituteid: identity.instituteid,
    }),
    transport.postPortal(GET_REGISTRATIONS_PATH, {
      instituteid: identity.instituteid,
    }),
  ]);

  if (infoResult.status === "fulfilled") {
    const infoRes = infoResult.value as any;
    const infoList =
      infoRes?.response?.studentinfo ||
      infoRes?.response?.studentInfo ||
      infoRes?.response?.studentList;

    // CampusLynx returns a studentinfo object. Some deployments wrap it in a list.
    const info = Array.isArray(infoList) ? infoList[0] : infoList;
    if (info && typeof info === "object") {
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

  if (branchid && programid && registrations.length > 0) {
    try {
      const eligibleRegs = [...new Map(registrations.filter(r => text(r?.registrationid))
        .map(r => [text(r.registrationid), r])).values()];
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
                reg.registrationcode || reg.registrationdesc || registrationid
              );
              const cardRes = (await transport.postPortal(SHOW_GRADECARD_PATH, {
                instituteid: identity.instituteid,
                registrationid,
                branchid,
                programid,
              })) as any;
              cardResults[idx] = {
                status: "fulfilled",
                value: parseGradeCardPayload(extractGradeRawData(cardRes), fallbackSem)
                  .map(card => ({ ...card, registrationId: registrationid })),
              };
            } catch (reason) {
              cardResults[idx] = { status: "rejected", reason };
            }
          }
        })
      );

      const combined: GradeCardResponse[] = [];
      for (const res of cardResults) {
        if (res.status === "fulfilled" && res.value.length > 0) {
          combined.push(...res.value);
        } else if (
          res.status === "rejected" &&
          isAuthError(res.reason)
        ) {
          throw res.reason;
        }
      }
      if (combined.length > 0 || (cardResults.length && cardResults.every(result => result.status === "fulfilled"))) {
        return sortGradeCardsDescending(combined);
      }
    } catch (err) {
      if (isAuthError(err)) {
        throw err;
      }
    }
  }

  if (!studentid || !stynumber) {
    try {
      const loadRes = (await transport.postPortal(LOAD_DATA_PATH, {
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
    }
  }

  if (!studentid) {
    studentid = identity.memberid || text(identity.userid || "");
  }

  const gradeRes = (await transport.postPortal(GET_GRADECARD_PATH, {
    instituteid: identity.instituteid,
    stynumber: stynumber || "1",
    studentid,
  })) as any;

  return sortGradeCardsDescending(
    parseGradeCardPayload(extractGradeRawData(gradeRes))
  );
}
