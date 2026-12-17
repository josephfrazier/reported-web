import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { chromium } from 'playwright';
import { attachmentFilePath } from '../attachmentStore.js';
import {
  BOROUGH_NAMES,
  CHECK_STATUS_URL,
  MAX_SPECIFIC_LOCATION_LENGTH,
} from './constants.js';
import createTwoCaptchaSolver from './twoCaptcha.js';

const START_URL =
  'https://a841-dotvweb01.nyc.gov/potholeform/ViewController/CreateComplaint.aspx';

// The site key is written into the page's api.js?render= URL and its
// grecaptcha.execute call. It is public.
const RECAPTCHA_SITEKEY = '6LfigQYkAAAAAIecWPOQ472s4-i8A5QJ0c0AZ1vu';

const PAGE_TIMEOUT_MS = 30_000;
const JOB_TIMEOUT_MS = 5 * 60 * 1000;
// Page 1 is safe to retry: no complaint exists yet. A configured solver
// runs first, because the headless shell's own token does not pass DOT.
const MAX_PAGE_1_ATTEMPTS = 3;
// DOT's own check rejects most solver tokens (roughly three in four on
// 2026-12-17), so a job needs several fresh tokens to get past page 1.
const MAX_SOLVER_ATTEMPTS = 8;

const driverError = (status, message, screenshot) => {
  const error = new Error(message);
  // handlePromiseRejection and the queue read enumerable fields.
  Object.defineProperty(error, 'message', { enumerable: true, value: message });
  error.status = status;
  if (screenshot) {
    error.screenshot = screenshot;
  }
  return error;
};

/** Turn the form's YYYY-MM-DD into the DOT form's MM/DD/YYYY. */
export function formatDateDetected(dateDetected) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateDetected || '');
  if (!match) {
    throw driverError('form_rejected', 'The date detected is not valid.');
  }
  return `${match[2]}/${match[3]}/${match[1]}`;
}

/** The pothole location's borough name, for logs and tests. */
export function boroughName(borough) {
  return BOROUGH_NAMES[borough] || null;
}

/** Read the defect ID from the confirmation page, or null. */
export async function readDefectId(page) {
  const label = page.locator('#complaintForm_lbComplaintID');
  if ((await label.count()) > 0) {
    const text = (
      await label
        .first()
        .innerText()
        .catch(() => '')
    ).trim();
    if (text) {
      return text;
    }
    const value = await label
      .first()
      .inputValue()
      .catch(() => '');
    if (value) {
      return value;
    }
  }

  const bodyText = await page
    .evaluate(() => (document.body ? document.body.innerText : ''))
    .catch(() => '');
  const match =
    /defect\s*(?:id|number|no\.?)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{3,})/i.exec(
      bodyText,
    ) ||
    /complaint\s*(?:id|number|no\.?)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{3,})/i.exec(
      bodyText,
    );
  return match ? match[1] : null;
}

/** Wait until the page has populated its hidden reCAPTCHA v3 token. */
export async function waitForCaptchaToken(page, timeout = PAGE_TIMEOUT_MS) {
  await page.waitForFunction(
    () => {
      const field = document.getElementById('hdnGoogleRecaptcha');
      return Boolean(field && field.value && field.value.length > 20);
    },
    null,
    { timeout },
  );
}

/**
 * Refresh the v3 token immediately before submitting. The token generated on
 * page load is single-use and ages out; DOT rejects it by the time the form is
 * filled. DOT may also reject the token from the headless shell, so the driver
 * uses the solver first when one is configured.
 */
export async function refreshCaptchaToken(page) {
  const length = await page.evaluate(
    sitekey =>
      new Promise((resolve, reject) => {
        if (!window.grecaptcha) {
          reject(new Error('grecaptcha is missing'));
          return;
        }
        window.grecaptcha.ready(() => {
          window.grecaptcha
            .execute(sitekey)
            .then(token => {
              const hidden = document.getElementById('hdnGoogleRecaptcha');
              if (!hidden) {
                reject(new Error('the captcha field is missing'));
                return;
              }
              hidden.value = token;
              for (const field of document.querySelectorAll(
                'textarea[name="g-recaptcha-response"], input[name="g-recaptcha-response"]',
              )) {
                field.value = token;
              }
              resolve(token.length);
            })
            .catch(reject);
        });
      }),
    RECAPTCHA_SITEKEY,
  );
  if (!length) {
    throw driverError('captcha_required', 'DOT did not issue a captcha token.');
  }
  return length;
}

