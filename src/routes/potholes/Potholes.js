import React from 'react';
import PropTypes from 'prop-types';
import axios from 'axios';
import exifr from 'exifr/dist/full.umd.js';
import withStyles from 'isomorphic-style-loader/withStyles';
import maplibreStyles from 'maplibre-gl/dist/maplibre-gl.css';
import CommitFooter from '../../components/CommitFooter.js';
import {
  BOROUGH_NAMES,
  CHECK_STATUS_URL,
  DEFAULT_MAP_CENTER,
  JOB_TTL_MS,
  MAX_PHOTOS,
  MAX_PHOTO_BYTES,
  MAX_TOTAL_PHOTO_BYTES,
  MAX_SPECIFIC_LOCATION_LENGTH,
  TERMINAL_STATUSES as TERMINAL_STATUS_LIST,
} from '../../potholes/constants.js';
import {
  readStoredContact,
  writeStoredContact,
} from '../../potholes/contactStorage.js';
import potholeLocationFields from '../../potholes/locationFields.js';
import {
  deleteJobPhotosExcept,
  loadJobPhotos,
  makeThumbnail,
  saveJobPhotos,
} from '../../potholes/photoStore.js';
import PotholesMap from './PotholesMap.js';
import s from './Potholes.css';

const POLL_INTERVAL_MS = 4000;
const STORAGE_KEY = 'reportedWebPotholesJobs';
const HIDE_FAILED_REPORTS_STORAGE_KEY = 'reportedWebPotholesHideFailedReports';
const ANDROID_EXIF_ISSUE_URL =
  'https://github.com/josephfrazier/reported-web/issues/751';

// The page also marks a job interrupted when the server no longer knows it.
const TERMINAL_STATUSES = new Set([...TERMINAL_STATUS_LIST, 'interrupted']);

const isTerminal = job => TERMINAL_STATUSES.has(job.status);
const isActive = job => !isTerminal(job);
// Finished jobs that did not file a report are failures. Active jobs stay
// visible so the user can watch them.
const isFailedReport = job => isTerminal(job) && job.status !== 'done';

// A link to the screenshot endpoint 404s once the queue has dropped the job
// (a restart, or more than 15 minutes after it finished). Only offer the link
// while the screenshot should still be there.
const hasScreenshot = job =>
  Boolean(job.screenshotAt) &&
  job.status !== 'interrupted' &&
  !(job.finishedAt && Date.now() - Number(job.finishedAt) > JOB_TTL_MS);

// From `submitting` onward the final DOT submit may already have been
// clicked, so a job lost to a server restart must not invite a blind retry.
const FINAL_SUBMIT_STEPS = new Set([
  'submitting',
  'capturing_defect_id',
  'uploading_photos',
]);

const STEP_LABELS = {
  queued: 'Waiting in the queue',
  launching_browser: 'Launching the browser',
  loading_form: 'Opening the DOT form',
  filling_form: 'Filling in your contact details',
  solving_captcha: "Solving DOT's captcha",
  advancing_to_location: 'Advancing to the location page',
  filling_location: 'Filling in the pothole location',
  ready_to_submit: 'Form filled, not filed',
  submitting: 'Submitting to NYC DOT',
  capturing_defect_id: 'Capturing the defect ID',
  uploading_photos: 'Attaching your photos',
  done: 'Report filed',
  error: 'Something went wrong',
  captcha_required: 'DOT rejected the automated browser',
  form_rejected: 'DOT rejected the form',
  submitted_unknown: 'Submission status unknown',
  expired: 'The report waited too long',
  interrupted: 'The server restarted before this report finished',
};

const stepLabel = job =>
  STEP_LABELS[job.step] || STEP_LABELS[job.status] || 'Working';

// Where a date or location came from, in Home's wording.
const PROVENANCE_LABELS = {
  default: 'default map location',
  manual: 'manually set',
  photo: 'extracted from photo',
};

const provenanceLabel = provenance =>
  PROVENANCE_LABELS[provenance] || provenance;

const pad = value => String(value).padStart(2, '0');

const dateToString = date =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(
    date.getUTCDate(),
  )}`;

const todayString = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
    now.getDate(),
  )}`;
};

const sortJobs = (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0);

const errorMessage = error =>
  error?.response?.data?.error?.message ||
  (typeof error?.response?.data?.error === 'string'
    ? error.response.data.error
    : null) ||
  error?.message ||
  'Something went wrong.';

const storedJobFields = ({
  id,
  status,
  step,
  createdAt,
  updatedAt,
  finishedAt,
  screenshotAt,
  defectId,
  checkStatusUrl,
  photoAttached,
  dateDetected,
  houseNumber,
  street,
  borough,
  specificLocation,
  possiblyFiled,
  error,
  queuePosition,
}) => ({
  id,
  status,
  step,
  createdAt,
  updatedAt,
  finishedAt,
  screenshotAt,
  defectId,
  checkStatusUrl,
  photoAttached,
  dateDetected,
  houseNumber,
  street,
  borough,
  specificLocation,
  possiblyFiled,
  error,
  queuePosition,
});

const readStoredJobs = userId => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const stored = JSON.parse(raw);
    if (!stored || stored.userId !== userId || !Array.isArray(stored.jobs)) {
      return [];
    }
    return stored.jobs;
  } catch {
    return [];
  }
};

const writeStoredJobs = (userId, jobs) => {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        userId,
        jobs: jobs.slice(0, 10).map(storedJobFields),
      }),
    );
  } catch {
    // A full or blocked localStorage must not break the page.
  }
};

