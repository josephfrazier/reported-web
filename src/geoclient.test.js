/**
 * @jest-environment node
 */

import axios from 'axios';

import {
  geosearch,
  geosearchAutocomplete,
  getPadAddress,
  selectCanonicalFeature,
} from './geoclient.js';
import { geosearchFixtures, padFixtures } from './geoclient.fixtures.js';

const GEOSEARCH_URL = 'https://geosearch.planninglabs.nyc/v2/reverse';
const PAD_URL = 'https://data.cityofnewyork.us/resource/64uk-42ks.json';

const feature = ({ name, bbl, layer = 'venue', housenumber }) => ({
  properties: {
    name,
    housenumber,
    addendum: { pad: { bbl } },
    layer,
  },
});

describe('selectCanonicalFeature', () => {
  const getPadAddressForBbl = jest.fn(async () => '146 HOYT STREET');

  afterEach(() => {
    getPadAddressForBbl.mockClear();
    jest.restoreAllMocks();
  });

  test('prefers the feature matching the PAD address for its BBL', async () => {
    const features = [
      feature({ name: '127 BERGAN STREET', bbl: '3001940042' }),
      feature({ name: '146 HOYT STREET', bbl: '3001940042' }),
      feature({ name: '127 BERGEN STREET', bbl: '3001940042' }),
    ];

    const result = await selectCanonicalFeature(features, getPadAddressForBbl);

    expect(getPadAddressForBbl).toHaveBeenCalledWith('3001940042');
    expect(result.properties.name).toBe('146 HOYT STREET');
  });

  test('returns the top result when no feature matches the PAD address', async () => {
    const features = [
      feature({ name: '127 BERGAN STREET', bbl: '3001940042' }),
      feature({ name: '131 BERGAN STREET', bbl: '3001940042' }),
    ];

    const result = await selectCanonicalFeature(features, getPadAddressForBbl);

    expect(result.properties.name).toBe('127 BERGAN STREET');
  });

  test('prefers the first feature with a housenumber when no feature matches the PAD address', async () => {
    const features = [
      feature({ name: '72 PRECINCT STATIONHOUSE', bbl: '3006680029' }),
      feature({
        name: '834 FOURTH AVENUE',
        bbl: '3006680029',
        housenumber: '834',
      }),
      feature({ name: '160 29 STREET', bbl: '3006680029', housenumber: '160' }),
    ];

    const result = await selectCanonicalFeature(
      features,
      async () => '154 29 STREET',
    );

    expect(result.properties.name).toBe('834 FOURTH AVENUE');
  });

  test('prefers the PAD match over an earlier feature with a housenumber', async () => {
    const features = [
      feature({ name: '160 29 STREET', bbl: '3006680029', housenumber: '160' }),
      feature({ name: '830 4 AVENUE', bbl: '3006680029', housenumber: '830' }),
    ];

    const result = await selectCanonicalFeature(
      features,
      async () => '830 4 AVENUE',
    );

    expect(result.properties.name).toBe('830 4 AVENUE');
  });

  test('returns the top result when no feature has a housenumber', async () => {
    const features = [
      feature({ name: '72 PRECINCT STATIONHOUSE', bbl: '3006680029' }),
      feature({ name: 'NYPD PRECINCT 72', bbl: '3006680029' }),
    ];

    const result = await selectCanonicalFeature(
      features,
      async () => '154 29 STREET',
    );

    expect(result.properties.name).toBe('72 PRECINCT STATIONHOUSE');
  });

  test('prefers a feature with a housenumber when the PAD lookup fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const features = [
      feature({ name: '72 PRECINCT STATIONHOUSE', bbl: '3006680029' }),
      feature({
        name: '834 FOURTH AVENUE',
        bbl: '3006680029',
        housenumber: '834',
      }),
    ];

    const result = await selectCanonicalFeature(features, async () => {
      throw new Error('PAD is down');
    });

    expect(result.properties.name).toBe('834 FOURTH AVENUE');
  });

  test('prefers a feature with a housenumber when the top result has no BBL', async () => {
    const features = [
      feature({ name: '72 PRECINCT STATIONHOUSE' }),
      feature({ name: '834 FOURTH AVENUE', housenumber: '834' }),
    ];

    const result = await selectCanonicalFeature(features, getPadAddressForBbl);

    expect(getPadAddressForBbl).not.toHaveBeenCalled();
    expect(result.properties.name).toBe('834 FOURTH AVENUE');
  });

  test('returns the top result when the PAD lookup fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const features = [
      feature({ name: '127 BERGAN STREET', bbl: '3001940042' }),
    ];

    const result = await selectCanonicalFeature(features, async () => {
      throw new Error('PAD is down');
    });

    expect(result.properties.name).toBe('127 BERGAN STREET');
  });

  test('returns the top result when PAD has no address for the BBL', async () => {
    const features = [
      feature({ name: '127 BERGAN STREET', bbl: '3001940042' }),
    ];

    const result = await selectCanonicalFeature(
      features,
      async () => undefined,
    );

    expect(result.properties.name).toBe('127 BERGAN STREET');
  });

  test('returns the top result when it has no BBL', async () => {
    const features = [feature({ name: 'SOMEWHERE', bbl: undefined })];

    const result = await selectCanonicalFeature(features, getPadAddressForBbl);

    expect(getPadAddressForBbl).not.toHaveBeenCalled();
    expect(result.properties.name).toBe('SOMEWHERE');
  });

  test('returns undefined for empty results', async () => {
    const result = await selectCanonicalFeature([], getPadAddressForBbl);

    expect(result).toBeUndefined();
    expect(getPadAddressForBbl).not.toHaveBeenCalled();
  });

  test('prefers the feature matching the selected search result over the PAD address', async () => {
    const features = [
      feature({ name: '127 BERGAN STREET', bbl: '3001940042' }),
      feature({ name: '146 HOYT STREET', bbl: '3001940042' }),
      feature({ name: '127 BERGEN STREET', bbl: '3001940042' }),
    ];

    const result = await selectCanonicalFeature(
      features,
      getPadAddressForBbl,
      '127 Bergen St',
    );

    expect(getPadAddressForBbl).not.toHaveBeenCalled();
    expect(result.properties.name).toBe('127 BERGEN STREET');
  });

  test('uses the PAD address when the selected search result matches no feature', async () => {
    const features = [
      feature({ name: '127 BERGAN STREET', bbl: '3001940042' }),
      feature({ name: '146 HOYT STREET', bbl: '3001940042' }),
      feature({ name: '127 BERGEN STREET', bbl: '3001940042' }),
    ];

    const result = await selectCanonicalFeature(
      features,
      getPadAddressForBbl,
      '999 Nowhere St',
    );

    expect(getPadAddressForBbl).toHaveBeenCalledWith('3001940042');
    expect(result.properties.name).toBe('146 HOYT STREET');
  });

  test('ignores features on non-address layers when matching the selected search result', async () => {
    const features = [
      feature({
        name: '127 BERGEN STREET',
        bbl: '3001940042',
        layer: 'locality',
      }),
      feature({ name: '127 BERGEN STREET', bbl: '3001940042' }),
    ];

    const result = await selectCanonicalFeature(
      features,
      getPadAddressForBbl,
      '127 Bergen St',
    );

    expect(getPadAddressForBbl).not.toHaveBeenCalled();
    expect(result.properties.layer).toBe('venue');
  });
});

