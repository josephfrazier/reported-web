import fs from 'fs';
import path from 'path';
import { rateLimit } from 'express-rate-limit';
import { detectFromBuffer } from 'mime-bytes/file-type-detector';
import { isImage } from '../isImage.js';
import { attachmentFilePath } from '../attachmentStore.js';
import { BOROUGH_NAMES, MAX_PHOTOS, MAX_PHOTO_BYTES } from './constants.js';

const MAX_JOB_BODY_BYTES = 200 * 1000; // the fields + photo descriptors only
const ATTACHMENT_ID_RE = /^[0-9a-f]{64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BOROUGHS = new Set(Object.keys(BOROUGH_NAMES).map(Number));

const NY_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const httpError = (status, message) => {
  const error = new Error(message);
  Object.defineProperty(error, 'message', { enumerable: true, value: message });
  error.status = status;
  return error;
};

const requireString = (value, name, maxLength) => {
  if (typeof value !== 'string' || !value.trim()) {
    throw httpError(400, `${name} is required.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw httpError(400, `${name} is too long.`);
  }
  return trimmed;
};

const optionalString = (value, maxLength) => {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, maxLength);
};

const notFound = res => res.status(404).json({ error: 'Not found' });

const validateFields = body => {
  const firstName = requireString(body.FirstName, 'First name', 100);
  const lastName = requireString(body.LastName, 'Last name', 100);
  const email = requireString(body.email, 'Email', 254);
  if (!EMAIL_RE.test(email)) {
    throw httpError(400, 'That email address is not valid.');
  }

  const dateDetected = requireString(body.dateDetected, 'Date detected', 10);
  if (
    !DATE_RE.test(dateDetected) ||
    Number.isNaN(new Date(`${dateDetected}T12:00:00Z`).valueOf())
  ) {
    throw httpError(400, 'The date detected is not valid.');
  }
  const today = NY_DAY.format(new Date());
  if (dateDetected > today) {
    throw httpError(400, 'The date detected cannot be in the future.');
  }

  const houseNumber = requireString(body.houseNumber, 'House number', 20);
  const street = requireString(body.street, 'Street', 120);
  const borough = Number(body.borough);
  if (!BOROUGHS.has(borough)) {
    throw httpError(400, 'Choose a borough.');
  }

  const phone = optionalString(body.phone, 30);
  if (phone && phone.replace(/\D/g, '').length !== 10) {
    throw httpError(
      400,
      'The phone number must contain 10 digits, or be left blank.',
    );
  }

  return {
    firstName,
    lastName,
    email,
    phone,
    dateDetected,
    houseNumber,
    street,
    borough,
    specificLocation: optionalString(body.specificLocation, 50),
  };
};

const readPrefix = async filePath => {
  const handle = await fs.promises.open(filePath, 'r');
  const prefix = Buffer.alloc(4096);
  let bytesRead = 0;
  try {
    ({ bytesRead } = await handle.read(prefix, 0, prefix.length, 0));
  } finally {
    await handle.close();
  }
  return prefix.subarray(0, bytesRead);
};

const validateAttachments = async attachments => {
  if (!Array.isArray(attachments) || attachments.length < 1) {
    throw httpError(400, 'Add at least one photo.');
  }
  if (attachments.length > MAX_PHOTOS) {
    throw httpError(400, `Add at most ${MAX_PHOTOS} photos.`);
  }

  const seen = new Set();
  const validated = [];
  for (const attachment of attachments) {
    const id = attachment?.id;
    if (typeof id !== 'string' || !ATTACHMENT_ID_RE.test(id) || seen.has(id)) {
      throw httpError(400, 'One of the photos is not valid.');
    }
    seen.add(id);

    const filePath = attachmentFilePath(id);
    let stat;
    try {
      // eslint-disable-next-line no-await-in-loop
      stat = await fs.promises.stat(filePath);
    } catch {
      throw httpError(
        410,
        'One of your photos expired. Please re-add it and try again.',
      );
    }
    if (!stat.isFile() || stat.size === 0) {
      throw httpError(
        410,
        'One of your photos expired. Please re-add it and try again.',
      );
    }
    if (stat.size > MAX_PHOTO_BYTES) {
      throw httpError(400, 'Each photo must be under 20 MB.');
    }

    // The upload is content-addressed and the browser-declared type can lie;
    // check the bytes themselves and take the extension from them.
    // eslint-disable-next-line no-await-in-loop
    const detected = await detectFromBuffer(await readPrefix(filePath));
    if (!detected || !isImage({ ext: detected.name })) {
      throw httpError(400, 'Only image files can be attached.');
    }

    const name = path.basename(
      typeof attachment.name === 'string' && attachment.name.trim()
        ? attachment.name.trim()
        : `photo.${detected.name}`,
    );
    validated.push({
      id,
      name: name.slice(0, 200),
      type: detected.mimeType,
      ext: detected.name,
    });
  }
  return validated;
};

/**
 * Install the /api/potholes routes on an Express app.
 *
 * Everything is injected so the handlers can be tested against a bare app:
 * `authenticateRequest` is the session adapter, `queue` is the job queue,
 * `handlePromiseRejection` is the server's error responder, and
 * `autocomplete` answers the address search box.
 */
export default function installPotholesApi(
  app,
  {
    queue,
    enabled,
    authenticateRequest,
    handlePromiseRejection,
    unlimitedEmails = [],
    autocomplete = async () => [],
  },
) {
  const jobLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30, // a flood stop; the queue's per-user limits are the real bound
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });

  // The search box debounces its own requests; this is only a flood stop.
  const searchLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });

  const unlimited = user =>
    unlimitedEmails.includes(String(user.get('email') || '').toLowerCase());

  app.get('/api/potholes/session', async (req, res) => {
    if (!enabled) {
      notFound(res);
      return;
    }
    try {
      const { user } = await authenticateRequest(req, res)();
      res.json({
        id: user.id,
        email: user.get('email'),
        FirstName: user.get('FirstName'),
        LastName: user.get('LastName'),
        Phone: user.get('Phone'),
      });
    } catch (error) {
      handlePromiseRejection(res)(error);
    }
  });

  // Suggestions for the pothole page's address search box. Require a session
  // so anonymous clients cannot use this server as a proxy for the city's
  // geocoder.
  app.get('/api/potholes/geosearch', searchLimiter, async (req, res) => {
    if (!enabled) {
      notFound(res);
      return;
    }
    try {
      await authenticateRequest(req, res)();
      const text = String(req.query.text || '').trim();
      if (text.length < 3) {
        res.json({ results: [] });
        return;
      }
      const results = await autocomplete({
        text: text.slice(0, 100),
        lat: Number(req.query.lat),
        long: Number(req.query.lng),
      });
      res.json({ results });
    } catch (error) {
      handlePromiseRejection(res)(error);
    }
  });

  app.get('/api/potholes/jobs/active', async (req, res) => {
    if (!enabled) {
      notFound(res);
      return;
    }
    try {
      const { user } = await authenticateRequest(req, res)();
      res.json({ jobs: queue.activeJobsForUser(user.id) });
    } catch (error) {
      handlePromiseRejection(res)(error);
    }
  });

  app.post('/api/potholes/jobs', jobLimiter, async (req, res) => {
    if (!enabled) {
      notFound(res);
      return;
    }
    try {
      if (Number(req.headers['content-length']) > MAX_JOB_BODY_BYTES) {
        throw httpError(413, 'The report is too large.');
      }

      const { user } = await authenticateRequest(req, res)();
      const fields = validateFields(req.body || {});
      const attachments = await validateAttachments(
        (req.body || {}).attachments,
      );
      const result = queue.createJob({
        userId: user.id,
        email: user.get('email') || fields.email,
        ip: req.ip,
        fields,
        attachments,
        unlimited: unlimited(user),
      });

      if (result.existingJobId) {
        res.status(409).json({
          jobId: result.existingJobId,
          job: result.existing,
          existing: true,
        });
        return;
      }
      res.status(201).json({ jobId: result.jobId, job: result.job });
    } catch (error) {
      handlePromiseRejection(res)(error);
    }
  });

  app.get('/api/potholes/jobs/:id', async (req, res) => {
    if (!enabled) {
      notFound(res);
      return;
    }
    try {
      const { user } = await authenticateRequest(req, res)();
      const job = queue.getJob(req.params.id);
      // Foreign job ids are 404, not 403: the queue is not a place to learn
      // whether someone else's id exists.
      if (!job || job.userId !== user.id) {
        notFound(res);
        return;
      }
      res.json({ job: queue.publicJob(job) });
    } catch (error) {
      handlePromiseRejection(res)(error);
    }
  });

  app.get('/api/potholes/jobs/:id/screenshot', async (req, res) => {
    if (!enabled) {
      notFound(res);
      return;
    }
    try {
      const { user } = await authenticateRequest(req, res)();
      const job = queue.getJob(req.params.id);
      if (!job || job.userId !== user.id) {
        notFound(res);
        return;
      }
      const screenshot = queue.getScreenshot(req.params.id);
      if (!screenshot) {
        notFound(res);
        return;
      }
      res.set('Cache-Control', 'no-store');
      res.type('png').send(screenshot);
    } catch (error) {
      handlePromiseRejection(res)(error);
    }
  });

  return app;
}
