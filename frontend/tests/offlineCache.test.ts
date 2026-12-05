import test from "node:test";
import assert from "node:assert/strict";
import type { OfflineCacheRecord } from "../lib/offlineDb.ts";
import {
  getCached,
  setCached,
  sessionCacheKey,
  hydrateFeatureCacheFromIdb,
  invalidateCacheGeneration,
  registerIdbHydrationHandler,
} from "../lib/featureCache.ts";

/** Minimal in-memory IndexedDB mock supporting objectStore, index("by_enrollment"), getAll, getAllKeys, put, delete, clear. */
function installMockIndexedDb() {
  const rows = new Map<string, OfflineCacheRecord>();

  const makeReq = <T>(executor: () => T) => {
    const req: {
      result?: T;
      error?: unknown;
      onsuccess: null | (() => void);
      onerror: null | (() => void);
    } = {
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = executor();
        req.onsuccess?.();
      } catch (err) {
        req.error = err;
        req.onerror?.();
      }
    });
    return req;
  };

  const mockStore = (tx: { oncomplete: null | (() => void) }) => ({
    indexNames: { contains: () => true },
    createIndex: () => undefined,
    get: (key: string) => makeReq(() => rows.get(key)),
    put: (record: OfflineCacheRecord) =>
      makeReq(() => {
        rows.set(record.key, record);
        queueMicrotask(() => tx.oncomplete?.());
        return record.key;
      }),
    delete: (key: string) =>
      makeReq(() => {
        rows.delete(key);
        return undefined;
      }),
    clear: () =>
      makeReq(() => {
        rows.clear();
        queueMicrotask(() => tx.oncomplete?.());
        return undefined;
      }),
    index: () => ({
      getAll: (range: { onlyValue: string }) =>
        makeReq(() =>
          Array.from(rows.values()).filter((r) => r.enrollment === range.onlyValue)
        ),
      getAllKeys: (range: { onlyValue: string }) =>
        makeReq(() => {
          const keys = Array.from(rows.values())
            .filter((r) => r.enrollment === range.onlyValue)
            .map((r) => r.key);
          queueMicrotask(() => tx.oncomplete?.());
          return keys;
        }),
    }),
  });

  const mockDb = {
    objectStoreNames: { contains: () => true },
    onversionchange: null as null | (() => void),
    close: () => undefined,
    transaction: () => {
      const tx: {
        oncomplete: null | (() => void);
        onerror: null | (() => void);
        onabort: null | (() => void);
        objectStore: () => ReturnType<typeof mockStore>;
      } = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => mockStore(tx),
      };
      return tx;
    },
  };

  (globalThis as unknown as Record<string, unknown>).IDBKeyRange = {
    only: (val: string) => ({ onlyValue: val }),
  };

  (globalThis as unknown as Record<string, unknown>).window = {
    addEventListener: () => undefined,
    indexedDB: {
      open: () => {
        const req: {
          result: typeof mockDb;
          onupgradeneeded: null | (() => void);
          onsuccess: null | (() => void);
          onerror: null | (() => void);
          onblocked: null | (() => void);
        } = {
          result: mockDb,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    },
  };

  return rows;
}

test("offlineCache: persists to IndexedDB, hydrates per student on startup, and clears on logout", async () => {
  const rows = installMockIndexedDb();
  const hydratedDetails: Array<{ key: string; enrollment: string; data: unknown }> = [];
  const unregister = registerIdbHydrationHandler((record) => {
    if (record.key.startsWith("att_detail:")) {
      hydratedDetails.push({
        key: record.key,
        enrollment: record.enrollment,
        data: record.data,
      });
    }
  });

  // Persist dashboard + exam + attendance detail for student A (without localStorage)
  setCached(sessionCacheKey("dashboard", "231B001"), { student: { name: "Alice" } });
  setCached(sessionCacheKey("exam", "231B001", "default", "default"), { schedule: [{ course: "CS101" }] });
  const { idbSet } = await import("../lib/offlineDb.ts");
  await idbSet(
    "att_detail:231B001:CS101:link-1",
    "231B001",
    {
      data: {
        subject: "CS101",
        percentage: 85,
        classesAttended: 17,
        classesHeld: 20,
        logs: [],
      },
      timestamp: Date.now(),
      checksum: "85|85|null|null",
    }
  );

  // Persist dashboard for student B to verify per-student isolation
  setCached(sessionCacheKey("dashboard", "231B002"), { student: { name: "Bob" } });

  // Wait for async IDB writes
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(rows.size >= 4, "expected all records persisted in IndexedDB");

  // Simulate app close & reopen: clear in-memory caches while keeping IndexedDB rows
  const savedRows = new Map(rows);
  invalidateCacheGeneration("NONE_MATCH");
  await new Promise((r) => setTimeout(r, 20));
  for (const [k, v] of savedRows.entries()) {
    rows.set(k, v);
  }

  assert.equal(getCached(sessionCacheKey("dashboard", "231B001")), null);

  // Hydrate only student A
  const restored = await hydrateFeatureCacheFromIdb("231B001");
  assert.equal(restored, true);

  const dashA = getCached<{ student: { name: string } }>(
    sessionCacheKey("dashboard", "231B001")
  );
  assert.equal(dashA?.data.student.name, "Alice");

  const examA = getCached<{ schedule: Array<{ course: string }> }>(
    sessionCacheKey("exam", "231B001", "default", "default")
  );
  assert.equal(examA?.data.schedule[0].course, "CS101");

  assert.equal(hydratedDetails.length, 1);
  assert.equal(hydratedDetails[0].enrollment, "231B001");

  // Student B must NOT be hydrated when hydrating student A
  assert.equal(getCached(sessionCacheKey("dashboard", "231B002")), null);

  // Logout for student A clears student A from IndexedDB while preserving student B
  invalidateCacheGeneration("231B001");
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(
    Array.from(rows.values()).filter((r) => r.enrollment === "231B001").length,
    0
  );
  assert.equal(
    Array.from(rows.values()).filter((r) => r.enrollment === "231B002").length,
    1
  );
  unregister();
});
