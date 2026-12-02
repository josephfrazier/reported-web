/**
 * @jest-environment node
 */
import submitPothole, {
  boroughName,
  formatDateDetected,
  readDefectId,
  refreshCaptchaToken,
  waitForCaptchaToken,
} from './submitPothole.js';

// Tests must not create a real solver from a developer's local .env.
process.env.TWO_CAPTCHA_API_KEY = '';

const fields = {
  firstName: 'Recon',
  lastName: 'Test',
  email: 'recon@reported.nyc',
  phone: '555-0100',
  dateDetected: '2020-01-01',
  houseNumber: '55',
  street: 'Water Street',
  borough: 1,
  specificLocation: 'Opposite 55 Water Street',
};

const makePage = ({
  tokenWaitError = null,
  bodyText = '',
  defectId = 'ABC123',
  reachesLocation = true,
  nextClickError = false,
  finalClickError = false,
} = {}) => {
  const state = {
    filled: {},
    selected: {},
    clicked: [],
    gotos: 0,
    reachedLocation: false,
  };

  const locator = selector => {
    const self = {
      fill: async value => {
        state.filled[selector] = value;
      },
      click: async () => {
        state.clicked.push(selector);
        if (selector === '#bSubmit') {
          if (nextClickError) {
            throw new Error('locator.click: Timeout 30000ms exceeded');
          }
          state.reachedLocation = state.reachedLocation || reachesLocation;
        }
        if (selector === '#btSubmit' && finalClickError) {
          throw new Error('locator.click: Timeout 30000ms exceeded');
        }
      },
      count: async () => {
        if (selector === '#txHouseNumber') {
          return state.reachedLocation ? 1 : 0;
        }
        if (selector === '#complaintForm_lbComplaintID') {
          return defectId ? 1 : 0;
        }
        return 1;
      },
      selectOption: async value => {
        state.selected[selector] = value;
      },
      first: () => self,
      innerText: async () =>
        selector === '#complaintForm_lbComplaintID' ? defectId || '' : '',
      inputValue: async () => '',
      setInputFiles: async () => {},
    };
    return self;
  };

  return {
    state,
    setDefaultTimeout: () => {},
    goto: async () => {
      state.gotos += 1;
    },
    waitForSelector: async () => {},
    waitForFunction: async () => {
      if (tokenWaitError) {
        throw new Error(tokenWaitError);
      }
    },
    waitForNavigation: async () => null,
    waitForTimeout: async () => {},
    // The refresh call passes the site key; the body-text calls pass none.
    evaluate: async (fn, arg) => (arg ? 100 : bodyText),
    screenshot: async () => Buffer.from('png'),
    locator,
  };
};

const launchFor = page =>
  jest.fn(async () => ({
    version: () => '158.0.0.0',
    newContext: async () => ({
      addInitScript: async () => {},
      newPage: async () => page,
      close: async () => {},
    }),
    close: async () => {},
  }));

describe('pothole driver helpers', () => {
  test('formats the observed date for DOT', () => {
    expect(formatDateDetected('2020-01-01')).toBe('01/01/2020');
    expect(() => formatDateDetected('nope')).toThrow('not valid');
  });

  test('maps borough codes to names', () => {
    expect(boroughName(1)).toBe('Manhattan');
    expect(boroughName(3)).toBe('Brooklyn');
    expect(boroughName(9)).toBeNull();
  });

  test('waits for the hidden captcha token', async () => {
    const page = makePage();
    await expect(waitForCaptchaToken(page)).resolves.toBeUndefined();
    await expect(refreshCaptchaToken(page)).resolves.toBe(100);
  });

  test('prefers the defect label and falls back to page text', async () => {
    const labelled = makePage();
    await expect(readDefectId(labelled)).resolves.toBe('ABC123');

    const textOnly = makePage({
      defectId: null,
      bodyText: 'Defect ID: ABC-123',
    });
    await expect(readDefectId(textOnly)).resolves.toBe('ABC-123');
  });
});

