import test from "node:test";
import assert from "node:assert/strict";
import { fetchMarkRows, type DashboardTransport } from "../lib/portalDashboard.ts";
import { fetchGradeCard } from "../lib/portalGrades.ts";
import { fetchAttendanceDetail } from "../lib/portalAttendance.ts";
import type { JuetSession } from "../lib/session.ts";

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
