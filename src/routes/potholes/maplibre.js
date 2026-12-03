// Loaded only in the browser by PotholesMap. maplibre-gl is an ES module and
// touches browser globals at import time, so it must not run during SSR.
import * as maplibregl from 'maplibre-gl';
// The worker is a self-contained ES module; file-loader turns it into a URL
// that MapLibre fetches at map creation.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs';

maplibregl.setWorkerUrl(workerUrl);

export default maplibregl;