/** Put a token from a solver into the page's hidden captcha fields. */
const applyCaptchaToken = async (page, token) => {
  if (!token) {
    throw driverError(
      'captcha_required',
      'The captcha solver returned no token.',
    );
  }
  await page.evaluate(value => {
    // The browser's form serialization reads the element's internal value,
    // not the JavaScript property. Set that value first, then lock the
    // property so the page's own reCAPTCHA callback cannot change it.
    const setValue = field => {
      const proto =
        field instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
    };
    const lockValue = field => {
      Object.defineProperty(field, 'value', {
        configurable: true,
        get: () => value,
        set: () => {},
      });
    };
    const hidden = document.getElementById('hdnGoogleRecaptcha');
    if (!hidden) {
      throw new Error('the captcha field is missing');
    }
    setValue(hidden);
    lockValue(hidden);
    for (const field of document.querySelectorAll(
      'textarea[name="g-recaptcha-response"], input[name="g-recaptcha-response"]',
    )) {
      setValue(field);
      lockValue(field);
    }
  }, token);
};

// `readFormError` scans the whole page, so its regex stays specific: a bare
// `recaptcha` there could match the page's own widget text. This runs on a
// line that scan already chose, so it can fall back to any `recaptcha`
// wording.
const isCaptchaText = text =>
  /captcha verification|recaptcha/i.test(text || '');

const readBodyText = async page =>
  page
    .evaluate(() => (document.body ? document.body.innerText : ''))
    .catch(() => '');

const readFormError = async page => {
  const text = await readBodyText(page);
  const line = text
    .split('\n')
    .map(value => value.trim())
    .find(value =>
      /invalid recaptcha|captcha verification|please (correct|enter)|is required|invalid (email|date)|format is invalid|geosupport|not recognized|similar names/i.test(
        value,
      ),
    );
  return line || null;
};

const fillContact = async (page, fields) => {
  await page.locator('#txFirstName').fill(fields.firstName);
  await page.locator('#txLastName').fill(fields.lastName);
  await page.locator('#txEmail').fill(fields.email);
  if (fields.phone) {
    await page.locator('#txPhoneNumber').fill(fields.phone);
  }
  await page
    .locator('#txDateObserved')
    .fill(formatDateDetected(fields.dateDetected));
};

const fillLocation = async (page, fields) => {
  await page.locator('#txHouseNumber').fill(fields.houseNumber);
  await page.locator('#iddOnstreet_txTextBox').fill(fields.street);
  await page.locator('#ddlOnBoro').selectOption(String(fields.borough));
  if (fields.specificLocation) {
    await page
      .locator('#txSpecificLocation')
      .fill(fields.specificLocation.slice(0, MAX_SPECIFIC_LOCATION_LENGTH));
  }
};

const prepareAttachmentFiles = async attachments => {
  const prepared = [];
  for (const attachment of attachments) {
    const source = attachmentFilePath(attachment.id);
    if (!fs.existsSync(source)) {
      throw driverError(
        'error',
        'One of your photos expired before the report could be filed. Please re-add it and try again.',
      );
    }
    const tempPath = path.join(
      os.tmpdir(),
      `pothole-${crypto.randomUUID()}.${attachment.ext || 'jpg'}`,
    );
    // eslint-disable-next-line no-await-in-loop -- copies are small and ordered
    await fs.promises.copyFile(source, tempPath);
    prepared.push({ ...attachment, tempPath });
  }
  return prepared;
};

const removeAttachmentFiles = async attachments => {
  await Promise.all(
    attachments.map(({ tempPath }) =>
      fs.promises.unlink(tempPath).catch(() => {}),
    ),
  );
};

