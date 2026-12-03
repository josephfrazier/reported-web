/**
 * @jest-environment node
 */
import express from 'express';
import {
  attachmentId,
  deleteAttachment,
  writeAttachment,
} from '../attachmentStore.js';
import installPotholesApi from './potholesApi.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==',
  'base64',
);
const TEXT = Buffer.from('this is not an image');

const makeUser = ({
  id = 'u1',
  email = 'user@example.com',
  FirstName = 'Recon',
  LastName = 'Test',
  Phone = '212-555-0100',
} = {}) => ({
  id,
  get: key => ({ email, FirstName, LastName, Phone })[key],
});

const makeQueue = () => ({
  createJob: jest.fn(() => ({
    jobId: 'job-1',
    job: { id: 'job-1', status: 'queued', step: 'queued' },
  })),
  activeJobsForUser: jest.fn(() => []),
  getJob: jest.fn(),
  getScreenshot: jest.fn(),
  publicJob: jest.fn(job => ({ id: job.id, status: job.status })),
});

const handlePromiseRejection = res => error => {
  res.status(error.status || 500).json({ error: { message: error.message } });
};

const servers = [];

const startApp = async ({
  enabled = true,
  user = makeUser(),
  queue = makeQueue(),
  unlimitedEmails = [],
  auth,
  autocomplete = jest.fn(async () => []),
} = {}) => {
  const app = express();
  app.use(express.json());
  installPotholesApi(app, {
    queue,
    enabled,
    authenticateRequest: auth || (() => async () => ({ user })),
    handlePromiseRejection,
    unlimitedEmails,
    autocomplete,
  });
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  servers.push(server);
  const { port } = server.address();
  return { base: `http://127.0.0.1:${port}`, queue, user };
};

