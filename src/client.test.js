/**
 * @jest-environment jsdom
 */

import ReactDOM from 'react-dom';

import router from './router.js';

jest.mock('./router.js', () => ({
  __esModule: true,
  default: { resolve: jest.fn() },
}));

jest.mock('./components/App.js', () => ({
  __esModule: true,
  default: ({ children }) => children,
}));

jest.mock('react-dom', () => ({
  __esModule: true,
  default: {
    hydrate: jest.fn(),
    render: jest.fn(),
  },
}));

jest.mock('@sentry/browser', () => {
  const scope = {
    setTags: jest.fn(),
    setAttributes: jest.fn(),
  };
  return {
    __esModule: true,
    init: jest.fn(),
    consoleLoggingIntegration: jest.fn(),
    getGlobalScope: jest.fn(() => scope),
  };
});

let history;

function flushPromises() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function loadClientWith({ dev, sentryDsn, reviewAppBranch, reviewAppPrUrl }) {
  // eslint-disable-next-line no-underscore-dangle
  const previousDev = global.__DEV__;
  // eslint-disable-next-line no-underscore-dangle
  global.__DEV__ = dev;
  window.App = { sentryDsn, reviewAppBranch, reviewAppPrUrl };
  let sentry;
  try {
    jest.isolateModules(() => {
      // eslint-disable-next-line global-require
      sentry = require('@sentry/browser');
      // eslint-disable-next-line global-require
      require('./client.js');
    });
  } finally {
    // eslint-disable-next-line no-underscore-dangle
    global.__DEV__ = previousDev;
    window.App = {};
  }
  return sentry;
}

beforeAll(async () => {
  // The webpack build replaces `process.env.BROWSER` with `true` in the
  // client bundle, and `src/history.js` creates the browser history only
  // when it is set.
  process.env.BROWSER = '1';
  global.fetch = jest.fn();
  window.App = {};

  // eslint-disable-next-line global-require
  history = require('./history.js').default;

  router.resolve.mockImplementation(() =>
    Promise.resolve({ component: () => null }),
  );

  // Load the client only now, so it sees the browser history and the
  // `window.App` values above.
  // eslint-disable-next-line global-require
  require('./client.js');

  await flushPromises();
});

afterAll(() => {
  delete process.env.BROWSER;
});

beforeEach(() => {
  router.resolve.mockClear();
  ReactDOM.hydrate.mockClear();
  ReactDOM.render.mockClear();
});

test('handles a location change after the initial render', async () => {
  history.push('/potholes?foo=bar');
  await flushPromises();

  expect(router.resolve).toHaveBeenCalledWith(
    expect.objectContaining({
      pathname: '/potholes',
      query: expect.objectContaining({ foo: 'bar' }),
    }),
  );
  expect(ReactDOM.render).toHaveBeenCalledTimes(1);
  expect(ReactDOM.hydrate).not.toHaveBeenCalled();
});

test('keeps a development build out of Sentry when the server sends a DSN', () => {
  const sentry = loadClientWith({
    dev: true,
    sentryDsn: 'https://public@example.com/1',
  });

  expect(sentry.init).not.toHaveBeenCalled();
});

test('initializes Sentry in a production build when the server sends a DSN', () => {
  const sentry = loadClientWith({
    dev: false,
    sentryDsn: 'https://public@example.com/1',
  });

  expect(sentry.init).toHaveBeenCalledWith(
    expect.objectContaining({
      dsn: 'https://public@example.com/1',
      environment: 'production',
    }),
  );
  expect(sentry.getGlobalScope().setTags).not.toHaveBeenCalled();
});

test('tags a review app in Sentry with its branch and PR link', () => {
  const sentry = loadClientWith({
    dev: false,
    sentryDsn: 'https://public@example.com/1',
    reviewAppBranch: 'sentry-review-app-tags',
    reviewAppPrUrl: 'https://github.com/josephfrazier/reported-web/pull/1246',
  });

  expect(sentry.getGlobalScope().setTags).toHaveBeenCalledWith({
    heroku_branch: 'sentry-review-app-tags',
    heroku_pr: 'https://github.com/josephfrazier/reported-web/pull/1246',
  });
  expect(sentry.getGlobalScope().setAttributes).toHaveBeenCalledWith({
    heroku_branch: 'sentry-review-app-tags',
    heroku_pr: 'https://github.com/josephfrazier/reported-web/pull/1246',
  });
});
