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

jest.mock('@sentry/browser', () => ({
  __esModule: true,
  init: jest.fn(),
  consoleLoggingIntegration: jest.fn(),
}));

let history;

function flushPromises() {
  return new Promise(resolve => setTimeout(resolve, 0));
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
