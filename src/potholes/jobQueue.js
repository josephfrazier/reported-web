import crypto from 'crypto';

// Statuses that mean the job will not change again. The driver returns one of
// these, and `expired` is set by the queue itself.
const TERMINAL_STATUSES = new Set([
  'done',
  'ready_to_submit',
  'captcha_required',
  'form_rejected',
  'submitted_unknown',
  'error',
  'expired',
]);

const NY_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const nyDayKey = (ms = Date.now()) => NY_DAY.format(new Date(ms));

const httpError = (status, message) => {
  const error = new Error(message);
  // Error's message is non-enumerable, and handlePromiseRejection's JSON
  // round trip drops it unless it is made enumerable.
  Object.defineProperty(error, 'message', { enumerable: true, value: message });
  error.status = status;
  return error;
};

const DEFAULT_JOB_TTL_MS = 15 * 60 * 1000;
const DEFAULT_QUEUE_WAIT_MS = 30 * 60 * 1000;
const DEFAULT_CLEANUP_INTERVAL_MS = 60 * 1000;

/**
 * In-memory queue for pothole jobs.
 *
 * One job runs at a time (one Chromium); the rest wait in a FIFO. State is
 * deliberately not persisted: a restart loses queued and running jobs, and
 * the client sees a 404 when it next polls.
 *
 * `driver` is injected so tests can run the queue without Playwright. It gets
 * `{ jobId, fields, attachments, onStep, onScreenshot }` and returns
 * `{ status, defectId, checkStatusUrl, photoAttached, error, screenshot }`.
 */
