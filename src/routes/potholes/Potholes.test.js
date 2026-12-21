import React from 'react';
import ReactDOMServer from 'react-dom/server';
import ShallowRenderer from 'react-test-renderer/shallow';
import axios from 'axios';
import Potholes, { DefectStatus, isFailedReport } from './Potholes.js';

const PotholesWithoutStyle = Potholes.ComposedComponent;

const photo = () => ({
  name: 'pothole.jpg',
  type: 'image/jpeg',
  size: 100,
});

function renderInstance() {
  const renderer = new ShallowRenderer();
  renderer.render(
    <PotholesWithoutStyle initialState={{ loginSuccessful: true }} />,
  );
  const instance = renderer.getMountedInstance();
  instance.mounted = true;
  return instance;
}

describe('Potholes EXIF warning', () => {
  beforeEach(() => {
    URL.createObjectURL = jest.fn(() => 'blob:pothole');
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('warns and links issue 751 when a photo has no EXIF date or GPS', async () => {
    const instance = renderInstance();
    instance.readPhoto = jest.fn().mockResolvedValue({ date: null, gps: null });

    await instance.addPhotos([photo()]);

    expect(instance.state.photoExifWarning).toEqual({
      missingDate: true,
      missingLocation: true,
    });
    const html = ReactDOMServer.renderToStaticMarkup(instance.renderForm());
    expect(html).toContain('Could not read the date or location');
    expect(html).toContain('stripped by Android');
    expect(html).toContain(
      'href="https://github.com/josephfrazier/reported-web/issues/751"',
    );
  });

  test('does not warn when the photo supplies the date and GPS', async () => {
    const instance = renderInstance();
    instance.state.mapTouched = true;
    instance.state.locationProvenance = 'manual';
    instance.readPhoto = jest
      .fn()
      .mockResolvedValue({ date: '2026-12-15', gps: null });

    await instance.addPhotos([photo()]);

    expect(instance.state.photoExifWarning).toBeNull();
    const html = ReactDOMServer.renderToStaticMarkup(instance.renderForm());
    expect(html).not.toContain('stripped by Android');
  });

  test('hides the warning after the user fills in the missing values', async () => {
    const instance = renderInstance();
    instance.readPhoto = jest.fn().mockResolvedValue({ date: null, gps: null });

    await instance.addPhotos([photo()]);
    await instance.handleDateChange({ target: { value: '2026-12-15' } });
    instance.state.locationProvenance = 'manual';
    instance.state.houseNumber = '55';
    instance.state.street = 'Water Street';
    instance.state.borough = 'MANHATTAN';

    const html = ReactDOMServer.renderToStaticMarkup(instance.renderForm());
    expect(html).not.toContain('stripped by Android');
  });
});

describe('failed report filtering', () => {
  test('treats only finished non-done jobs as failed reports', () => {
    expect(isFailedReport({ status: 'done' })).toBe(false);
    expect(isFailedReport({ status: 'running' })).toBe(false);
    expect(isFailedReport({ status: 'queued' })).toBe(false);
    expect(isFailedReport({ status: 'captcha_required' })).toBe(true);
    expect(isFailedReport({ status: 'error' })).toBe(true);
    expect(isFailedReport({ status: 'form_rejected' })).toBe(true);
    expect(isFailedReport({ status: 'interrupted' })).toBe(true);
  });

  test('hides failed reports while keeping active and successful ones', () => {
    const instance = renderInstance();
    instance.state.jobs = [
      {
        id: 'j1',
        status: 'done',
        step: 'done',
        dateDetected: '2026-12-17',
        houseNumber: '55',
        street: 'Water Street',
        borough: 1,
      },
      {
        id: 'j2',
        status: 'captcha_required',
        step: 'captcha_required',
        dateDetected: '2026-12-16',
        houseNumber: '9',
        street: 'Failed Street',
        borough: 3,
        error: 'Invalid reCAPTCHA verification response.',
      },
      {
        id: 'j3',
        status: 'running',
        step: 'solving_captcha',
        dateDetected: '2026-12-18',
        houseNumber: '1',
        street: 'Active Street',
        borough: 2,
      },
    ];

    const before = ReactDOMServer.renderToStaticMarkup(
      instance.renderReports(),
    );
    expect(before).toContain('Hide failed reports');
    expect(before).toContain('Water Street');
    expect(before).toContain('Failed Street');
    expect(before).toContain('Active Street');
    expect(before).not.toContain('Failed reports are hidden.');

    instance.handleHideFailedReports({ target: { checked: true } });
    const after = ReactDOMServer.renderToStaticMarkup(instance.renderReports());
    expect(after).toContain('Water Street');
    expect(after).toContain('Active Street');
    expect(after).not.toContain('Failed Street');
    expect(after).not.toContain('Invalid reCAPTCHA');
  });

  test('says when every report is hidden', () => {
    const instance = renderInstance();
    instance.state.jobs = [
      {
        id: 'j2',
        status: 'error',
        step: 'error',
        dateDetected: '2026-12-16',
        houseNumber: '9',
        street: 'Failed Street',
        borough: 3,
      },
    ];
    instance.handleHideFailedReports({ target: { checked: true } });

    const html = ReactDOMServer.renderToStaticMarkup(instance.renderReports());
    expect(html).toContain('Failed reports are hidden.');
    expect(html).not.toContain('Failed Street');
  });

  test('omits the checkbox when there are no failed reports', () => {
    const instance = renderInstance();
    instance.state.jobs = [
      {
        id: 'j1',
        status: 'done',
        step: 'done',
        dateDetected: '2026-12-17',
        houseNumber: '55',
        street: 'Water Street',
        borough: 1,
      },
    ];

    const html = ReactDOMServer.renderToStaticMarkup(instance.renderReports());
    expect(html).not.toContain('Hide failed reports');
  });
});

describe('saved hide failed reports preference', () => {
  const STORAGE_KEY = 'reportedWebPotholesHideFailedReports';

  beforeEach(() => {
    window.localStorage.clear();
  });

  const mountInstance = () => {
    const instance = renderInstance();
    instance.loadSession = jest.fn();
    instance.loadInitialLocation = jest.fn();
    instance.componentDidMount();
    return instance;
  };

  test('saves the checkbox value across page loads', () => {
    const instance = mountInstance();
    instance.handleHideFailedReports({ target: { checked: true } });
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('true');

    expect(mountInstance().state.hideFailedReports).toBe(true);

    instance.handleHideFailedReports({ target: { checked: false } });
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('false');
    expect(mountInstance().state.hideFailedReports).toBe(false);
  });

  test('ignores an unrecognized stored value', () => {
    window.localStorage.setItem(STORAGE_KEY, 'maybe');

    expect(mountInstance().state.hideFailedReports).toBe(false);
  });
});

describe('DefectStatus', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const renderDefectStatus = defectId => {
    const renderer = new ShallowRenderer();
    renderer.render(<DefectStatus defectId={defectId} />);
    const instance = renderer.getMountedInstance();
    instance.mounted = true;
    return instance;
  };

  test('loads and shows the DOT type, status, and action taken', async () => {
    const get = jest.spyOn(axios, 'get').mockResolvedValueOnce({
      data: {
        type: 'POTHOLE',
        status: 'OPEN',
        actionTaken: 'REPAIR SCHEDULED',
      },
    });
    const instance = renderDefectStatus('DM1234567890');

    await instance.load();

    expect(get).toHaveBeenCalledWith(
      '/api/potholes/defects/DM1234567890/status',
    );
    const html = ReactDOMServer.renderToStaticMarkup(instance.render());
    expect(html).toContain('Type:');
    expect(html).toContain('POTHOLE');
    expect(html).toContain('Status:');
    expect(html).toContain('OPEN');
    expect(html).toContain('Action Taken:');
    expect(html).toContain('REPAIR SCHEDULED');
  });

  test('shows the API message when DOT has no record yet', async () => {
    jest.spyOn(axios, 'get').mockRejectedValueOnce({
      response: {
        status: 404,
        data: { error: { message: 'DOT has no record for that defect ID.' } },
      },
    });
    const instance = renderDefectStatus('DM0000000000');

    await instance.load();

    const html = ReactDOMServer.renderToStaticMarkup(instance.render());
    expect(html).toContain('DOT has no record for that defect ID.');
  });
});
