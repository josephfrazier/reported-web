import formatGeosearchAddress from '../formatGeosearchAddress.js';
import selectGeosearchFeature from '../selectGeosearchFeature.js';

export const BOROUGH_NAMES = {
  1: 'Manhattan',
  2: 'Bronx',
  3: 'Brooklyn',
  4: 'Queens',
  5: 'Staten Island',
};

const BOROUGH_CODES = Object.fromEntries(
  Object.entries(BOROUGH_NAMES).map(([code, name]) => [name, code]),
);

/**
 * Turn a reverse-geosearch result into the fields DOT's form needs. Returns
 * null when the result has no street address, since DOT cannot file those.
 */
export default function potholeLocationFields(features) {
  const feature = selectGeosearchFeature(features || []);
  const properties = feature?.properties || {};
  const houseNumber = properties.housenumber
    ? String(properties.housenumber).trim()
    : '';
  const street = (properties.street || '').trim();
  const borough = BOROUGH_CODES[properties.borough] || '';

  if (!houseNumber || !street || !borough) {
    return null;
  }

  return {
    houseNumber,
    street,
    borough,
    address: formatGeosearchAddress(properties),
  };
}
