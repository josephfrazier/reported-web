import '../../testUtils/fakeIndexedDb.js';
import {
  CACHE_VERSION,
  DB_NAME,
  DB_VERSION,
  RECORD_KEY,
  STORE_NAME,
  addCachedSubmission,
  clearCachedSubmissions,
  readCachedSubmissions,
  readCachedSubmissionsForSync,
  removeCachedSubmission,
  writeCachedSubmissions,
} from './submissionsCache.js';

const LEGACY_STORAGE_KEY = 'reportedWebSubmissionsCache';

const makeSubmissions = count =>
  Array.from({ length: count }, (_, i) => ({
    objectId: `submission-${i}`,
    timeofreport: i,
  }));

const openRawDb = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

// Load a fresh copy of the module so it sees the IndexedDB state a test set
// up before its first open, rather than the connection cached above.
const loadFreshCacheModule = () => {
  let cache;
  jest.isolateModules(() => {
    // eslint-disable-next-line global-require -- fresh copy for this test.
    cache = require('./submissionsCache.js');
  });
  return cache;
};

const putRawRecord = async record => {
  const db = await openRawDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(record);
    transaction.addEventListener('complete', () => resolve());
    transaction.addEventListener('error', () => reject(transaction.error));
    transaction.addEventListener('abort', () => reject(transaction.error));
  });
  db.close();
};

