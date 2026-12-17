/**
 * @jest-environment node
 *
 * Characterization tests for server.js's /api/submissions-in-polygon route:
 * real HTTP through the actual express app, against a real Parse Server
 * 9.4.0 backed by a real MongoDB 4.4 started in-memory by
 * mongodb-memory-server, so the full express/Parse path is exercised. These
 * lock in the handler's current behavior so the polygon query can later be
 * extracted from server.js without changing what the route does.
 */

import http from 'http';

import Parse from 'parse/node';

import startRealParseServer from './testUtils/realParseServer.js';

jest.mock('./chunk-manifest.json', () => ({}), { virtual: true });

jest.setTimeout(30000);

describe('/api/submissions-in-polygon', () => {
  let stopParseServer;
  let httpServer;
  let baseUrl;

  beforeAll(async () => {
    process.env.PARSE_APP_ID = 'test-app';
    process.env.PARSE_JAVASCRIPT_KEY = 'test-js-key';
    process.env.PARSE_MASTER_KEY = 'test-master';
    process.env.HEROKU_RELEASE_VERSION = 'v123';
    process.env.PLATERECOGNIZER_TOKEN_LIST = 'test-token';
    process.env.SENTRY_DSN = '';

    const realParse = await startRealParseServer({
      masterKey: 'test-master',
      serverOptions: { allowClientClassCreation: true },
    });
    stopParseServer = realParse.stop;
    process.env.PARSE_SERVER_URL = Parse.serverURL;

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

    // server.js calls app.listen(config.port) in a deferred microtask at
    // import time, which would bind a real port and leak the handle.
    // Replace listen synchronously before that microtask runs.
    // eslint-disable-next-line global-require
    const app = require('./server.js').default;
    let listeningResolve;
    const listeningPromise = new Promise(resolve => {
      listeningResolve = resolve;
    });
    app.listen = (listenPort, callback) => {
      httpServer = http.createServer(app);
      httpServer.listen(0, () => {
        listeningResolve();
        if (callback) callback();
      });
      return httpServer;
    };
    await listeningPromise;
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  });

  afterAll(async () => {
    if (httpServer) {
      await new Promise(resolve => httpServer.close(resolve));
    }
    if (stopParseServer) {
      await stopParseServer();
    }
  });

  const getPolygon = async query => {
    const response = await fetch(
      `${baseUrl}/api/submissions-in-polygon?${new URLSearchParams(query)}`,
      { headers: { 'X-Forwarded-Proto': 'https' } },
    );
    const body = await response.json();
    return { status: response.status, body };
  };

  const polygon = '40.68,-73.99;40.68,-73.97;40.70,-73.97;40.70,-73.99';

  test('returns public, non-test submissions inside the polygon with case IDs', async () => {
    const { status, body } = await getPolygon({ polygon });

    expect(status).toBe(200);
    expect(body.capped).toBe(false);
    expect(body.results).toHaveLength(1);
    expect(body.results[0]).toMatchObject({
      typeofcomplaint: 'Blocked the crosswalk',
      license: 'ABC1234',
      loc1_address: '64 Flatbush Ave, Brooklyn',
      case_ids: ['311-12345'],
    });
    expect(body.results[0]).not.toHaveProperty('FirstName');
  });

  test('rejects a missing or malformed polygon', async () => {
    await expect(getPolygon({})).resolves.toMatchObject({
      status: 400,
      body: {
        error:
          'Query parameter "polygon" is required and must be a non-empty string.',
      },
    });
    await expect(
      getPolygon({ polygon: '40.1,-73.1;40.2,-73.2' }),
    ).resolves.toMatchObject({
      status: 400,
      body: { error: 'Polygon must have at least 3 vertices.' },
    });
    await expect(
      getPolygon({ polygon: '40.1,-73.1;bad;40.3,-73.3' }),
    ).resolves.toMatchObject({
      status: 400,
      body: { error: 'Vertex 1 is invalid: expected "lat,lng"' },
    });
  });
});
