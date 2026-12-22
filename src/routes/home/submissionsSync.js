// Client-side helpers for syncing a cached previous-submissions list with the
// server. New rows are requested by `createdAt`, not `timeofreport`, because a
// report can be filed much later than the violation it describes.

const timestamp = value => {
  if (!value) {
    return null;
  }
  const ms =
    value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
};

// The newest `createdAt` in a cached list, used as the inclusive
// `createdAtAfter` cursor for the next incremental request. Returns null when
// the list is empty or any row lacks a usable `createdAt`, so the caller
// fetches the full list instead of risking rows it cannot place before the
// cursor.
export const newestCreatedAt = submissions => {
  let newestMs = null;
  for (const submission of submissions) {
    const ms = timestamp(submission.createdAt);
    if (ms === null) {
      return null;
    }
    if (newestMs === null || ms > newestMs) {
      newestMs = ms;
    }
  }
  return newestMs === null ? null : new Date(newestMs);
};

// The server orders /submissions by timeofreport, then createdAt, both
// descending (see getSubmissions). Fresh rows replace cached rows with the
// same objectId and are sorted into that same order, so a newly created row
// with an older violation time lands where the server would show it.
const compareSubmissions = (a, b) =>
  (timestamp(b.timeofreport) ?? 0) - (timestamp(a.timeofreport) ?? 0) ||
  (timestamp(b.createdAt) ?? 0) - (timestamp(a.createdAt) ?? 0);

export const mergeSubmissions = (cached, fresh) => {
  const merged = [];
  const indexById = new Map();
  for (const submission of [...cached, ...fresh]) {
    const { objectId } = submission;
    if (objectId && indexById.has(objectId)) {
      merged[indexById.get(objectId)] = submission;
    } else {
      if (objectId) {
        indexById.set(objectId, merged.length);
      }
      merged.push(submission);
    }
  }
  return merged.sort(compareSubmissions);
};
