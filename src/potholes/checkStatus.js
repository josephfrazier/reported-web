import axios from 'axios';
import { load } from 'cheerio';
import { CHECK_STATUS_URL } from './constants.js';

const REQUEST_TIMEOUT_MS = 10_000;

const hiddenValue = ($, name) => $(`input[name="${name}"]`).attr('value') || '';

/**
 * Read Type, Status, and Action Taken from DOT's CheckStatus response. DOT
 * answers an unknown defect ID with "Record can not be found" and no
 * `#statusDetail` table, so that returns null.
 */
export function parseCheckStatus(html) {
  const $ = load(html);
  if ($('#statusDetail').length === 0) {
    return null;
  }
  return {
    type: $('#lbDefectType').text().trim(),
    status: $('#lbStatus').text().trim(),
    actionTaken: $('#lbRepairStatus').text().trim(),
  };
}

/**
 * Look up one DOT defect's current status. CheckStatus.aspx is an ASP.NET
 * WebForms page, so the defect ID is posted back with the hidden form state
 * from the GET.
 */
export default async function fetchCheckStatus(defectId) {
  const { data: formHtml } = await axios.get(CHECK_STATUS_URL, {
    timeout: REQUEST_TIMEOUT_MS,
  });
  const $ = load(formHtml);
  const form = new URLSearchParams({
    __EVENTTARGET: '',
    __EVENTARGUMENT: '',
    __VIEWSTATE: hiddenValue($, '__VIEWSTATE'),
    __VIEWSTATEGENERATOR: hiddenValue($, '__VIEWSTATEGENERATOR'),
    __EVENTVALIDATION: hiddenValue($, '__EVENTVALIDATION'),
    defectID: defectId,
    Button2: 'Check Status',
  });
  const { data } = await axios.post(CHECK_STATUS_URL, form.toString(), {
    timeout: REQUEST_TIMEOUT_MS,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  return parseCheckStatus(data);
}
