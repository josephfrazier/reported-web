/**
 * @jest-environment node
 */

describe('sentry.enabled', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalDsn = process.env.SENTRY_DSN;

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    if (originalDsn === undefined) {
      delete process.env.SENTRY_DSN;
    } else {
      process.env.SENTRY_DSN = originalDsn;
    }
  });

  function loadConfig({ nodeEnv, dsn }) {
    if (nodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = nodeEnv;
    }
    process.env.SENTRY_DSN = dsn;
    let config;
    jest.isolateModules(() => {
      // eslint-disable-next-line global-require
      config = require('./config.js');
    });
    return config;
  }

  test('is enabled in production with a DSN', () => {
    const config = loadConfig({
      nodeEnv: 'production',
      dsn: 'https://public@example.com/1',
    });

    expect(config.sentry.enabled).toBe(true);
  });

  test('is disabled in development', () => {
    const config = loadConfig({
      nodeEnv: 'development',
      dsn: 'https://public@example.com/1',
    });

    expect(config.sentry.enabled).toBe(false);
  });

  test('is disabled when NODE_ENV is unset', () => {
    const config = loadConfig({
      nodeEnv: undefined,
      dsn: 'https://public@example.com/1',
    });

    expect(config.sentry.enabled).toBe(false);
  });

  test('is disabled in production without a DSN', () => {
    const config = loadConfig({ nodeEnv: 'production', dsn: '' });

    expect(config.sentry.enabled).toBe(false);
  });
});
