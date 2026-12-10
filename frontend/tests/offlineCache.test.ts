import test from "node:test";
import assert from "node:assert/strict";
import { loadGradebook } from "../lib/gradebook.ts";
import type { OfflineCacheRecord } from "../lib/offlineDb.ts";
import {
  getCached,
  setCached,
  sessionCacheKey,
  hydrateCacheKeyFromIdb,
  hydrateFeatureCacheFromIdb,
  invalidateCacheGeneration,
  registerIdbHydrationHandler,
} from "../lib/featureCache.ts";
import {
  clearSessionCachesAsync,
  ensureSessionCachesCleaned,
  _resetCacheCleanupStateForTests,
} from "../lib/cacheCleanup.ts";

let singleReads = 0;
let enrollmentScans = 0;
const sharedRows = new Map<string, OfflineCacheRecord>();
const sharedLs = new Map<string, string>();
const sharedListeners = new Map<string, Array<(e: unknown) => void>>();

/** Minimal in-memory IndexedDB mock supporting objectStore, index("by_enrollment"), getAll, getAllKeys, put, delete, clear. */
function installMockIndexedDb() {
  sharedRows.clear();
  sharedLs.clear();
  const rows = sharedRows;
  const ls = sharedLs;
  const listeners = sharedListeners;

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
    get: (key: string) => makeReq(() => {
      singleReads++;
      return rows.get(key);
    }),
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
        makeReq(() => {
          enrollmentScans++;
          return Array.from(rows.values()).filter((r) => r.enrollment === range.onlyValue);
        }),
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
    addEventListener: (type: string, cb: (e: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
    },
    localStorage: {
      get length() {
        return ls.size;
      },
      key: (i: number) => Array.from(ls.keys())[i] ?? null,
      getItem: (k: string) => ls.get(k) ?? null,
      setItem: (k: string, v: string) => {
        ls.set(k, v);
      },
      removeItem: (k: string) => {
        ls.delete(k);
      },
    },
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

  return { rows, ls, listeners };
}

test("offlineCache: persists to IndexedDB, hydrates per student on startup, and clears cleanly per student on logout", async () => {
  const { rows, ls } = installMockIndexedDb();

  // Persist dashboard + exam + attendance detail for student A (and dashboard for student B)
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

  // Simulate app close & reopen: clear memCache + localStorage while keeping IndexedDB rows
  const savedRows = new Map(rows);
  invalidateCacheGeneration("231B001");
  invalidateCacheGeneration("231B002");
  ls.clear();
  await new Promise((r) => setTimeout(r, 20));
  for (const [k, v] of savedRows.entries()) {
    rows.set(k, v);
  }

  assert.equal(getCached(sessionCacheKey("dashboard", "231B001")), null);

  // Hydrate student A BEFORE registering attendance detail handler to verify late-registration replay
  const restored = await hydrateFeatureCacheFromIdb("231B001");
  assert.equal(restored, true);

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

  // Re-hydrate student B into memCache + localStorage, then log out student A only
  await hydrateFeatureCacheFromIdb("231B002");
  setCached(sessionCacheKey("dashboard", "231B002"), { student: { name: "Bob" } });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(await invalidateCacheGeneration("231B001"), true);

  assert.equal(
    Array.from(rows.values()).filter((r) => r.enrollment === "231B001").length,
    0
  );
  assert.equal(
    Array.from(rows.values()).filter((r) => r.enrollment === "231B002").length,
    1
  );
  assert.equal(
    Array.from(ls.keys()).some((k) => k.includes("231B001")),
    false,
    "expected student A localStorage entries deleted"
  );
  assert.equal(
    getCached<{ student: { name: string } }>(sessionCacheKey("dashboard", "231B002"))?.data
      .student.name,
    "Bob",
    "expected student B memCache preserved when student A logs out"
  );
  assert.equal(
    Array.from(ls.keys()).some((k) => k.includes("231B002")),
    true,
    "expected student B localStorage entries preserved"
  );
  unregister();
});

test("offlineCache: recovers bookmarked subject detail from IndexedDB when localStorage is empty and isolates cross-tab logout", async () => {
  const { rows, ls, listeners } = installMockIndexedDb();
  const { idbSet } = await import("../lib/offlineDb.ts");

  // Seed IndexedDB directly (simulating reopening after localStorage eviction / bookmark navigation without ?link=)
  await idbSet("231B001.dashboard", "231B001", {
    student: { name: "Alice", enrollment: "231B001" },
    attendance: [
      {
        subject: "Data Structures",
        detailLink: "link-ds-1",
        percentage: 82.5,
      },
    ],
  });
  await idbSet("att_detail:231B001:Data Structures:link-ds-1", "231B001", {
    data: { subject: "Data Structures", percentage: 82.5, logs: [{ date: "01/12/2026", status: "Present" }] },
    timestamp: Date.now(),
    checksum: "82.5|82.5|null|null",
  });

  // Seed Student B in both IDB and localStorage
  setCached(sessionCacheKey("dashboard", "231B002"), { student: { name: "Bob" } });
  await new Promise((r) => setTimeout(r, 30));

  const replayed: string[] = [];
  const unreg = registerIdbHydrationHandler((rec) => {
    if (rec.key.startsWith("att_detail:")) replayed.push(rec.key);
  });

  // Before hydration, Student A dashboard is absent from localStorage/memory
  assert.equal(getCached(sessionCacheKey("dashboard", "231B001")), null);

  // Hydrate Student A (as SubjectDetailView does when ?link= is missing)
  await hydrateFeatureCacheFromIdb("231B001");
  const dashA = getCached<{
    attendance: Array<{ subject: string; detailLink: string; percentage: number }>;
  }>(sessionCacheKey("dashboard", "231B001"));
  assert.equal(dashA?.data.attendance[0]?.detailLink, "link-ds-1");
  assert.ok(replayed.includes("att_detail:231B001:Data Structures:link-ds-1"));

  // Simulate cross-tab storage event when Student A logs out in another tab
  const storageListeners = listeners.get("storage") ?? [];
  assert.ok(storageListeners.length > 0, "expected storage listener registered");
  for (const cb of storageListeners) {
    cb({
      key: "juet.session",
      newValue: null,
      oldValue: JSON.stringify({ enrollment: "231B001", token: "tok" }),
    });
  }
  await new Promise((r) => setTimeout(r, 30));

  // Student A must be wiped from IDB & memCache, while Student B stays intact
  assert.equal(getCached(sessionCacheKey("dashboard", "231B001")), null);
  assert.equal(
    Array.from(rows.values()).filter((r) => r.enrollment === "231B001").length,
    0
  );
  assert.equal(
    getCached<{ student: { name: string } }>(sessionCacheKey("dashboard", "231B002"))?.data
      .student.name,
    "Bob"
  );
  assert.equal(
    Array.from(rows.values()).filter((r) => r.enrollment === "231B002").length,
    1
  );
  assert.equal(
    Array.from(ls.keys()).some((k) => k.includes("231B002")),
    true
  );
  unreg();
});

test("cacheCleanup: awaits delayed CacheStorage deletion and retries/blocks on deletion failure", async () => {
  _resetCacheCleanupStateForTests();
  const activeCaches = new Set(["nexus-pages-v5", "nexus-rsc-v5", "nexus-cache-v5", "nexus-static-v1"]);
  let shouldReject = false;

  (globalThis as unknown as Record<string, unknown>).caches = {
    delete: async (name: string) => {
      // Simulate slow CacheStorage deletion (> 50ms)
      await new Promise((r) => setTimeout(r, 60));
      if (shouldReject) {
        throw new Error("CacheStorage busy");
      }
      return activeCaches.delete(name);
    },
  };

  // 1. Delayed deletion: ensureSessionCachesCleaned must wait until BOTH session caches are deleted
  const logoutPromise = clearSessionCachesAsync();
  let loginGuardResolved = false;
  const loginGuardPromise = ensureSessionCachesCleaned().then((ok) => {
    loginGuardResolved = true;
    return ok;
  });

  // Immediately after starting, cleanup is still in-flight so login guard MUST NOT have resolved
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(loginGuardResolved, false);
  assert.equal(activeCaches.has("nexus-pages-v5"), true);

  const [logoutOk, guardOk] = await Promise.all([logoutPromise, loginGuardPromise]);
  assert.equal(logoutOk, true);
  assert.equal(guardOk, true);
  assert.equal(loginGuardResolved, true);
  assert.equal(activeCaches.has("nexus-pages-v5"), false);
  assert.equal(activeCaches.has("nexus-rsc-v5"), false);
  // Static/precache shells must remain intact
  assert.equal(activeCaches.has("nexus-cache-v5"), true);
  assert.equal(activeCaches.has("nexus-static-v1"), true);

  // 2. Failed deletion: returns false so login is blocked until retry succeeds
  _resetCacheCleanupStateForTests();
  activeCaches.add("nexus-pages-v5");
  activeCaches.add("nexus-rsc-v5");
  shouldReject = true;

  const failedLogout = await clearSessionCachesAsync();
  assert.equal(failedLogout, false);
  const failedGuard = await ensureSessionCachesCleaned();
  assert.equal(failedGuard, false);
  assert.equal(activeCaches.has("nexus-pages-v5"), true);

  // 3. Recovery: once CacheStorage recovers, ensureSessionCachesCleaned retries and succeeds
  shouldReject = false;
  const recoveredGuard = await ensureSessionCachesCleaned();
  assert.equal(recoveredGuard, true);
  assert.equal(activeCaches.has("nexus-pages-v5"), false);
  assert.equal(activeCaches.has("nexus-rsc-v5"), false);
});

test("logout guard retries a failed academic-record purge before login", async () => {
  _resetCacheCleanupStateForTests();
  const { rows } = installMockIndexedDb();
  const { idbSet } = await import("../lib/offlineDb.ts");
  await idbSet("A.exam", "A", {}, Date.now());
  assert.equal(await clearSessionCachesAsync("A", Promise.resolve(false)), false);
  assert.equal(rows.has("A.exam"), true);
  assert.equal(await ensureSessionCachesCleaned(), true);
  assert.equal(rows.has("A.exam"), false);
});

test("offlineCache: hydrateCacheKeyFromIdb restores single key cleanly and enforces student isolation", async () => {
  installMockIndexedDb();
  const { idbSet } = await import("../lib/offlineDb.ts");

  await idbSet("231B001.exam.default.default", "231B001", { semester: "ODD" }, Date.now());
  await idbSet("231B002.exam.default.default", "231B002", { semester: "EVEN" }, Date.now());

  const wrongStudent = await hydrateCacheKeyFromIdb<{ semester: string }>(
    sessionCacheKey("exam", "231B002", "default", "default"),
    "231B001"
  );
  assert.equal(wrongStudent, null);

  const restoredA = await hydrateCacheKeyFromIdb<{ semester: string }>(
    sessionCacheKey("exam", "231B001", "default", "default"),
    "231B001"
  );
  assert.equal(restoredA?.data.semester, "ODD");
  assert.equal(
    getCached<{ semester: string }>(sessionCacheKey("exam", "231B001", "default", "default"))?.data.semester,
    "ODD"
  );
});

test("sw.js: valid syntax, precaches app shell & Next static chunks, serves routes offline, and survives logout cleanup", async () => {
  const fs = await import("node:fs");
  const vm = await import("node:vm");
  const swCode = fs.readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

  const stores = new Map<string, Map<string, Response>>();
  const normUrl = (req: RequestInfo | URL) => {
    const raw = typeof req === "string" ? req : req instanceof URL ? req.toString() : req.url;
    return new URL(raw, "https://juetnexus.vercel.app");
  };
  const openStore = (name: string) => {
    let map = stores.get(name);
    if (!map) {
      map = new Map();
      stores.set(name, map);
    }
    return {
      async match(req: RequestInfo | URL, opts?: { ignoreSearch?: boolean }) {
        const target = normUrl(req);
        for (const [k, res] of map!.entries()) {
          const cached = new URL(k);
          if (opts?.ignoreSearch ? cached.pathname === target.pathname : cached.toString() === target.toString()) {
            return res.clone();
          }
        }
        return undefined;
      },
      async put(req: RequestInfo | URL, res: Response) {
        map!.set(normUrl(req).toString(), res.clone());
      },
      async add(req: RequestInfo | URL) {
        const res = await mockFetch(req);
        if (!res.ok) throw new Error(`add failed ${res.status}`);
        map!.set(normUrl(req).toString(), res.clone());
      },
      async delete(req: RequestInfo | URL) {
        return map!.delete(normUrl(req).toString());
      },
      async keys() {
        return Array.from(map!.keys()).map((u) => new Request(u));
      },
    };
  };

  const mockCaches = {
    async open(name: string) {
      return openStore(name);
    },
    async keys() {
      return Array.from(stores.keys());
    },
    async delete(name: string) {
      return stores.delete(name);
    },
    async match(req: RequestInfo | URL, opts?: { cacheName?: string; ignoreSearch?: boolean }) {
      if (opts?.cacheName) {
        return openStore(opts.cacheName).match(req, opts);
      }
      for (const name of stores.keys()) {
        const hit = await openStore(name).match(req, opts);
        if (hit) return hit;
      }
      return undefined;
    },
  };

  let online = true;
  let version = 1;
  const mockFetch = async (input: RequestInfo | URL): Promise<Response> => {
    if (!online) {
      throw new TypeError("Failed to fetch");
    }
    const u = normUrl(input);
    if (u.pathname.startsWith("/_next/static/")) {
      return new Response("console.log('chunk');", {
        status: 200,
        headers: { "Content-Type": u.pathname.endsWith(".css") ? "text/css" : "application/javascript" },
      });
    }
    if (u.searchParams.has("_rsc")) {
      return new Response(`0:{"v":${version},"route":"${u.pathname}"}`, {
        status: 200,
        headers: { "Content-Type": "text/x-component" },
      });
    }
    if (u.pathname === "/manifest.json") {
      return new Response('{"name":"JUET Nexus"}', {
        status: 200,
        headers: { "Content-Type": "application/manifest+json" },
      });
    }
    if (u.pathname.startsWith("/dashboard") || u.pathname === "/" || u.pathname === "/login") {
      const slug = u.pathname === "/" ? "root" : u.pathname.slice(1).replace(/\//g, "-");
      const html = `<!doctype html><html><head><link rel="stylesheet" href="/_next/static/css/app.css" /></head><body>${u.pathname} v${version}<script src="/_next/static/chunks/main.js"></script><script src="/_next/static/chunks/${slug}.js"></script></body></html>`;
      return new Response(html, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return new Response("ok", { status: 200 });
  };

  stores.set("nexus-cache-v4", new Map());
  stores.set("nexus-pages-v4", new Map());

  const listeners = new Map<string, Array<(e: unknown) => void>>();
  let skipWaitingCalled = false;
  let claimed = false;
  let preloadEnabled = false;

  const swSelf = {
    location: { origin: "https://juetnexus.vercel.app" },
    addEventListener(type: string, cb: (e: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
    },
    skipWaiting() {
      skipWaitingCalled = true;
      return Promise.resolve();
    },
    clients: {
      claim() {
        claimed = true;
        return Promise.resolve();
      },
    },
    registration: {
      navigationPreload: {
        enable() {
          preloadEnabled = true;
          return Promise.resolve();
        },
      },
    },
  };

  vm.runInNewContext(swCode, {
    self: swSelf,
    caches: mockCaches,
    fetch: mockFetch,
    URL,
    Request,
    Response,
    Promise,
    Set,
  });

  // 1. Install + Activate
  const installWait: Promise<unknown>[] = [];
  for (const cb of listeners.get("install") ?? []) {
    cb({ waitUntil: (p: Promise<unknown>) => installWait.push(p) });
  }
  await Promise.all(installWait);
  assert.equal(skipWaitingCalled, true);

  const activateWait: Promise<unknown>[] = [];
  for (const cb of listeners.get("activate") ?? []) {
    cb({ waitUntil: (p: Promise<unknown>) => activateWait.push(p) });
  }
  await Promise.all(activateWait);
  assert.equal(claimed, true);
  assert.equal(preloadEnabled, true);
  assert.equal(stores.has("nexus-cache-v4"), false);
  assert.equal(stores.has("nexus-pages-v4"), false);

  const dispatchFetch = async (
    url: string,
    opts?: { mode?: string; headers?: Record<string, string> }
  ): Promise<Response | undefined> => {
    let responded: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    const req = {
      url,
      method: "GET",
      mode: opts?.mode ?? "cors",
      headers: new Headers(opts?.headers),
    };
    for (const cb of listeners.get("fetch") ?? []) {
      cb({
        request: req,
        preloadResponse: undefined,
        respondWith(p: Promise<Response>) {
          responded = Promise.resolve(p);
        },
        waitUntil(p: Promise<unknown>) {
          waits.push(p);
        },
      });
    }
    const res = responded ? await responded : undefined;
    await Promise.allSettled(waits);
    return res;
  };

  // Verify static chunks extracted during install even before any page reload
  assert.ok(stores.get("nexus-static-v1")?.has("https://juetnexus.vercel.app/_next/static/chunks/dashboard.js"));
  assert.ok(stores.get("nexus-static-v1")?.has("https://juetnexus.vercel.app/_next/static/chunks/dashboard-exam.js"));
  assert.ok(stores.get("nexus-static-v1")?.has("https://juetnexus.vercel.app/_next/static/css/app.css"));

  // 2. Disconnect immediately & verify offline navigation + static chunks across dashboard routes
  online = false;
  for (const route of [
    "/dashboard",
    "/dashboard/exam",
    "/dashboard/grades",
    "/dashboard/performance",
    "/dashboard/settings",
    "/dashboard/subject?id=CS301&link=x",
  ]) {
    const res = await dispatchFetch(`https://juetnexus.vercel.app${route}`, { mode: "navigate" });
    assert.ok(res && res.status === 200, `expected offline 200 for ${route}, got ${res?.status}`);
    assert.equal(res.redirected, false);
    const body = await res.text();
    assert.ok(body.includes(route.split("?")[0]), `expected shell HTML for ${route}`);
  }
  const chunkRes = await dispatchFetch("https://juetnexus.vercel.app/_next/static/chunks/dashboard-exam.js");
  assert.equal(chunkRes?.status, 200);

  // 3. Reconnect online: network-first fetches fresh v2 HTML + RSC
  online = true;
  version = 2;
  const freshDash = await dispatchFetch("https://juetnexus.vercel.app/dashboard", { mode: "navigate" });
  assert.match(await freshDash!.text(), /v2/);
  const freshRsc = await dispatchFetch("https://juetnexus.vercel.app/dashboard/exam?_rsc=abc", {
    headers: { rsc: "1" },
  });
  assert.match(await freshRsc!.text(), /"v":2/);

  // 4. Logout cleanup deletes session page/RSC caches while keeping precached shell & static chunks intact
  _resetCacheCleanupStateForTests();
  (globalThis as unknown as Record<string, unknown>).caches = mockCaches;
  await clearSessionCachesAsync();
  assert.equal(stores.has("nexus-pages-v5"), false);
  assert.equal(stores.has("nexus-rsc-v5"), false);
  assert.equal(stores.has("nexus-cache-v5"), true);
  assert.equal(stores.has("nexus-static-v1"), true);

  // Offline /dashboard after logout still serves clean shell + chunks (and uncached RSC returns 503 for MPA fallback)
  online = false;
  const postLogoutDash = await dispatchFetch("https://juetnexus.vercel.app/dashboard", { mode: "navigate" });
  assert.equal(postLogoutDash?.status, 200);
  const postLogoutRsc = await dispatchFetch("https://juetnexus.vercel.app/dashboard/exam?_rsc=xyz", {
    headers: { rsc: "1" },
  });
  assert.equal(postLogoutRsc?.status, 503);
});

test("gradebook reads only its record offline and joins concurrent forced refreshes", async t => {
  installMockIndexedDb();
  const { idbSet } = await import("../lib/offlineDb.ts");
  const now = Date.now();
  await idbSet("GRADE1.grades", "GRADE1", [], now);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, "onLine");
  Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, value: false });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis.navigator, "onLine", descriptor);
    else Reflect.deleteProperty(globalThis.navigator, "onLine");
  });
  const fetcher = t.mock.fn(async () => { await Promise.resolve(); return []; });
  const run = (id: string) => loadGradebook(id, true, () => true, fetcher, () => {});
  singleReads = 0;
  enrollmentScans = 0;
  assert.deepEqual(await run("GRADE1"), { data: [], ts: now, offline: true });
  assert.equal(singleReads, 1);
  assert.equal(enrollmentScans, 0);
  await assert.rejects(run("GRADE2"), /Reconnect/);
  assert.equal(fetcher.mock.callCount(), 0);
  assert.equal(await hydrateCacheKeyFromIdb(sessionCacheKey("grades", "GRADE1"), "GRADE2"), null);
  Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, value: true });
  await Promise.all([run("GRADE1"), run("GRADE1")]);
  assert.equal(fetcher.mock.callCount(), 1);
});

test("a slow gradebook disk read returns the newer in-memory snapshot", async () => {
  installMockIndexedDb();
  const { idbSet } = await import("../lib/offlineDb.ts");
  const key = sessionCacheKey("grades", "RACE1");
  await idbSet("RACE1.grades", "RACE1", ["old"], 1);
  const pending = hydrateCacheKeyFromIdb(key, "RACE1");
  setCached(key, ["new"]);
  assert.deepEqual((await pending)?.data, ["new"]);
});