export default function createJobQueue({
  driver,
  releaseUploads,
  maxWaiting = 10,
  dailyLimit = 3,
  jobTtlMs = DEFAULT_JOB_TTL_MS,
  queueWaitMs = DEFAULT_QUEUE_WAIT_MS,
  cleanupIntervalMs = DEFAULT_CLEANUP_INTERVAL_MS,
  now = () => Date.now(),
  autoStart = true,
} = {}) {
  const jobs = new Map();
  const waiting = [];
  const dailyCounts = new Map(); // userId -> { dayKey, count }
  let running = null;
  let stopped = false;

  const isActive = job => !TERMINAL_STATUSES.has(job.status);

  const activeJobForUser = userId =>
    [...jobs.values()].find(job => job.userId === userId && isActive(job));

  const counterForUser = userId => {
    const dayKey = nyDayKey(now());
    const entry = dailyCounts.get(userId);
    return entry && entry.dayKey === dayKey ? entry : { dayKey, count: 0 };
  };

  const update = (job, patch) => {
    Object.assign(job, patch, { updatedAt: now() });
  };

  const publicJob = job => ({
    id: job.id,
    status: job.status,
    step: job.step,
    queuePosition:
      job.status === 'queued'
        ? waiting.indexOf(job) + 1 || undefined
        : undefined,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    screenshotAt: job.screenshotAt,
    defectId: job.defectId,
    checkStatusUrl: job.checkStatusUrl,
    photoAttached: job.photoAttached,
    dateDetected: job.fields?.dateDetected,
    houseNumber: job.fields?.houseNumber,
    street: job.fields?.street,
    borough: job.fields?.borough,
    specificLocation: job.fields?.specificLocation,
    error: job.error,
  });

  const setStep = (job, step, patch = {}) => {
    console.info({ feature: 'potholes', jobId: job.id, step });
    if (TERMINAL_STATUSES.has(job.status)) {
      return;
    }
    update(job, { status: 'running', step, ...patch });
  };

  const setScreenshot = (job, buffer) => {
    // The status endpoint serves this; keep one recent image per job and cap
    // what a single page can cost in memory.
    if (buffer && buffer.length <= 2 * 1024 * 1024) {
      Object.assign(job, { screenshot: buffer, screenshotAt: now() });
    }
  };

  const releaseJobUploads = async job => {
    if (job.uploadsReleased) {
      return;
    }
    // eslint-disable-next-line no-param-reassign -- the job is the queue's record
    job.uploadsReleased = true;
    try {
      await releaseUploads?.({
        ip: job.ip,
        attachmentIdsJson: JSON.stringify(job.attachments.map(({ id }) => id)),
      });
    } catch (error) {
      console.error({ feature: 'potholes', error });
    }
  };

  const finish = (job, result) => {
    if (job.finalized) {
      return;
    }
    console.info({
      feature: 'potholes',
      jobId: job.id,
      status: result?.status,
      error: result?.error,
      photoAttached: result?.photoAttached,
    });
    // eslint-disable-next-line no-param-reassign -- the job is the queue's record
    job.finalized = true;
    const status = result?.status || 'error';
    update(job, {
      status,
      step: status,
      finishedAt: now(),
      defectId: result?.defectId,
      checkStatusUrl: result?.checkStatusUrl,
      photoAttached: result?.photoAttached,
      error: result?.error,
    });
    setScreenshot(job, result?.screenshot);
    if (status === 'done' || status === 'expired') {
      releaseJobUploads(job);
    }
    if (running === job) {
      running = null;
    }
    if (autoStart) {
      // eslint-disable-next-line no-use-before-define -- mutually recursive with runJob
      schedule();
    }
  };

  const runJob = async job => {
    try {
      const result = await driver({
        jobId: job.id,
        fields: job.fields,
        attachments: job.attachments,
        onStep: (step, patch) => setStep(job, step, patch),
        onScreenshot: buffer => setScreenshot(job, buffer),
      });
      finish(
        job,
        result || {
          status: 'error',
          error: 'The pothole job returned no result.',
        },
      );
    } catch (error) {
      console.error({ feature: 'potholes', error });
      finish(job, {
        status: TERMINAL_STATUSES.has(error?.status) ? error.status : 'error',
        error: error?.message || 'The pothole report failed.',
        screenshot: error?.screenshot,
      });
    }
  };

  function schedule() {
    if (stopped || running || waiting.length === 0) {
      return;
    }
    const job = waiting.shift();
    running = job;
    // Reserve the runner and dequeue before any await, so a second call (or a
    // simultaneous submission) cannot start a second Chromium.
    update(job, {
      status: 'running',
      step: 'launching_browser',
      startedAt: now(),
    });
    Promise.resolve().then(() => runJob(job));
  }

  const createJob = ({
    userId,
    email,
    ip,
    fields,
    attachments,
    unlimited = false,
  }) => {
    if (stopped) {
      throw httpError(503, 'The pothole queue is shutting down.');
    }

    if (!unlimited) {
      const existing = activeJobForUser(userId);
      if (existing) {
        return {
          existingJobId: existing.id,
          existing: publicJob(existing),
        };
      }

      const counter = counterForUser(userId);
      if (counter.count >= dailyLimit) {
        throw httpError(
          429,
          `You can submit ${dailyLimit} pothole reports per day.`,
        );
      }

      if (waiting.length >= maxWaiting) {
        throw httpError(
          429,
          'The pothole queue is full right now. Please try again in a few minutes.',
        );
      }
    }

    const job = {
      id: crypto.randomUUID(),
      userId,
      email,
      ip,
      fields,
      attachments,
      unlimited,
      status: 'queued',
      step: 'queued',
      createdAt: now(),
      updatedAt: now(),
      screenshot: null,
    };

    if (!unlimited) {
      const counter = counterForUser(userId);
      dailyCounts.set(userId, {
        dayKey: counter.dayKey,
        count: counter.count + 1,
      });
    }

    jobs.set(job.id, job);
    waiting.push(job);
    if (autoStart) {
      schedule();
    }
    return { jobId: job.id, job: publicJob(job) };
  };

  const activeJobsForUser = userId =>
    [...jobs.values()]
      .filter(job => job.userId === userId && isActive(job))
      .map(publicJob);

  const getJob = id => jobs.get(id) || null;

  const getScreenshot = id => jobs.get(id)?.screenshot || null;

  const cleanup = () => {
    const at = now();
    const today = nyDayKey(at);

    for (const job of [...jobs.values()]) {
      if (
        TERMINAL_STATUSES.has(job.status) &&
        job.finishedAt &&
        at - job.finishedAt > jobTtlMs
      ) {
        jobs.delete(job.id);
        // Do not release its uploads here: a ready_to_submit/error job keeps
        // them for a retry until the attachment store's own hour expires.
      } else if (job.status === 'queued' && at - job.createdAt > queueWaitMs) {
        const index = waiting.indexOf(job);
        if (index !== -1) {
          waiting.splice(index, 1);
        }
        update(job, {
          status: 'expired',
          step: 'expired',
          finishedAt: at,
          error: 'This report waited too long in the queue. Please try again.',
        });
        releaseJobUploads(job);
      }
    }

    for (const [userId, entry] of dailyCounts) {
      if (entry.dayKey !== today) {
        dailyCounts.delete(userId);
      }
    }
  };

  const timer = setInterval(cleanup, cleanupIntervalMs);
  timer.unref?.();

  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };

  return {
    createJob,
    activeJobsForUser,
    getJob,
    getScreenshot,
    publicJob,
    cleanup,
    stop,
    // Test-only access to the internal state.
    _state: () => ({ jobs, waiting, running, dailyCounts }),
  };
}
