/**
 * @jest-environment node
 */
import axios from 'axios';

import { CHECK_STATUS_URL } from './constants.js';
import fetchCheckStatus, { parseCheckStatus } from './checkStatus.js';

const formHtml = `
  <form id="Form2">
    <input type="hidden" name="__VIEWSTATE" value="view-state" />
    <input type="hidden" name="__VIEWSTATEGENERATOR" value="generator" />
    <input type="hidden" name="__EVENTVALIDATION" value="validation" />
    <input name="defectID" type="text" id="defectID" />
  </form>
`;

const resultHtml = `
  <table id="statusDetail">
    <tr>
      <td>Type:</td>
      <td><span id="lbDefectType"> POTHOLE </span></td>
    </tr>
    <tr>
      <td>Status:</td>
      <td><span id="lbStatus">OPEN</span></td>
    </tr>
    <tr>
      <td>Action Taken:</td>
      <td><span id="lbRepairStatus">REPAIR SCHEDULED</span></td>
    </tr>
  </table>
`;

const notFoundHtml = '<span>Record can not be found</span>';

describe('fetchCheckStatus', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('posts the form state with the defect ID and parses the status', async () => {
    const get = jest
      .spyOn(axios, 'get')
      .mockResolvedValueOnce({ data: formHtml });
    const post = jest
      .spyOn(axios, 'post')
      .mockResolvedValueOnce({ data: resultHtml });

    await expect(fetchCheckStatus('DM1234567890')).resolves.toEqual({
      type: 'POTHOLE',
      status: 'OPEN',
      actionTaken: 'REPAIR SCHEDULED',
    });

    expect(get).toHaveBeenCalledWith(
      CHECK_STATUS_URL,
      expect.objectContaining({ timeout: expect.any(Number) }),
    );
    expect(post).toHaveBeenCalledTimes(1);
    const [url, body, options] = post.mock.calls[0];
    expect(url).toBe(CHECK_STATUS_URL);
    expect(options).toEqual(
      expect.objectContaining({
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }),
    );
    const params = new URLSearchParams(body);
    expect(params.get('__VIEWSTATE')).toBe('view-state');
    expect(params.get('__VIEWSTATEGENERATOR')).toBe('generator');
    expect(params.get('__EVENTVALIDATION')).toBe('validation');
    expect(params.get('defectID')).toBe('DM1234567890');
    expect(params.get('Button2')).toBe('Check Status');
  });

  test('returns null when DOT has no record for the defect ID', async () => {
    jest.spyOn(axios, 'get').mockResolvedValueOnce({ data: formHtml });
    jest.spyOn(axios, 'post').mockResolvedValueOnce({ data: notFoundHtml });

    await expect(fetchCheckStatus('DM0000000000')).resolves.toBeNull();
  });

  test('returns null when the status table is missing', () => {
    expect(parseCheckStatus(notFoundHtml)).toBeNull();
  });
});
