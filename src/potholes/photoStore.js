// The photos attached to a pothole report and their thumbnails, kept in
// IndexedDB so the job list can show them after a reload. The store is per
// user and per job, and the page only shows them when the job says DOT
// accepted the photos.
const DB_NAME = 'reportedWebPotholesPhotos';
const DB_VERSION = 1;
const STORE_NAME = 'photos';
const USER_INDEX = 'userId';
const THUMBNAIL_MAX_SIZE = 320;
const THUMBNAIL_QUALITY = 0.8;

const photoKey = (userId, jobId) => `${userId}:${jobId}`;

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
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex(USER_INDEX, USER_INDEX);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => {
      console.error({ feature: 'potholes', error });
      return null;
    });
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

export const saveJobPhotos = async (userId, jobId, { files, thumbnails }) => {
  if (!userId || !jobId || (files.length === 0 && thumbnails.length === 0)) {
    return;
  }
  const db = await openDb();
  if (!db) {
    return;
  }
  const transaction = db.transaction(STORE_NAME, 'readwrite');
  transaction.objectStore(STORE_NAME).put({
    key: photoKey(userId, jobId),
    userId,
    jobId,
    files,
    thumbnails,
    createdAt: Date.now(),
  });
  await transactionDone(transaction);
};

export const loadJobPhotos = async (userId, jobId) => {
  if (!userId || !jobId) {
    return { thumbnails: [], files: [] };
  }
  const db = await openDb();
  if (!db) {
    return { thumbnails: [], files: [] };
  }
  const transaction = db.transaction(STORE_NAME, 'readonly');
  const record = await requestResult(
    transaction.objectStore(STORE_NAME).get(photoKey(userId, jobId)),
  );
  if (!record) {
    return { thumbnails: [], files: [] };
  }
  return {
    thumbnails: record.thumbnails?.length
      ? record.thumbnails
      : record.photos || [],
    files: record.files || [],
  };
};

export const deleteJobPhotosExcept = async (userId, keepJobIds) => {
  if (!userId) {
    return;
  }
  const db = await openDb();
  if (!db) {
    return;
  }
  const keep = new Set(keepJobIds);
  const transaction = db.transaction(STORE_NAME, 'readwrite');
  const index = transaction.objectStore(STORE_NAME).index(USER_INDEX);
  const request = index.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) {
      return;
    }
    const record = cursor.value;
    if (record.userId === userId && !keep.has(record.jobId)) {
      cursor.delete();
    }
    cursor.continue();
  };
  await transactionDone(transaction);
};

// Draw the photo into a small canvas for the job list. The store also keeps
// the exact files. Canvas output also drops the EXIF data.
export const makeThumbnail = file =>
  new Promise(resolve => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    const finish = blob => {
      URL.revokeObjectURL(url);
      resolve(blob);
    };
    image.onload = () => {
      try {
        const scale = Math.min(
          1,
          THUMBNAIL_MAX_SIZE / Math.max(image.width, image.height),
        );
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) {
          finish(null);
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(finish, 'image/jpeg', THUMBNAIL_QUALITY);
      } catch (error) {
        console.error({ feature: 'potholes', error });
        finish(null);
      }
    };
    image.onerror = () => finish(null);
    image.src = url;
  });
