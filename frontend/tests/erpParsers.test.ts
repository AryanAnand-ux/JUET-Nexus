import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { normalizeDateString, parseExamDateTime } from "../lib/portalExam.ts";
import {
  extractTextFromPdf,
  parsePdfMarks,
  mapDetailedMarks,
  mapRecentMarks,
  fetchPerformanceExtras,
} from "../lib/portalDashboard.ts";
import {
  mapAttendanceSummary,
  fetchAttendanceDetail,
  fetchAttendanceSummary,
} from "../lib/portalAttendance.ts";
import { fetchGradeCard } from "../lib/portalGrades.ts";
import { NetworkError, RequestTimeoutError, SessionExpiredError } from "../lib/errors.ts";
import type { JuetSession } from "../lib/session.ts";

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
      postEncrypted: async () => ({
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
      postEncrypted: async () => {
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
        postEncrypted: async () => {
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
      postEncrypted: async (path, payload) => {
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
        postEncrypted: async () => {
          throw new SessionExpiredError();
        },
      },
      session
    ),
    SessionExpiredError
  );
});

test("marks refresh picks up a new semester, placeholder releases and later exam events", async () => {
  const events = Array.from({ length: 10 }, (_, n) => ({
    exameventid: `EV${n}`, exameventdesc: `Assessment ${n}`,
  }));
  let published = false;
  const transport = {
    async getEncrypted() { return {}; },
    async postEncrypted(path: string, payload: Record<string, unknown>) {
      const current = payload.registrationid === "NEW";
      if (path.endsWith("getstudentexamevents")) {
        return { response: { eventcode: { examevent: current ? events : [] } } };
      }
      const rows = [];
      if (path.endsWith("getstudent-exammarks")) {
        if (!current) rows.push({ subjectcode: "OLD101", marks: 7, fullmarks: 10 });
        else if (!payload.exameventid) rows.push({ subjectcode: "CS101", exameventid: "EV0", marks: "-" });
        else if (published && payload.exameventid === "EV0") rows.push({ subjectcode: "CS101", marks: 0, fullmarks: 20 });
        else if (published && payload.exameventid === "EV9") rows.push({ subjectcode: "CS101", marks: 17.25, fullmarks: 25 });
      }
      return { status: { responseStatus: "Success" }, response: { viewmarksbystudent: rows } };
    },
  };
  const sync = () => fetchPerformanceExtras(transport,
    { instituteid: "I", companyid: "C", username: "test" },
    { enrollment: "test", name: "Student", branch: "", studentid: "S", branchcode: "", stynumber: "3" },
    [{ registrationid: "NEW" }, { registrationid: "OLD" }],
  );
  assert.equal((await sync()).detailedMarks[0].code, "OLD101");
  published = true;
  const result = await sync();
  assert.deepEqual(result.detailedMarks.map(course => course.code), ["CS101"]);
  assert.deepEqual(result.detailedMarks[0].components, [
    { name: "Assessment 0", obtained: 0, max: 20 },
    { name: "Assessment 9", obtained: 17.25, max: 25 },
  ]);
  assert.deepEqual(result.performance.recentMarks?.map(mark => mark.marks), [0, 17.25]);
});

test("marks keep fractional scores and never mix raw and weighted maxima", () => {
  const rows = [
    { subjectcode: "A", assessment: "Quiz 1", obtainedmarks: 0.25, weightage: 10 },
    { subjectcode: "A", assessment: "Quiz 2", obtainedWeightage: 0.25, fullmarks: 50, weightage: 5 },
    { subjectcode: "B", obtainedmarks: "AB", obtainedWeightage: 0 },
  ];
  const [course, ...others] = mapDetailedMarks(rows);
  assert.deepEqual(others, []);
  assert.equal(course.total, 0.5);
  assert.deepEqual(mapRecentMarks(rows).map(mark => [mark.event, mark.marks, mark.max]), [
    ["Quiz 1", 0.25, undefined], ["Quiz 2", 0.25, 5],
  ]);
});

test("attendance counts use registered components even when lecture logs are empty", async () => {
  const ctx = { instituteid: "I", stynumber: "1", registrationid: "R", registrationcode: "R" };
  const subject = { subject: "Lab", subjectid: "S", individualsubjectcode: "CS101" };
  const transport = {
    async postEncrypted(_path: string, payload: Record<string, unknown>) {
      const [{subjectcomponentid}] = payload.cmpidkey as Array<{ subjectcomponentid: string }>;
      const logs = subjectcomponentid === "P" ? [
        { datetime: "01/12/2026", present: "Present" },
        { datetime: "02/12/2026", present: "Absent" },
        { datetime: "03/12/2026", present: "Present" },
      ] : [];
      return { status: { responseStatus: "Success" }, response: { studentAttdsummarylist: logs } };
    },
  };
  const mixed = await fetchAttendanceDetail(transport, ctx, { ...subject, components: { L: "L", P: "P" } });
  assert.equal(mixed.logs.length, 3);
  assert.equal(mixed.classesHeld, 0);
  const lab = await fetchAttendanceDetail(transport, ctx, { ...subject, components: { P: "P" } });
  assert.deepEqual([lab.classesAttended, lab.classesHeld, lab.percentage], [2, 3, 66.7]);
  const [summary] = mapAttendanceSummary([{
    subjectcode: "Lab", Psubjectcomponentid: "P", Ppercentage: 0, LTpercantage: 60,
  }], ctx);
  assert.equal(summary.percentage, 0);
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