const getRecaptchaV2Sitekey = async page => {
  await page
    .locator('.g-recaptcha, iframe[src*="recaptcha"]')
    .first()
    .waitFor({ state: 'attached', timeout: 10_000 })
    .catch(() => null);
  return page.evaluate(() => {
    const widget = document.querySelector('.g-recaptcha, [data-sitekey]');
    const sitekey = widget?.getAttribute('data-sitekey');
    if (sitekey) {
      return sitekey;
    }
    const iframe = document.querySelector('iframe[src*="recaptcha"]');
    const match = iframe?.src?.match(/[?&]k=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  });
};

const applyRecaptchaV2Token = async (page, token) => {
  if (!token) {
    throw driverError(
      'captcha_required',
      'The captcha solver returned no token.',
    );
  }
  await page.evaluate(value => {
    const fields = document.querySelectorAll(
      'textarea[name="g-recaptcha-response"], input[name="g-recaptcha-response"]',
    );
    if (!fields.length) {
      throw new Error('the attachment captcha field is missing');
    }
    for (const field of fields) {
      field.value = value;
    }
  }, token);
};

const uploadAttachments = async (
  page,
  attachments,
  screenshot,
  jobId,
  solveAttachmentCaptcha,
) => {
  if (attachments.length === 0) {
    return false;
  }
  const continueButton = page.locator('#complaintForm_Button2');
  if ((await continueButton.count()) === 0) {
    return false;
  }

  await Promise.all([
    page
      .waitForNavigation({
        waitUntil: 'domcontentloaded',
        timeout: PAGE_TIMEOUT_MS,
      })
      .catch(() => null),
    continueButton.click(),
  ]);
  await page.waitForTimeout(1000);

  // The attachment-upload page has three single-file inputs, one per photo,
  // and its own Submit button: selecting the files does not upload them. It
  // also allows only one upload per request.
  const paths = attachments.map(({ tempPath }) => tempPath).slice(0, 3);
  const fileInputs = ['#media1', '#media2', '#media3'].map(selector =>
    page.locator(selector),
  );
  let selectedFiles = 0;
  for (let index = 0; index < paths.length; index += 1) {
    // eslint-disable-next-line no-await-in-loop
    if ((await fileInputs[index].count()) > 0) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await fileInputs[index].setInputFiles(paths[index]);
        selectedFiles += 1;
      } catch (error) {
        console.error({ feature: 'potholes', jobId, error });
      }
    }
  }
  if (selectedFiles === 0) {
    await screenshot();
    return false;
  }
  await page.waitForTimeout(1000);

  const recaptchaSitekey = await getRecaptchaV2Sitekey(page);
  if (recaptchaSitekey) {
    if (!solveAttachmentCaptcha) {
      console.info({
        feature: 'potholes',
        jobId,
        recaptchaSitekey,
        attachmentError: 'No 2Captcha v2 solver configured.',
      });
      await screenshot();
      return false;
    }
    try {
      const token = await solveAttachmentCaptcha({
        sitekey: recaptchaSitekey,
        pageUrl: page.url(),
      });
      await applyRecaptchaV2Token(page, token);
    } catch (error) {
      console.error({ feature: 'potholes', jobId, error });
      await screenshot();
      return false;
    }
  }

  const submitButton = page.locator(
    'form[name="mediaUploadDTO"] input[type="submit"][name="Submit"]',
  );
  if ((await submitButton.count()) === 0) {
    await screenshot();
    return false;
  }

  const uploadNavigation = page
    .waitForNavigation({
      waitUntil: 'domcontentloaded',
      timeout: PAGE_TIMEOUT_MS,
    })
    .catch(() => null);
  try {
    if (recaptchaSitekey) {
      // The page's own checkbox validation rejects a click even when the
      // response field holds a valid solver token; submit the form directly
      // so DOT's server checks the token and the files.
      await page.evaluate(() => {
        const form = document.forms.mediaUploadDTO;
        if (!form) {
          throw new Error('the attachment form is missing');
        }
        form.submit();
      });
    } else {
      await submitButton.click();
    }
  } catch (error) {
    console.error({ feature: 'potholes', jobId, error });
  }
  await uploadNavigation;
  await page.waitForTimeout(1000);

  // Log the post-upload page so the logs show whether DOT accepted the
  // files even after the job's screenshot has expired.
  const attachmentUrl = page.url();
  const attachmentText = await readBodyText(page);
  console.info({
    feature: 'potholes',
    jobId,
    attachmentUrl,
    attachmentText: attachmentText.slice(0, 2000),
  });

  await screenshot();
  const failed = /check the box|invalid captcha|captcha verification/i.test(
    attachmentText,
  );
  return !failed;
};

