import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { cancelRefresh, recoverPortalSession } from "../lib/portalClient.ts";
import { toPortalError, SessionExpiredError, PortalError, NetworkError, isAuthError, toUiError } from "../lib/errors.ts";
import { saveCredentials, loadCredentials, clearCredentials, loadSession, clearSession } from "../lib/session.ts";

test("toPortalError: extracts status.errors and maps auth strings to SessionExpiredError", () => {
  const errArr = toPortalError(
    { status: { responseStatus: "Failure", errors: ["Token expired", "Please re-login"] } },
    200
  );
  assert.ok(errArr instanceof SessionExpiredError);

  const errStr = toPortalError(
    { status: { responseStatus: "Failure", errors: "Unauthorized request" } },
    200
  );
  assert.ok(errStr instanceof SessionExpiredError);

  const errNonAuth = toPortalError(
    { status: { responseStatus: "Failure", errors: "No records found" } },
    200
  );
  assert.equal(errNonAuth.message, "No records found");
  assert.equal(errNonAuth instanceof SessionExpiredError, false);
});

function installCredentialStorage(t: TestContext) {
  const ls = new Map<string, string>();
  const keyStore = new Map<string, CryptoKey>();
  let failIdb = false;

  const mockDb = {
    close: () => undefined,
    transaction: () => {
      const tx: {
        oncomplete: null | (() => void);
        onabort: null | (() => void);
        onerror: null | (() => void);
        objectStore: () => unknown;
      } = {
        oncomplete: null,
        onabort: null,
        onerror: null,
        objectStore: () => ({
          get: (k: string) => {
            const req: { result?: CryptoKey; onsuccess: null | (() => void) } = {
              onsuccess: null,
            };
            queueMicrotask(() => {
              req.result = keyStore.get(k);
              req.onsuccess?.();
            });
            return req;
          },
          put: (v: CryptoKey, k: string) => {
            keyStore.set(k, v);
            queueMicrotask(() => tx.oncomplete?.());
          },
          delete: (k: string) => {
            keyStore.delete(k);
            queueMicrotask(() => tx.oncomplete?.());
          },
        }),
      };
      return tx;
    },
  };

  const idbMock = {
    open: () => {
      const req: {
        result: typeof mockDb;
        error: Error;
        onupgradeneeded: null | (() => void);
        onsuccess: null | (() => void);
        onerror: null | (() => void);
        onblocked: null | (() => void);
      } = {
        result: mockDb,
        error: new Error("IDB disabled"),
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (failIdb) req.onerror?.();
        else req.onsuccess?.();
      });
      return req;
    },
  };

  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousIdb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true, writable: true, value: idbMock,
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true, writable: true,
    value: {
      localStorage: {
        getItem: (k: string) => ls.get(k) ?? null,
        setItem: (k: string, v: string) => { ls.set(k, v); },
        removeItem: (k: string) => { ls.delete(k); },
      },
      crypto: globalThis.crypto,
      indexedDB: idbMock,
    },
  });
  cancelRefresh();
  t.after(() => {
    cancelRefresh();
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (previousIdb) Object.defineProperty(globalThis, "indexedDB", previousIdb);
    else Reflect.deleteProperty(globalThis, "indexedDB");
  });
  return { ls, keyStore, setFailIdb: (value: boolean) => { failIdb = value; } };
}

test("session: saveCredentials skips unrecoverable write when IDB fails and clearCredentials removes IDB key", async (t) => {
  const { ls, keyStore, setFailIdb } = installCredentialStorage(t);
  // 1. When IndexedDB fails, ciphertext must NOT be stored without a persistent key
  setFailIdb(true);
  await saveCredentials("231B001", "secret123");
  assert.equal(ls.has("juet.credentials.v1"), false);

  // 2. When IndexedDB works, credentials encrypt, decrypt, and clear removes both localStorage and IDB key
  setFailIdb(false);
  await saveCredentials("231B001", "secret123");
  assert.equal(ls.has("juet.credentials.v1"), true);
  assert.equal(keyStore.has("password"), true);

  const loaded = await loadCredentials("231B001");
  assert.deepEqual(loaded, { enrollment: "231B001", password: "secret123" });

  clearCredentials();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ls.has("juet.credentials.v1"), false);
  assert.equal(keyStore.has("password"), false);
});