describe('submitPothole', () => {
  test('fills both pages and stops before the filing button', async () => {
    const page = makePage();
    const steps = [];
    const screenshots = [];

    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
      onStep: step => steps.push(step),
      onScreenshot: buffer => screenshots.push(buffer),
    });

    expect(result.status).toBe('ready_to_submit');
    expect(page.state.clicked).toContain('#bSubmit');
    expect(page.state.clicked).not.toContain('#btSubmit');
    expect(page.state.filled['#txFirstName']).toBe('Recon');
    expect(page.state.filled['#txEmail']).toBe('recon@reported.nyc');
    expect(page.state.filled['#txDateObserved']).toBe('01/01/2020');
    expect(page.state.filled['#txHouseNumber']).toBe('55');
    expect(page.state.filled['#iddOnstreet_txTextBox']).toBe('Water Street');
    expect(page.state.selected['#ddlOnBoro']).toBe('1');
    expect(steps).toContain('filling_location');
    expect(screenshots.length).toBeGreaterThan(0);
  });

  test('clicks the filing button once when final submit is enabled', async () => {
    const page = makePage();
    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
      finalSubmit: true,
    });

    expect(result).toEqual(
      expect.objectContaining({
        status: 'done',
        defectId: 'ABC123',
        photoAttached: false,
      }),
    );
    expect(
      page.state.clicked.filter(selector => selector === '#btSubmit'),
    ).toHaveLength(1);
  });

  test('reports captcha_required when DOT issues no token', async () => {
    const page = makePage({ tokenWaitError: 'No reCAPTCHA widget' });
    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
    });

    expect(result.status).toBe('captcha_required');
    expect(result.error).toMatch(/reCAPTCHA/);
  });

  test('retries page one after a captcha rejection, then gives up', async () => {
    const page = makePage({
      reachesLocation: false,
      bodyText: 'Invalid reCAPTCHA verification response. Please try again.',
    });
    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
    });

    expect(result.status).toBe('captcha_required');
    expect(page.state.gotos).toBe(3);
    expect(
      page.state.clicked.filter(selector => selector === '#bSubmit'),
    ).toHaveLength(3);
    expect(page.state.clicked).not.toContain('#btSubmit');
  });

  test('retries page one when the click itself times out on a captcha rejection', async () => {
    const page = makePage({
      reachesLocation: false,
      nextClickError: true,
      bodyText: 'Invalid reCAPTCHA verification response. Please try again.',
    });
    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
    });

    expect(result.status).toBe('captcha_required');
    expect(result.error).toMatch(/reCAPTCHA/);
    expect(page.state.gotos).toBe(3);
    expect(
      page.state.clicked.filter(selector => selector === '#bSubmit'),
    ).toHaveLength(3);
    expect(page.state.clicked).not.toContain('#btSubmit');
  });

  test('falls back to 2Captcha after the browser attempts are rejected', async () => {
    const page = makePage({
      reachesLocation: false,
      bodyText: 'Invalid reCAPTCHA verification response. Please try again.',
    });
    const solveCaptcha = jest.fn(async () => 'solver-token');

    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
      solveCaptcha,
    });

    expect(solveCaptcha).toHaveBeenCalledWith({
      sitekey: expect.any(String),
      pageUrl: expect.any(String),
    });
    expect(page.state.gotos).toBe(4);
    expect(
      page.state.clicked.filter(selector => selector === '#bSubmit'),
    ).toHaveLength(4);
    expect(result.status).toBe('captcha_required');
  });

  test('does not retry a non-captcha form rejection', async () => {
    const page = makePage({
      reachesLocation: false,
      bodyText: 'Please correct the email address.',
    });
    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
    });

    expect(result.status).toBe('form_rejected');
    expect(page.state.gotos).toBe(1);
  });

  test('reports a DOT location rejection as form_rejected', async () => {
    const page = makePage({
      defectId: null,
      bodyText:
        "GEOSUPPORTSERVICE: 'CENTRE' NOT RECOGNIZED. THERE ARE 010 SIMILAR NAMES.",
    });
    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
      finalSubmit: true,
    });

    expect(result.status).toBe('form_rejected');
    expect(result.error).toMatch(/NOT RECOGNIZED/);
    expect(
      page.state.clicked.filter(selector => selector === '#btSubmit'),
    ).toHaveLength(1);
  });

  test('reports submitted_unknown when the final click times out', async () => {
    const page = makePage({ defectId: null, finalClickError: true });
    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
      finalSubmit: true,
    });

    expect(result.status).toBe('submitted_unknown');
    expect(page.state.clicked).toContain('#btSubmit');
  });

  test('reports submitted_unknown when the final click has no clear result', async () => {
    const page = makePage({ defectId: null });
    const result = await submitPothole({
      jobId: 'job-1',
      fields,
      launch: launchFor(page),
      finalSubmit: true,
    });

    expect(result.status).toBe('submitted_unknown');
    expect(page.state.clicked).toContain('#btSubmit');
  });
});
