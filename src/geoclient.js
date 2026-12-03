import axios from 'axios';
import mem from 'mem';

import {
  geosearchCacheKey,
  readCachedGeosearch,
  writeCachedGeosearch,
} from './geosearchCache.js';
import normalizeAddress from './normalizeAddress.js';
import selectGeosearchFeature from './selectGeosearchFeature.js';

const GEOSEARCH_URL = 'https://geosearch.planninglabs.nyc/v2/reverse';
const PAD_URL = 'https://data.cityofnewyork.us/resource/64uk-42ks.json';

const PAD_RETRY_LIMIT = 3;
const PAD_RETRY_BASE_DELAY_MS = 250;

// PAD (Socrata) intermittently returns 503 ("Service unavailable") on
// filtered queries, so retry a few times with a short delay. Retries live
// inside the mem wrapper so a lookup that fails after every retry is not
// cached, and a later lookup retries again.
const getPadAddressData = (bbl, attempt = 1) =>
  axios
    .get(PAD_URL, {
      params: { bbl },
      timeout: 5000,
    })
    .catch(error => {
      if (error.response?.status !== 503 || attempt > PAD_RETRY_LIMIT) {
        throw error;
      }
      return new Promise(resolve =>
        setTimeout(resolve, PAD_RETRY_BASE_DELAY_MS * attempt),
      ).then(() => getPadAddressData(bbl, attempt + 1));
    });

// The city's Property Address Directory (PAD) provides the official address
// for each BBL, e.g. https://data.cityofnewyork.us/resource/64uk-42ks.json?bbl=3001940042
// returns 146 HOYT STREET. Cache lookups for a day, since addresses rarely
// change and nearby submissions often share a BBL.
export const getPadAddress = mem(
  async bbl => {
    const { data } = await getPadAddressData(bbl);
    return data[0]?.address;
  },
  {
    cachePromiseRejection: false,
    maxAge: 24 * 60 * 60 * 1000,
  },
);

// Geosearch results that carry an address use the venue and address layers;
// excluding the others (e.g. locality) prevents matching e.g. "Brooklyn"
// against a borough result when the user selected a neighborhood.
const ADDRESS_LAYERS = ['venue', 'address'];

const selectFeatureMatchingAddress = (features, selectedAddress) => {
  const normalizedSelectedAddress = normalizeAddress(selectedAddress);
  return features.find(
    feature =>
      ADDRESS_LAYERS.includes(feature.properties.layer) &&
      normalizeAddress(feature.properties.name) === normalizedSelectedAddress,
  );
};

// Geosearch can return several results for the same point that all share a
// BBL, e.g. corner lots have an address on each street, and some street
// names are misspelled (BERGAN vs BERGEN). When the user selected a search
// result, prefer the feature matching the selected address, since the user
// explicitly chose it; otherwise prefer the result matching the PAD's
// official address for the top result's BBL. When neither applies, prefer
// the first result with a housenumber, since the 311 address picker cannot
// resolve a venue name, and fall back to the top result when no result has
// one.
export async function selectCanonicalFeature(
  features,
  getPadAddressForBbl,
  selectedAddress,
) {
  const [firstFeature] = features;
  if (!firstFeature) {
    return undefined;
  }

  if (selectedAddress) {
    const matchingFeature = selectFeatureMatchingAddress(
      features,
      selectedAddress,
    );
    if (matchingFeature) {
      return matchingFeature;
    }
  }

  const bbl = firstFeature.properties.addendum?.pad?.bbl;
  if (!bbl) {
    return selectGeosearchFeature(features);
  }

  let padAddress;
  try {
    padAddress = await getPadAddressForBbl(bbl);
  } catch (error) {
    // PAD is best-effort: fall back to an address-bearing result if it's
    // unavailable
    console.error(error);
    return selectGeosearchFeature(features);
  }
  if (!padAddress) {
    return selectGeosearchFeature(features);
  }

  return (
    features.find(
      feature =>
        feature.properties.addendum?.pad?.bbl === bbl &&
        feature.properties.name?.toUpperCase() === padAddress.toUpperCase(),
    ) || selectGeosearchFeature(features)
  );
}

// Pick the canonical feature and say whether the city's address directory
// could not answer. That fallback is not an answer to keep, so the caller is
// told not to store it, and the response says so to the page.
async function canonicalFeatureFor(features, selectedAddress) {
  let fellBackToTopResult = false;
  const feature = await selectCanonicalFeature(
    features,
    async bbl => {
      try {
        return await getPadAddress(bbl);
      } catch (error) {
        fellBackToTopResult = true;
        throw error;
      }
    },
    selectedAddress,
  );
  return { feature, fellBackToTopResult };
}