const launchOptions = {
  headless: true,
  // The headless shell's own reCAPTCHA v3 token is rejected by DOT, so page 1
  // uses the 2Captcha solver first when a key is set. The shell keeps the
  // Heroku slug smaller than the full Chrome for Testing build. The Chromium
  // sandbox stays on; the build smoke fails if the dyno cannot provide the
  // user namespaces it needs.
  args: [
    '--disable-blink-features=AutomationControlled',
    '--disable-gpu',
    '--disable-dev-shm-usage',
  ],
};

/**
 * Drive the DOT pothole wizard.
 *
 * Returns `{ status, defectId?, checkStatusUrl?, photoAttached?, error? }`.
 * With `finalSubmit` false it stops after filling the location page; that is
 * the only mode the v1 review apps run in.
 */
export default async function submitPothole({
  jobId,
  fields,
  attachments = [],
  onStep = () => {},
  onScreenshot = () => {},
  finalSubmit = false,
  solveCaptcha = null,
  solveAttachmentCaptcha = null,
  launch = options => chromium.launch(options),
}) {
  const solver =
    solveCaptcha ??
    createTwoCaptchaSolver(process.env.TWO_CAPTCHA_API_KEY, {
      minScore: Number(process.env.TWO_CAPTCHA_MIN_SCORE) || undefined,
    });
  const attachmentSolver =
    solveAttachmentCaptcha ??
    createTwoCaptchaSolver(process.env.TWO_CAPTCHA_API_KEY, {
      version: 'v2',
    });
  console.info({
    feature: 'potholes',
    jobId,
    solverConfigured: Boolean(solver),
    recaptchaSitekey: RECAPTCHA_SITEKEY,
    pageUrl: START_URL,
  });
  let browser = null;
  let context = null;
  let page = null;
  let timedOut = false;
  let finalSubmitClicked = false;
  let preparedAttachments = [];

  const screenshot = async () => {
    if (!page) {
      return null;
    }
    const buffer = await page.screenshot({ fullPage: true }).catch(() => null);
    if (buffer) {
      onScreenshot(buffer);
    }
    return buffer;
  };

  const timer = setTimeout(() => {
    timedOut = true;
    browser?.close().catch(() => {});
  }, JOB_TIMEOUT_MS);
  timer.unref?.();

  try {
    preparedAttachments = await prepareAttachmentFiles(attachments);

    onStep('launching_browser');
    browser = await launch(launchOptions);
    const version = browser.version();
    context = await browser.newContext({
      // Match the bundled browser's real major version rather than claiming
      // an old Chrome that the engine is not.
      userAgent:
        `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ` +
        `AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`,
      locale: 'en-US',
      timezoneId: 'America/New_York',
      // The DOT form is a fixed-width table layout: page 2 measures 798x818.
      // An 800x820 viewport makes the page fill the screenshot instead of
      // leaving white space at 1280x1024.
      viewport: { width: 800, height: 820 },
    });
    await context.addInitScript(`
      Object.defineProperty(navigator, 'webdriver', {get: () => undefined});
      Object.defineProperty(navigator, 'languages', {get: () => ['en-US', 'en']});
      Object.defineProperty(navigator, 'plugins', {get: () => [1, 2, 3, 4, 5]});
      window.chrome = window.chrome || { runtime: {} };
    `);
    page = await context.newPage();
    page.setDefaultTimeout(PAGE_TIMEOUT_MS);

    let solverToken = null;
    // DOT's invalid-captcha response can reload page 1, so the field after the
    // click belongs to the new page. Log the POST body to see what DOT
    // received.
    if (typeof page.on === 'function') {
      page.on('request', request => {
        if (
          request.method() !== 'POST' ||
          !request.url().includes('CreateComplaint')
        ) {
          return;
        }
        const raw = request.postData() || '';
        const params = new URLSearchParams(raw);
        const hidden = params.get('hdnGoogleRecaptcha') || '';
        const response = params.get('g-recaptcha-response') || '';
        console.info({
          feature: 'potholes',
          jobId,
          postedCaptcha: {
            hiddenLength: hidden.length,
            responseLength: response.length,
            hiddenMatchesSolver: solverToken ? hidden === solverToken : null,
            responseMatchesSolver: solverToken
              ? response === solverToken
              : null,
            rawHasSolverToken: solverToken ? raw.includes(solverToken) : null,
          },
        });
      });
    }

    let reachedLocation = false;
    let lastError = null;
    let lastStatus = null;

    const maxPage1Attempts = solver ? MAX_SOLVER_ATTEMPTS : MAX_PAGE_1_ATTEMPTS;
    for (let attempt = 1; attempt <= maxPage1Attempts; attempt += 1) {
      const useSolver = Boolean(solver);
      solverToken = null;
      onStep('loading_form');
      // eslint-disable-next-line no-await-in-loop
      await page.goto(START_URL, {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });
      // eslint-disable-next-line no-await-in-loop
      await page.waitForSelector('#txFirstName');

      onStep('filling_form');
      // eslint-disable-next-line no-await-in-loop
      await fillContact(page, fields);
      // eslint-disable-next-line no-await-in-loop
      await screenshot();
      if (useSolver) {
        onStep('solving_captcha');
        try {
          // eslint-disable-next-line no-await-in-loop
          const token = await solver({
            sitekey: RECAPTCHA_SITEKEY,
            pageUrl: START_URL,
          });
          solverToken = token;
          console.info({
            feature: 'potholes',
            jobId,
            solverTokenLength: token?.length,
          });
          // eslint-disable-next-line no-await-in-loop
          await applyCaptchaToken(page, token);
        } catch (error) {
          console.error({ feature: 'potholes', jobId, error });
          lastError = error.message || '2Captcha could not solve the captcha.';
          lastStatus = 'error';
          break;
        }
      } else {
        try {
          // eslint-disable-next-line no-await-in-loop
          await waitForCaptchaToken(page);
          // eslint-disable-next-line no-await-in-loop
          await refreshCaptchaToken(page);
        } catch (error) {
          lastError = error.message || 'DOT did not issue a captcha token.';
          lastStatus = 'captcha_required';
          break;
        }
      }

      onStep('advancing_to_location');
      if (solverToken) {
        // eslint-disable-next-line no-await-in-loop
        const captchaBeforeClick = await page
          .evaluate(value => {
            const field = document.getElementById('hdnGoogleRecaptcha');
            return {
              hiddenLength: field?.value.length || 0,
              matchesSolverToken: field?.value === value,
            };
          }, solverToken)
          .catch(() => null);
        console.info({ feature: 'potholes', jobId, captchaBeforeClick });
      }
      const navigation = page
        .waitForNavigation({
          waitUntil: 'domcontentloaded',
          timeout: PAGE_TIMEOUT_MS,
        })
        .catch(() => null);
      try {
        // A rejected captcha leaves this page in place. Bound the click's
        // built-in navigation wait so DOT's message can be read and retried.
        // eslint-disable-next-line no-await-in-loop
        await page.locator('#bSubmit').click({ timeout: 5000 });
      } catch (error) {
        console.error({ feature: 'potholes', jobId, error });
      }
      // Wait for either the location page or DOT's captcha message; the
      // rejection can render without a navigation, and reading too early
      // used to skip the retry.
      // eslint-disable-next-line no-await-in-loop
      await Promise.race([
        navigation,
        page
          .waitForFunction(
            () =>
              /Invalid reCAPTCHA|captcha verification/i.test(
                document.body.innerText,
              ),
            null,
            { timeout: PAGE_TIMEOUT_MS },
          )
          .catch(() => null),
      ]);
      // eslint-disable-next-line no-await-in-loop
      await page.waitForTimeout(1000);

      if (solverToken) {
        // eslint-disable-next-line no-await-in-loop
        const captchaAfterClick = await page
          .evaluate(value => {
            const field = document.getElementById('hdnGoogleRecaptcha');
            return {
              hiddenLength: field?.value.length || 0,
              matchesSolverToken: field?.value === value,
              onLocationPage: Boolean(document.getElementById('txHouseNumber')),
            };
          }, solverToken)
          .catch(() => null);
        console.info({ feature: 'potholes', jobId, captchaAfterClick });
      }

      // eslint-disable-next-line no-await-in-loop
      if ((await page.locator('#txHouseNumber').count()) > 0) {
        reachedLocation = true;
        break;
      }

      // eslint-disable-next-line no-await-in-loop
      lastError = await readFormError(page);
      // A page-1 retry is safe (no complaint exists yet), so retry when no
      // error was read as well: the page may not have settled yet, and a
      // fresh token may be what the captcha wants.
      if (lastError && !isCaptchaText(lastError)) {
        break;
      }
      // Page 1 has not created a complaint; a fresh page and token are safe
      // to try again.
      // eslint-disable-next-line no-await-in-loop
      await screenshot();
    }

    if (!reachedLocation) {
      if (!lastError) {
        // The last attempt's read can still race the rejection page; the
        // page has settled by now, so try once more before giving up.
        lastError = await readFormError(page);
      }
      const message =
        lastError ||
        `DOT rejected the report form (${boroughName(fields.borough) || 'unknown borough'}).`;
      const status =
        lastStatus ||
        (isCaptchaText(message) ? 'captcha_required' : 'form_rejected');
      return {
        status,
        error: message,
        screenshot: await screenshot(),
      };
    }

    onStep('filling_location');
    await fillLocation(page, fields);
    await screenshot();

    if (!finalSubmit) {
      return {
        status: 'ready_to_submit',
        screenshot: await screenshot(),
      };
    }

    onStep('submitting');
    finalSubmitClicked = true;
    const navigation = page
      .waitForNavigation({
        waitUntil: 'domcontentloaded',
        timeout: PAGE_TIMEOUT_MS,
      })
      .catch(() => null);
    try {
      await page.locator('#btSubmit').click();
    } catch (error) {
      // The click may still have been accepted. Look for the confirmation
      // before treating it as a failure.
      console.error({ feature: 'potholes', jobId, error });
    }
    await navigation;
    await page.waitForTimeout(1000);

    onStep('capturing_defect_id');
    const defectId = await readDefectId(page);
    let resultScreenshot = await screenshot();

    if (!defectId) {
      const error = await readFormError(page);
      const status = isCaptchaText(error)
        ? 'captcha_required'
        : error
          ? 'form_rejected'
          : 'submitted_unknown';
      return {
        status,
        error:
          error ||
          'The final submit may have been accepted, but no defect ID was captured. Check with DOT before resubmitting.',
        screenshot: resultScreenshot,
      };
    }

    let photoAttached = false;
    if (preparedAttachments.length > 0) {
      onStep('uploading_photos', {
        defectId,
        checkStatusUrl: CHECK_STATUS_URL,
      });
      photoAttached = await uploadAttachments(
        page,
        preparedAttachments,
        screenshot,
        jobId,
        attachmentSolver,
      ).catch(error => {
        console.error({ feature: 'potholes', jobId, error });
        return false;
      });
      // The attachment step may have navigated to the attachment-upload page;
      // the confirmation screenshot captured above is now stale.
      resultScreenshot = (await screenshot()) || resultScreenshot;
    }

    return {
      status: 'done',
      defectId,
      checkStatusUrl: CHECK_STATUS_URL,
      photoAttached,
      screenshot: resultScreenshot,
    };
  } catch (error) {
    console.error({ feature: 'potholes', jobId, error });
    const errorScreenshot = await screenshot();
    if (timedOut && finalSubmitClicked) {
      throw driverError(
        'submitted_unknown',
        'The report timed out after the final submit. Check with DOT before resubmitting.',
        errorScreenshot,
      );
    }
    if (timedOut) {
      throw driverError(
        'error',
        'The report timed out before it was filed.',
        errorScreenshot,
      );
    }
    if (error?.status) {
      error.screenshot = error.screenshot || errorScreenshot;
      throw error;
    }
    throw driverError(
      'error',
      error?.message || 'The pothole report failed.',
      errorScreenshot,
    );
  } finally {
    clearTimeout(timer);
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await removeAttachmentFiles(preparedAttachments);
  }
}
