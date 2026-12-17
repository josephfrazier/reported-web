/**
 * @jest-environment node
 */
import fs from 'fs';
import express from 'express';
import {
  attachmentFilePath,
  attachmentId,
  deleteAttachment,
  writeAttachment,
} from '../attachmentStore.js';
import installPotholesApi from './potholesApi.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==',
  'base64',
);
// A distinct image id for a second attachment. The extra byte changes the
// content hash; the PNG signature still starts the file.
const PNG2 = Buffer.concat([PNG, Buffer.from([0])]);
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
  lookupDefectStatus = jest.fn(async () => ({
    type: 'POTHOLE',
    status: 'OPEN',
    actionTaken: 'REPAIR SCHEDULED',
  })),
} = {}) => {
  const app = express();
  app.use(express.json());
  installPotholesApi(app, {
    queue,
    enabled,
    authenticateRequest: auth || (() => async () => ({ user })),
    handlePromiseRejection,
    lookupDefectStatus,
    unlimitedEmails,
  });
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  servers.push(server);
  const { port } = server.address();
  return { base: `http://127.0.0.1:${port}`, queue, user, lookupDefectStatus };
};

const postJob = (base, body) =>
  fetch(`${base}/api/potholes/jobs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const attachmentDescriptors = ids => ids.map(id => ({ id, name: 'photo.png' }));

let pngId;
let png2Id;
let textId;

beforeAll(async () => {
  pngId = attachmentId(PNG);
  png2Id = attachmentId(PNG2);
  textId = attachmentId(TEXT);
  await writeAttachment(pngId, PNG);
  await writeAttachment(png2Id, PNG2);
  await writeAttachment(textId, TEXT);
});

afterAll(async () => {
  await deleteAttachment(pngId);
  await deleteAttachment(png2Id);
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
      (await fetch(`${base}/api/potholes/defects/DM1234567890/status`)).status,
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

  test('rejects photos that total more than 20 MB', async () => {
    const realStat = fs.promises.stat;
    const stat = jest
      .spyOn(fs.promises, 'stat')
      .mockImplementation(async filePath => {
        if (
          filePath === attachmentFilePath(pngId) ||
          filePath === attachmentFilePath(png2Id)
        ) {
          return { isFile: () => true, size: 11 * 1000 * 1000 };
        }
        return realStat(filePath);
      });
    const { base, queue } = await startApp();

    try {
      const response = await postJob(base, {
        ...validBody(),
        attachments: attachmentDescriptors([pngId, png2Id]),
      });

      expect(response.status).toBe(400);
      expect((await response.json()).error.message).toMatch(/total/i);
      expect(queue.createJob).not.toHaveBeenCalled();
    } finally {
      stat.mockRestore();
    }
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

  test('returns the DOT status for a defect ID', async () => {
    const { base, lookupDefectStatus } = await startApp();

    const response = await fetch(
      `${base}/api/potholes/defects/DM1234567890/status`,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      type: 'POTHOLE',
      status: 'OPEN',
      actionTaken: 'REPAIR SCHEDULED',
    });
    expect(lookupDefectStatus).toHaveBeenCalledWith('DM1234567890');
  });

  test('rejects a malformed defect ID without asking DOT', async () => {
    const { base, lookupDefectStatus } = await startApp();

    const response = await fetch(`${base}/api/potholes/defects/bad!/status`);

    expect(response.status).toBe(400);
    expect(lookupDefectStatus).not.toHaveBeenCalled();
  });

  test('returns 404 when DOT has no record for the defect ID', async () => {
    const lookupDefectStatus = jest.fn(async () => null);
    const { base } = await startApp({ lookupDefectStatus });

    const response = await fetch(
      `${base}/api/potholes/defects/DM0000000000/status`,
    );

    expect(response.status).toBe(404);
    expect((await response.json()).error.message).toMatch(/no record/i);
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
