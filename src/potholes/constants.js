// Values the pothole page and the pothole server code must agree on. Keep
// this module free of Node and browser APIs so both bundles can import it.

export const CHECK_STATUS_URL =
  'https://a841-dotvweb01.nyc.gov/Potholeform/ViewController/CheckStatus.aspx';

// How long the queue keeps a finished job, and with it its last screenshot.
export const JOB_TTL_MS = 15 * 60 * 1000;

export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 20 * 1000 * 1000;
// DOT's attachment page caps the whole upload, not just each file.
export const MAX_TOTAL_PHOTO_BYTES = 20 * 1000 * 1000;
export const MAX_SPECIFIC_LOCATION_LENGTH = 50;

// Where the map starts before the user picks a location. The page resolves
// this point on load so the DOT location is visible immediately.
export const DEFAULT_MAP_CENTER = { lat: 40.7128, lng: -74.006 };

export const BOROUGH_NAMES = {
  1: 'Manhattan',
  2: 'Bronx',
  3: 'Brooklyn',
  4: 'Queens',
  5: 'Staten Island',
};

// Statuses the driver and queue can finish with. The page adds `interrupted`
// for a job the server no longer knows about (a restart).
export const TERMINAL_STATUSES = [
  'done',
  'ready_to_submit',
  'captcha_required',
  'form_rejected',
  'submitted_unknown',
  'error',
  'expired',
];
