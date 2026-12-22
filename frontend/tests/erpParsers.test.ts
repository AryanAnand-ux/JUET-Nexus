import test from "node:test";
import assert from "node:assert/strict";
import { normalizeDateString, parseExamDateTime } from "../lib/portalExam.ts";
import {
  extractTextFromPdf,
  parsePdfMarks,
  mapDetailedMarks,
  mapRecentMarks,
  fetchPerformanceExtras,
  fetchAttendanceOverview,
  fetchSemesterMarks,
  marksRegistrations,
  fetchMarkRows,
  mapSemesterRow,
  type DashboardTransport,
} from "../lib/portalDashboard.ts";
import {
  mapAttendanceSummary,
  fetchAttendanceDetail,
  fetchAttendanceSummary,
  fetchRegistrationsOrdered,
} from "../lib/portalAttendance.ts";
import { eligibleGradeCards, fetchGradeCard, mergeSemesterGpa } from "../lib/portalGrades.ts";
import { NetworkError, PortalError, RequestTimeoutError, SessionExpiredError } from "../lib/errors.ts";
import type { JuetSession } from "../lib/session.ts";
import { deflateSync } from "node:zlib";
import { matchesAssessment, summarizeMarks } from "../lib/marksHelpers.ts";

test("Gradebook uses each student's current semester and keeps unpublished terms selectable", () => {
  const registrations = [
    { registrationid: "current", registrationcode: "2026ODDSEM" },
    { registrationid: "past", registrationcode: "2025ODDSEM" },
    { registrationid: "future", registrationcode: "2027EVESEM" },
  ];
  const cards = registrations.slice(1).map(reg => ({
    registrationId: reg.registrationid, semester: reg.registrationcode, subjects: [], sgpa: 8, cgpa: 8,
  }));
  for (const current of [5, 3]) {
    const eligible = eligibleGradeCards(cards, String(current), registrations);
    assert.deepEqual(eligible.map(card => card.semester), Array.from({ length: current }, (_, i) => String(current - i)));
    assert.equal(eligible[2].registrationId, "past");
    assert.ok(eligible.every(card => card.registrationId !== "future"));
    assert.deepEqual(eligible[0].subjects, []);
  }
});

test("attendance uses its own semester context without the GPA profile endpoint", async () => {
  const success = (response: object) => ({ status: { responseStatus: "Success" }, response });
  let headerAttempts = 0;
  const result = await fetchAttendanceOverview({
    async getPortal() { return success({}); },
    async postPortal(path, payload) {
      switch (path) {
        case "/StudentClassAttendance/getstudentInforegistrationforattendence":
          if (++headerAttempts === 1) throw new PortalError("Gateway Timeout", 504);
          return success({
            headerlist: [{ stynumber: 3 }],
            semlist: [{ registrationid: "attendance", registrationcode: "ODD2026" }],
          });
        case "/studentcommonsontroller/getsemestercode-exammarks":
          return success({ semestercode: [{ registrationid: "marks" }] });
        case "/StudentClassAttendance/getstudentattendancedetail":
          assert.equal(payload.registrationid, "attendance");
          assert.equal(payload.stynumber, "3");
          return success({ studentattendancelist: [{ subjectcode: "Math" }] });
        default:
          assert.fail(`Unexpected request to ${path}`);
      }
    },
  }, { instituteid: "I", companyid: "C", username: "student" }, {
    enrollment: "STUDENT",
    name: "Student",
    branch: "CSE",
  });
  assert.equal(headerAttempts, 2);
  assert.equal(result.dashboard.attendance[0]?.subject, "Math");
  assert.equal(result.dashboard.marksRegistrations[0]?.registrationid, "marks");
});

test("semester options retain ERP identifiers, prefer the latest started term and skip duplicate IDs", () => {
  const now = Date.parse("2026-12-10T00:00:00Z");
  const registrations = [
    { registrationid: "future", registrationdatefrom: now + 86400000 },
    { registrationid: "current", registrationcode: "CURRENT", registrationdatefrom: now - 86400000 },
    { registrationid: "older" },
    { registrationid: "current" },
    { registrationdesc: "Missing registration ID" },
  ];
  assert.deepEqual(marksRegistrations(registrations, now).map(reg => reg.registrationid),
    ["current", "older", "future"]);
});

