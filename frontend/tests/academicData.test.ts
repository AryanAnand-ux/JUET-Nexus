import test from "node:test";
import assert from "node:assert/strict";
import { fetchAttendanceOverview, fetchMarkRows, fetchPerformanceExtras, type DashboardTransport } from "../lib/portalDashboard.ts";
import { fetchAttendanceDetail, fetchRegistrationsOrdered, mapAttendanceSummary, resolveAttendanceRecord } from "../lib/portalAttendance.ts";
import { fetchExamSchedule, scheduleMatches } from "../lib/portalExam.ts";
import { fetchGradeCard } from "../lib/portalGrades.ts";
import { PortalError, RequestTimeoutError } from "../lib/errors.ts";
import type { JuetSession } from "../lib/session.ts";

const envelope = (response: unknown) => ({ status: { responseStatus: "Success" }, response });
const identity = { enrollment: "TEST", instituteid: "I", clientid: "C" } as JuetSession;
const args = { instituteid: "I", companyid: "C", username: "TEST", enrollment: "TEST" };
const ctx = { instituteid: "I", stynumber: "3", registrationid: "R", registrationcode: "Term" };

test("dashboard keeps an empty active registration separate from historical and future records", async () => {
  const now = Date.now();
  const registrations = [
    { registrationid: "old", registrationdateto: "23/01/2020" },
    { registrationid: "new-code", registrationdesc: "Block Z", registrationdatefrom: now - 10000, registrationdateto: now + 10000 },
    { registrationid: "future", registrationdatefrom: now + 20000, registrationdateto: now + 30000 },
  ];
  const requests: string[] = [];
  let score: number | null = null;
  let enrolled = "TEST";
  const transport: DashboardTransport = {
    async getEncrypted() { return envelope({ text: [] }); },
    async postEncrypted(path, payload) {
      if (path.endsWith("/loadData")) return envelope({ studentInfo: [{ enrollmentno: enrolled, studentid: "S", stynumber: "3" }] });
      if (path.includes("getsemestercode")) return envelope({ semestercode: registrations });
      if (path.includes("getstudentattendancedetail")) {
        requests.push(String(payload.registrationid));
        return envelope({ studentattendancelist: [] });
      }
      if (path.includes("getstudent-exammarks")) {
        requests.push(String(payload.registrationid));
        return envelope({ viewmarksbystudent: score == null ? [] : [{ subjectcode: "A", marks: score, fullmarks: 20 }] });
      }
      return envelope({});
    }
  };
  const overview = await fetchAttendanceOverview(transport, args);
  assert.equal(overview.dashboard.attendanceSemester, "Block Z");
  const refresh = () => fetchPerformanceExtras(transport, args, overview.profile, overview.registrations);
  assert.deepEqual((await refresh()).detailedMarks, []);
  score = 0;
  assert.equal((await refresh()).detailedMarks[0].components[0].obtained, 0);
  assert.deepEqual(new Set(requests), new Set(["new-code"]));
  enrolled = "OTHER";
  await assert.rejects(fetchAttendanceOverview(transport, args), /different student profile/);
});

test("registration discovery orders text dates and separates an empty list from a failure", async () => {
  const fetch = (payload: unknown) => fetchRegistrationsOrdered({ postEncrypted: async () => payload }, "I");
  const ordered = await fetch(envelope({ semestercode: [
    { registrationid: "A", registrationdateto: "31/01/2025" },
    { registrationid: "B", registrationdateto: "01/02/2025" },
  ] }));
  assert.deepEqual(ordered.map(row => row.registrationid), ["B", "A"]);
  assert.deepEqual(await fetch(envelope({ semestercode: [] })), []);
  await assert.rejects(fetch(envelope({})), /Semester list missing/);
  await assert.rejects(fetch({ status: { responseStatus: "Failure" } }));
});

test("attendance distinguishes missing percentages, zero, an empty detail and an unavailable component", async () => {
  const [pending, zero] = mapAttendanceSummary([
    { subjectcode: "One", Lsubjectcomponentid: "L" },
    { subjectcode: "Two", Lsubjectcomponentid: "M", LTpercantage: 0, Lpercentage: 0 }
  ], ctx);
  assert.deepEqual([pending.percentage, pending.lecturePercent, zero.percentage, zero.lecturePercent], [null, null, 0, 0]);
  const subject = { subject: "One", subjectid: "S", individualsubjectcode: "A", components: { L: "L" } };
  const empty = await fetchAttendanceDetail({ postEncrypted: async () => envelope({ studentAttdsummarylist: [] }) }, ctx, subject);
  assert.deepEqual([empty.classesHeld, empty.percentage], [0, null]);
  for (const status of [404, 422, 500]) {
    await assert.rejects(fetchAttendanceDetail({ postEncrypted: async () => { throw new PortalError("Unavailable", status); } }, ctx, subject));
  }
  await assert.rejects(fetchAttendanceDetail({ postEncrypted: async () => envelope({}) }, ctx, subject));
});

