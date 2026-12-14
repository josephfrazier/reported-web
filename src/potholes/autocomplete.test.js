/**
 * @jest-environment node
 */

import geosearchAutocomplete from './autocomplete.js';

const GEOSEARCH_URL = 'https://geosearch.planninglabs.nyc/v2/autocomplete';
const PHOTON_URL = 'https://photon.komoot.io/api/';

const jsonResponse = payload => ({
  ok: true,
  json: async () => payload,
});

describe('geosearchAutocomplete', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = global.fetch;
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('asks the city for NYC predictions and trims the features', async () => {
    global.fetch.mockResolvedValue(
      jsonResponse({
        features: [
          {
            properties: {
              label: '55 WATER STREET, New York, NY, USA',
              name: '55 WATER STREET',
              housenumber: '55',
              street: 'WATER STREET',
            },
            geometry: { coordinates: [-74.00907, 40.703236] },
          },
          {
            properties: { label: 'no coordinates' },
            geometry: { coordinates: [] },
          },
        ],
      }),
    );

    const results = await geosearchAutocomplete({
      text: '55 Water',
      lat: 40.7,
      long: -74,
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, options] = global.fetch.mock.calls[0];
    const parsed = new URL(url);
    expect(`${parsed.origin}${parsed.pathname}`).toBe(GEOSEARCH_URL);
    expect(parsed.searchParams.get('text')).toBe('55 Water');
    expect(parsed.searchParams.get('size')).toBe('5');
    expect(parsed.searchParams.get('boundary.rect.min_lon')).toBe('-74.255735');
    expect(parsed.searchParams.get('boundary.rect.max_lon')).toBe('-73.700272');
    expect(parsed.searchParams.get('boundary.rect.min_lat')).toBe('40.496044');
    expect(parsed.searchParams.get('boundary.rect.max_lat')).toBe('40.915256');
    expect(parsed.searchParams.get('focus.point.lat')).toBe('40.7');
    expect(parsed.searchParams.get('focus.point.lon')).toBe('-74');
    expect(options).toEqual(expect.objectContaining({ credentials: 'omit' }));
    expect(results).toEqual([
      {
        label: '55 WATER STREET, New York, NY, USA',
        name: '55 WATER STREET',
        housenumber: '55',
        street: 'WATER STREET',
        latitude: 40.703236,
        longitude: -74.00907,
      },
    ]);
  });

  test('falls back to Photon for businesses the city index lacks', async () => {
    global.fetch
      .mockResolvedValueOnce(jsonResponse({ features: [] }))
      .mockResolvedValueOnce(
        jsonResponse({
          features: [
            {
              properties: {
                name: 'Starbucks',
                housenumber: '304',
                street: 'Park Avenue South',
                city: 'New York',
              },
              geometry: { coordinates: [-73.9868031, 40.740175] },
            },
          ],
        }),
      );

    const results = await geosearchAutocomplete({
      text: 'Starbucks',
      lat: 40.7,
      long: -74,
    });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    const parsed = new URL(global.fetch.mock.calls[1][0]);
    expect(`${parsed.origin}${parsed.pathname}`).toBe(PHOTON_URL);
    expect(parsed.searchParams.get('q')).toBe('Starbucks');
    expect(parsed.searchParams.get('limit')).toBe('5');
    expect(parsed.searchParams.get('lang')).toBe('en');
    expect(parsed.searchParams.get('bbox')).toBe(
      '-74.255735,40.496044,-73.700272,40.915256',
    );
    expect(parsed.searchParams.get('lat')).toBe('40.7');
    expect(parsed.searchParams.get('lon')).toBe('-74');
    expect(results).toEqual([
      {
        label: 'Starbucks, 304 Park Avenue South, New York',
        name: 'Starbucks',
        housenumber: '304',
        street: 'Park Avenue South',
        latitude: 40.740175,
        longitude: -73.9868031,
      },
    ]);
  });

  test('falls back to Photon when the city geocoder fails', async () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    global.fetch
      .mockRejectedValueOnce(new Error('city geocoder down'))
      .mockResolvedValueOnce(jsonResponse({ features: [] }));

    await expect(geosearchAutocomplete({ text: '55 Water' })).resolves.toEqual(
      [],
    );
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(consoleError).toHaveBeenCalled();
  });

  test('leaves out the focus point when the map has no center', async () => {
    global.fetch.mockResolvedValue(jsonResponse({ features: [] }));

    await geosearchAutocomplete({ text: '55 Water' });

    const parsed = new URL(global.fetch.mock.calls[0][0]);
    expect(parsed.searchParams.has('focus.point.lat')).toBe(false);
    expect(parsed.searchParams.has('focus.point.lon')).toBe(false);
  });

  test('does not fetch after the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      geosearchAutocomplete({ text: '55 Water', signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('aborts an in-flight request', async () => {
    const controller = new AbortController();
    let requestSignal;
    global.fetch.mockImplementationOnce((url, { signal }) => {
      requestSignal = signal;
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    });

    const promise = geosearchAutocomplete({
      text: '55 Water',
      signal: controller.signal,
    });
    expect(requestSignal).toBeDefined();
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(requestSignal.aborted).toBe(true);
  });

  test('times out after five seconds and falls back to Photon', async () => {
    jest.useFakeTimers();
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    let citySignal;
    global.fetch
      .mockImplementationOnce((url, { signal }) => {
        citySignal = signal;
        return new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => {
            const error = new Error('Aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      })
      .mockResolvedValueOnce(jsonResponse({ features: [] }));

    const promise = geosearchAutocomplete({ text: '55 Water' });
    expect(citySignal).toBeDefined();
    await jest.advanceTimersByTimeAsync(5000);

    await expect(promise).resolves.toEqual([]);
    expect(citySignal.aborted).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    const photonUrl = new URL(global.fetch.mock.calls[1][0]);
    expect(`${photonUrl.origin}${photonUrl.pathname}`).toBe(PHOTON_URL);
    const logged = consoleError.mock.calls[0][0];
    expect(logged.feature).toBe('potholes');
    expect(logged.error.message).toBe('Autocomplete request timed out.');
  });

  test('propagates a Photon failure after the city geocoder fails', async () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    global.fetch
      .mockRejectedValueOnce(new Error('city geocoder down'))
      .mockRejectedValueOnce(new Error('photon down'));

    await expect(geosearchAutocomplete({ text: '55 Water' })).rejects.toThrow(
      'photon down',
    );
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(consoleError).toHaveBeenCalled();
  });
});