test("selecting a semester scopes marks and empty results to its registration, including on refresh", async () => {
  let published = false;
  let newestFailure: Error | undefined;
  const queried: string[] = [];
  const envelope = (response: object) => ({ status: { responseStatus: "Success" }, response });
  const transport: DashboardTransport = {
    async getPortal() { return {}; },
    async postPortal(path, payload) {
      if (path.endsWith("getsemestercode-exammarks")) return envelope({ semestercode: [
        { registrationid: "old", registrationdesc: "Semester 3", registrationdateto: "31/01/2026" },
        { registrationid: "new", registrationdesc: "Semester 4", registrationdateto: "01/02/2026" },
      ] });
      if (!path.endsWith("getstudent-exammarks")) return envelope({});
      queried.push(String(payload.registrationid));
      if (newestFailure && payload.registrationid === "new") throw newestFailure;
      const marks = payload.registrationid === "old" ? 12 : published ? 0 : undefined;
      return envelope({ viewmarksbystudent: [{ subjectcode: "CS1", eventcode: "TEST-1", obtainedmarks: marks, fullmarks: 20 }] });
    },
  };
  const regs = await fetchRegistrationsOrdered(transport, "INST");
  const options = marksRegistrations(regs);
  assert.deepEqual(options.map(reg => reg.registrationid), ["new", "old"]);
  const fetch = () => fetchPerformanceExtras(transport, { instituteid: "INST", companyid: "CO", username: "student" },
    { enrollment: "student", name: "Student", studentid: "ID", stynumber: "4", branchcode: "", branch: "" }, options[0]);
  const empty = await fetch();
  assert.equal(empty.performance.marksSemester, "Semester 4");
  assert.deepEqual(empty.detailedMarks, []);
  const older = await fetchSemesterMarks(transport, { instituteid: "INST", companyid: "CO" }, options[1]);
  assert.equal(older.marksRegistrationId, "old");
  assert.equal(older.detailedMarks[0].components[0].obtained, 12);
  published = true;
  const latest = await fetch();
  assert.deepEqual(queried, ["new", "old", "new"]);
  assert.deepEqual(latest.detailedMarks[0].components, [{ name: "TEST-1", obtained: 0, max: 20 }]);
  newestFailure = new SessionExpiredError();
  queried.length = 0;
  await assert.rejects(fetch, SessionExpiredError);
  assert.deepEqual(queried, ["new"]);
});

test("an event request reporting an expired session preserves marks from a successful base request", async () => {
  let partial = false;
  const rows = await fetchMarkRows({
    async getPortal() { return {}; },
    async postPortal(path, data) {
      if (path.endsWith("getstudentexamevents")) return { response: { events: [{ eventid: "extra" }] } };
      if (data.exameventid) throw new SessionExpiredError();
      return { response: { viewmarksbystudent: [{ subjectcode: "S", eventcode: "TEST-1", marks: 0, fullmarks: 15 }] } };
    },
  }, { instituteid: "I", companyid: "C", registrationid: "R", onIncomplete: () => { partial = true; } });
  assert.equal(partial, true);
  assert.equal(mapRecentMarks(rows)[0].marks, 0);
});

test("compressed PDF and JSON merge by subject code and assessment, with one-word titles and absent cells", async () => {
  const lines = ["Subject Code", "T1", "P1", "OM/FM", "OW/WT", "Physics", "(PH1)", "18/20", "9/10", "AB/20", "-",
    "Physics (PH2)", "-", "3/5", "-", "-"];
  const stream = lines.map(line => "(" + line.replace(/[()]/g, "\\$&") + ") Tj").join("\n");
  const pdf = Buffer.concat([Buffer.from("stream\n"), deflateSync("BT\n" + stream + "\nET"), Buffer.from("\nendstream")]);
  const rows = await fetchMarkRows({
    async getPortal() { return {}; },
    async getBuffer() { return pdf; },
    async postPortal(path) {
      return path.endsWith("getstudent-exammarks") ? { response: { viewmarksbystudent: [
        { subjectcode: "PH1", subjectdesc: "Physics", eventcode: "TEST-1", obtainedmarks: 19, fullmarks: 20 },
      ] } } : {};
    },
  }, { instituteid: "I", companyid: "C", registrationid: "R", registrationcode: "S" });
  assert.deepEqual(mapRecentMarks(rows).map(m => [m.code, m.subject, m.marks, m.max]),
    [["PH1", "Physics", 19, 20], ["PH2", "Physics", 3, 5]]);
});