beforeEach(async () => {
  localStorage.clear();
  await clearCachedSubmissions();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('submissionsCache', () => {
  test('returns null when nothing is cached', async () => {
    expect(await readCachedSubmissions()).toBeNull();
  });

  test('round-trips submissions newest-first', async () => {
    const submissions = makeSubmissions(3);
    await writeCachedSubmissions(submissions);
    expect(await readCachedSubmissions()).toEqual(submissions);
  });

  test('marks a written list as complete for sync', async () => {
    const submissions = makeSubmissions(2);
    await writeCachedSubmissions(submissions);
    expect(await readCachedSubmissionsForSync()).toEqual({
      submissions,
      complete: true,
      cursor: null,
    });
  });

  test('stores the newest createdAt as the sync cursor', async () => {
    const submissions = [
      { objectId: 'a', createdAt: '2026-01-02T00:00:00.000Z' },
      { objectId: 'b', createdAt: '2026-01-05T00:00:00.000Z' },
    ];
    await writeCachedSubmissions(submissions);
    expect(await readCachedSubmissionsForSync()).toEqual({
      submissions,
      complete: true,
      cursor: '2026-01-05T00:00:00.000Z',
    });
  });

  test('treats a record without the complete flag as incomplete', async () => {
    const submissions = makeSubmissions(1);
    await putRawRecord({
      key: RECORD_KEY,
      version: CACHE_VERSION,
      submissions,
    });
    expect(await readCachedSubmissionsForSync()).toEqual({
      submissions,
      complete: false,
      cursor: null,
    });
  });

  test('returns null for sync data when nothing is cached', async () => {
    expect(await readCachedSubmissionsForSync()).toBeNull();
  });

  test('caches the whole list, beyond the old 200-submission cap', async () => {
    const submissions = makeSubmissions(500);
    await writeCachedSubmissions(submissions);
    expect(await readCachedSubmissions()).toEqual(submissions);
  });

  test('caches submissions larger than the old localStorage budget', async () => {
    const submissions = [
      { objectId: 'big', notes: 'x'.repeat(2 * 1024 * 1024 + 1) },
    ];
    await writeCachedSubmissions(submissions);
    expect(await readCachedSubmissions()).toEqual(submissions);
  });

  test('returns null for cache data in an unexpected shape', async () => {
    await putRawRecord({
      key: RECORD_KEY,
      version: CACHE_VERSION,
      submissions: {},
    });
    expect(await readCachedSubmissions()).toBeNull();
  });

  test('returns null for cache data from a future version', async () => {
    await putRawRecord({
      key: RECORD_KEY,
      version: CACHE_VERSION + 1,
      submissions: [],
    });
    expect(await readCachedSubmissions()).toBeNull();
  });

  test('does not throw when a write fails, and later writes still work', async () => {
    await writeCachedSubmissions(makeSubmissions(2));
    // A function cannot be structured-cloned into IndexedDB.
    await expect(
      writeCachedSubmissions([{ objectId: 'bad', fn: () => {} }]),
    ).resolves.toBeUndefined();
    expect(await readCachedSubmissions()).toEqual(makeSubmissions(2));

    await writeCachedSubmissions(makeSubmissions(3));
    expect(await readCachedSubmissions()).toEqual(makeSubmissions(3));
  });

  test('returns null when IndexedDB is unavailable', async () => {
    const originalIndexedDB = global.indexedDB;
    delete global.indexedDB;
    const cache = loadFreshCacheModule();
    try {
      await expect(cache.readCachedSubmissions()).resolves.toBeNull();
      await expect(
        cache.writeCachedSubmissions(makeSubmissions(1)),
      ).resolves.toBeUndefined();
      await expect(cache.clearCachedSubmissions()).resolves.toBeUndefined();
    } finally {
      global.indexedDB = originalIndexedDB;
    }
  });

  test('does not throw when IndexedDB fails to open', async () => {
    const originalIndexedDB = global.indexedDB;
    global.indexedDB = {
      open: () => {
        const request = {};
        setTimeout(() => request.onerror(), 0);
        return request;
      },
    };
    const cache = loadFreshCacheModule();
    try {
      await expect(cache.readCachedSubmissions()).resolves.toBeNull();
      await expect(
        cache.writeCachedSubmissions(makeSubmissions(1)),
      ).resolves.toBeUndefined();
    } finally {
      global.indexedDB = originalIndexedDB;
    }
  });

  test('clears the cache', async () => {
    await writeCachedSubmissions(makeSubmissions(2));
    await clearCachedSubmissions();
    expect(await readCachedSubmissions()).toBeNull();
  });

  test('removes the legacy localStorage cache on write and clear', async () => {
    localStorage.setItem(LEGACY_STORAGE_KEY, '{"version":1,"submissions":[]}');
    await writeCachedSubmissions(makeSubmissions(1));
    expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();

    localStorage.setItem(LEGACY_STORAGE_KEY, '{"version":1,"submissions":[]}');
    await clearCachedSubmissions();
    expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });
});

describe('addCachedSubmission', () => {
  test('caches a submission when nothing was cached yet', async () => {
    await addCachedSubmission({ objectId: 'new', timeofreport: 'now' });
    expect(await readCachedSubmissions()).toEqual([
      { objectId: 'new', timeofreport: 'now', tasks: [] },
    ]);
    // This is not the whole server list, so sync must fetch the full list.
    expect(await readCachedSubmissionsForSync()).toEqual({
      submissions: [{ objectId: 'new', timeofreport: 'now', tasks: [] }],
      complete: false,
      cursor: null,
    });
  });

  test('adds the new submission at the front of the cached list', async () => {
    await writeCachedSubmissions(makeSubmissions(3));
    await addCachedSubmission({ objectId: 'new' });
    expect(await readCachedSubmissions()).toEqual([
      { objectId: 'new', tasks: [] },
      ...makeSubmissions(3),
    ]);
    expect(await readCachedSubmissionsForSync()).toEqual({
      submissions: [{ objectId: 'new', tasks: [] }, ...makeSubmissions(3)],
      complete: true,
      cursor: null,
    });
  });

  test('keeps the server cursor when adding a new submission', async () => {
    const cached = [
      {
        objectId: 'old',
        timeofreport: '2026-01-01T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        tasks: [],
      },
    ];
    await writeCachedSubmissions(cached);
    await addCachedSubmission({
      objectId: 'new',
      timeofreport: '2026-02-01T00:00:00.000Z',
      createdAt: '2026-02-01T00:00:00.000Z',
    });
    // The cursor stays at the last server sync so rows from other devices
    // created between that sync and this submission are still fetched.
    expect(await readCachedSubmissionsForSync()).toEqual({
      submissions: [
        {
          objectId: 'new',
          timeofreport: '2026-02-01T00:00:00.000Z',
          createdAt: '2026-02-01T00:00:00.000Z',
          tasks: [],
        },
        cached[0],
      ],
      complete: true,
      cursor: '2026-01-01T00:00:00.000Z',
    });
  });

  test('keeps the previously cached submissions', async () => {
    // The caller's state can be empty (e.g. auto-loading is off), so the
    // existing cache must not be overwritten by the new submission alone.
    await writeCachedSubmissions(makeSubmissions(3));
    await addCachedSubmission({ objectId: 'new' });
    expect(await readCachedSubmissions()).toHaveLength(4);
  });

  test('does not duplicate a submission that is already cached', async () => {
    await writeCachedSubmissions(makeSubmissions(3));
    await addCachedSubmission({ objectId: 'submission-1', notes: 'updated' });
    expect(await readCachedSubmissions()).toEqual([
      { objectId: 'submission-1', notes: 'updated', tasks: [] },
      { objectId: 'submission-0', timeofreport: 0 },
      { objectId: 'submission-2', timeofreport: 2 },
    ]);
  });

  test('keeps a tasks array the caller already provided', async () => {
    await addCachedSubmission({
      objectId: 'new',
      tasks: [{ objectId: 'task-1' }],
    });
    expect((await readCachedSubmissions())[0].tasks).toEqual([
      { objectId: 'task-1' },
    ]);
  });

  test('does not throw when IndexedDB is unavailable', async () => {
    const originalIndexedDB = global.indexedDB;
    delete global.indexedDB;
    const cache = loadFreshCacheModule();
    try {
      await expect(
        cache.addCachedSubmission({ objectId: 'new' }),
      ).resolves.toBeUndefined();
    } finally {
      global.indexedDB = originalIndexedDB;
    }
  });
});

describe('removeCachedSubmission', () => {
  test('removes the given submission from the cached list', async () => {
    await writeCachedSubmissions(makeSubmissions(3));
    await removeCachedSubmission('submission-1');
    expect(await readCachedSubmissions()).toEqual([
      makeSubmissions(3)[0],
      makeSubmissions(3)[2],
    ]);
    expect(await readCachedSubmissionsForSync()).toEqual({
      submissions: [makeSubmissions(3)[0], makeSubmissions(3)[2]],
      complete: true,
      cursor: null,
    });
  });

  test('leaves the cache untouched for an unknown objectId', async () => {
    await writeCachedSubmissions(makeSubmissions(3));
    await removeCachedSubmission('not-cached');
    expect(await readCachedSubmissions()).toEqual(makeSubmissions(3));
  });

  test('does nothing when nothing is cached', async () => {
    await removeCachedSubmission('submission-1');
    expect(await readCachedSubmissions()).toBeNull();
  });
});

describe('operation ordering', () => {
  test('applies queued writes in the order they were requested', async () => {
    const write = writeCachedSubmissions(makeSubmissions(3));
    const add = addCachedSubmission({ objectId: 'new' });
    const remove = removeCachedSubmission('submission-1');

    await Promise.all([write, add, remove]);

    expect(await readCachedSubmissions()).toEqual([
      { objectId: 'new', tasks: [] },
      makeSubmissions(3)[0],
      makeSubmissions(3)[2],
    ]);
  });

  test('clears after an earlier write finishes', async () => {
    const write = writeCachedSubmissions(makeSubmissions(3));
    const clear = clearCachedSubmissions();

    await Promise.all([write, clear]);

    expect(await readCachedSubmissions()).toBeNull();
  });
});