const postJob = (base, body) =>
  fetch(`${base}/api/potholes/jobs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const attachmentDescriptors = ids => ids.map(id => ({ id, name: 'photo.png' }));

let pngId;
let textId;

beforeAll(async () => {
  pngId = attachmentId(PNG);
  textId = attachmentId(TEXT);
  await writeAttachment(pngId, PNG);
  await writeAttachment(textId, TEXT);
});

afterAll(async () => {
  await deleteAttachment(pngId);
  await deleteAttachment(textId);
});

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      server =>
        new Promise(resolve => {
          server.close(resolve);
        }),
    ),
  );
});

const validBody = () => ({
  FirstName: 'Recon',
  LastName: 'Test',
  email: 'user@example.com',
  phone: '212-555-0100',
  dateDetected: '2020-01-01',
  houseNumber: '55',
  street: 'Water Street',
  borough: '1',
  specificLocation: 'Opposite 55 Water Street',
  attachments: attachmentDescriptors([pngId]),
});

describe('potholes API', () => {
  test('returns 404 for every endpoint when disabled', async () => {
    const { base } = await startApp({ enabled: false });

    expect((await fetch(`${base}/api/potholes/session`)).status).toBe(404);
    expect((await fetch(`${base}/api/potholes/jobs/active`)).status).toBe(404);
    expect(
      (await fetch(`${base}/api/potholes/geosearch?text=55%20Water`)).status,
    ).toBe(404);
    expect((await postJob(base, validBody())).status).toBe(404);
  });

  test('returns the session profile fields', async () => {
    const { base } = await startApp();
    const response = await fetch(`${base}/api/potholes/session`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: 'u1',
      email: 'user@example.com',
      FirstName: 'Recon',
      LastName: 'Test',
      Phone: '212-555-0100',
    });
  });

  test('turns a missing session into a 401', async () => {
    const { base } = await startApp({
      auth: () => async () => {
        const error = new Error('Please log in to continue.');
        error.status = 401;
        throw error;
      },
    });
    const response = await fetch(`${base}/api/potholes/session`);
    expect(response.status).toBe(401);
    expect((await response.json()).error.message).toMatch(/log in/i);
  });

  test('creates a job with validated fields and attachments', async () => {
    const { base, queue } = await startApp();
    const response = await postJob(base, validBody());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      jobId: 'job-1',
      job: { id: 'job-1', status: 'queued', step: 'queued' },
    });
    expect(queue.createJob).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        ip: expect.any(String),
        unlimited: false,
        fields: {
          firstName: 'Recon',
          lastName: 'Test',
          email: 'user@example.com',
          phone: '212-555-0100',
          dateDetected: '2020-01-01',
          houseNumber: '55',
          street: 'Water Street',
          borough: 1,
          specificLocation: 'Opposite 55 Water Street',
        },
        attachments: [
          expect.objectContaining({
            id: pngId,
            name: 'photo.png',
            type: 'image/png',
            ext: 'png',
          }),
        ],
      }),
    );
  });

  test('marks allowlisted accounts unlimited', async () => {
    const user = makeUser({ email: 'owner@example.com' });
    const { base, queue } = await startApp({
      user,
      unlimitedEmails: ['owner@example.com'],
    });
    const body = { ...validBody(), email: 'owner@example.com' };
    expect((await postJob(base, body)).status).toBe(201);
    expect(queue.createJob).toHaveBeenCalledWith(
      expect.objectContaining({ unlimited: true }),
    );
  });

  test('returns the existing job instead of creating a second one', async () => {
    const queue = makeQueue();
    queue.createJob.mockReturnValue({
      existingJobId: 'job-0',
      existing: { id: 'job-0', status: 'queued' },
    });
    const { base } = await startApp({ queue });
    const response = await postJob(base, validBody());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(
      expect.objectContaining({ jobId: 'job-0', existing: true }),
    );
  });

  test.each([
    ['a missing first name', { FirstName: '' }],
    ['a bad email', { email: 'not-an-email' }],
    ['a future date', { dateDetected: '2999-01-01' }],
    ['an unknown borough', { borough: '9' }],
    ['a short phone number', { phone: '555-0101' }],
    ['no attachments', { attachments: [] }],
    ['a malformed attachment id', { attachments: [{ id: 'nope' }] }],
  ])('rejects %s', async (_name, override) => {
    const { base } = await startApp();
    const response = await postJob(base, { ...validBody(), ...override });
    expect(response.status).toBe(400);
  });

  test('rejects a missing attachment file', async () => {
    const { base } = await startApp();
    const response = await postJob(base, {
      ...validBody(),
      attachments: attachmentDescriptors(['b'.repeat(64)]),
    });
    expect(response.status).toBe(410);
    expect((await response.json()).error.message).toMatch(/expired/i);
  });

  test('rejects a file that is not an image', async () => {
    const { base } = await startApp();
    const response = await postJob(base, {
      ...validBody(),
      attachments: attachmentDescriptors([textId]),
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toMatch(/image/i);
  });

  test('returns address suggestions from the injected geocoder', async () => {
    const suggestions = [
      {
        label: '55 WATER STREET, New York, NY, USA',
        name: '55 WATER STREET',
        latitude: 40.703236,
        longitude: -74.00907,
      },
    ];
    const autocomplete = jest.fn(async () => suggestions);
    const { base } = await startApp({ autocomplete });

    const response = await fetch(
      `${base}/api/potholes/geosearch?text=55%20Water`,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ results: suggestions });
    expect(autocomplete).toHaveBeenCalledWith({
      text: '55 Water',
      lat: NaN,
      long: NaN,
    });
  });

  test('skips the geocoder for a short search', async () => {
    const autocomplete = jest.fn(async () => []);
    const { base } = await startApp({ autocomplete });

    const response = await fetch(`${base}/api/potholes/geosearch?text=55`);

    expect(await response.json()).toEqual({ results: [] });
    expect(autocomplete).not.toHaveBeenCalled();
  });

  test('requires a session for the address search', async () => {
    const auth = () => async () => {
      const error = new Error('Please log in.');
      error.status = 401;
      throw error;
    };
    const { base } = await startApp({ auth });

    expect(
      (await fetch(`${base}/api/potholes/geosearch?text=55%20Water`)).status,
    ).toBe(401);
  });

  test('returns a job only to its owner', async () => {
    const queue = makeQueue();
    queue.getJob.mockReturnValue({ id: 'job-1', userId: 'u1' });
    const { base } = await startApp({ queue });
    expect((await fetch(`${base}/api/potholes/jobs/job-1`)).status).toBe(200);

    const otherUser = makeUser({ id: 'u2' });
    const other = await startApp({ queue, user: otherUser });
    expect((await fetch(`${other.base}/api/potholes/jobs/job-1`)).status).toBe(
      404,
    );
  });

  test('serves a screenshot only to its owner', async () => {
    const queue = makeQueue();
    queue.getJob.mockReturnValue({ id: 'job-1', userId: 'u1' });
    queue.getScreenshot.mockReturnValue(Buffer.from('png'));
    const { base } = await startApp({ queue });

    const response = await fetch(`${base}/api/potholes/jobs/job-1/screenshot`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');

    queue.getScreenshot.mockReturnValue(null);
    expect(
      (await fetch(`${base}/api/potholes/jobs/job-1/screenshot`)).status,
    ).toBe(404);
  });
});
