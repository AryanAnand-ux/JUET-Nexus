import test from "node:test";
import assert from "node:assert/strict";
import {
  clearPortalDashboardSessionState,
  fetchAttendanceWithFallback,
  fetchMarkRows,
  type DashboardTransport,
} from "../lib/portalDashboard.ts";
import { fetchGradeCard } from "../lib/portalGrades.ts";
import {
  fetchAttendanceDetail,
  type ComponentLogCache,
} from "../lib/portalAttendance.ts";
import type { JuetSession } from "../lib/session.ts";
import type { AttendanceDetailItem } from "../../shared/types/index.ts";

test("fetchMarkRows skips duplicate per-event EXAM_MARKS_PATH calls already returned in base JSON", async () => {
  const calledEventIds: Array<string | undefined> = [];
  let baseCallCount = 0;

  const mockTransport: DashboardTransport = {
    async getEncrypted() {
      return {};
    },
    async postEncrypted(path: string, payload: Record<string, unknown>) {
      if (path === "/studentsexamview/getstudent-exammarks") {
        if ("exameventid" in payload) {
          const id = String(payload.exameventid);
          calledEventIds.push(id);
          return {
            status: { responseStatus: "Success" },
            response: {
              viewmarksbystudent: [
                {
                  subjectcode: "CS301",
                  subjectdesc: "Algorithms",
                  eventcode: "T2",
                  marks: 18,
                  fullmarks: 25,
                  exameventid: id,
                },
              ],
            },
          };
        }

        baseCallCount += 1;
        return {
          status: { responseStatus: "Success" },
          response: {
            viewmarksbystudent: [
              {
                subjectcode: "CS301",
                subjectdesc: "Algorithms",
                eventcode: "T1",
                marks: 15,
                fullmarks: 20,
                exameventid: "EV1",
              },
            ],
          },
        };
      }

      if (path === "/studentcommonsontroller/getstudentexamevents") {
        return {
          status: { responseStatus: "Success" },
          response: {
            eventcode: {
              examevent: [{ exameventid: "EV1" }, { exameventid: "EV2" }],
            },
          },
        };
      }

      return { status: { responseStatus: "Success" }, response: {} };
    },
  };

  const rows = await fetchMarkRows(mockTransport, {
    instituteid: "INST1",
    registrationid: "REG1",
    companyid: "COMP1",
  });

  assert.equal(baseCallCount, 1);
  assert.deepEqual(calledEventIds, ["EV2"]);
  assert.equal(rows.length, 2);
});

test("fetchGradeCard caps concurrent showstudentgradecard requests to at most 3", async () => {
  let activeRequests = 0;
  let maxConcurrentRequests = 0;

  const session = {
    enrollment: "221B001",
    token: "tok",
    tokenExpiry: 9999999999,
    name: "Test Student",
    branch: "CSE",
    semester: "7",
    clientid: "C1",
    instituteid: "INST1",
    companyid: "CO1",
    memberid: "M1",
    membertype: "S",
    username: "221B001",
    otppwd: "PWD",
    issuedAt: Date.now(),
  } satisfies JuetSession;

  const registrations = Array.from({ length: 7 }, (_, i) => ({
    registrationid: `REG${i + 1}`,
    registrationdesc: `SEM ${i + 1}`,
  }));

  const mockTransport = {
    async postEncrypted(path: string, payload: Record<string, unknown>) {
      if (path === "/studentgradecard/getstudentinfo") {
        return {
          status: { responseStatus: "Success" },
          response: {
            studentinfo: [
              {
                branchid: "BR1",
                programid: "PR1",
                stynumber: "7",
                studentid: "S1",
              },
            ],
          },
        };
      }

      if (path === "/studentgradecard/getregistrationList") {
        return {
          status: { responseStatus: "Success" },
          response: { registrations },
        };
      }

      if (path === "/studentgradecard/showstudentgradecard") {
        activeRequests += 1;
        maxConcurrentRequests = Math.max(maxConcurrentRequests, activeRequests);
        await new Promise((resolve) => setTimeout(resolve, 15));
        activeRequests -= 1;

        const regId = String(payload.registrationid ?? "REG");
        return {
          status: { responseStatus: "Success" },
          response: {
            gradecard: [
              {
                subjectcode: `SUB-${regId}`,
                subjectdesc: `Subject ${regId}`,
                grade: "A",
                gradepoint: 9,
                credits: 4,
                stynumber: regId,
              },
            ],
          },
        };
      }

      return { status: { responseStatus: "Success" }, response: {} };
    },
  };

  const cards = await fetchGradeCard(mockTransport, session);

  assert.ok(
    maxConcurrentRequests <= 3,
    `Expected max concurrency <= 3, got ${maxConcurrentRequests}`
  );
  assert.ok(maxConcurrentRequests >= 2, "Expected parallel bounded concurrency");
  assert.equal(cards.length, 7);
});

