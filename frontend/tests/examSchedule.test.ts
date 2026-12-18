import test from "node:test";
import assert from "node:assert/strict";
import { eligibleRegistrations, fetchExamSchedule, getExamTiming, semesterLabel } from "../lib/portalExam.ts";

test("section registration IDs stay intact across promotion, gaps and future registrations", () => {
  const rows = [
    { registrationid: "future", registrationcode: "2027EVESEM" },
    { registrationid: "attendance-now", registrationcode: "ODD 2026" },
    { registrationid: "old", registrationcode: "2025ODDSEM" },
    { registrationid: "outside", registrationcode: "2024EVESEM" },
    { registrationid: "other", registrationdesc: "Summer" },
  ];
  const current = { registrationid: "marks-now", registrationcode: "2026ODDSEM" };
  const eligible = eligibleRegistrations(rows, "3", current);
  assert.deepEqual(eligible.map(r => r.registrationid), ["attendance-now", "old"]);
  assert.deepEqual(eligible.map(r => semesterLabel(r, "3", current)), ["Sem 3", "Sem 1"]);
  assert.equal(eligibleRegistrations(rows, "4", rows[0])[0].registrationid, "future");
});

test("Exams drops a cached future term and requests the eligible exam registration", async () => {
  const current = { registrationid: "marks-now", registrationcode: "2026ODDSEM" };
  const semesters = [
    { registrationid: "exam-future", registrationdesc: "2027 EVEN SEMESTER" },
    { registrationid: "exam-now", registrationdesc: "2026 ODD SEMESTER" },
  ];
  const result = await fetchExamSchedule({
    async postPortal(path, payload) {
      assert.ok(path.includes("getstudentexamevents"));
      assert.equal(payload.registationid, "exam-now");
      return { response: { eventcode: { examevent: [] } } };
    },
  }, identity, {
    cachedSemesters: semesters, registrationid: "exam-future", exameventid: "future-event",
    semesterContext: { currentSemester: "3", registrations: [current] },
  });
  assert.equal(result.registrationid, "exam-now");
  assert.deepEqual(result.availableSemesters?.map(s => s.registrationdesc), ["Sem 3"]);
});

const identity = { clientid: "client", instituteid: "institute" } as any;

test("exam and performance labels count back from the profile even with gaps in the ERP list", () => {
  const current = { registrationid: "now", registrationcode: "2026ODDSEM" };
  assert.equal(semesterLabel(current, "5", current), "Sem 5");
  assert.equal(semesterLabel(current, "3", current), "Sem 3");
  assert.equal(semesterLabel({ registrationid: "prev", registrationcode: "2026EVESEM" }, "3", current), "Sem 2");
  assert.equal(semesterLabel(current, undefined, current), "");
  assert.equal(semesterLabel({ registrationid: "prev", registrationdesc: "2026 EVEN SEMESTER" }, "5", current), "Sem 4");
  assert.equal(semesterLabel({ registrationid: "old", registrationcode: "2025ODDSEM" }, "5", current), "Sem 3");
  assert.equal(semesterLabel({ registrationid: "first", registrationdesc: "Semester 1" }), "Sem 1");
  assert.equal(semesterLabel({ registrationid: "extra", registrationdesc: "Summer" }, "5", current), "");
});

test("same-day papers advance at their IST start and end times", () => {
  const morning = { datetime: "2026-11-20", datetimeupto: "09:00 AM – 12:00 PM" };
  const afternoon = { ...morning, datetimeupto: "02:00 PM" };
  const before = Date.parse("2026-11-20T08:00:00+05:30");
  const during = Date.parse("2026-11-20T10:00:00+05:30");
  const end = Date.parse("2026-11-20T12:00:00+05:30");
  assert.equal(getExamTiming(morning, before)?.nextAt, before + 3_600_000);
  assert.deepEqual(getExamTiming(morning, during), { completed: false, diffDays: 0, nextAt: null });
  assert.equal(getExamTiming(afternoon, during)?.nextAt, end + 2 * 3_600_000);
  assert.equal(getExamTiming(morning, end)?.completed, true);
});

test("papers without an end time remain through the exam day, and undated papers stay unclassified", () => {
  const midnight = Date.parse("2026-11-21T00:00:00+05:30");
  for (const datetimeupto of ["", "10:00 AM"]) {
    const item = { datetime: "2026-11-20", datetimeupto };
    assert.equal(getExamTiming(item, midnight - 1)?.completed, false);
    assert.equal(getExamTiming(item, midnight)?.completed, true);
  }
  assert.equal(getExamTiming({ datetime: "", datetimeupto: "" }, midnight), null);
});

