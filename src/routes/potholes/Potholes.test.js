import React from 'react';
import ReactDOMServer from 'react-dom/server';
import ShallowRenderer from 'react-test-renderer/shallow';
import Potholes from './Potholes.js';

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