const readHideFailedReports = () => {
  try {
    return (
      window.localStorage.getItem(HIDE_FAILED_REPORTS_STORAGE_KEY) === 'true'
    );
  } catch {
    return false;
  }
};

const writeHideFailedReports = hideFailedReports => {
  try {
    window.localStorage.setItem(
      HIDE_FAILED_REPORTS_STORAGE_KEY,
      hideFailedReports ? 'true' : 'false',
    );
  } catch {
    // A full or blocked localStorage must not break the page.
  }
};

const mergeJobs = (activeJobs, storedJobs) => {
  const activeById = new Map(activeJobs.map(job => [job.id, job]));
  const merged = new Map();

  for (const stored of storedJobs) {
    const active = activeById.get(stored.id);
    if (active) {
      merged.set(active.id, active);
    } else if (isTerminal(stored)) {
      merged.set(stored.id, stored);
    } else {
      const possiblyFiled =
        Boolean(stored.possiblyFiled) || FINAL_SUBMIT_STEPS.has(stored.step);
      merged.set(stored.id, {
        ...stored,
        status: 'interrupted',
        step: 'interrupted',
        possiblyFiled,
        error: possiblyFiled
          ? 'The server restarted during or after the final submit. Check with DOT before submitting again.'
          : 'The server restarted before this report finished. Please try again.',
      });
    }
  }
  for (const active of activeJobs) {
    merged.set(active.id, active);
  }
  return [...merged.values()].sort(sortJobs);
};

// Thumbnails of the photos a finished job attached to DOT. Each thumbnail
// links to the exact file when the store has it. The parent only renders this
// when `photoAttached` is true, so a job whose photos never reached DOT shows
// no images.
class JobPhotos extends React.Component {
  constructor(props) {
    super(props);
    this.mounted = false;
    this.requestId = 0;
    this.state = { photos: [] };
  }

  componentDidMount() {
    this.mounted = true;
    this.load();
  }

  componentWillUnmount() {
    this.mounted = false;
    this.requestId += 1;
    this.releaseUrls();
  }

  load = async () => {
    const { userId, jobId } = this.props;
    this.requestId += 1;
    const { requestId } = this;
    if (!userId || !jobId) {
      return;
    }
    try {
      const { thumbnails, files } = await loadJobPhotos(userId, jobId);
      if (!this.mounted || requestId !== this.requestId) {
        return;
      }
      this.releaseUrls();
      const photos = [];
      const count = Math.max(thumbnails.length, files.length);
      for (let index = 0; index < count; index += 1) {
        const file = files[index];
        const thumbnail = thumbnails[index];
        const image = thumbnail || file;
        if (image) {
          photos.push({
            thumbnailUrl: URL.createObjectURL(image),
            fileUrl: file ? URL.createObjectURL(file) : null,
          });
        }
      }
      this.setState({ photos });
    } catch (error) {
      console.error({ feature: 'potholes', error });
    }
  };

  releaseUrls = () => {
    this.state.photos.forEach(({ thumbnailUrl, fileUrl }) => {
      URL.revokeObjectURL(thumbnailUrl);
      if (fileUrl) {
        URL.revokeObjectURL(fileUrl);
      }
    });
  };

  render() {
    const { photos } = this.state;
    if (photos.length === 0) {
      return null;
    }
    return (
      <ul className={s['job-photos']}>
        {photos.map(({ thumbnailUrl, fileUrl }) => (
          <li key={thumbnailUrl}>
            {fileUrl ? (
              <a
                href={fileUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open the full photo"
              >
                <img
                  src={thumbnailUrl}
                  alt="Pothole attached to the DOT report"
                />
              </a>
            ) : (
              <img
                src={thumbnailUrl}
                alt="Pothole attached to the DOT report"
              />
            )}
          </li>
        ))}
      </ul>
    );
  }
}

JobPhotos.propTypes = {
  userId: PropTypes.string,
  jobId: PropTypes.string.isRequired,
};

JobPhotos.defaultProps = {
  userId: null,
};

// DOT's CheckStatus page has no CORS headers and is an ASP.NET postback
// form, so the server looks the status up and this only displays it.
class DefectStatus extends React.Component {
  constructor(props) {
    super(props);
    this.mounted = false;
    this.state = { details: null, error: null };
  }

  componentDidMount() {
    this.mounted = true;
    this.load();
  }

  componentWillUnmount() {
    this.mounted = false;
  }

  load = async () => {
    const { defectId } = this.props;
    try {
      const { data } = await axios.get(
        `/api/potholes/defects/${encodeURIComponent(defectId)}/status`,
      );
      if (this.mounted) {
        this.setState({ details: data, error: null });
      }
    } catch (error) {
      if (this.mounted) {
        this.setState({ details: null, error: errorMessage(error) });
      }
      if (error.response?.status !== 404) {
        console.error({ feature: 'potholes', error });
      }
    }
  };

  render() {
    const { details, error } = this.state;
    if (details) {
      return (
        <dl className={s['job-status']}>
          <dt>Type:</dt>
          <dd>{details.type || '—'}</dd>
          <dt>Status:</dt>
          <dd>{details.status || '—'}</dd>
          <dt>Action Taken:</dt>
          <dd>{details.actionTaken || '—'}</dd>
        </dl>
      );
    }
    if (error) {
      return <p className={s.hint}>{error}</p>;
    }
    return null;
  }
}

DefectStatus.propTypes = {
  defectId: PropTypes.string.isRequired,
};

class Potholes extends React.Component {
  static propTypes = {
    commitHash: PropTypes.string,
    initialState: PropTypes.object,
  };

  static defaultProps = {
    commitHash: null,
    initialState: null,
  };

