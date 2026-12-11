/**
 * @jest-environment node
 */
import potholeLocationFields from './locationFields.js';

const feature = ({ name, housenumber, street, borough }) => ({
  properties: { name, housenumber, street, borough },
});

describe('potholeLocationFields', () => {
  test('maps a geosearch feature to the DOT fields', () => {
    expect(
      potholeLocationFields([
        feature({
          name: '11 CENTRE STREET',
          housenumber: '11',
          street: 'CENTRE STREET',
          borough: 'Manhattan',
        }),
      ]),
    ).toEqual({
      houseNumber: '11',
      street: 'CENTRE STREET',
      borough: '1',
      address: '11 Centre Street, Manhattan',
    });
  });

  test('prefers the first feature with a housenumber', () => {
    expect(
      potholeLocationFields([
        feature({ name: '72 PRECINCT STATIONHOUSE' }),
        feature({
          name: '834 FOURTH AVENUE',
          housenumber: 834,
          street: 'FOURTH AVENUE',
          borough: 'Brooklyn',
        }),
      ]),
    ).toEqual({
      houseNumber: '834',
      street: 'FOURTH AVENUE',
      borough: '3',
      address: '834 Fourth Avenue, Brooklyn',
    });
  });

  test('returns null when the result has no street address', () => {
    expect(
      potholeLocationFields([
        feature({
          name: '72 PRECINCT STATIONHOUSE',
          borough: 'Brooklyn',
        }),
      ]),
    ).toBeNull();
  });

  test('returns null for empty results', () => {
    expect(potholeLocationFields([])).toBeNull();
    expect(potholeLocationFields(undefined)).toBeNull();
  });
});