test("exam schedule: parses room/seat/time and sorts papers by date", async () => {
  const requests: string[] = [];
  const transport = {
    async postPortal(path: string) {
      requests.push(path);
      if (path.includes("getsemestercode")) {
        return {
          response: {
            semesterCodeinfo: {
              semestercode: [
                { registrationid: "reg-1", registrationdesc: "Semester 8" },
              ],
            },
          },
        };
      }
      if (path.includes("getstudentexamevents")) {
        return {
          response: {
            eventcode: {
              examevent: [{ exameventid: "event-1", exameventdesc: "End Semester" }],
            },
          },
        };
      }
      return {
        response: {
          subjectinfo: [
            {
              subjectname: "Physics (PH101)",
              examdate: "20/11/2026",
              examtime: "09:00 AM to 12:00 PM",
              roomcode: "R102: Block A",
              seatno: "S20",
            },
            {
              subjectname: "Mathematics (MA101)",
              examdate: "10/11/2026",
              examtime: "02:00 PM",
              roomcode: "R101",
              seatno: "S12",
            },
          ],
        },
      };
    },
  };

  const schedule = await fetchExamSchedule(transport, identity);

  assert.equal(requests.length, 3);
  assert.deepEqual(
    schedule.items.map((item) => item.datetime),
    ["2026-11-10", "2026-11-20"]
  );
  assert.equal(schedule.items[0].subject, "Mathematics");
  assert.equal(schedule.items[0].datetimeupto, "02:00 PM");
  assert.equal(schedule.items[0].roomcode, "R101");
  assert.equal(schedule.items[0].seatno, "S12");
  assert.equal(schedule.items[1].roomcode, "R102: Block A");
  assert.equal(schedule.items[1].seatno, "S20");
});

test("exam schedule: exposes every ERP exam type and fetches the selected one", async () => {
  const schedulePayloads: Record<string, unknown>[] = [];
  const transport = {
    async postPortal(path: string, payload: Record<string, unknown>) {
      if (path.includes("getsemestercode")) {
        return {
          response: {
            semesterCodeinfo: {
              semestercode: [
                { registrationid: "reg-1", registrationdesc: "Semester 8" },
              ],
            },
          },
        };
      }
      if (path.includes("getstudentexamevents")) {
        return {
          response: {
            eventcode: {
              examevent: [
                { exameventid: "evt-test2", exameventdesc: "TEST-2" },
                { exameventid: "evt-test3", exameventdesc: "TEST-3" },
                { exameventid: "evt-makeup", exameventdesc: "Make-up Test" },
              ],
            },
          },
        };
      }

      schedulePayloads.push(payload);
      return {
        response: {
          subjectinfo: [
            {
              subjectname: "Physics (PH101)",
              examdate: "12/12/2026",
              examtime: "10:00 AM",
              roomcode: "A101",
              seatno: "1",
            },
          ],
        },
      };
    },
  };

  const defaultSchedule = await fetchExamSchedule(transport, identity);
  assert.deepEqual(
    defaultSchedule.availableEvents?.map((event) => event.exameventdesc),
    ["TEST-2", "TEST-3", "Make-up Test"]
  );
  assert.equal(defaultSchedule.exameventid, "evt-makeup");
  assert.equal(defaultSchedule.event, "Make-up Test");

  const selected = await fetchExamSchedule(transport, identity, {
    exameventid: "evt-test2",
  });
  assert.equal(selected.exameventid, "evt-test2");
  assert.equal(selected.event, "TEST-2");
  assert.equal(selected.items[0].subject, "Physics");
  assert.equal(schedulePayloads.at(-1)?.exameventid, "evt-test2");
});

test("exam schedule: uses the selected semester's exam events", async () => {
  const eventRequests: Array<Record<string, unknown>> = [];
  const scheduleRequests: Array<Record<string, unknown>> = [];

  const transport = {
    async postPortal(path: string, payload: Record<string, unknown>) {
      if (path.includes("getsemestercode")) {
        return {
          response: {
            semesterCodeinfo: {
              semestercode: [
                {
                  registrationid: "reg-8",
                  registrationdesc: "Semester 8",
                  registrationdateto: "2026-12-31",
                },
                {
                  registrationid: "reg-7",
                  registrationdesc: "Semester 7",
                  registrationdateto: "2026-06-30",
                },
              ],
            },
          },
        };
      }
      if (path.includes("getstudentexamevents")) {
        eventRequests.push(payload);
        const events =
          String(payload.registationid) === "reg-7"
            ? [{ exameventid: "evt-s7", exameventdesc: "TEST-2" }]
            : [{ exameventid: "evt-s8", exameventdesc: "Make-up Test" }];
        return { response: { eventcode: { examevent: events } } };
      }

      scheduleRequests.push(payload);
      return {
        response: {
          subjectinfo: [
            {
              subjectname: "Mathematics (MA101)",
              examdate: "15/12/2026",
              examtime: "11:00 AM",
            },
          ],
        },
      };
    },
  };

  const latest = await fetchExamSchedule(transport, identity);
  assert.equal(latest.registrationid, "reg-8");
  assert.equal(latest.event, "Make-up Test");

  const older = await fetchExamSchedule(transport, identity, {
    registrationid: "reg-7",
  });
  assert.equal(older.registrationid, "reg-7");
  assert.equal(older.semester, "Semester 7");
  assert.deepEqual(
    older.availableEvents,
    [{ exameventid: "evt-s7", exameventdesc: "TEST-2" }]
  );
  assert.equal(older.exameventid, "evt-s7");
  assert.equal(older.items[0].subject, "Mathematics");
  assert.equal(String(eventRequests.at(-1)?.registationid), "reg-7");
  assert.equal(String(scheduleRequests.at(-1)?.exameventid), "evt-s7");
});