  constructor(props) {
    super(props);
    const initial = props.initialState || {};
    this.state = {
      loggedIn: Boolean(initial.loginSuccessful),
      sessionUserId: null,
      email: initial.email || '',
      password: '',
      isLoggingIn: false,
      loginError: null,

      FirstName: initial.FirstName || '',
      LastName: initial.LastName || '',
      Phone: initial.Phone || '',

      photos: [],
      photoExifWarning: null,
      dateDetected: '',
      dateProvenance: '',
      houseNumber: '',
      street: '',
      borough: '',
      specificLocation: '',

      mapCenter: null,
      mapTouched: false,
      locationProvenance: '',
      locationAddress: '',
      locationError: null,
      isLocating: false,

      isSubmitting: false,
      submitError: null,
      submitNotice: null,

      jobs: [],
      hideFailedReports: false,
    };
    this.mounted = false;
    this.pollTimer = null;
    this.pollBusy = false;
    this.mapRef = null;
    this.locationRequestId = 0;
    this.initialLocationRequested = false;
  }

  componentDidMount() {
    this.mounted = true;
    if (readHideFailedReports()) {
      this.setState({ hideFailedReports: true });
    }
    this.loadSession();
    if (this.state.loggedIn) {
      this.loadInitialLocation();
    }
  }

  componentWillUnmount() {
    this.mounted = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.state.photos.forEach(photo => URL.revokeObjectURL(photo.previewUrl));
  }

  setSubmitError = message => {
    this.setState({ submitError: message, submitNotice: null });
  };

  handleChange = event => {
    const { name, value } = event.target;
    this.setState({ [name]: value }, this.persistContact);
  };

  handleHideFailedReports = event => {
    const { checked } = event.target;
    this.setState({ hideFailedReports: checked });
    writeHideFailedReports(checked);
  };

  handleDateChange = event => {
    const { value } = event.target;
    this.setState({
      dateDetected: value,
      dateProvenance: value ? 'manual' : '',
    });
  };

  persistContact = () => {
    const { sessionUserId, FirstName, LastName, email, Phone } = this.state;
    if (!sessionUserId) {
      return;
    }
    writeStoredContact(sessionUserId, { FirstName, LastName, email, Phone });
  };

  loadSession = async () => {
    try {
      const { data } = await axios.get('/api/potholes/session');
      if (!this.mounted) {
        return false;
      }
      // The request log has only an IP; this gives Sentry a stable id for
      // counting unique signed-in visitors.
      console.info({
        feature: 'potholes',
        event: 'page_view',
        route: '/potholes',
        userId: data.id,
      });
      const storedContact = readStoredContact(data.id);
      this.setState(state => ({
        loggedIn: true,
        sessionUserId: data.id,
        ...(storedContact || {
          email: data.email || state.email,
          FirstName: data.FirstName || state.FirstName,
          LastName: data.LastName || state.LastName,
          Phone: data.Phone || state.Phone,
        }),
      }));
      this.loadInitialLocation();
      await this.loadJobs(data.id);
      return true;
    } catch (error) {
      if (!this.mounted) {
        return false;
      }
      if (error.response?.status === 401) {
        this.setState({ loggedIn: false, sessionUserId: null });
        return false;
      }
      this.setSubmitError(errorMessage(error));
      return false;
    }
  };

  loadJobs = async userId => {
    const stored = readStoredJobs(userId);
    let active = [];
    try {
      const { data } = await axios.get('/api/potholes/jobs/active');
      active = data.jobs || [];
    } catch (error) {
      if (error.response?.status === 401) {
        this.setState({ loggedIn: false, sessionUserId: null });
        return;
      }
      console.error({ feature: 'potholes', error });
    }
    this.setState({ jobs: mergeJobs(active, stored) }, () => {
      this.persistJobs();
      this.startPolling();
    });
  };

  startPolling = () => {
    if (this.pollTimer || !this.state.jobs.some(isActive)) {
      return;
    }
    this.pollTimer = setInterval(this.pollJobs, POLL_INTERVAL_MS);
    this.pollJobs();
  };

  pollJobs = async () => {
    if (this.pollBusy) {
      return;
    }
    const active = this.state.jobs.filter(isActive);
    if (active.length === 0) {
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      return;
    }

    this.pollBusy = true;
    try {
      const updated = await Promise.all(
        active.map(async job => {
          try {
            const { data } = await axios.get(`/api/potholes/jobs/${job.id}`);
            return data.job;
          } catch (error) {
            if (error.response?.status === 404) {
              return {
                ...job,
                status: 'interrupted',
                step: 'interrupted',
                error:
                  'The server restarted before this report finished. Please try again.',
              };
            }
            if (error.response?.status === 401) {
              throw error;
            }
            console.error({ feature: 'potholes', error });
            return job;
          }
        }),
      );
      if (!this.mounted) {
        return;
      }
      this.setState(
        state => {
          const byId = new Map(state.jobs.map(job => [job.id, job]));
          updated.forEach(job => byId.set(job.id, job));
          return { jobs: [...byId.values()].sort(sortJobs) };
        },
        () => {
          this.persistJobs();
          if (!this.state.jobs.some(isActive) && this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
          }
        },
      );
    } catch (error) {
      if (error.response?.status === 401 && this.mounted) {
        this.setState({ loggedIn: false, sessionUserId: null });
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
      }
    } finally {
      this.pollBusy = false;
    }
  };

  persistJobs = () => {
    const { sessionUserId, jobs } = this.state;
    if (sessionUserId) {
      writeStoredJobs(sessionUserId, jobs);
      this.pruneStoredPhotos();
    }
  };

