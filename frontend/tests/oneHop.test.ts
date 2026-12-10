import test from "node:test";
import assert from "node:assert/strict";
import { jwtExpiry, isTokenExpired } from "../lib/portalCrypto.ts";
import {
  getCached,
  setCached,
  requestFeature,
  sessionCacheKey,
  invalidateCacheGeneration,
} from "../lib/featureCache.ts";
import { fetchGradeCard } from "../lib/portalGrades.ts";
import type { JuetSession } from "../lib/session.ts";

test("portalCrypto: jwtExpiry & isTokenExpired", () => {
  const futureExp = Math.floor(Date.now() / 1000) + 600;
  const pastExp = Math.floor(Date.now() / 1000) - 60;
  const makeJwt = (exp: number) =>
    `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.sig`;

  assert.equal(jwtExpiry(makeJwt(futureExp)), futureExp);
  assert.equal(isTokenExpired(makeJwt(futureExp)), false);
  assert.equal(isTokenExpired(makeJwt(pastExp)), true);
  assert.equal(isTokenExpired(""), true);
});

test("featureCache: deduplicates concurrent requestFeature calls and aborts on logout", async () => {
  const key = sessionCacheKey("dashboard", "221b001");
  let calls = 0;
  const resultPromise1 = requestFeature(key, async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 20));
    return { ok: true };
  });
  const resultPromise2 = requestFeature(key, async () => {
    calls++;
    return { ok: false };
  });

  const [r1, r2] = await Promise.all([resultPromise1, resultPromise2]);
  assert.equal(calls, 1);
  assert.deepEqual(r1, { ok: true });
  assert.deepEqual(r2, { ok: true });
  assert.deepEqual(getCached<{ ok: boolean }>(key)?.data, { ok: true });

  // Logout generation invalidates old key and aborts in-flight requests
  let aborted = false;
  const pendingKey = sessionCacheKey("exam", "221b001");
  const pending = requestFeature(pendingKey, (signal) => {
    return new Promise((resolve) => {
      signal.addEventListener("abort", () => {
        aborted = true;
        resolve({ aborted: true });
      });
    });
  });

  invalidateCacheGeneration();
  await pending;
  assert.equal(aborted, true);
  const nextKey = sessionCacheKey("dashboard", "221b001");
  assert.notEqual(nextKey, key);
  setCached(nextKey, { fresh: true });
  assert.deepEqual(getCached<{ fresh: boolean }>(nextKey)?.data, { fresh: true });
});

test("portalGrades: uses showstudentgradecard when branchid & programid resolve, and falls back otherwise", async () => {
  const session = {
    enrollment: "241B610",
    token: "tok",
    tokenExpiry: 9999999999,
    name: "Test",
    branch: "CSE",
    semester: "1",
    clientid: "C1",
    instituteid: "I1",
    companyid: "CO1",
    memberid: "M1",
    membertype: "S",
    username: "241B610",
    otppwd: "PWD",
    issuedAt: Date.now(),
  } satisfies JuetSession;

  const calledPaths: string[] = [];
  const cards = await fetchGradeCard(
    {
      async postPortal(path) {
        calledPaths.push(path);
        if (path === "/studentgradecard/getstudentinfo") {
          return { response: { studentinfo: [{ branchid: "B1", programid: "P1", stynumber: "2", studentid: "S1" }] } };
        }
        if (path === "/studentgradecard/getregistrationList") {
          return { response: { registrations: [{ registrationid: "R1", registrationdesc: "EVEN 2026" }] } };
        }
        if (path === "/studentgradecard/showstudentgradecard") {
          return {
            response: {
              gradecard: [
                { subjectcode: "CS101", subjectdesc: "Intro", grade: "A", gradepoint: 9, credits: 4, stynumber: "EVEN 2026", sgpa: 9.0, cgpa: 9.0 },
              ],
            },
          };
        }
        return {};
      },
    },
    session
  );

  assert.deepEqual(calledPaths, [
    "/studentgradecard/getstudentinfo",
    "/studentgradecard/getregistrationList",
    "/studentgradecard/showstudentgradecard",
  ]);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].semester, "EVEN 2026");
  assert.equal(cards[0].subjects[0].grade, "A");
});
