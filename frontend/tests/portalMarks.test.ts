import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchMarkRows,
  mapDetailedMarks,
  mapRecentMarks,
} from "../lib/portalDashboard.ts";
import { matchesAssessment } from "../lib/assessmentMapping.ts";

test("mark mapping preserves a genuine zero and keeps missing or invalid scores unavailable", () => {
  const rows = [
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T1", obtainedmarks: 0, fullmarks: 20 },
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T2", obtainedmarks: "", fullmarks: 20 },
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T3", obtainedmarks: -1, fullmarks: 20 },
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T4", obtainedmarks: "not entered", fullmarks: 20 },
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T5", fullmarks: 20 },
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T6", obtainedmarks: false, fullmarks: 20 },
  ];

  const [detailed] = mapDetailedMarks(rows);
  assert.deepEqual(
    detailed.components.map((component) => component.obtained),
    [0, null, null, null, null, null]
  );
  assert.equal(detailed.total, null);

  const recent = mapRecentMarks(rows);
  assert.deepEqual(recent.map((mark) => mark.marks), [0, null, null, null, null, null]);
});

test("a course with only genuine zero scores retains a numeric zero total", () => {
  const [detailed] = mapDetailedMarks([
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T1", obtainedmarks: "0", fullmarks: "20" },
  ]);

  assert.equal(detailed.components[0].obtained, 0);
  assert.equal(detailed.total, 0);
});

test("missing and negative maxima stay unavailable while a genuine zero is preserved", () => {
  const recent = mapRecentMarks([
    { subjectcode: "CS101", subjectdesc: "Computer Science", obtainedmarks: 10 },
    { subjectcode: "CS102", subjectdesc: "Data Science", obtainedmarks: 10, fullmarks: -1 },
    { subjectcode: "CS103", subjectdesc: "Math", obtainedmarks: 0, fullmarks: 0 },
  ]);

  assert.deepEqual(recent.map((mark) => mark.max), [null, null, 0]);
});

test("course totals are unavailable when a component maximum is missing or invalid", () => {
  const missingMaximum = mapDetailedMarks([
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T1", obtainedmarks: 10, fullmarks: 20 },
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T2", obtainedmarks: 5 },
  ])[0];
  const invalidMaximum = mapDetailedMarks([
    { subjectcode: "CS102", subjectdesc: "Data Science", eventcode: "T1", obtainedmarks: 10, fullmarks: -1 },
  ])[0];
  const zeroMaximum = mapDetailedMarks([
    { subjectcode: "CS103", subjectdesc: "Math", eventcode: "T1", obtainedmarks: 0, fullmarks: 0 },
  ])[0];

  assert.equal(missingMaximum.components[1].max, null);
  assert.equal(missingMaximum.total, null);
  assert.equal(invalidMaximum.components[0].max, null);
  assert.equal(invalidMaximum.total, null);
  assert.equal(zeroMaximum.components[0].max, 0);
  assert.equal(zeroMaximum.total, 0);
});

test("course totals sum scores when every component maximum is valid", () => {
  const [course] = mapDetailedMarks([
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T1", obtainedmarks: 10, fullmarks: 20 },
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "T2", obtainedmarks: 15, fullmarks: 30 },
  ]);

  assert.equal(course.total, 25);
});

test("mark rows with alternate or missing subject codes stay in one subject", () => {
  const courses = mapDetailedMarks([
    { subjectcode: "CS101", subjectdesc: "Computer Science", eventcode: "TEST-1", obtainedmarks: 10, fullmarks: 20 },
    { subjectdesc: "Computer Science", eventcode: "PRACTICAL-1", obtainedmarks: 8, fullmarks: 10 },
    { subjectcode: "CSE101", subjectdesc: "Computer Science", eventcode: "TEST-2", obtainedmarks: 12, fullmarks: 20 },
  ]);

  assert.equal(courses.length, 1);
  const [course] = courses;
  assert.equal(course.components.length, 3);
});

test("per-event results inherit the ERP assessment label and deduplicate with base rows", async () => {
  const row = {
    subjectcode: "CS101",
    subjectdesc: "Computer Science",
    exameventid: "event-t1",
    obtainedmarks: 10,
    fullmarks: 20,
  };
  const transport = {
    async postEncrypted(path: string, payload: Record<string, unknown> = {}) {
      if (path.includes("getstudentexamevents")) {
        return {
          status: { responseStatus: "Success" },
          response: {
            eventcode: {
              examevent: [{ exameventid: "event-t1", exameventdesc: "TEST-1" }],
            },
          },
        };
      }
      return {
        status: { responseStatus: "Success" },
        response: {
          viewmarksbystudent: payload.exameventid ? [row] : [row],
        },
      };
    },
  };

  const rows = await fetchMarkRows(transport as never, {
    instituteid: "institute",
    registrationid: "registration",
    companyid: "company",
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].eventcode, "TEST-1");
  assert.equal(matchesAssessment(String(rows[0].eventcode), "T1"), true);
});

test("same-label per-event rows deduplicate by assessment label", async () => {
  const row = {
    subjectcode: "CS101",
    subjectdesc: "Computer Science",
    obtainedmarks: 10,
    fullmarks: 20,
  };
  const transport = {
    async postEncrypted(path: string, payload: Record<string, unknown> = {}) {
      if (path.includes("getstudentexamevents")) {
        return {
          status: { responseStatus: "Success" },
          response: {
            eventcode: {
              examevent: [
                { exameventid: "event-a", exameventdesc: "COMMON TEST" },
                { exameventid: "event-b", exameventdesc: "COMMON TEST" },
              ],
            },
          },
        };
      }

      if (!payload.exameventid) {
        return { status: { responseStatus: "Success" }, response: { viewmarksbystudent: [] } };
      }

      return {
        status: { responseStatus: "Success" },
        response: {
          viewmarksbystudent: payload.exameventid === "event-a" ? [row, row] : [row],
        },
      };
    },
  };

  const rows = await fetchMarkRows(transport as never, {
    instituteid: "institute",
    registrationid: "registration",
    companyid: "company",
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].eventcode, "COMMON TEST");
});

test("base and per-event copies without response IDs deduplicate using one unambiguous event ID", async () => {
  const row = {
    subjectcode: "CS212",
    subjectdesc: "Computer Networks Lab",
    eventcode: "P-1",
    obtainedmarks: 7,
    fullmarks: 15,
  };
  const transport = {
    async postEncrypted(path: string, payload: Record<string, unknown> = {}) {
      if (path.includes("getstudentexamevents")) {
        return {
          status: { responseStatus: "Success" },
          response: {
            eventcode: {
              examevent: [{ exameventid: "event-p1", exameventdesc: "P-1" }],
            },
          },
        };
      }
      return {
        status: { responseStatus: "Success" },
        response: { viewmarksbystudent: payload.exameventid ? [row, row] : [row] },
      };
    },
  };

  const rows = await fetchMarkRows(transport as never, {
    instituteid: "institute",
    registrationid: "registration",
    companyid: "company",
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].exameventid, "event-p1");
  assert.equal(rows[0].eventcode, "P-1");
});