  // eslint-disable-next-line class-methods-use-this -- only module helpers
  persistJobPhotos = async (userId, jobId, photos) => {
    const files = photos.map(photo => photo.file);
    try {
      const thumbnails = await Promise.all(
        files.map(file => makeThumbnail(file)),
      );
      try {
        await saveJobPhotos(userId, jobId, { files, thumbnails });
      } catch (error) {
        // The exact files can exceed the storage quota. Keep the small
        // thumbnails so the job list still shows the photos.
        console.error({ feature: 'potholes', error });
        const successful = thumbnails.filter(Boolean);
        if (successful.length > 0) {
          await saveJobPhotos(userId, jobId, {
            files: [],
            thumbnails: successful,
          });
        }
      }
    } catch (error) {
      console.error({ feature: 'potholes', error });
    }
  };

  // Keep the photos for active jobs and for jobs whose photos reached DOT.
  // A finished job that never attached them cannot show them later.
  pruneStoredPhotos = () => {
    const { sessionUserId, jobs } = this.state;
    if (!sessionUserId) {
      return;
    }
    const keep = jobs
      .filter(job => !isTerminal(job) || job.photoAttached === true)
      .map(job => job.id);
    deleteJobPhotosExcept(sessionUserId, keep).catch(error => {
      console.error({ feature: 'potholes', error });
    });
  };

  addJob = (job, fallbackId) => {
    const withId = { ...job, id: job.id || fallbackId };
    this.setState(
      state => ({
        jobs: [
          withId,
          ...state.jobs.filter(existing => existing.id !== withId.id),
        ].sort(sortJobs),
        submitNotice: 'Report queued. You can watch its progress above.',
      }),
      () => {
        // The job list sits above the form; bring the queued report into
        // view without a manual scroll.
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        this.persistJobs();
        this.startPolling();
      },
    );
  };

  handleLogIn = async event => {
    event.preventDefault();
    this.setState({ isLoggingIn: true, loginError: null });
    try {
      await axios.post('/api/logIn', {
        email: this.state.email,
        password: this.state.password,
      });
      const loaded = await this.loadSession();
      if (!this.mounted) {
        return;
      }
      this.setState({
        isLoggingIn: false,
        password: '',
        loginError: loaded ? null : 'Could not load your session.',
      });
    } catch (error) {
      if (this.mounted) {
        this.setState({ isLoggingIn: false, loginError: errorMessage(error) });
      }
    }
  };

  handlePhotoInput = async event => {
    const files = Array.from(event.target.files || []);
    await this.addPhotos(files);
  };

  handlePhotoInputRef = input => {
    this.photoInput = input;
    if (this.photoInput && this.state.photos.length === 0) {
      // A browser can restore a file input's filename after a reload without
      // the file itself. The photo list is the source of truth, so clear the
      // label when there is no photo to match it.
      this.photoInput.value = '';
    }
  };

  // The native file input names its own `files`, not the photos state. Set
  // both from the same list so the input's label and the thumbnails agree.
  syncPhotoInput = () => {
    const input = this.photoInput;
    if (!input || typeof DataTransfer === 'undefined') {
      return;
    }
    try {
      const transfer = new DataTransfer();
      this.state.photos.forEach(photo => transfer.items.add(photo.file));
      input.files = transfer.files;
    } catch (error) {
      console.error({ feature: 'potholes', error });
    }
  };

  // eslint-disable-next-line class-methods-use-this -- reads the file only
  readPhoto = async file => {
    const [parsed, gps] = await Promise.all([
      exifr.parse(file, ['CreateDate']).catch(() => null),
      exifr.gps(file).catch(() => null),
    ]);
    const createDate = parsed?.CreateDate;
    return {
      date:
        createDate instanceof Date && !Number.isNaN(createDate.valueOf())
          ? dateToString(createDate)
          : null,
      gps:
        gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)
          ? gps
          : null,
    };
  };

  // Resolve the map's starting point on load so the DOT location is visible
  // before the user moves anything. It does not mark the map as touched, so a
  // photo's GPS can still replace it.
  loadInitialLocation = () => {
    if (
      this.initialLocationRequested ||
      this.state.mapTouched ||
      this.state.locationAddress
    ) {
      return;
    }
    this.initialLocationRequested = true;
    this.setMapLocation({
      latitude: DEFAULT_MAP_CENTER.lat,
      longitude: DEFAULT_MAP_CENTER.lng,
      provenance: 'default',
      touch: false,
    });
  };

  // The map is the only location input: a search result, a clicked point, a
  // map drag, or a photo's GPS all give coordinates. The reverse geosearch
  // turns those into the city's official house number, street, and borough,
  // which is what DOT's form needs. `address` is only a hint for choosing
  // among the city's features; the DOT fields always come from its response.
  setMapLocation = async ({
    latitude,
    longitude,
    address,
    provenance = 'manual',
    touch = true,
  }) => {
    const requestId = this.locationRequestId + 1;
    this.locationRequestId = requestId;
    this.setState({
      mapCenter: { lat: latitude, lng: longitude },
      ...(touch ? { mapTouched: true } : {}),
      locationProvenance: provenance,
      isLocating: true,
      locationError: null,
      houseNumber: '',
      street: '',
      borough: '',
      locationAddress: '',
    });

    try {
      const { data } = await axios.post('/api/geosearch', {
        lat: latitude,
        long: longitude,
        address,
      });
      const fields = potholeLocationFields(data.features || []);
      if (!this.mounted || requestId !== this.locationRequestId) {
        return;
      }
      if (!fields) {
        this.setState({
          isLocating: false,
          locationError:
            'Could not find a street address at that spot. Try another location.',
        });
        return;
      }
      const { address: locationAddress, ...dotFields } = fields;
      this.setState({
        ...dotFields,
        locationAddress,
        isLocating: false,
        locationError: null,
      });
    } catch (error) {
      if (!this.mounted || requestId !== this.locationRequestId) {
        return;
      }
      console.error({ feature: 'potholes', error });
      this.setState({
        isLocating: false,
        locationError: 'Could not look up that location. Please try again.',
      });
    }
  };

