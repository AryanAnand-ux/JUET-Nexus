import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";

import {
  postPortal,
  getPortal,
  getBuffer,
  recoverPortalSession,
  cancelRefresh,
} from "../lib/portalClient.ts";
import { SessionExpiredError } from "../lib/errors.ts";
import { loadSession } from "../lib/session.ts";

/** Install isolated browser storage containing a synthetic session. */
function mockSession(t: TestContext) {
  const values = new Map<string, string>();
  values.set("juet.session", JSON.stringify({
    enrollment: "TEST001",
    username: "TEST001",
    token: "original-token",
    tokenExpiry: 0,
  }));

  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, value); },
        removeItem: (key: string) => { values.delete(key); },
      },
    },
  });

  cancelRefresh();
  t.after(() => {
    cancelRefresh();
    if (previous) {
      Object.defineProperty(globalThis, "window", previous);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  });
}

const dataPath = "/api/proxy/studentsgpacgpa/loadData";
const refreshPath = "/api/proxy/token/refreshTokenRequest";

// HTTP 401 and an empty HTTP 200 both require authentication recovery.
for (const status of [401, 200]) {
  test(`portalClient: recovers HTTP ${status} with an empty body and retries with the refreshed token`, async (t) => {
    mockSession(t);
    const calls: Array<{ url: string; authorization: string | null }> = [];
    let dataRequests = 0;

    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, authorization: new Headers(init?.headers).get("authorization") });

      if (url === refreshPath) {
        return Response.json({ response: { msg: "Success", token: "refreshed-token" } });
      }
      assert.equal(url, dataPath);
      dataRequests++;
      if (dataRequests === 1) return new Response(null, { status });
      return Response.json({ response: { result: "success" } });
    });

    const result = await postPortal("studentsgpacgpa/loadData", {});
    assert.deepEqual(result, { response: { result: "success" } });
    assert.equal(dataRequests, 2);
    assert.deepEqual(calls.map((call) => call.url), [dataPath, refreshPath, dataPath]);
    assert.equal(calls[0].authorization, "Bearer original-token");
    assert.equal(calls[2].authorization, "Bearer refreshed-token");
    assert.equal(loadSession()?.token, "refreshed-token");
  });
}

test("portalClient: HTTP 204 is valid and does not refresh authentication", async (t) => {
  mockSession(t);
  const request = t.mock.method(globalThis, "fetch", async () =>
    new Response(null, { status: 204 })
  );

  assert.deepEqual(await postPortal("studentsgpacgpa/loadData", {}), {});
  assert.deepEqual(await getPortal("token/marqeelist"), {});
  assert.deepEqual(
    await getBuffer("studentsexamview/printstudent-exammarks/1/2/sem-3"),
    new Uint8Array()
  );
  assert.equal(request.mock.callCount(), 3);
  assert.equal(loadSession()?.token, "original-token");
});

test("portalClient: failed refresh without saved credentials stops recovery", async (t) => {
  mockSession(t);
  const paths: string[] = [];

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    paths.push(String(input));
    return new Response(null, { status: 401 });
  });

  await assert.rejects(postPortal("studentsgpacgpa/loadData", {}), SessionExpiredError);
  assert.deepEqual(paths, [dataPath, refreshPath]);
  assert.equal(loadSession()?.token, "original-token");
});

test("portalClient: concurrent recovery requests share a single refresh", async (t) => {
  mockSession(t);
  const request = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    assert.equal(String(input), refreshPath);
    return Response.json({ response: { msg: "Success", token: "refreshed-token" } });
  });

  const results = await Promise.all([
    recoverPortalSession(true),
    recoverPortalSession(true),
    recoverPortalSession(true),
  ]);

  assert.deepEqual(results, [true, true, true]);
  assert.equal(request.mock.callCount(), 1);
  assert.equal(loadSession()?.token, "refreshed-token");
});