test("exam schedule: distinguishes no exam types from an empty timetable", async () => {
  const transport = {
    async postPortal(path: string) {
      if (path.includes("getsemestercode")) {
        return {
          response: {
            semesterCodeinfo: {
              semestercode: [
                { registrationid: "reg-1", registrationdesc: "Semester 8" },
              ],
            },
          },
        };
      }
      if (path.includes("getstudentexamevents")) {
        // CampusLynx 204 is normalised to an empty object by portalClient.
        return {};
      }
      return { response: { subjectinfo: [] } };
    },
  };

  const noTypes = await fetchExamSchedule(transport, identity);
  assert.equal(noTypes.registrationid, "reg-1");
  assert.deepEqual(noTypes.availableEvents, []);
  assert.deepEqual(noTypes.items, []);
  assert.equal(noTypes.exameventid, "");

  const withTypesButNoSchedule = await fetchExamSchedule(transport, identity, {
    cachedMetadata: {
      registrationid: "reg-1",
      semester: "Semester 8",
      availableEvents: [{ exameventid: "evt-1", exameventdesc: "TEST-2" }],
      ts: Date.now(),
    },
    exameventid: "evt-1",
  });
  assert.equal(withTypesButNoSchedule.exameventid, "evt-1");
  assert.equal(withTypesButNoSchedule.event, "TEST-2");
  assert.deepEqual(withTypesButNoSchedule.items, []);
  assert.equal(withTypesButNoSchedule.availableEvents?.length, 1);
});

test("exam schedule: fetches semesters, events, and timetable concurrently when IDs are known, falling back if IDs moved", async () => {
  let active = 0;
  let maxConcurrent = 0;
  const calledPaths: string[] = [];

  const transport = {
    async postPortal(path: string, payload: Record<string, unknown>) {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      calledPaths.push(path.split("/").pop() ?? path);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;

      if (path.includes("getsemestercode")) {
        return {
          response: {
            semesterCodeinfo: {
              semestercode: [
                { registrationid: "reg-8", registrationdesc: "Semester 8" },
              ],
            },
          },
        };
      }
      if (path.includes("getstudentexamevents")) {
        return {
          response: {
            eventcode: {
              examevent: [{ exameventid: "evt-end", exameventdesc: "End Term" }],
            },
          },
        };
      }
      const eventId = String(payload.exameventid ?? "");
      return {
        response: {
          subjectinfo: eventId === "evt-end"
            ? [{ subjectname: "Networks", examdate: "18/12/2026", examtime: "09:30 AM" }]
            : [],
        },
      };
    },
  };

  const parallelResult = await fetchExamSchedule(transport, identity, {
    registrationid: "reg-8",
    exameventid: "evt-end",
    force: true,
  });
  assert.equal(maxConcurrent, 3, "expected semesters, events, and schedule to run concurrently");
  assert.equal(parallelResult.items[0].subject, "Networks");
  assert.equal(calledPaths.length, 3);

  // If stale event ID no longer exists in ERP, falls back seamlessly to latest ERP event
  calledPaths.length = 0;
  const fallbackResult = await fetchExamSchedule(transport, identity, {
    registrationid: "reg-8",
    exameventid: "evt-stale-missing",
    force: true,
  });
  assert.equal(fallbackResult.exameventid, "evt-end");
  assert.equal(fallbackResult.items[0].subject, "Networks");

  // Speculative error on an actually stale registration/event ID does not block fallback
  const errorTransport = {
    async postPortal(path: string, payload: Record<string, unknown>) {
      if (path.includes("getsemestercode")) {
        return {
          response: {
            semesterCodeinfo: {
              semestercode: [{ registrationid: "reg-8", registrationdesc: "Semester 8" }],
            },
          },
        };
      }
      if (path.includes("getstudentexamevents")) {
        if (payload.registationid === "reg-stale") {
          throw new Error("stale registration");
        }
        return {
          response: {
            eventcode: {
              examevent: [{ exameventid: "evt-end", exameventdesc: "End Term" }],
            },
          },
        };
      }
      if (payload.exameventid === "evt-stale") {
        throw new Error("stale event");
      }
      return {
        response: {
          subjectinfo: [{ subjectname: "Networks", examdate: "18/12/2026", examtime: "09:30 AM" }],
        },
      };
    },
  };
  const recovered = await fetchExamSchedule(errorTransport, identity, {
    registrationid: "reg-stale",
    exameventid: "evt-stale",
    force: true,
  });
  assert.equal(recovered.registrationid, "reg-8");
  assert.equal(recovered.exameventid, "evt-end");
  assert.equal(recovered.items[0].subject, "Networks");
});