describe('getPadAddress', () => {
  const serviceUnavailableError = () =>
    Object.assign(new Error('Service unavailable'), {
      response: { status: 503 },
    });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('retries when PAD returns 503', async () => {
    jest.useFakeTimers();
    const axiosGet = jest.spyOn(axios, 'get');
    axiosGet
      .mockRejectedValueOnce(serviceUnavailableError())
      .mockResolvedValueOnce({ data: [{ address: '123 MAIN STREET' }] });

    const promise = getPadAddress('9999999999');
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(250);

    await expect(promise).resolves.toBe('123 MAIN STREET');
    expect(axiosGet).toHaveBeenCalledTimes(2);
  });

  test('gives up after three retries', async () => {
    jest.useFakeTimers();
    const axiosGet = jest.spyOn(axios, 'get');
    axiosGet.mockRejectedValue(serviceUnavailableError());

    const promise = getPadAddress('8888888888');
    promise.catch(() => {});
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(250);
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(500);
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(750);

    await expect(promise).rejects.toThrow('Service unavailable');
    expect(axiosGet).toHaveBeenCalledTimes(4);
  });
});

describe('geosearch', () => {
  // These tests mock axios.get with responses recorded from the live
  // geosearch and PAD APIs, since those services go down intermittently
  // (see the retry in getPadAddress) and used to take these tests down
  // with them.
  beforeEach(() => {
    jest.spyOn(axios, 'get').mockImplementation(async (url, config) => {
      if (url === GEOSEARCH_URL) {
        const { 'point.lat': lat, 'point.lon': long } = config.params;
        const fixture = geosearchFixtures[`${lat},${long}`];
        if (!fixture) {
          throw new Error(`No geosearch fixture for ${lat},${long}`);
        }
        return { data: fixture };
      }

      if (url === PAD_URL) {
        const { bbl } = config.params;
        const fixture = padFixtures[bbl];
        if (!fixture) {
          throw new Error(`No PAD fixture for ${bbl}`);
        }
        return { data: fixture };
      }

      throw new Error(`Unexpected axios.get URL: ${url}`);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('returns 146 HOYT STREET for the point selected by searching 127 Bergen', async () => {
    const result = await geosearch({
      lat: 40.686051,
      long: -73.988426,
    });

    expect(result.features[0].properties.name).toBe('146 HOYT STREET');
  });

  test('returns 127 BERGEN STREET when the selected address is 127 Bergen St', async () => {
    const result = await geosearch({
      lat: 40.686051,
      long: -73.988426,
      address: '127 Bergen St',
    });

    expect(result.features[0].properties.name).toBe('127 BERGEN STREET');
  });

  // The point on the NYU Tandon campus that inspired the BBL dedupe: the
  // top result for this point is D AND M OTHMER RESIDENCE HALL, and the
  // PAD's official address for its BBL is 101 TECH PLACE.
  test('returns 101 TECH PLACE for the point that inspired the BBL dedupe', async () => {
    const result = await geosearch({
      lat: 40.69488611111111,
      long: -73.986175,
    });

    expect(result.features[0].properties.name).toBe('101 TECH PLACE');
  });

  // The point near the 72nd Precinct stationhouse: the top results are
  // names for the stationhouse, and none of them has a housenumber. The
  // address picker on portal.311.nyc.gov resolves street addresses only,
  // so the answer leads with the first result that has a housenumber.
  test('prefers a result with a housenumber over a leading venue', async () => {
    axios.get.mockImplementation(async (url, config) => {
      if (url === GEOSEARCH_URL) {
        expect(config.params['point.lat']).toBe(40.65792222222222);
        return {
          data: {
            features: [
              feature({
                name: '72 PRECINCT STATIONHOUSE',
                bbl: '3006680029',
              }),
              feature({
                name: '834 FOURTH AVENUE',
                bbl: '3006680029',
                housenumber: '834',
              }),
            ],
          },
        };
      }

      if (url === PAD_URL) {
        return { data: [{ address: '154 29 STREET' }] };
      }

      throw new Error(`Unexpected axios.get URL: ${url}`);
    });

    const result = await geosearch({
      lat: 40.65792222222222,
      long: -74.00086944444445,
    });

    expect(result.features).toHaveLength(1);
    expect(result.features[0].properties.name).toBe('834 FOURTH AVENUE');
    expect(result.fellBackToTopResult).toBe(false);
  });

  test('returns the right object around the Empire State Building', async () => {
    const result = await geosearch({
      lat: 40.748817,
      long: -73.985428,
    });

    result.geocoding.timestamp =
      'RESET BY SNAPSHOT TEST, WOULD BE A NUMBER LIKE `1785874040249`';

    expect(result).toMatchSnapshot();
  });

  test('returns the right object', async () => {
    const result = await geosearch({
      lat: 40.7128,
      long: -74.006,
    });

    result.geocoding.timestamp =
      'RESET BY SNAPSHOT TEST, WOULD BE A NUMBER LIKE `1785874040249`';

    expect(result).toMatchSnapshot();
  });

  test('returns the right object for string lat/long', async () => {
    const result = await geosearch({
      lat: '40.7128',
      long: '-74.006',
    });

    result.geocoding.timestamp =
      'RESET BY SNAPSHOT TEST, WOULD BE A NUMBER LIKE `1785874040249`';

    expect(result).toMatchSnapshot();
  });

  test('returns the right object around 3521 Riverdale Ave, The Bronx, NY 10463', async () => {
    const result = await geosearch({
      lat: 40.88067222222222,
      long: -73.91039722222223,
    });

    result.geocoding.timestamp =
      'RESET BY SNAPSHOT TEST, WOULD BE A NUMBER LIKE `1785874040249`';

    expect(result).toMatchSnapshot();
  });
});

describe('geosearchAutocomplete', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('asks for NYC predictions and trims the features', async () => {
    const axiosGet = jest.spyOn(axios, 'get').mockResolvedValue({
      data: {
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
      },
    });

    const results = await geosearchAutocomplete({
      text: '55 Water',
      lat: 40.7,
      long: -74,
    });

    expect(axiosGet).toHaveBeenCalledWith(
      'https://geosearch.planninglabs.nyc/v2/autocomplete',
      expect.objectContaining({
        params: expect.objectContaining({
          text: '55 Water',
          size: 5,
          'boundary.rect.min_lon': -74.255735,
          'boundary.rect.max_lon': -73.700272,
          'boundary.rect.min_lat': 40.496044,
          'boundary.rect.max_lat': 40.915256,
          'focus.point.lat': 40.7,
          'focus.point.lon': -74,
        }),
      }),
    );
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
    expect(axiosGet).toHaveBeenCalledTimes(1);
  });

  test('falls back to Photon for businesses the city index lacks', async () => {
    const axiosGet = jest
      .spyOn(axios, 'get')
      .mockResolvedValueOnce({ data: { features: [] } })
      .mockResolvedValueOnce({
        data: {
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
        },
      });

    const results = await geosearchAutocomplete({
      text: 'Starbucks',
      lat: 40.7,
      long: -74,
    });

    expect(axiosGet).toHaveBeenNthCalledWith(
      2,
      'https://photon.komoot.io/api/',
      expect.objectContaining({
        params: expect.objectContaining({
          q: 'Starbucks',
          limit: 5,
          lang: 'en',
          bbox: '-74.255735,40.496044,-73.700272,40.915256',
          lat: 40.7,
          lon: -74,
        }),
      }),
    );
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
    const axiosGet = jest
      .spyOn(axios, 'get')
      .mockRejectedValueOnce(new Error('city geocoder down'))
      .mockResolvedValueOnce({ data: { features: [] } });

    await expect(geosearchAutocomplete({ text: '55 Water' })).resolves.toEqual(
      [],
    );
    expect(axiosGet).toHaveBeenCalledTimes(2);
    expect(consoleError).toHaveBeenCalled();
  });

  test('leaves out the focus point when the map has no center', async () => {
    const axiosGet = jest.spyOn(axios, 'get').mockResolvedValue({
      data: { features: [] },
    });

    await geosearchAutocomplete({ text: '55 Water' });

    const { params } = axiosGet.mock.calls[0][1];
    expect(params).not.toHaveProperty('focus.point.lat');
    expect(params).not.toHaveProperty('focus.point.lon');
  });
});