test("a failed event request only warns if the printed report cannot cover that assessment", async () => {
  const args = { instituteid: "I", companyid: "C", registrationid: "R", registrationcode: "S" };
  for (const [event, complete, expectedWarning] of [
    ["TEST-1", true, false], ["P1", true, true], ["TEST-1", false, true],
  ] as const) {
    let partial = false;
    const lines = ["Subject Code", "T1", "OM/FM", "OW/WT", "Physics", "18/20"];
    if (complete) lines.push("9/10");
    const stream = lines.map(line => "(" + line + ") Tj").join("\n");
    const rows = await fetchMarkRows({
      async getPortal() { return {}; },
      async getBuffer() { return Buffer.from("stream\nBT\n" + stream + "\nET\nendstream"); },
      async postPortal(path) {
        if (path.endsWith("getstudentexamevents")) return { response: { eventcode: {
          examevent: [{ exameventid: "evt", exameventdesc: event }],
        } } };
        throw new RequestTimeoutError();
      },
    }, { ...args, onIncomplete: () => { partial = true; } });
    assert.equal(rows.length, 1);
    assert.equal(partial, expectedWarning);
  }
});

test("marks use matching units and exclude absence, malformed values and unknown maxima from totals", () => {
  const input = [
    { eventcode: "TEST-1", obtainedmarks: 18, weightage: 10 },
    { eventcode: "P1", obtainedWeightage: 3, fullmarks: 50, weightage: 5 },
    { eventcode: "T2", obtainedmarks: "AB", obtainedWeightage: 0, weightage: 5 },
    { eventcode: "T3", obtainedmarks: "12abc", fullmarks: 20 },
  ].map(row => ({ ...row, subjectcode: "S" }));
  const marks = mapRecentMarks(input);
  assert.deepEqual(marks.map(m => [m.marks, m.max]), [[18, undefined], [3, 5]]);
  assert.deepEqual(summarizeMarks(marks.map(m => ({ ...m, obtained: m.marks }))),
    { scored: 3, maximum: 5, percentage: 60, counted: 1 });
  for (const name of ["Marks", "Test", "Viva", "TEST-10"]) assert.equal(matchesAssessment(name, "T1"), false);
  assert.equal(matchesAssessment("TEST-II", "T2"), true);
  assert.equal(matchesAssessment("PRACTICAL-1", "P1"), true);
  assert.equal(matchesAssessment("Viva", "ALL"), true);
});

test("printed reports retain subject and event alignment across wrapped scores and repeated page headers", () => {
  const header = ["Subject Code", "TEST-3", "ATTEN", "TEST-1", "OM/FM", "OW/WT"];
  const body = ["SOFTWARE", "ENGINEERING", "(CS105)", "18.0/", "35.0", "18.0/35.0",
    "-", "-", "12.0/", "15.0", "12.0/15.0"];
  const rows = parsePdfMarks([...header, ...body, "Page 1", ...header,
    "SECOND COURSE (S2)", "AB/35", "-", "-", "-", "0/15", "0/15"].join("\n"));
  assert.deepEqual(rows.map(r => [r.subjectcode, r.eventcode, r.obtainedmarks, r.fullmarks]), [
    ["CS105", "TEST-3", 18, 35], ["CS105", "TEST-1", 12, 15], ["S2", "TEST-1", 0, 15],
  ]);
});