  handleMapRef = mapRef => {
    this.mapRef = mapRef;
  };

  handleMapClick = ({ latitude, longitude }) => {
    this.setMapLocation({ latitude, longitude });
  };

  handleMapDragEnd = () => {
    if (!this.mapRef) {
      return;
    }
    const center = this.mapRef.getCenter();
    this.setMapLocation({
      latitude: center.lat,
      longitude: center.lng,
    });
  };

  // The autocomplete result only locates the point. DOT's house number,
  // street, and borough always come from the reverse geosearch below, even
  // when the suggestion came from Photon rather than the city index.
  handlePlaceSelected = ({ latitude, longitude, name, label }) => {
    // Only send an address-like selection. A venue such as "City Hall" can
    // match the venue itself, which has no house number, while DOT needs a
    // street address; without it, the pin and PAD supply the nearest one.
    const selectedAddress = [name, label]
      .filter(Boolean)
      .find(value => /^\d/.test(value.trim()));
    this.setMapLocation({
      latitude,
      longitude,
      address: selectedAddress,
    });
  };

  addPhotos = async files => {
    const remaining = MAX_PHOTOS - this.state.photos.length;
    if (remaining <= 0) {
      this.setSubmitError(`You can add up to ${MAX_PHOTOS} photos.`);
      return;
    }

    let usedBytes = this.state.photos.reduce(
      (total, photo) => total + photo.file.size,
      0,
    );
    let photoError = null;
    const accepted = [];
    for (const file of files.slice(0, remaining)) {
      if (!file.type.startsWith('image/')) {
        photoError = 'Only photos can be added.';
      } else if (file.size > MAX_PHOTO_BYTES) {
        photoError = 'Each photo must be under 20 MB.';
      } else if (usedBytes + file.size > MAX_TOTAL_PHOTO_BYTES) {
        photoError = 'The photos must total 20 MB or less.';
      } else {
        accepted.push({ file, previewUrl: URL.createObjectURL(file) });
        usedBytes += file.size;
      }
    }
    if (photoError) {
      this.setSubmitError(photoError);
    }
    if (accepted.length === 0) {
      return;
    }

    this.setState(
      state => ({
        photos: [...state.photos, ...accepted],
        ...(photoError ? {} : { submitError: null }),
      }),
      () => this.syncPhotoInput(),
    );

    let hasDate = false;
    let hasGps = false;
    for (const photo of accepted) {
      // eslint-disable-next-line no-await-in-loop
      const { date, gps } = await this.readPhoto(photo.file);
      if (!this.mounted) {
        return;
      }
      if (date) {
        hasDate = true;
        this.setState(state => {
          if (state.dateDetected && date >= state.dateDetected) {
            return null;
          }
          return { dateDetected: date, dateProvenance: 'photo' };
        });
      }
      if (gps) {
        hasGps = true;
        if (!this.state.mapTouched) {
          // eslint-disable-next-line no-await-in-loop
          await this.setMapLocation({ ...gps, provenance: 'photo' });
        }
      }
    }

    this.setState(state => {
      const missingDate = !hasDate && !state.dateDetected;
      // A GPS read fills the location only until the user picks one; once
      // the map has a manual or photo location there is no value to warn
      // about losing.
      const missingLocation =
        !hasGps &&
        state.locationProvenance !== 'manual' &&
        state.locationProvenance !== 'photo';
      if (!missingDate && !missingLocation) {
        return { photoExifWarning: null };
      }
      return { photoExifWarning: { missingDate, missingLocation } };
    });
  };

  removePhoto = index => {
    this.setState(
      state => {
        const photo = state.photos[index];
        if (photo) {
          URL.revokeObjectURL(photo.previewUrl);
        }
        const photos = state.photos.filter((_, i) => i !== index);
        return {
          photos,
          ...(photos.length === 0 ? { photoExifWarning: null } : {}),
        };
      },
      () => this.syncPhotoInput(),
    );
  };