async function fetchGeosearch({ lat, long, address }) {
  const { data } = await axios.get(GEOSEARCH_URL, {
    params: {
      'point.lat': lat,
      'point.lon': long,
      // Ask for more than one result so that selectCanonicalFeature has
      // candidates sharing the top result's BBL to choose from
      size: 20,
    },
  });

  if (!data.features.length) {
    return {
      answer: { ...data, fellBackToTopResult: false },
      fellBackToTopResult: false,
    };
  }

  const { feature, fellBackToTopResult } = await canonicalFeatureFor(
    data.features,
    address,
  );

  return {
    answer: {
      ...data,
      features: [feature],
      fellBackToTopResult,
    },
    fellBackToTopResult,
  };
}

export async function geosearch({ lat, long, address }) {
  const cacheKey = geosearchCacheKey({ lat, long, address });

  const cached = await readCachedGeosearch(cacheKey);
  if (cached) {
    console.info('/api/geosearch answered from the cache');
    return cached;
  }

  const { answer, fellBackToTopResult } = await fetchGeosearch({
    lat,
    long,
    address,
  });

  // A fallback caused by the address directory being down is asked again next
  // time; only an answer the directory stood behind is kept.
  if (!fellBackToTopResult) {
    await writeCachedGeosearch(cacheKey, answer);
  }

  return answer;
}

const AUTOCOMPLETE_URL = 'https://geosearch.planninglabs.nyc/v2/autocomplete';
const PHOTON_URL = 'https://photon.komoot.io/api/';

// Keep suggestions inside NYC, like the Google Autocomplete widget did.
const NYC_BOUNDS = {
  minLon: -74.255735,
  maxLon: -73.700272,
  minLat: 40.496044,
  maxLat: 40.915256,
};

const autocompleteResult = ({ properties, geometry } = {}) => {
  const feature = properties || {};
  return {
    label: feature.label,
    name: feature.name,
    housenumber: feature.housenumber,
    street: feature.street,
    latitude: geometry?.coordinates?.[1],
    longitude: geometry?.coordinates?.[0],
  };
};

const isUsableAutocompleteResult = result =>
  Boolean(result.label) &&
  Number.isFinite(result.latitude) &&
  Number.isFinite(result.longitude);

// OSM data through Photon. The city's index has addresses, streets, and NYC
// venues such as City Hall or Times Square, but not commercial businesses;
// Photon fills that gap. It has no intersection layer either.
const photonAutocomplete = async ({ text, lat, long }) => {
  const params = {
    q: text,
    limit: 5,
    lang: 'en',
    bbox: [
      NYC_BOUNDS.minLon,
      NYC_BOUNDS.minLat,
      NYC_BOUNDS.maxLon,
      NYC_BOUNDS.maxLat,
    ].join(','),
  };
  if (Number.isFinite(lat) && Number.isFinite(long)) {
    params.lat = lat;
    params.lon = long;
  }

  const { data } = await axios.get(PHOTON_URL, { params, timeout: 5000 });

  return (data.features || [])
    .map(({ properties, geometry }) => {
      const feature = properties || {};
      const houseStreet = [feature.housenumber, feature.street]
        .filter(Boolean)
        .join(' ');
      return {
        label: [feature.name, houseStreet, feature.city]
          .filter(Boolean)
          .join(', '),
        name: feature.name,
        housenumber: feature.housenumber,
        street: feature.street,
        latitude: geometry?.coordinates?.[1],
        longitude: geometry?.coordinates?.[0],
      };
    })
    .filter(isUsableAutocompleteResult);
};

/**
 * Address and venue suggestions for the pothole page. The city geocoder is
 * the same one the reverse lookup uses, so the selected point can be
 * canonicalized by DOT's address directory afterward. Fall back to Photon
 * for the businesses and other OSM places the city index does not carry.
 */
export async function geosearchAutocomplete({ text, lat, long }) {
  const params = {
    text,
    size: 5,
    'boundary.rect.min_lon': NYC_BOUNDS.minLon,
    'boundary.rect.max_lon': NYC_BOUNDS.maxLon,
    'boundary.rect.min_lat': NYC_BOUNDS.minLat,
    'boundary.rect.max_lat': NYC_BOUNDS.maxLat,
  };
  if (Number.isFinite(lat) && Number.isFinite(long)) {
    params['focus.point.lat'] = lat;
    params['focus.point.lon'] = long;
  }

  let results = [];
  try {
    const { data } = await axios.get(AUTOCOMPLETE_URL, {
      params,
      timeout: 5000,
    });
    results = (data.features || [])
      .map(autocompleteResult)
      .filter(isUsableAutocompleteResult);
  } catch (error) {
    // A city geocoder outage should not take the search box down with it.
    console.error({ error });
  }

  if (results.length > 0) {
    return results;
  }
  return photonAutocomplete({ text, lat, long });
}
