import test from "node:test";
import assert from "node:assert/strict";
import { postPortal, portalTransportFor, cancelRefresh } from "../lib/portalClient.ts";
import { toPortalError, SessionExpiredError } from "../lib/errors.ts";
import { watchDashboardEnrollment, saveCredentials, loadCredentials, clearCredentials } from "../lib/session.ts";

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

test("session: saveCredentials skips unrecoverable write when IDB fails and clearCredentials removes IDB key", async () => {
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

  (globalThis as unknown as Record<string, unknown>).indexedDB = idbMock;
  (globalThis as unknown as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => ls.get(k) ?? null,
      setItem: (k: string, v: string) => {
        ls.set(k, v);
      },
      removeItem: (k: string) => {
        ls.delete(k);
      },
    },
    crypto: globalThis.crypto,
    indexedDB: idbMock,
  };

  // 1. When IndexedDB fails, ciphertext must NOT be stored without a persistent key
  failIdb = true;
  await saveCredentials("231B001", "secret123");
  assert.equal(ls.has("juet.credentials.v1"), false);

  // 2. When IndexedDB works, credentials encrypt, decrypt, and clear removes both localStorage and IDB key
  failIdb = false;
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

test("an account switch during a request cannot retry with the next student's token", async (t) => {
  let session = { enrollment: "A", token: "first" };
  const oldWindow = globalThis.window;
  const store = { getItem: () => JSON.stringify(session) };
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: { localStorage: store } });
  t.after(() => { globalThis.window = oldWindow; });
  const request = t.mock.method(globalThis, "fetch", async () => {
    session = { enrollment: "B", token: "second" };
    return new Response(null, { status: 401 });
  });
  await assert.rejects(postPortal("studentsgpacgpa/loadData", {}), SessionExpiredError);
  assert.equal(request.mock.callCount(), 1);
});

test("multi-stage ERP work rejects a switched account and a superseded login", async t => {
  let session = { enrollment: "A", token: "test" };
  const previous = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true, writable: true, value: { localStorage: { getItem: () => JSON.stringify(session) } },
  });
  t.after(() => { globalThis.window = previous; });
  const request = t.mock.method(globalThis, "fetch", async () => {
    session = { enrollment: "B", token: "other" };
    return Response.json({ response: {} });
  });
  const transport = portalTransportFor("A");
  await assert.rejects(transport.postEncrypted("test", {}, { signal: AbortSignal.abort() }), { name: "AbortError" });
  await assert.rejects(transport.getEncrypted("test"), SessionExpiredError);
  await assert.rejects(transport.getBuffer("test"), SessionExpiredError);
  session = { enrollment: "A", token: "new" };
  cancelRefresh();
  await assert.rejects(transport.postEncrypted("test", {}), SessionExpiredError);
  assert.equal(request.mock.callCount(), 1);
});

test("dashboard observes account changes and ignores token rotations", t => {
  let session = { enrollment: "A", token: "first" };
  const events = new EventTarget();
  const previous = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true, writable: true,
    value: Object.assign(events, { localStorage: { getItem: () => JSON.stringify(session) } }),
  });
  t.after(() => { globalThis.window = previous; });
  const changed = t.mock.fn();
  const stop = watchDashboardEnrollment(changed);
  const notify = () => events.dispatchEvent(Object.assign(new Event("storage"), { key: "juet.session" }));
  session.token = "rotated";
  notify();
  assert.equal(changed.mock.callCount(), 0);
  session = { enrollment: "B", token: "next" };
  notify();
  assert.equal(changed.mock.callCount(), 1);
  stop();
  events.dispatchEvent(new Event("pageshow"));
  assert.equal(changed.mock.callCount(), 1);
});
