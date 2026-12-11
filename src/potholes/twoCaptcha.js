import axios from 'axios';

const CREATE_TASK_URL = 'https://api.2captcha.com/createTask';
const GET_TASK_RESULT_URL = 'https://api.2captcha.com/getTaskResult';
const DEFAULT_POLL_INTERVAL_MS = 5 * 1000;
const DEFAULT_TIMEOUT_MS = 120 * 1000;
const DEFAULT_MIN_SCORE = 0.7;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function solveTask({ apiKey, task, pollIntervalMs, timeoutMs }) {
  if (!apiKey) {
    throw new Error('The 2Captcha API key is not configured.');
  }

  const { data: created } = await axios.post(
    CREATE_TASK_URL,
    { clientKey: apiKey, task },
    { timeout: 15 * 1000 },
  );
  if (created.errorId) {
    throw new Error(
      created.errorDescription ||
        created.errorCode ||
        '2Captcha could not create the task.',
    );
  }
  if (!created.taskId) {
    throw new Error('2Captcha did not return a task ID.');
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop -- polling is the API
    await sleep(pollIntervalMs);
    // eslint-disable-next-line no-await-in-loop -- polling is the API
    const { data: result } = await axios.post(
      GET_TASK_RESULT_URL,
      { clientKey: apiKey, taskId: created.taskId },
      { timeout: 15 * 1000 },
    );
    if (result.errorId) {
      throw new Error(
        result.errorDescription ||
          result.errorCode ||
          '2Captcha could not solve the captcha.',
      );
    }
    if (result.status === 'ready') {
      const token =
        result.solution?.gRecaptchaResponse || result.solution?.token;
      if (!token) {
        throw new Error('2Captcha returned no captcha token.');
      }
      return token;
    }
  }
  throw new Error('2Captcha timed out waiting for the captcha.');
}

/**
 * Solve DOT's invisible reCAPTCHA v3 with 2Captcha and return a token for the
 * form's hidden captcha fields.
 *
 * The DOT page calls `grecaptcha.execute(sitekey)` without an action, so
 * 2Captcha's optional `pageAction` is left out.
 */
export async function solveRecaptchaV3({
  apiKey,
  sitekey,
  pageUrl,
  minScore = DEFAULT_MIN_SCORE,
  pageAction,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const task = {
    type: 'RecaptchaV3TaskProxyless',
    websiteURL: pageUrl,
    websiteKey: sitekey,
    minScore,
  };
  if (pageAction) {
    task.pageAction = pageAction;
  }
  return solveTask({ apiKey, task, pollIntervalMs, timeoutMs });
}

/** Solve the attachment-upload page's visible reCAPTCHA v2 checkbox. */
export async function solveRecaptchaV2({
  apiKey,
  sitekey,
  pageUrl,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  return solveTask({
    apiKey,
    task: {
      type: 'RecaptchaV2TaskProxyless',
      websiteURL: pageUrl,
      websiteKey: sitekey,
    },
    pollIntervalMs,
    timeoutMs,
  });
}

/** `null` when no key is configured, so the driver knows there is no fallback. */
export default function createTwoCaptchaSolver(
  apiKey,
  { minScore, version = 'v3' } = {},
) {
  if (!apiKey) {
    return null;
  }
  if (version === 'v2') {
    return ({ sitekey, pageUrl }) =>
      solveRecaptchaV2({ apiKey, sitekey, pageUrl });
  }
  return ({ sitekey, pageUrl, pageAction }) =>
    solveRecaptchaV3({ apiKey, sitekey, pageUrl, pageAction, minScore });
}
