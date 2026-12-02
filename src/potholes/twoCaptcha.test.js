/**
 * @jest-environment node
 */
import axios from 'axios';

import createTwoCaptchaSolver, {
  solveRecaptchaV2,
  solveRecaptchaV3,
} from './twoCaptcha.js';

const base = {
  apiKey: 'key',
  sitekey: 'site-key',
  pageUrl: 'https://example.com/form',
};

describe('solveRecaptchaV3', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('creates a v3 task and polls until it is ready', async () => {
    const post = jest.spyOn(axios, 'post');
    post
      .mockResolvedValueOnce({ data: { errorId: 0, taskId: 123 } })
      .mockResolvedValueOnce({ data: { errorId: 0, status: 'processing' } })
      .mockResolvedValueOnce({
        data: {
          errorId: 0,
          status: 'ready',
          solution: { gRecaptchaResponse: 'token' },
        },
      });

    await expect(
      solveRecaptchaV3({ ...base, pollIntervalMs: 0 }),
    ).resolves.toBe('token');

    expect(post.mock.calls[0][0]).toBe('https://api.2captcha.com/createTask');
    expect(post.mock.calls[0][1]).toEqual({
      clientKey: 'key',
      task: {
        type: 'RecaptchaV3TaskProxyless',
        websiteURL: base.pageUrl,
        websiteKey: base.sitekey,
        minScore: 0.3,
      },
    });
    expect(post.mock.calls[2][1]).toEqual({
      clientKey: 'key',
      taskId: 123,
    });
  });

  test('creates a visible v2 task and returns its token', async () => {
    const post = jest.spyOn(axios, 'post');
    post
      .mockResolvedValueOnce({ data: { errorId: 0, taskId: 9 } })
      .mockResolvedValueOnce({
        data: {
          errorId: 0,
          status: 'ready',
          solution: { gRecaptchaResponse: 'v2-token' },
        },
      });

    await expect(
      solveRecaptchaV2({
        apiKey: 'key',
        sitekey: 'v2-site-key',
        pageUrl: 'https://example.com/attachments',
        pollIntervalMs: 0,
      }),
    ).resolves.toBe('v2-token');

    expect(post.mock.calls[0][1]).toEqual({
      clientKey: 'key',
      task: {
        type: 'RecaptchaV2TaskProxyless',
        websiteURL: 'https://example.com/attachments',
        websiteKey: 'v2-site-key',
      },
    });
  });

  test('throws the task error', async () => {
    jest.spyOn(axios, 'post').mockResolvedValueOnce({
      data: { errorId: 1, errorDescription: 'bad key' },
    });

    await expect(
      solveRecaptchaV3({ ...base, pollIntervalMs: 0 }),
    ).rejects.toThrow('bad key');
  });

  test('times out', async () => {
    jest.spyOn(axios, 'post').mockResolvedValueOnce({
      data: { errorId: 0, taskId: 1 },
    });

    await expect(
      solveRecaptchaV3({ ...base, pollIntervalMs: 0, timeoutMs: 0 }),
    ).rejects.toThrow('timed out');
  });

  test('has no solver without a key', () => {
    expect(createTwoCaptchaSolver('')).toBeNull();
  });
});
