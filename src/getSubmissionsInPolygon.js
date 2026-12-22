import Parse from 'parse/node';

import {
  caseIdsForSubmissions,
  PUBLIC_SUBMISSION_FIELDS,
  publicSubmissionJson,
} from './getPublicSubmission.js';

const POLYGON_RESULT_LIMIT = 10000;

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const invalidDateError = name =>
  new Error(`Query parameter "${name}" must be an ISO 8601 date or timestamp.`);

// Read one optional `from`/`to` bound. A date-only value covers that UTC
// calendar day, with `to` including the whole day. A timestamp is used as
// given, so the browser can send local-day boundaries as UTC instants.
const parseDateParam = (value, name, { endOfDay = false } = {}) => {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw invalidDateError(name);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const dateOnly = DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const start = new Date(Date.UTC(year, month - 1, day));
    if (
      start.getUTCFullYear() !== year ||
      start.getUTCMonth() !== month - 1 ||
      start.getUTCDate() !== day
    ) {
      throw invalidDateError(name);
    }
    return endOfDay ? new Date(start.getTime() + MS_PER_DAY - 1) : start;
  }

  if (!ISO_TIMESTAMP_PATTERN.test(trimmed)) {
    throw invalidDateError(name);
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    throw invalidDateError(name);
  }
  return date;
};

// Parse the optional `from`/`to` query parameters into inclusive
// `timeofreport` bounds.
export function parseDateRange({ from, to } = {}) {
  const fromDate = parseDateParam(from, 'from');
  const toDate = parseDateParam(to, 'to', { endOfDay: true });
  if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
    throw new Error('Query parameter "from" must not be later than "to".');
  }
  return { fromDate, toDate };
}

// Parse a `lat,lng;lat,lng;...` polygon query parameter into the [lng, lat]
// pairs Parse's `withinPolygon` expects.
export function parsePolygonParam(polygonParam) {
  if (typeof polygonParam !== 'string' || !polygonParam.trim()) {
    throw new Error(
      'Query parameter "polygon" is required and must be a non-empty string.',
    );
  }

  const rawVertices = polygonParam.trim().split(';');
  if (rawVertices.length < 3) {
    throw new Error('Polygon must have at least 3 vertices.');
  }

  return rawVertices.map((pair, idx) => {
    const parts = pair.split(',');
    if (parts.length !== 2) {
      throw new Error(`Vertex ${idx} is invalid: expected "lat,lng"`);
    }
    const lat = parseFloat(parts[0]);
    const lng = parseFloat(parts[1]);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      throw new Error(`Vertex ${idx} has non-numeric coordinates`);
    }
    if (lat < -90 || lat > 90) {
      throw new Error(`Vertex ${idx} latitude out of range (-90 to 90)`);
    }
    if (lng < -180 || lng > 180) {
      throw new Error(`Vertex ${idx} longitude out of range (-180 to 180)`);
    }
    return [lng, lat];
  });
}

export default async function getSubmissionsInPolygon({
  polygonCoords,
  fromDate = null,
  toDate = null,
  limit = POLYGON_RESULT_LIMIT,
}) {
  const Submission = Parse.Object.extend('submission');
  const query = new Parse.Query(Submission);
  query.withinPolygon('location', polygonCoords);
  query.equalTo('can_be_shared_publicly', true);
  query.notEqualTo('license', 'TEST');
  // Apply the date bounds in the query, before the row limit, so reports
  // outside the range cannot use up the 10,000-row budget.
  if (fromDate) {
    query.greaterThanOrEqualTo('timeofreport', fromDate);
  }
  if (toDate) {
    query.lessThanOrEqualTo('timeofreport', toDate);
  }
  query.limit(limit);
  query.select(PUBLIC_SUBMISSION_FIELDS);

  // The submissions this returns belong to other users by design (that is
  // the point of the public map), and their ACLs only name their own
  // owner, so this read has to bypass them. Granting public read access at
  // creation time instead would expose every field the reporters did not
  // agree to share (name, phone, and so on), so the master key stays.
  const parseResults = await query.find({ useMasterKey: true });
  const caseIds = await caseIdsForSubmissions(parseResults);
  const results = parseResults.map(submission => ({
    ...publicSubmissionJson(submission),
    case_ids: [...(caseIds.get(submission.id) || [])],
  }));

  return {
    results,
    capped: parseResults.length >= limit,
  };
}