  handleSubmit = async event => {
    event.preventDefault();
    const {
      photos,
      dateDetected,
      houseNumber,
      street,
      borough,
      FirstName,
      LastName,
      email,
      Phone,
      specificLocation,
    } = this.state;

    const missing = [];
    if (photos.length === 0) missing.push('at least one photo');
    if (!dateDetected) missing.push('the date detected');
    if (!houseNumber || !street || !borough) {
      missing.push('the pothole location');
    }
    if (!FirstName.trim()) missing.push('your first name');
    if (!LastName.trim()) missing.push('your last name');
    if (!email.trim()) missing.push('your email');
    if (missing.length > 0) {
      this.setSubmitError(`Please provide ${missing.join(', ')}.`);
      return;
    }
    const totalBytes = photos.reduce(
      (total, photo) => total + photo.file.size,
      0,
    );
    if (totalBytes > MAX_TOTAL_PHOTO_BYTES) {
      this.setSubmitError('The photos must total 20 MB or less.');
      return;
    }
    if (Phone && Phone.replace(/\D/g, '').length !== 10) {
      this.setSubmitError(
        'The phone number must contain 10 digits, or be left blank.',
      );
      return;
    }

    this.setState({
      isSubmitting: true,
      submitError: null,
      submitNotice: null,
    });

    try {
      const attachments = [];
      for (const photo of photos) {
        // Read the file into a new File before sending it: handing the
        // network the input's File can produce an empty body on some Safari
        // versions (the same reason Home's inMemoryAttachment exists).
        // eslint-disable-next-line no-await-in-loop
        const buffer = await photo.file.arrayBuffer();
        const copy = new File([buffer], photo.file.name, {
          type: photo.file.type,
        });
        const formData = new FormData();
        formData.append('attachmentData', copy);
        // eslint-disable-next-line no-await-in-loop
        const { data } = await axios.post('/api/uploadAttachment', formData);
        attachments.push({
          id: data.id,
          name: photo.file.name,
          type: photo.file.type,
        });
      }

      const { data } = await axios.post('/api/potholes/jobs', {
        FirstName,
        LastName,
        email,
        phone: Phone,
        dateDetected,
        houseNumber,
        street,
        borough,
        specificLocation,
        attachments,
      });

      const jobId = data.job?.id || data.jobId;
      const { sessionUserId } = this.state;
      if (jobId && sessionUserId) {
        this.persistJobPhotos(sessionUserId, jobId, photos);
      }

      photos.forEach(photo => URL.revokeObjectURL(photo.previewUrl));
      this.locationRequestId += 1;
      this.setState(
        {
          photos: [],
          photoExifWarning: null,
          dateDetected: '',
          dateProvenance: '',
          houseNumber: '',
          street: '',
          borough: '',
          specificLocation: '',
          // Start the next report at the default view, so the map does not
          // look like it already holds the next pothole's location.
          mapCenter: {
            lat: DEFAULT_MAP_CENTER.lat,
            lng: DEFAULT_MAP_CENTER.lng,
          },
          mapTouched: false,
          locationProvenance: '',
          locationAddress: '',
          locationError: null,
          isLocating: false,
          isSubmitting: false,
        },
        () => {
          this.syncPhotoInput();
          this.addJob(data.job, data.jobId);
        },
      );
    } catch (error) {
      if (error.response?.status === 409 && error.response.data?.jobId) {
        this.setState({ isSubmitting: false }, () =>
          this.addJob(error.response.data.job, error.response.data.jobId),
        );
        return;
      }
      if (error.response?.status === 401) {
        this.setState({
          isSubmitting: false,
          loggedIn: false,
          sessionUserId: null,
        });
        return;
      }
      this.setState({ isSubmitting: false, submitError: errorMessage(error) });
    }
  };

  renderJob = job => {
    const active = isActive(job);
    const { status } = job;
    const address = [job.houseNumber, job.street].filter(Boolean).join(' ');
    const borough = BOROUGH_NAMES[job.borough];
    let className = s.job;
    if (status === 'done') {
      className = `${s.job} ${s['job-done']}`;
    } else if (
      status === 'ready_to_submit' ||
      status === 'captcha_required' ||
      status === 'submitted_unknown'
    ) {
      className = `${s.job} ${s['job-warning']}`;
    } else if (
      status === 'error' ||
      status === 'form_rejected' ||
      status === 'expired' ||
      status === 'interrupted'
    ) {
      className = `${s.job} ${s['job-error']}`;
    }

    return (
      <div key={job.id} className={className}>
        <h3>
          {active && <span className={s.spinner} />}
          {stepLabel(job)}
        </h3>
        {(job.dateDetected || address) && (
          <p className={s['job-summary']}>
            {job.dateDetected && <>Date detected: {job.dateDetected}</>}
            {job.dateDetected && address && ' · '}
            {address}
            {address && borough ? `, ${borough}` : ''}
          </p>
        )}
        {job.specificLocation && (
          <p className={s['job-summary']}>
            Specific location: {job.specificLocation}
          </p>
        )}
        {active && job.queuePosition ? (
          <p>Queue position: {job.queuePosition}</p>
        ) : null}
        {job.defectId && status !== 'done' && (
          <>
            <p>Report filed with NYC DOT.</p>
            <p>
              Defect ID: <strong>{job.defectId}</strong>
            </p>
            <DefectStatus defectId={job.defectId} />
            <p>
              <a
                href={job.checkStatusUrl || CHECK_STATUS_URL}
                target="_blank"
                rel="noreferrer"
              >
                Check the repair status
              </a>
            </p>
            {job.step === 'uploading_photos' && (
              <p>Your photos are still uploading.</p>
            )}
          </>
        )}
        {active && job.screenshotAt && (
          <a
            href={`/api/potholes/jobs/${job.id}/screenshot`}
            target="_blank"
            rel="noreferrer"
          >
            <img
              className={s['job-screenshot']}
              src={`/api/potholes/jobs/${job.id}/screenshot?v=${job.screenshotAt}`}
              alt={`The DOT page at step ${stepLabel(job)}`}
              onError={event => {
                const link = event.currentTarget.parentElement;
                if (link) {
                  link.style.display = 'none';
                }
              }}
            />
          </a>
        )}
        {status === 'ready_to_submit' && (
          <p>
            We filled the DOT form but did not file it. This deployment is in
            test mode, so no pothole report was created.
          </p>
        )}
        {status === 'done' && (
          <>
            <p>Report filed with NYC DOT.</p>
            {job.defectId && (
              <p>
                Defect ID: <strong>{job.defectId}</strong>
              </p>
            )}
            {job.defectId && <DefectStatus defectId={job.defectId} />}
            <p>
              <a
                href={job.checkStatusUrl || CHECK_STATUS_URL}
                target="_blank"
                rel="noreferrer"
              >
                Check the repair status
              </a>
            </p>
            {job.photoAttached === true && (
              <>
                <p>Your photos were uploaded to DOT&apos;s attachment page.</p>
                <JobPhotos
                  key={`${this.state.sessionUserId}:${job.id}`}
                  userId={this.state.sessionUserId}
                  jobId={job.id}
                />
              </>
            )}
            {job.photoAttached === false && (
              <p>Your photos were not attached to the report.</p>
            )}
            {job.photoAttached !== true && job.photoAttached !== false && (
              <p>We couldn&apos;t confirm whether your photos were attached.</p>
            )}
          </>
        )}
        {status === 'submitted_unknown' && (
          <p>
            We may have filed the report, but could not capture a defect ID.
            Check with DOT before submitting again.
          </p>
        )}
        {status === 'captcha_required' && (
          <p>
            DOT&apos;s captcha rejected the automated browser. Please try again
            later.
          </p>
        )}
        {status === 'interrupted' && (
          <p>
            {job.possiblyFiled
              ? 'The server restarted during or after the final submit. Check with DOT before submitting again.'
              : 'The server restarted before this report finished. Please try again.'}
          </p>
        )}
        {job.error && status !== 'done' && status !== 'interrupted' && (
          <p className={s.error}>{job.error}</p>
        )}
        {hasScreenshot(job) && (
          <p>
            <a
              href={`/api/potholes/jobs/${job.id}/screenshot`}
              target="_blank"
              rel="noreferrer"
            >
              View the last DOT page
            </a>
          </p>
        )}
      </div>
    );
  };