test("event fetch visits events beyond eight, keeps their labels, and distinguishes failure from empty", async () => {
  const events = Array.from({ length: 9 }, (_, i) => ({ exameventid: String(i), exameventdesc: "Event " + i }));
  const args = { instituteid: "I", companyid: "C", registrationid: "R" };
  let partial = false;
  const transport: DashboardTransport = {
    async getPortal() { return {}; },
    async postPortal(path, data) {
      if (path.endsWith("getstudentexamevents")) return { response: { eventcode: { examevent: events } } };
      if (data.exameventid === "7") throw new Error("unavailable");
      return { response: { viewmarksbystudent: data.exameventid === "8" ? [{ subjectcode: "S", marks: 0, fullmarks: 10 }] : [] } };
    },
  };
  const rows = await fetchMarkRows(transport, { ...args, onIncomplete: () => { partial = true; } });
  assert.equal(partial, true);
  assert.equal(mapRecentMarks(rows)[0].event, "Event 8");
  await assert.rejects(fetchMarkRows({ ...transport, async postPortal() { throw new Error("offline"); } }, args), /offline/);
});

test("portalExam: normalizeDateString preserves space before time and parses in IST", () => {
  const normalized = normalizeDateString("20/11/2026 09:30 AM");
  assert.equal(normalized, "2026-11-20 09:30 AM");
  const dt = parseExamDateTime(normalized);
  assert.ok(dt instanceof Date && !Number.isNaN(dt.getTime()));
  assert.equal(dt.toISOString(), "2026-11-20T04:00:00.000Z");
});

test("portalDashboard PDF: extractTextFromPdf handles escaped parens and parsePdfMarks handles AB without weightage mixing", async () => {
  const streamText = [
    "BT",
    "(Subject Code) Tj",
    "(T1) Tj",
    "(T2) Tj",
    "(OM/FM) Tj",
    "(OW/WT) Tj",
    "[(Computer Systems \\(Lab\\)) 10 ((CS101))] TJ",
    "(18/20) Tj",
    "(-) Tj",
    "(AB) Tj",
    "(-) Tj",
    "(0/30) Tj",
    "(0/25) Tj",
    "ET",
  ].join("\n");
  const rawPdf = `stream\n${streamText}\nendstream`;
  const pdfBytes = new TextEncoder().encode(rawPdf);
  const extracted = await extractTextFromPdf(pdfBytes);
  assert.ok(extracted.includes("Computer Systems (Lab)(CS101)"));

  const pdfLines = [
    "Subject Code",
    "T1",
    "T2",
    "T3",
    "OM/FM",
    "OW/WT",
    "Computer Systems (Lab) (CS101)",
    "18/20",
    "-",
    "AB",
    "-",
    "0/30",
    "0/25",
  ].join("\n");
  const rows = parsePdfMarks(pdfLines);
  // AB (T2) must not be treated as a new subject or coerced to 0; T1 (18/20) and genuine 0 (T3) remain aligned
  assert.equal(rows.length, 2);
  assert.equal(rows[0].subjectcode, "CS101");
  assert.equal(rows[0].eventcode, "T1");
  assert.equal(rows[0].obtainedmarks, 18);
  assert.equal(rows[0].obtainedWeightage, undefined);
  assert.equal(rows[0].weightage, undefined);
  assert.equal(rows[1].eventcode, "T3");
  assert.equal(rows[1].obtainedmarks, 0);
  assert.equal(rows[1].fullmarks, 30);
});

test("portalDashboard marks: skips AB/empty obtained, keeps 0, and dedupes codes case-insensitively", () => {
  const rows = [
    { subjectcode: "cs101", subjectdesc: "DS", eventcode: "T1", obtainedmarks: "0", fullmarks: 20 },
    { subjectcode: "CS101", subjectdesc: "DS", eventcode: "T2", obtainedmarks: "AB", fullmarks: 20 },
    { subjectcode: "CS101", subjectdesc: "DS", eventcode: "T3", obtainedWeightage: 14, weightage: 25 },
  ];
  const detailed = mapDetailedMarks(rows);
  assert.equal(detailed.length, 1);
  assert.equal(detailed[0].components.length, 2);
  assert.deepEqual(detailed[0].components[0], { name: "T1", obtained: 0, max: 20 });
  assert.deepEqual(detailed[0].components[1], { name: "T3", obtained: 14, max: 25 });

  const recent = mapRecentMarks(rows);
  assert.equal(recent.length, 2);
  assert.equal(recent[0].marks, 0);
  assert.equal(recent[1].marks, 14);
});

