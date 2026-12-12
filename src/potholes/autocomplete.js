// Address and venue suggestions for the pothole page, called directly from
// the browser. Both providers are keyless and send CORS headers. The city's
// geocoder is the same one the reverse lookup uses, so the selected point can
// be canonicalized by DOT's address directory afterward. Photon fills in the
// businesses and other OSM places the city index does not carry.
const AUTOCOMPLETE_URL = 'https://geosearch.planninglabs.nyc/v2/autocomplete';
const PHOTON_URL = 'https://photon.komoot.io/api/';
const REQUEST_TIMEOUT_MS = 5000;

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

const photonResult = ({ properties, geometry } = {}) => {
  const feature = properties || {};
  const houseStreet = [feature.housenumber, feature.street]
    .filter(Boolean)
    .join(' ');
  return {
    label: [feature.name, houseStreet, feature.city].filter(Boolean).join(', '),
    name: feature.name,
    housenumber: feature.housenumber,
    street: feature.street,
    latitude: geometry?.coordinates?.[1],
    longitude: geometry?.coordinates?.[0],
  };
};

const fetchJson = async (url, { signal, fetchImpl = fetch } = {}) => {
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available');
  }
  if (signal?.aborted) {
    const error = new Error('Aborted');
    error.name = 'AbortError';
    throw error;
  }

  const controller =
    typeof AbortController === 'undefined' ? null : new AbortController();
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT_MS)
    : null;
  const abort = () => controller?.abort();
  if (signal) {
    signal.addEventListener('abort', abort);
  }

  try {
    const response = await fetchImpl(url, {
      // These are public APIs; don't send them the app's cookies.
      credentials: 'omit',
      signal: controller?.signal,
    });
    if (!response.ok) {
      throw new Error(`Autocomplete request failed (${response.status}).`);
    }
    return await response.json();
  } catch (error) {
    if (timedOut && !signal?.aborted) {
      throw new Error('Autocomplete request timed out.');
    }
    throw error;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
    if (signal) {
      signal.removeEventListener('abort', abort);
    }
  }
};

const photonAutocomplete = async ({ text, lat, long, signal, fetchImpl }) => {
  const params = new URLSearchParams({
    q: text,
    limit: '5',
    lang: 'en',
    bbox: [
      NYC_BOUNDS.minLon,
      NYC_BOUNDS.minLat,
      NYC_BOUNDS.maxLon,
      NYC_BOUNDS.maxLat,
    ].join(','),
  });
  if (Number.isFinite(lat) && Number.isFinite(long)) {
    params.set('lat', String(lat));
    params.set('lon', String(long));
  }

  const data = await fetchJson(`${PHOTON_URL}?${params}`, {
    signal,
    fetchImpl,
  });
  return (data.features || [])
    .map(photonResult)
    .filter(isUsableAutocompleteResult);
};

export default async function geosearchAutocomplete({
  text,
  lat,
  long,
  signal,
  fetchImpl,
} = {}) {
  const params = new URLSearchParams({
    text,
    size: '5',
    'boundary.rect.min_lon': NYC_BOUNDS.minLon,
    'boundary.rect.max_lon': NYC_BOUNDS.maxLon,
    'boundary.rect.min_lat': NYC_BOUNDS.minLat,
    'boundary.rect.max_lat': NYC_BOUNDS.maxLat,
  });
  if (Number.isFinite(lat) && Number.isFinite(long)) {
    params.set('focus.point.lat', String(lat));
    params.set('focus.point.lon', String(long));
  }

  let results = [];
  try {
    const data = await fetchJson(`${AUTOCOMPLETE_URL}?${params}`, {
      signal,
      fetchImpl,
    });
    results = (data.features || [])
      .map(autocompleteResult)
      .filter(isUsableAutocompleteResult);
  } catch (error) {
    if (error.name === 'AbortError') {
      throw error;
    }
    // A city geocoder outage should not take the search box down with it.
    console.error({ feature: 'potholes', error });
  }

  if (results.length > 0) {
    return results;
  }
  return photonAutocomplete({ text, lat, long, signal, fetchImpl });
}