  renderLogin = () => (
    <section className={s.card}>
      <h2>Log in to report a pothole</h2>
      <p className={s.hint}>
        Pothole reports are filed with NYC DOT using the contact details on your
        account.
      </p>
      <form onSubmit={this.handleLogIn}>
        <div className={s.field}>
          <label htmlFor="potholes-email">
            Email
            <input
              id="potholes-email"
              name="email"
              type="email"
              autoComplete="email"
              value={this.state.email}
              onChange={this.handleChange}
              required
            />
          </label>
        </div>
        <div className={s.field}>
          <label htmlFor="potholes-password">
            Password
            <input
              id="potholes-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={this.state.password}
              onChange={this.handleChange}
              required
            />
          </label>
        </div>
        <button
          className={s['login-button']}
          type="submit"
          disabled={this.state.isLoggingIn}
        >
          {this.state.isLoggingIn ? 'Logging in…' : 'Log in'}
        </button>
        {this.state.loginError && (
          <p className={s.error} role="alert">
            {this.state.loginError}
          </p>
        )}
      </form>
      <p className={s['login-links']}>
        New to Reported?{' '}
        <a href="/">
          Create an account or reset your password on the home page.
        </a>
      </p>
    </section>
  );

  renderForm = () => {
    const {
      photos,
      photoExifWarning,
      dateDetected,
      dateProvenance,
      specificLocation,
      FirstName,
      LastName,
      email,
      Phone,
      mapCenter,
      locationAddress,
      locationProvenance,
      locationError,
      isLocating,
      isSubmitting,
      submitError,
      submitNotice,
    } = this.state;

    const missingDate = Boolean(photoExifWarning?.missingDate && !dateDetected);
    const missingLocation = Boolean(
      photoExifWarning?.missingLocation &&
      locationProvenance !== 'manual' &&
      locationProvenance !== 'photo',
    );
    let missingPhotoValues = null;
    if (missingDate && missingLocation) {
      missingPhotoValues = 'date or location';
    } else if (missingDate) {
      missingPhotoValues = 'date';
    } else if (missingLocation) {
      missingPhotoValues = 'location';
    }

    return (
      <form onSubmit={this.handleSubmit}>
        <fieldset className={s.section}>
          <legend>Photo</legend>
          <div className={s.field}>
            <label htmlFor="potholes-photos">
              Pothole photo
              <input
                id="potholes-photos"
                className={s['photo-input']}
                type="file"
                accept="image/*"
                multiple
                ref={this.handlePhotoInputRef}
                onChange={this.handlePhotoInput}
                disabled={photos.length >= MAX_PHOTOS || isSubmitting}
              />
            </label>
            <span className={s.hint}>
              Add 1–3 photos. The date comes from the photo&apos;s EXIF data
              when it has any, and so does the location if you haven&apos;t
              picked one on the map yet. Each photo can be up to 20 MB, and all
              photos must total 20 MB or less.
            </span>
          </div>
          {photos.length > 0 && (
            <ul className={s['photo-grid']}>
              {photos.map((photo, index) => (
                <li key={photo.previewUrl} className={s.photo}>
                  <a
                    href={photo.previewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open the full photo"
                  >
                    <img src={photo.previewUrl} alt="Selected pothole" />
                  </a>
                  <button
                    type="button"
                    onClick={() => this.removePhoto(index)}
                    aria-label="Remove photo"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          {missingPhotoValues && (
            <p className={s.warning} role="status">
              Could not read the {missingPhotoValues} from the photo&apos;s EXIF
              data. It may have been stripped by Android (see{' '}
              <a
                href={ANDROID_EXIF_ISSUE_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                issue 751
              </a>{' '}
              for details). Enter the missing values manually.
            </p>
          )}
        </fieldset>

        <fieldset className={s.section}>
          <legend>Where and when</legend>
          <div className={s.field}>
            <label htmlFor="potholes-date">
              Date detected
              {dateProvenance && (
                <span className={s.provenance}>
                  {' '}
                  ({provenanceLabel(dateProvenance)})
                </span>
              )}
              <input
                id="potholes-date"
                type="date"
                name="dateDetected"
                max={todayString()}
                value={dateDetected}
                onChange={this.handleDateChange}
                required
              />
            </label>
          </div>
          <div className={s.field}>
            <span className={s['field-label']}>Pothole location</span>
            <div className={s.map}>
              <PotholesMap
                center={mapCenter}
                onRef={this.handleMapRef}
                onMapClick={this.handleMapClick}
                onDragEnd={this.handleMapDragEnd}
                onPlaceSelected={this.handlePlaceSelected}
              />
            </div>
            <span className={s.hint}>
              Search for an address, click the map, or drag the map to move the
              pin. The city&apos;s address directory fills in the house number,
              street, and borough DOT needs.
            </span>
          </div>
          {isLocating && (
            <p className={s['location-loading']} role="status">
              <span className={s.spinner} aria-hidden="true" />
              Looking up the DOT location…
            </p>
          )}
          {!isLocating && locationAddress && (
            <p className={s['location-summary']}>
              DOT location: <strong>{locationAddress}</strong>
              {locationProvenance && (
                <span className={s.provenance}>
                  {' '}
                  ({provenanceLabel(locationProvenance)})
                </span>
              )}
            </p>
          )}
          {!isLocating && locationError && (
            <p className={s.error} role="alert">
              {locationError}
            </p>
          )}
          <div className={s.field}>
            <label htmlFor="potholes-specific-location">
              Specific location (optional)
              <input
                id="potholes-specific-location"
                name="specificLocation"
                type="text"
                maxLength={MAX_SPECIFIC_LOCATION_LENGTH}
                placeholder="Opposite 55 Water Street"
                value={specificLocation}
                onChange={this.handleChange}
              />
            </label>
          </div>
        </fieldset>

        <fieldset className={s.section}>
          <legend>Your contact details</legend>
          <div className={s['field-row']}>
            <div className={s.field}>
              <label htmlFor="potholes-first-name">
                First name
                <input
                  id="potholes-first-name"
                  name="FirstName"
                  type="text"
                  autoComplete="given-name"
                  value={FirstName}
                  onChange={this.handleChange}
                  required
                />
              </label>
            </div>
            <div className={s.field}>
              <label htmlFor="potholes-last-name">
                Last name
                <input
                  id="potholes-last-name"
                  name="LastName"
                  type="text"
                  autoComplete="family-name"
                  value={LastName}
                  onChange={this.handleChange}
                  required
                />
              </label>
            </div>
          </div>
          <div className={s['field-row']}>
            <div className={s.field}>
              <label htmlFor="potholes-contact-email">
                Email
                <input
                  id="potholes-contact-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={this.handleChange}
                  required
                />
              </label>
            </div>
            <div className={s.field}>
              <label htmlFor="potholes-phone">
                Phone (optional)
                <input
                  id="potholes-phone"
                  name="Phone"
                  type="tel"
                  autoComplete="tel"
                  value={Phone}
                  onChange={this.handleChange}
                />
              </label>
            </div>
          </div>
        </fieldset>

        <div className={s.actions}>
          <button className={s.submit} type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Submitting…' : 'Submit pothole report'}
          </button>
          {submitNotice && <span className={s.notice}>{submitNotice}</span>}
        </div>
        {submitError && (
          <p className={s.error} role="alert">
            {submitError}
          </p>
        )}
      </form>
    );
  };

  renderReports = () => {
    const { jobs, hideFailedReports } = this.state;
    if (jobs.length === 0) {
      return null;
    }
    const hasFailedReports = jobs.some(isFailedReport);
    const visibleJobs = hideFailedReports
      ? jobs.filter(job => !isFailedReport(job))
      : jobs;
    return (
      <section className={s.card}>
        <div className={s['job-list-header']}>
          <h2>Your pothole reports</h2>
          {hasFailedReports && (
            <label
              className={s['job-filter']}
              htmlFor="potholes-hide-failed-reports"
            >
              <input
                id="potholes-hide-failed-reports"
                type="checkbox"
                name="hideFailedReports"
                checked={hideFailedReports}
                onChange={this.handleHideFailedReports}
              />
              Hide failed reports
            </label>
          )}
        </div>
        {visibleJobs.length > 0 ? (
          <div className={s['job-list']}>
            {visibleJobs.map(job => this.renderJob(job))}
          </div>
        ) : (
          <p className={s.hint}>Failed reports are hidden.</p>
        )}
      </section>
    );
  };

  render() {
    const { loggedIn, jobs } = this.state;
    const activeJobs = jobs.filter(isActive);

    return (
      <div className={s.root}>
        <header className={s.intro}>
          <h1>Report a pothole</h1>
          <p>
            We fill{' '}
            <a href="https://a841-dotvweb01.nyc.gov/potholeform/ViewController/CreateComplaint.aspx">
              the NYC DOT pothole form
            </a>{' '}
            for you and return the defect ID you can use to{' '}
            <a href="https://a841-dotvweb01.nyc.gov/Potholeform/ViewController/CheckStatus.aspx">
              check the repair status
            </a>
            . Your report is filed with DOT; nothing is saved to Reported.
          </p>
        </header>

        {!loggedIn ? (
          this.renderLogin()
        ) : (
          <>
            {this.renderReports()}
            <section className={s.card}>
              <h2>New pothole report</h2>
              {activeJobs.length > 0 && (
                <p className={s.hint}>
                  A report is already in progress. Submitting another will
                  resume it until it finishes.
                </p>
              )}
              {this.renderForm()}
            </section>
          </>
        )}
        <CommitFooter commitHash={this.props.commitHash} />
      </div>
    );
  }
}

export { DefectStatus, isFailedReport };

export default withStyles(maplibreStyles, s)(Potholes);