test("session: saved credentials cannot be loaded for another enrollment or relabeled", async (t) => {
  const { ls } = installCredentialStorage(t);
  await saveCredentials("TEST001", "fixture-password");
  const raw = ls.get("juet.credentials.v1");
  assert.ok(raw);
  assert.deepEqual(await loadCredentials("test001"), {
    enrollment: "TEST001", password: "fixture-password",
  });
  assert.equal(await loadCredentials("TEST002"), null);

  // Even rewriting the enrollment in the stored record cannot decrypt it for a different account.
  ls.set("juet.credentials.v1", JSON.stringify({ ...JSON.parse(raw), enrollment: "TEST002" }));
  assert.equal(await loadCredentials("TEST002"), null);
});

test("session: ignores malformed records and clears legacy session keys", (t) => {
  const { ls } = installCredentialStorage(t);
  for (const raw of ["{", "null", '{"enrollment":"TEST001"}', '{"enrollment":"TEST001","token":""}']) {
    ls.set("juet.session", raw);
    assert.equal(loadSession(), null);
  }
  ls.set("juet.session", JSON.stringify({ enrollment: "TEST001", token: "fixture-token" }));
  for (const key of ["enrollment", "role", "sessionToken"]) ls.set(key, "fixture");
  assert.equal(loadSession()?.token, "fixture-token");
  clearSession();
  assert.equal(loadSession(), null);
  assert.equal(ls.size, 0);
});

const refreshPath = "/api/proxy/token/refreshTokenRequest";
const captchaPath = "/api/proxy/token/getcaptcha";

for (const [refreshStatus, expectedPaths] of [
  [401, [refreshPath, captchaPath]],
  [503, [refreshPath, captchaPath]],
  [null, [refreshPath]],
] as const) {
  const failure = refreshStatus === null ? "network failure" : `HTTP ${refreshStatus}`;
  test(`portalClient: refresh ${failure} handles an unavailable connection without repeated recovery requests`, async (t) => {
    const { ls } = installCredentialStorage(t);
    ls.set("juet.session", JSON.stringify({ enrollment: "TEST001", token: "fixture-token", tokenExpiry: 0 }));
    await saveCredentials("TEST001", "fixture-password");
    assert.ok(await loadCredentials("TEST001"));
    const paths: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
      const path = String(input);
      paths.push(path);
      // Current upstream attempts silent recovery after a rejected HTTP refresh,
      // but stops on a network failure. All calls use synthetic fixtures.
      if (path === refreshPath && refreshStatus !== null) {
        return new Response(null, { status: refreshStatus });
      }
      throw new TypeError("Fixture network unavailable");
    });

    assert.equal(await recoverPortalSession(true), false);
    assert.deepEqual(paths, expectedPaths);
    assert.equal(loadSession()?.token, "fixture-token");
    assert.deepEqual(await loadCredentials("TEST001"), {
      enrollment: "TEST001", password: "fixture-password",
    });
  });
}

test("portalClient: rejected refresh cannot silently log in with another student's credentials", async (t) => {
  const { ls } = installCredentialStorage(t);
  ls.set("juet.session", JSON.stringify({ enrollment: "TEST002", token: "fixture-token", tokenExpiry: 0 }));
  await saveCredentials("TEST001", "fixture-password");
  assert.ok(await loadCredentials("TEST001"));
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    paths.push(String(input));
    return new Response(null, { status: 401 });
  });
  assert.equal(await recoverPortalSession(true), false);
  assert.deepEqual(paths, ["/api/proxy/token/refreshTokenRequest"]);
  assert.equal(loadSession()?.enrollment, "TEST002");
});

test("errors: classify auth failures separately from network errors and unknown values", () => {
  const unauthorized = toPortalError(null, 401);
  const forbidden = new PortalError("Forbidden", { httpStatus: 403 });
  const offline = new NetworkError("Offline");
  assert.equal(isAuthError(unauthorized), true);
  assert.equal(isAuthError(new PortalError("Unauthorized", 401)), true);
  assert.equal(isAuthError(forbidden), false);
  assert.equal(isAuthError(offline), false);
  assert.deepEqual(toUiError(offline, "Fallback"), { message: "Offline", code: "NETWORK_ERROR" });
  assert.deepEqual(toUiError("unknown", "Fallback"), { message: "Fallback", code: undefined });
});