test("exam selections with a reused event ID reject an older semester result arriving last", async () => {
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const fetch = (id: string) => fetchExamSchedule({
    async postEncrypted() {
      if (id === "older") await delayed;
      return envelope({ subjectinfo: [] });
    },
  }, identity, {
    cachedSemesters: ["older", "new"].map(registrationid => ({ registrationid, registrationdesc: registrationid })),
    cachedMetadata: { registrationid: id, semester: id, availableEvents: [{ exameventid: "same", exameventdesc: "Exam" }] },
    registrationid: id, exameventid: "same",
  });
  const old = fetch("older");
  assert.ok(scheduleMatches(await fetch("new"), "new", "same"));
  release();
  assert.equal(scheduleMatches(await old, "new", "same"), false);
  await assert.rejects(fetchExamSchedule({ postEncrypted: async () => envelope({ unknown: [] }) }, identity), /Expected exam records/);
});

test("grades retain explicit zero, missing values, empty terms and individual semester failures", async () => {
  const cards = await fetchGradeCard({ async postEncrypted(path, payload) {
    if (path.includes("getstudentinfo")) return envelope({ studentinfo: [{ branchid: "B", programid: "P" }] });
    if (path.includes("getregistrationList")) return envelope({ registrations: ["term-X", "term-Y", "term-Z"].map(registrationid => ({ registrationid })) });
    if (payload.registrationid === "term-Z") throw new RequestTimeoutError();
    return envelope({ gradecard: payload.registrationid === "term-Y" ? [] : [
      { subjectcode: "A", sgpa: 0, gradepoint: 0 }, { subjectcode: "B", sgpa: 9, credits: 3 },
    ] });
  } }, identity);
  const card = cards.find(c => c.registrationid === "term-X")!;
  assert.equal(card.sgpa, 0);
  assert.equal(card.cgpa, null);
  assert.equal(card.subjects[0].gradepoint, 0);
  assert.equal(card.subjects[0].credits, null);
  assert.equal(card.subjects[1].gradepoint, null);
  assert.deepEqual(cards.find(c => c.registrationid === "term-Y")?.subjects, []);
  assert.equal(cards.find(c => c.registrationid === "term-Z")?.unavailable, true);
});

test("marks provider distinguishes an outage from unpublished marks", async () => {
  let fail = true;
  const sync = () => fetchPerformanceExtras({
    async getEncrypted() { return {}; },
    async postEncrypted(path) {
      if (path.includes("getstudent-exammarks")) {
        if (fail) throw new RequestTimeoutError();
        return envelope({ viewmarksbystudent: [] });
      }
      return {};
    },
  }, args, { enrollment: "TEST", name: "", studentid: "S", branch: "", branchcode: "", stynumber: "1" }, [{ registrationid: "A" }]);
  assert.equal((await sync()).performance.marksStatus, "unavailable");
  fail = false;
  assert.equal((await sync()).performance.marksStatus, undefined);
});

test("a bookmarked subject must belong to the active overview and its registration", () => {
  const subject = { subjectcode: "Lab", individualsubjectcode: "P", subjectid: "S", Ppercentage: 50 };
  const [old] = mapAttendanceSummary([subject], ctx);
  const [updated] = mapAttendanceSummary([{ ...subject, Ppercentage: 75 }], ctx);
  const [other] = mapAttendanceSummary([subject], { ...ctx, registrationid: "OTHER" });
  assert.equal(resolveAttendanceRecord([updated], "Lab", old.detailLink!)?.percentage, 75);
  assert.equal(resolveAttendanceRecord([other], "Lab", old.detailLink!), undefined);
  assert.equal(resolveAttendanceRecord([old, other], "Lab", null), undefined);
});

test("marks for two courses sharing a title retain both subject codes", async () => {
  const rows = await fetchMarkRows({
    async getEncrypted() { return {}; },
    async postEncrypted(path) {
      if (path.includes("getstudent-exammarks")) return envelope({ viewmarksbystudent: [
        { subjectcode: "LAB-A", subjectdesc: "Laboratory", eventcode: "P1", obtainedmarks: 9 },
        { subjectcode: "LAB-B", subjectdesc: "Laboratory", eventcode: "P1", obtainedmarks: 6 },
      ] });
      return {};
    },
  }, { instituteid: "I", companyid: "C", registrationid: "R" });
  assert.deepEqual(rows.map(row => row.subjectcode), ["LAB-A", "LAB-B"]);
});

test("published marks recovered by event do not inherit a failed base request", async () => {
  let failSecondEvent = false;
  const sync = () => fetchPerformanceExtras({
    async getEncrypted() { return {}; },
    async postEncrypted(path, payload) {
      if (path.endsWith("getstudentexamevents")) {
        return envelope({ eventcode: { examevent: [{ exameventid: "EV1" }, { exameventid: "EV2" }] } });
      }
      if (path.endsWith("getstudent-exammarks")) {
        if (!payload.exameventid) throw new RequestTimeoutError();
        if (payload.exameventid === "EV2") {
          if (failSecondEvent) throw new RequestTimeoutError();
          return envelope({ viewmarksbystudent: [] });
        }
        return envelope({ viewmarksbystudent: [{ subjectcode: "A", eventcode: "T1", marks: 0, fullmarks: 20 }] });
      }
      return {};
    },
  }, args, { enrollment: "TEST", name: "", studentid: "S", branch: "", branchcode: "", stynumber: "1" }, [{ registrationid: "A" }]);
  const recovered = await sync();
  assert.equal(recovered.performance.marksStatus, undefined);
  assert.deepEqual(recovered.performance.recentMarks?.map(mark => mark.marks), [0]);
  failSecondEvent = true;
  assert.equal((await sync()).performance.marksStatus, "partial");
});
