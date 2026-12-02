/**
 * @jest-environment node
 */
import createJobQueue from './jobQueue.js';

const fields = {
  firstName: 'Recon',
  lastName: 'Test',
  email: 'recon@reported.nyc',
  phone: '',
  dateDetected: '2020-01-01',
  houseNumber: '55',
  street: 'Water Street',
  borough: 1,
  specificLocation: '',
};

const attachments = [
  {
    id: 'a'.repeat(64),
    name: 'photo.jpg',
    type: 'image/jpeg',
    ext: 'jpg',
  },
];

const waitFor = async predicate => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) {
      return;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  throw new Error('Timed out waiting for the queue');
};

const buildQueue = (overrides = {}) => {
  const releaseUploads = jest.fn(async () => {});
  const driver = jest.fn(async () => ({ status: 'done', defectId: 'D-1' }));
  const queue = createJobQueue({
    driver,
    releaseUploads,
    cleanupIntervalMs: 60_000,
    ...overrides,
  });
  return { queue, driver, releaseUploads };
};

const enqueue = (queue, overrides = {}) =>
  queue.createJob({
    userId: 'u1',
    email: 'recon@reported.nyc',
    ip: '203.0.113.1',
    fields,
    attachments,
    ...overrides,
  });

describe('createJobQueue', () => {
  let queue;

  afterEach(() => {
    queue?.stop();
    queue = null;
    jest.useRealTimers();
  });

  test('runs a job and exposes only public fields', async () => {
    const built = buildQueue();
    queue = built.queue;

    const { jobId } = enqueue(queue);
    await waitFor(() => queue.getJob(jobId)?.status === 'done');

    const job = queue.getJob(jobId);
    expect(job.defectId).toBe('D-1');
    expect(job.finalized).toBe(true);
    expect(built.driver).toHaveBeenCalledWith(
      expect.objectContaining({ jobId, fields, attachments }),
    );

    const publicJob = queue.publicJob(job);
    expect(publicJob).toEqual(
      expect.objectContaining({
        id: jobId,
        status: 'done',
        defectId: 'D-1',
        dateDetected: '2020-01-01',
        houseNumber: '55',
        street: 'Water Street',
        borough: 1,
      }),
    );
    expect(publicJob).not.toHaveProperty('userId');
    expect(publicJob).not.toHaveProperty('email');
    expect(publicJob).not.toHaveProperty('fields');
    expect(publicJob).not.toHaveProperty('attachments');
  });

  test('releases uploads when the report is done', async () => {
    const built = buildQueue();
    queue = built.queue;

    const { jobId } = enqueue(queue);
    await waitFor(() => queue.getJob(jobId)?.status === 'done');
    await waitFor(() => built.releaseUploads.mock.calls.length === 1);

    expect(built.releaseUploads).toHaveBeenCalledWith({
      ip: '203.0.113.1',
      attachmentIdsJson: JSON.stringify([attachments[0].id]),
    });
  });

  test('returns the existing job for a second active job', () => {
    queue = buildQueue({ autoStart: false }).queue;

    const first = enqueue(queue);
    const second = enqueue(queue);

    expect(second.existingJobId).toBe(first.jobId);
    expect(queue.activeJobsForUser('u1')).toHaveLength(1);
  });

  test('enforces the daily limit after three accepted jobs', async () => {
    queue = buildQueue().queue;
    const waitForDone = jobId =>
      waitFor(() => queue.getJob(jobId)?.status === 'done');

    for (let index = 0; index < 3; index += 1) {
      const { jobId } = enqueue(queue, { attachments });
      // eslint-disable-next-line no-await-in-loop
      await waitForDone(jobId);
    }

    expect(() => enqueue(queue)).toThrow('3 pothole reports per day');
  });

  test('lets unlimited accounts exceed the waiting cap and active limit', () => {
    queue = buildQueue({ autoStart: false, maxWaiting: 1 }).queue;

    const first = enqueue(queue, { unlimited: true });
    const second = enqueue(queue, { unlimited: true });
    const third = enqueue(queue, { unlimited: true });

    expect(first.existingJobId).toBeUndefined();
    expect(second.jobId).not.toBe(first.jobId);
    expect(third.jobId).not.toBe(second.jobId);
    expect(queue.activeJobsForUser('u1')).toHaveLength(3);
  });

  test('rejects a waiting job when the queue is full', () => {
    queue = buildQueue({ autoStart: false, maxWaiting: 1 }).queue;

    enqueue(queue);
    expect(() => enqueue(queue, { userId: 'u2' })).toThrow('queue is full');
  });

  test('times out a queued job instead of letting it wait forever', () => {
    let now = 1_000_000;
    queue = buildQueue({
      autoStart: false,
      queueWaitMs: 1_000,
      now: () => now,
    }).queue;

    const { jobId } = enqueue(queue, { unlimited: true });
    now += 1_001;
    queue.cleanup();

    const job = queue.getJob(jobId);
    expect(job.status).toBe('expired');
    expect(job.error).toMatch(/waited too long/);
  });

  test('removes finished jobs only after their terminal TTL', () => {
    let now = 2_000_000;
    queue = buildQueue({
      jobTtlMs: 1_000,
      now: () => now,
    }).queue;

    const { jobId } = enqueue(queue);
    return waitFor(() => queue.getJob(jobId)?.status === 'done').then(() => {
      now += 999;
      queue.cleanup();
      expect(queue.getJob(jobId)).not.toBeNull();

      now += 2;
      queue.cleanup();
      expect(queue.getJob(jobId)).toBeNull();
    });
  });

  test('records a driver failure without releasing the uploads', async () => {
    const built = buildQueue({
      driver: jest.fn(async () => {
        throw Object.assign(new Error('DOT said no'), {
          status: 'form_rejected',
        });
      }),
    });
    queue = built.queue;

    const { jobId } = enqueue(queue);
    await waitFor(() => queue.getJob(jobId)?.status === 'form_rejected');

    expect(queue.getJob(jobId).error).toBe('DOT said no');
    expect(built.releaseUploads).not.toHaveBeenCalled();
  });
});