test("portalAttendance: deduplicates by code+title, retries NetworkError (not timeouts), and preserves 0% officialPercentage", async () => {
  const summary = mapAttendanceSummary(
    [
      {
        subjectid: "1",
        individualsubjectcode: "CS101L",
        subjectcode: "Computer Graphics(CS101L)",
        Lpercentage: 80,
        LTpercantage: 80,
        Lsubjectcomponentid: "L1",
      },
      {
        subjectid: "2",
        individualsubjectcode: "CS101P",
        subjectcode: "Computer Graphics(CS101P)",
        Ppercentage: 90,
        LTpercantage: 0,
        Psubjectcomponentid: "P1",
      },
    ],
    { instituteid: "INST", stynumber: "1", registrationid: "REG", registrationcode: "2026" }
  );
  assert.equal(summary.length, 2);

  // Genuine 0% officialPercentage must override log-derived percentage cleanly
  const zeroPctDetail = await fetchAttendanceDetail(
    {
      postPortal: async () => ({
        status: { responseStatus: "Success" },
        response: {
          studentAttdsummarylist: [{ datetime: "01/12/2026", present: "Present" }],
        },
      }),
    },
    { instituteid: "INST", stynumber: "1", registrationid: "REG", registrationcode: "2026" },
    {
      subject: "Graphics",
      subjectid: "1",
      individualsubjectcode: "CS101L",
      components: { L: "L1" },
      officialPercentage: 0,
    }
  );
  assert.equal(zeroPctDetail.percentage, 0);

  // Retries on NetworkError, does NOT retry on RequestTimeoutError
  let netCalls = 0;
  const recovered = await fetchAttendanceSummary(
    {
      postPortal: async () => {
        netCalls++;
        if (netCalls === 1) throw new NetworkError("You are offline.");
        return { status: { responseStatus: "Success" }, response: { studentattendancelist: [] } };
      },
    },
    { instituteid: "INST", stynumber: "1", registrationid: "REG", registrationcode: "2026" }
  );
  assert.equal(netCalls, 2);
  assert.deepEqual(recovered, []);

  let timeoutCalls = 0;
  await assert.rejects(
    fetchAttendanceSummary(
      {
        postPortal: async () => {
          timeoutCalls++;
          throw new RequestTimeoutError();
        },
      },
      { instituteid: "INST", stynumber: "1", registrationid: "REG", registrationcode: "2026" }
    ),
    RequestTimeoutError
  );
  assert.equal(timeoutCalls, 1);
});

test("portalGrades: sorts semesters descending regardless of ERP response order", async () => {
  const session = { enrollment: "231B001", token: "tok", instituteid: "INST" } as JuetSession;
  const cards = await fetchGradeCard(
    {
      postPortal: async (path, payload) => {
        if (path.includes("getstudentinfo")) {
          return { response: { studentinfo: [{ branchid: "B1", programid: "P1" }] } };
        }
        if (path.includes("getregistrationList")) {
          return {
            response: {
              registrations: [
                { registrationid: "R1", registrationcode: "ODD 2024" },
                { registrationid: "R2", registrationcode: "EVEN 2026" },
                { registrationid: "R3", registrationcode: "ODD 2025" },
              ],
            },
          };
        }
        const byReg: Record<string, unknown[]> = {
          R1: [{ semester: "ODD 2024", sgpa: 7.5, cgpa: 7.5, subjectcode: "MA101", grade: "B", credits: 4 }],
          R2: [{ semester: "EVEN 2026", sgpa: 8.6, cgpa: 8.2, subjectcode: "CS301", grade: "A+", credits: 4 }],
          R3: [{ semester: "ODD 2025", sgpa: 8.1, cgpa: 7.8, subjectcode: "CS201", grade: "A", credits: 4 }],
        };
        return {
          response: {
            gradecard: byReg[String(payload.registrationid)] ?? [],
          },
        };
      },
    },
    session
  );
  assert.deepEqual(
    cards.map((c) => c.semester),
    ["EVEN 2026", "ODD 2025", "ODD 2024"]
  );

  // SessionExpiredError (httpStatus === undefined) must propagate immediately without being swallowed
  await assert.rejects(
    fetchGradeCard(
      {
        postPortal: async () => {
          throw new SessionExpiredError();
        },
      },
      session
    ),
    SessionExpiredError
  );
});

