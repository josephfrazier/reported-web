/**
 * @jest-environment node
 *
 * Runs against a real Parse Server 9.4.0 backed by a real MongoDB 4.4 started
 * in-memory by mongodb-memory-server, so the actual geo query, limit, and
 * field-selection semantics are exercised instead of a fake.
 */

import Parse from 'parse/node';

import getSubmissionsInPolygon, {
  parseDateRange,
  parsePolygonParam,
} from './getSubmissionsInPolygon.js';
import startRealParseServer from './testUtils/realParseServer.js';

jest.setTimeout(30000);

describe('getSubmissionsInPolygon', () => {
  let stopParseServer;

  beforeAll(async () => {
    const { stop } = await startRealParseServer({
      masterKey: 'test-master',
      // parse-server 5+ defaults client class creation to off. These tests
      // save `submission`/`tasks` objects as an ordinary client, and in
      // production both classes already exist in the schema.
      serverOptions: { allowClientClassCreation: true },
    });
    stopParseServer = stop;

    const Submission = Parse.Object.extend('submission');
    const saveSubmission = async fields => {
      const submission = new Submission();
      Object.entries(fields).forEach(([key, value]) => {
        submission.set(key, value);
      });
      await submission.save();
      return submission;
    };

    const inside = await saveSubmission({
      location: new Parse.GeoPoint({ latitude: 40.686, longitude: -73.979 }),
      typeofcomplaint: 'Blocked the crosswalk',
      license: 'ABC1234',
      state: 'NY',
      loc1_address: '64 Flatbush Ave, Brooklyn',
      timeofreport: new Date('2026-09-03T15:00:00.000Z'),
      can_be_shared_publicly: true,
      FirstName: 'Hidden',
    });
    await saveSubmission({
      location: new Parse.GeoPoint({ latitude: 40.687, longitude: -73.98 }),
      timeofreport: new Date('2026-09-03T10:00:00.000Z'),
      can_be_shared_publicly: false,
    });
    await saveSubmission({
      location: new Parse.GeoPoint({ latitude: 40.688, longitude: -73.981 }),
      license: 'TEST',
      timeofreport: new Date('2026-09-03T11:00:00.000Z'),
      can_be_shared_publicly: true,
    });
    await saveSubmission({
      location: new Parse.GeoPoint({ latitude: 41.5, longitude: -74.5 }),
      timeofreport: new Date('2026-09-03T12:00:00.000Z'),
      can_be_shared_publicly: true,
    });

    const Task = Parse.Object.extend('tasks');
    const task = new Task();
    task.set('submission', inside);
    task.set('case_id', '311-12345');
    await task.save();

    // A separate patch of reports for the date-range tests, with labels so
    // each expected result is easy to name.
    const dateSubmission = async (label, iso) =>
      saveSubmission({
        location: new Parse.GeoPoint({
          latitude: 40.75,
          longitude: -73.95,
        }),
        license: label,
        timeofreport: new Date(iso),
        can_be_shared_publicly: true,
      });
    await dateSubmission('EARLY', '2026-08-31T23:59:59.999Z');
    await dateSubmission('FROM', '2026-09-01T00:00:00.000Z');
    await dateSubmission('MIDDLE', '2026-09-02T12:00:00.000Z');
    await dateSubmission('SEP3-END', '2026-09-03T23:59:59.999Z');
    await dateSubmission('TO', '2026-09-04T00:00:00.000Z');
    await dateSubmission('LATE', '2026-09-04T00:00:00.001Z');
  });

  afterAll(() => stopParseServer());

  const polygonCoords = parsePolygonParam(
    '40.68,-73.99;40.68,-73.97;40.70,-73.97;40.70,-73.99',
  );

  test('returns public, non-test submissions inside the polygon with case IDs', async () => {
    const { results, capped } = await getSubmissionsInPolygon({
      polygonCoords,
    });

    expect(capped).toBe(false);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      typeofcomplaint: 'Blocked the crosswalk',
      license: 'ABC1234',
      loc1_address: '64 Flatbush Ave, Brooklyn',
      case_ids: ['311-12345'],
    });
    expect(results[0]).not.toHaveProperty('FirstName');
  });

  const datePolygonCoords = parsePolygonParam(
    '40.74,-73.96;40.74,-73.94;40.76,-73.94;40.76,-73.96',
  );

  const dateLicenses = async range => {
    const { results } = await getSubmissionsInPolygon({
      polygonCoords: datePolygonCoords,
      ...range,
    });
    return results.map(result => result.license).sort();
  };

  test('date-only bounds cover whole UTC calendar days', async () => {
    const { fromDate, toDate } = parseDateRange({
      from: '2026-09-01',
      to: '2026-09-03',
    });

    expect(await dateLicenses({ fromDate, toDate })).toEqual([
      'FROM',
      'MIDDLE',
      'SEP3-END',
    ]);
  });

  test('ISO timestamp bounds are inclusive and use exact instants', async () => {
    const { fromDate, toDate } = parseDateRange({
      from: '2026-09-01T00:00:00.000Z',
      to: '2026-09-04T00:00:00.000Z',
    });

    expect(await dateLicenses({ fromDate, toDate })).toEqual([
      'FROM',
      'MIDDLE',
      'SEP3-END',
      'TO',
    ]);
  });

  test('accepts an open-ended date range', async () => {
    const fromOnly = parseDateRange({ from: '2026-09-04T00:00:00.000Z' });
    expect(fromOnly.toDate).toBeNull();
    expect(await dateLicenses(fromOnly)).toEqual(['LATE', 'TO']);

    const toOnly = parseDateRange({ to: '2026-08-31' });
    expect(toOnly.fromDate).toBeNull();
    expect(await dateLicenses(toOnly)).toEqual(['EARLY']);

    const empty = parseDateRange({ from: '', to: '' });
    expect(empty).toEqual({ fromDate: null, toDate: null });
  });

  test('applies the date range before the row limit', async () => {
    const { fromDate, toDate } = parseDateRange({
      from: '2026-09-01',
      to: '2026-09-03',
    });
    const { results, capped } = await getSubmissionsInPolygon({
      polygonCoords: datePolygonCoords,
      fromDate,
      toDate,
      limit: 2,
    });

    expect(capped).toBe(true);
    expect(results).toHaveLength(2);
    expect(
      results.every(result =>
        ['FROM', 'MIDDLE', 'SEP3-END'].includes(result.license),
      ),
    ).toBe(true);
  });

  test('rejects malformed or reversed date bounds', () => {
    expect(() => parseDateRange({ from: 'not-a-date' })).toThrow(
      'Query parameter "from" must be an ISO 8601 date or timestamp.',
    );
    expect(() => parseDateRange({ to: '2026-02-30' })).toThrow(
      'Query parameter "to" must be an ISO 8601 date or timestamp.',
    );
    expect(() => parseDateRange({ from: '2026-09-01T12:00:00' })).toThrow(
      'Query parameter "from" must be an ISO 8601 date or timestamp.',
    );
    expect(() => parseDateRange({ from: ['2026-09-01'] })).toThrow(
      'Query parameter "from" must be an ISO 8601 date or timestamp.',
    );
    expect(() =>
      parseDateRange({ from: '2026-09-04', to: '2026-09-01' }),
    ).toThrow('Query parameter "from" must not be later than "to".');
  });

  test('rejects a missing or malformed polygon', () => {
    expect(() => parsePolygonParam(undefined)).toThrow(
      'Query parameter "polygon" is required and must be a non-empty string.',
    );
    expect(() => parsePolygonParam('40.1,-73.1;40.2,-73.2')).toThrow(
      'Polygon must have at least 3 vertices.',
    );
    expect(() => parsePolygonParam('40.1,-73.1;bad;40.3,-73.3')).toThrow(
      'Vertex 1 is invalid: expected "lat,lng"',
    );
    expect(() =>
      parsePolygonParam('40.1,-73.1;north,-73.2;40.3,-73.3'),
    ).toThrow('Vertex 1 has non-numeric coordinates');
    expect(() => parsePolygonParam('91,-73.1;40.2,-73.2;40.3,-73.3')).toThrow(
      'Vertex 0 latitude out of range (-90 to 90)',
    );
    expect(() => parsePolygonParam('40.1,-181;40.2,-73.2;40.3,-73.3')).toThrow(
      'Vertex 0 longitude out of range (-180 to 180)',
    );
  });
});
