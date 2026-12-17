/**
 * Cache of the current user's previous submissions in IndexedDB.
 *
 * The cache is written after a successful fetch, and also when a single
 * submission is created or deleted (see addCachedSubmission /
 * removeCachedSubmission), so those changes survive into the next page load.
 * It is always overwritten by the next successful fetch, so a stale entry
 * never wins permanently. The cache exists so that the previous submissions
 * can be shown instantly while the fresh list loads in the background (see
 * Home.loadPreviousSubmissions).
 *
 * IndexedDB rather than localStorage: some users have thousands of
 * submissions, whose JSON exceeds localStorage's ~5MB per-origin quota.
 * IndexedDB stores the structured list directly, without a JSON stringify /
 * parse on every page load, and has a much larger quota.
 *
 * The cache is not keyed per user: a script that can read it can also call
 * the API, and the browser attaches the session cookie to that request —
 * HttpOnly stops a script from reading the token, not from using it — so
 * caching these results exposes nothing new. Logging out clears the cache,
 * which keeps one account's submissions from appearing for another account
 * that logs in later on the same machine.
 */

export const DB_NAME = 'reportedWebSubmissionsCache';
export const DB_VERSION = 1;
export const STORE_NAME = 'submissions';
export const RECORD_KEY = 'list';
export const CACHE_VERSION = 1;

// The key the previous localStorage cache used. Writes and clears remove it
// so an upgraded browser does not keep an unused copy of old submissions.
const LEGACY_STORAGE_KEY = 'reportedWebSubmissionsCache';

let dbPromise = null;

const openDb = () => {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(() => null);
  }
  return dbPromise;
};

const requestResult = request =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const transactionDone = transaction =>
  new Promise((resolve, reject) => {
    transaction.addEventListener('complete', () => resolve());
    transaction.addEventListener('error', () => reject(transaction.error));
    transaction.addEventListener('abort', () => reject(transaction.error));
  });

const readFromDb = async db => {
  const transaction = db.transaction(STORE_NAME, 'readonly');
  const record = await requestResult(
    transaction.objectStore(STORE_NAME).get(RECORD_KEY),
  );
  if (
    record &&
    record.version === CACHE_VERSION &&
    Array.isArray(record.submissions)
  ) {
    return record.submissions;
  }
  return null;
};

const writeToDb = async (db, submissions) => {
  const transaction = db.transaction(STORE_NAME, 'readwrite');
  transaction.objectStore(STORE_NAME).put({
    key: RECORD_KEY,
    version: CACHE_VERSION,
    submissions,
  });
  await transactionDone(transaction);
};

const removeLegacyLocalStorageCache = () => {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
  } catch {
    // localStorage unavailable (e.g. private browsing).
  }
};

let queue = Promise.resolve();

// Serialize cache operations: add/remove are read-modify-write, and a
// logout's clear must not race with a write it would otherwise leave behind.
// A failed operation resolves to undefined so it cannot block the next one.
const runExclusive = task => {
  const result = queue.then(task, task);
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
};

export const readCachedSubmissions = () =>
  runExclusive(async () => {
    const db = await openDb();
    if (!db) {
      return null;
    }
    return readFromDb(db);
  }).catch(() => null);

export const writeCachedSubmissions = submissions =>
  runExclusive(async () => {
    const db = await openDb();
    if (!db) {
      return;
    }
    await writeToDb(db, submissions);
    removeLegacyLocalStorageCache();
  }).catch(() => {});

// Add a just-created submission so it survives into the next page load,
// instead of waiting for loadPreviousSubmissions to fetch the whole list.
// The cached list is read back here rather than passed in, since the caller's
// state may be stale or empty (e.g. when auto-loading previous submissions is
// off).
export const addCachedSubmission = submission =>
  runExclusive(async () => {
    const db = await openDb();
    if (!db) {
      return;
    }
    const cached = (await readFromDb(db)) || [];
    await writeToDb(db, [
      // A brand-new submission has no TLC/NYPD tasks yet, but /submissions
      // always includes the key, so include it to keep the same shape.
      { tasks: [], ...submission },
      ...cached.filter(
        cachedSubmission => cachedSubmission.objectId !== submission.objectId,
      ),
    ]);
    removeLegacyLocalStorageCache();
  }).catch(() => {});

// Drop a submission the server has just deleted, so it doesn't reappear on the
// next page load before the background fetch replaces the cached list.
export const removeCachedSubmission = objectId =>
  runExclusive(async () => {
    const db = await openDb();
    if (!db) {
      return;
    }
    const cached = await readFromDb(db);
    if (cached) {
      await writeToDb(
        db,
        cached.filter(submission => submission.objectId !== objectId),
      );
      removeLegacyLocalStorageCache();
    }
  }).catch(() => {});

export const clearCachedSubmissions = () =>
  runExclusive(async () => {
    removeLegacyLocalStorageCache();
    const db = await openDb();
    if (!db) {
      return;
    }
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(RECORD_KEY);
    await transactionDone(transaction);
  }).catch(() => {});
