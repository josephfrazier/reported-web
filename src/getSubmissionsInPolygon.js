import Parse from 'parse/node';

import {
  caseIdsForSubmissions,
  PUBLIC_SUBMISSION_FIELDS,
  publicSubmissionJson,
} from './getPublicSubmission.js';

export const POLYGON_RESULT_LIMIT = 10000;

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

export default async function getSubmissionsInPolygon({ polygonCoords }) {
  const Submission = Parse.Object.extend('submission');
  const query = new Parse.Query(Submission);
  query.withinPolygon('location', polygonCoords);
  query.equalTo('can_be_shared_publicly', true);
  query.notEqualTo('license', 'TEST');
  query.limit(POLYGON_RESULT_LIMIT);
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
    capped: parseResults.length >= POLYGON_RESULT_LIMIT,
  };
}
