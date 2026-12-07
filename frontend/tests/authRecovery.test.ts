import test from "node:test";
import assert from "node:assert/strict";
import { toPortalError, SessionExpiredError } from "../lib/errors.ts";
import { saveCredentials, loadCredentials, clearCredentials } from "../lib/session.ts";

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