test("fetchAttendanceDetail forwards AbortSignal and skips network retry once aborted", async () => {
  const controller = new AbortController();
  let requestAttempts = 0;

  const mockTransport = {
    async postEncrypted(
      _path: string,
      _payload: Record<string, unknown>,
      options?: { timeout?: number; signal?: AbortSignal }
    ) {
      requestAttempts += 1;
      assert.equal(options?.signal, controller.signal);
      controller.abort();
      const err = new Error("network abort");
      err.name = "AbortError";
      throw err;
    },
  };

  await assert.rejects(
    () =>
      fetchAttendanceDetail(
        mockTransport,
        {
          instituteid: "INST1",
          registrationid: "REG1",
          registrationcode: "2026ODD",
          stynumber: "4",
        },
        {
          subject: "CS101",
          subjectid: "S1",
          individualsubjectcode: "CS101",
          components: { L: "CL1" },
        },
        { signal: controller.signal }
      ),
    (err: unknown) => (err as Error)?.name === "AbortError"
  );

  assert.equal(requestAttempts, 1);
});

test("fetchAttendanceWithFallback probes cold registration candidates concurrently and remembers active registration", async () => {
  clearPortalDashboardSessionState("231B999");
  let active = 0;
  let maxConcurrent = 0;
  const calledRegs: string[] = [];

  const mockTransport: DashboardTransport = {
    async getEncrypted() {
      return {};
    },
    async postEncrypted(_path: string, payload: Record<string, unknown>) {
      const regId = String(payload.registrationid ?? "");
      calledRegs.push(regId);
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;

      if (regId === "REG_FUTURE_EMPTY") {
        return { status: { responseStatus: "Success" }, response: { studentattendancelist: [] } };
      }
      return {
        status: { responseStatus: "Success" },
        response: {
          studentattendancelist: [
            { subjectcode: "CS101 - Algorithms", subjectid: "S1", individualsubjectcode: "CS101", LTpercantage: 85 },
          ],
        },
      };
    },
  };

  const regs = [
    { registrationid: "REG_FUTURE_EMPTY", registrationcode: "2027EVE" },
    { registrationid: "REG_ACTIVE", registrationcode: "2026ODD" },
  ];

  const rows = await fetchAttendanceWithFallback(mockTransport, "INST1", "5", regs, "231B999");
  assert.equal(maxConcurrent, 2, "expected cold candidates to run concurrently");
  assert.equal(rows.length, 1);
  assert.deepEqual(calledRegs.sort(), ["REG_ACTIVE", "REG_FUTURE_EMPTY"]);

  // Warm call uses cached preferred registration in 1 RTT
  calledRegs.length = 0;
  const warmRows = await fetchAttendanceWithFallback(mockTransport, "INST1", "5", regs, "231B999");
  assert.equal(warmRows.length, 1);
  assert.deepEqual(calledRegs, ["REG_ACTIVE"]);
  clearPortalDashboardSessionState("231B999");
});

test("fetchAttendanceDetail caches succeeded components across partial timeout retries", async () => {
  const store = new Map<string, AttendanceDetailItem[]>();
  const componentCache: ComponentLogCache = {
    get: (k) => store.get(k),
    set: (k, v) => store.set(k, v),
  };

  let failLecture = true;
  const calledComponents: string[] = [];

  const mockTransport = {
    async postEncrypted(_path: string, payload: Record<string, unknown>) {
      const compId = String((payload.cmpidkey as Array<{ subjectcomponentid: string }>)[0].subjectcomponentid);
      calledComponents.push(compId);
      if (compId === "CMP_L" && failLecture) {
        const err = new Error("Request timeout");
        err.name = "RequestTimeoutError";
        throw err;
      }
      return {
        status: { responseStatus: "Success" },
        response: {
          studentAttdsummarylist: [
            { datetime: "01/12/2026 (10:00 AM)", present: "Present" },
          ],
        },
      };
    },
  };

  const ctx = {
    instituteid: "INST1",
    registrationid: "REG1",
    registrationcode: "2026ODD",
    stynumber: "5",
  };
  const subject = {
    subject: "Mathematics",
    subjectid: "SUB1",
    individualsubjectcode: "MA106",
    components: { L: "CMP_L", T: "CMP_T" },
  };

  // Attempt 1: Lecture fails, Tutorial succeeds and is memoized, overall throws
  await assert.rejects(() =>
    fetchAttendanceDetail(mockTransport, ctx, subject, { componentCache })
  );
  assert.deepEqual(calledComponents.sort(), ["CMP_L", "CMP_T"]);
  assert.equal(store.size, 1);

  // Attempt 2: Lecture recovers, Tutorial is reused without hitting ERP again
  calledComponents.length = 0;
  failLecture = false;
  const result = await fetchAttendanceDetail(mockTransport, ctx, subject, { componentCache });
  assert.deepEqual(calledComponents, ["CMP_L"]);
  assert.equal(result.logs.length, 2);
});
