/**
 * offlineDb.ts
 *
 * IndexedDB persistence layer for JUET Nexus offline data restoration.
 * Stores non-sensitive academic cache records (attendance, marks, exams,
 * grades, dashboard profile/courses) isolated by student enrollment.
 *
 * Credentials remain strictly isolated in `session.ts` (`juet.portal.credentials`).
 */

const OFFLINE_DB_NAME = "juet.portal.offline";
const OFFLINE_DB_VERSION = 1;
const STORE_NAME = "cache";
const ENROLLMENT_INDEX = "by_enrollment";
const OPEN_TIMEOUT_MS = 2000;

export interface OfflineCacheRecord<T = unknown> {
  key: string;
  enrollment: string;
  data: T;
  ts: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
  } catch {
    return false;
  }
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      resolve(db);
    };

    const timer = setTimeout(() => {
      dbPromise = null;
      finish(null);
    }, OPEN_TIMEOUT_MS);

    try {
      const req = window.indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const store = db.objectStoreNames.contains(STORE_NAME)
          ? req.transaction?.objectStore(STORE_NAME)
          : db.createObjectStore(STORE_NAME, { keyPath: "key" });
        if (store && !store.indexNames.contains(ENROLLMENT_INDEX)) {
          store.createIndex(ENROLLMENT_INDEX, "enrollment", { unique: false });
        }
      };
      req.onerror = () => {
        clearTimeout(timer);
        dbPromise = null;
        finish(null);
      };
      req.onblocked = () => {
        clearTimeout(timer);
        dbPromise = null;
        finish(null);
      };
      req.onsuccess = () => {
        clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        finish(db);
      };
    } catch {
      clearTimeout(timer);
      dbPromise = null;
      finish(null);
    }
  });

  return dbPromise;
}

export async function idbGet<T = unknown>(key: string): Promise<OfflineCacheRecord<T> | null> {
  const db = await openOfflineDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as OfflineCacheRecord<T>) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbSet<T = unknown>(
  key: string,
  enrollment: string,
  data: T,
  ts = Date.now()
): Promise<void> {
  const normalizedEnrollment = enrollment.trim().toUpperCase();
  if (!normalizedEnrollment) return;

  const db = await openOfflineDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const record: OfflineCacheRecord<T> = {
        key,
        enrollment: normalizedEnrollment,
        data,
        ts,
      };
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function idbGetAllForEnrollment(enrollment: string): Promise<OfflineCacheRecord[]> {
  const normalizedEnrollment = enrollment.trim().toUpperCase();
  if (!normalizedEnrollment) return [];

  const db = await openOfflineDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const index = store.index(ENROLLMENT_INDEX);
      const req = index.getAll(IDBKeyRange.only(normalizedEnrollment));
      req.onsuccess = () => resolve((req.result as OfflineCacheRecord[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function idbDeleteForEnrollment(enrollment?: string | null): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return !hasIndexedDb();

  const normalized = enrollment?.trim().toUpperCase();

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);

      if (!normalized) {
        store.clear();
      } else {
        const index = store.index(ENROLLMENT_INDEX);
        const req = index.getAllKeys(IDBKeyRange.only(normalized));
        req.onsuccess = () => {
          const keys = (req.result as IDBValidKey[]) ?? [];
          for (const k of keys) {
            store.delete(k);
          }
        };
      }

      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
