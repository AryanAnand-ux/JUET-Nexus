import test from "node:test";
import assert from "node:assert/strict";
import { normalizeDateString, parseExamDateTime } from "../lib/portalExam.ts";
import {
  extractTextFromPdf,
  parsePdfMarks,
  mapDetailedMarks,
  mapRecentMarks,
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