test("portalDashboard PDF: extracts compressed and plain text streams with UTF-16BE hex strings", async () => {
  const plain = "BT\n<FEFF005300750062006A006500630074> Tj\nET";
  const raw = "BT\n[(Data) 10 ( Structures)] TJ\nET";
  const pdf = Buffer.concat([
    Buffer.from("%PDF-1.4\nstream\r\n"), deflateSync(plain), Buffer.from("\r\nendstream\n"),
    Buffer.from("stream\n"), Buffer.from(raw), Buffer.from("\nendstream\n"),
  ]);
  assert.equal(await extractTextFromPdf(pdf), "Subject\nData Structures");
});

test("portalDashboard PDF: empty, non-PDF and unterminated streams return no marks", async () => {
  for (const input of ["", '{"error":"unavailable"}', "%PDF-1.4\nstream\n(Broken) Tj"]) {
    const extracted = await extractTextFromPdf(new TextEncoder().encode(input));
    assert.equal(extracted, "");
    assert.deepEqual(parsePdfMarks(extracted), []);
  }
  assert.deepEqual(parsePdfMarks("CampusLynx\nNo results available"), []);
  assert.deepEqual(parsePdfMarks("Subject Code\nOM/FM\nOW/WT"), []);
});

test("portalDashboard PDF: incomplete subject rows do not shift the next subject's raw or weighted marks", () => {
  const lines = [
    "Course Code", "T1", "T2", "OM/FM", "OW/WT",
    "12/20", // Orphan score before any subject: ignore it.
    "Discrete Maths", "(MA101)", "8.5/10", "4.25/5",
    "Algorithms (CS202)", "0/20", "0/10", "9/10", "-",
    "Legend", "Ignored (CS999)", "20/20", "10/10",
  ];
  const rows = parsePdfMarks(lines.join("\n"));
  assert.deepEqual(rows.map((row) => [
    row.subjectcode, row.subjectdesc, row.eventcode, row.obtainedmarks,
    row.fullmarks, row.obtainedWeightage, row.weightage,
  ]), [
    ["MA101", "Discrete Maths", "T1", 8.5, 10, 4.25, 5],
    ["CS202", "Algorithms", "T1", 0, 20, 0, 10],
    ["CS202", "Algorithms", "T2", 9, 10, undefined, undefined],
  ]);
});

test("studentresult: mapSemesterRow reads totalcoursecredit/totalearnedcredit and mergeSemesterGpa fills SGPA/CGPA", () => {
  const sem = mapSemesterRow({
    stynumber: 4,
    sgpa: 8.65,
    cgpa: 8.32,
    totalcoursecredit: 22,
    totalearnedcredit: 22,
  });
  assert.deepEqual(sem, {
    semester: 4,
    sgpa: 8.65,
    cgpa: 8.32,
    credits: 22,
    earnedCredits: 22,
  });

  const merged = mergeSemesterGpa(
    [
      { semester: "4", sgpa: 0, cgpa: 0, subjects: [] },
      { semester: "3", sgpa: 7.9, cgpa: 8.0, subjects: [] },
    ],
    [sem]
  );
  assert.equal(merged[0].sgpa, 8.65);
  assert.equal(merged[0].cgpa, 8.32);
  assert.equal(merged[1].sgpa, 7.9);
  assert.equal(merged[1].cgpa, 8.0);
});
