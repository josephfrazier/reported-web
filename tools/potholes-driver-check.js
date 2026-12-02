#!/usr/bin/env node

/**
 * Drive the live DOT pothole wizard with the production driver and stop before
 * the filing click. No complaint is created. Saves the last screenshot to
 * /tmp/potholes-driver-check.png and exits non-zero unless the driver reached
 * `ready_to_submit`.
 *
 * Every value can be chosen on the command line. With --photo, the EXIF
 * capture time and GPS fill any date/address fields not given explicitly.
 *
 * Run with babel-node and put `--` before the options:
 *   ./node_modules/.bin/babel-node tools/potholes-driver-check.js -- --help
 *   ./node_modules/.bin/babel-node tools/potholes-driver-check.js -- \
 *     --first-name First --last-name Last --email you@example.com \
 *     --house-number 55 --street "Water Street" --borough Manhattan \
 *     --specific-location "Opposite 55 Water Street" \
 *     --photo ~/Downloads/pothole.jpg
 */

import fs from 'fs';
import path from 'path';
import { parseArgs } from 'node:util';
import exifr from 'exifr/dist/full.umd.js';
import { detectFromBuffer } from 'mime-bytes/file-type-detector';
import {
  attachmentId,
  deleteAttachment,
  writeAttachment,
} from '../src/attachmentStore.js';
import { isImage } from '../src/isImage.js';
import selectGeosearchFeature from '../src/selectGeosearchFeature.js';
import submitPothole from '../src/potholes/submitPothole.js';

const BOROUGH_CODES = {
  manhattan: 1,
  bronx: 2,
  brooklyn: 3,
  queens: 4,
  'staten island': 5,
};

const pad = value => String(value).padStart(2, '0');

const dateString = date =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(
    date.getUTCDate(),
  )}`;

const daysAgo = days => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return dateString(date);
};

const parseBorough = value => {
  const normalized = String(value).trim().toLowerCase();
  if (/^[1-5]$/.test(normalized)) {
    return Number(normalized);
  }
  return BOROUGH_CODES[normalized] || null;
};

const usage = `Drive the live DOT pothole form without filing.

Run with babel-node and put -- before these options:
  ./node_modules/.bin/babel-node tools/potholes-driver-check.js -- --help

Options:
  --first-name <name>        (default: Recon)
  --last-name <name>         (default: Test)
  --email <email>            (required; DOT receives it when page 1 is filled)
  --phone <phone>            (default: empty; if set, must contain 10 digits)
  --date <YYYY-MM-DD>        (default: three days ago or the photo's EXIF date)
  --house-number <number>    (default: 55 or the photo's reverse-geocoded address)
  --street <street>          (default: Water Street or the photo's address)
  --borough <name|1-5>       (default: Manhattan or the photo's borough)
  --specific-location <text> (default: PLEASE IGNORE - AUTOMATED CHECK; max 50 chars)
  --photo <path>             optional photo; its EXIF date/GPS fill missing fields
  -h, --help                 show this help and exit
`;

const run = async () => {
  // babel-node hands the script the `--` separator as an argument; remove it
  // so the options after it are parsed as options.
  const args = process.argv.slice(2);
  if (args[0] === '--') {
    args.shift();
  }

  const { values } = parseArgs({
    args,
    options: {
      'first-name': { type: 'string' },
      'last-name': { type: 'string' },
      email: { type: 'string' },
      phone: { type: 'string' },
      date: { type: 'string' },
      'house-number': { type: 'string' },
      street: { type: 'string' },
      borough: { type: 'string' },
      'specific-location': { type: 'string' },
      photo: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) {
    console.info(usage);
    return;
  }

  if (!values.email) {
    throw new Error(
      '--email is required; DOT receives it when the tool fills page 1.',
    );
  }

  let exifDate = null;
  let exifAddress = null;
  let attachments = [];
  let storedAttachmentId = null;

  try {
    if (values.photo) {
      const buffer = await fs.promises.readFile(values.photo);
      const detected = await detectFromBuffer(buffer);
      if (!detected || !isImage({ ext: detected.name })) {
        throw new Error(`${values.photo} is not an image.`);
      }

      const parsed = await exifr
        .parse(buffer, ['CreateDate'])
        .catch(() => null);
      if (
        parsed?.CreateDate instanceof Date &&
        !Number.isNaN(parsed.CreateDate.valueOf())
      ) {
        exifDate = dateString(parsed.CreateDate);
      }

      const gps = await exifr.gps(buffer).catch(() => null);
      if (
        gps &&
        Number.isFinite(gps.latitude) &&
        Number.isFinite(gps.longitude)
      ) {
        const url =
          `https://geosearch.planninglabs.nyc/v2/reverse` +
          `?point.lat=${gps.latitude}&point.lon=${gps.longitude}&size=5`;
        const response = await fetch(url);
        if (response.ok) {
          const data = await response.json();
          const feature = selectGeosearchFeature(data.features || []);
          const properties = feature?.properties || {};
          exifAddress = {
            houseNumber: properties.housenumber
              ? String(properties.housenumber)
              : null,
            street: properties.street || null,
            borough: parseBorough(properties.borough || ''),
          };
        }
      }

      storedAttachmentId = attachmentId(buffer);
      await writeAttachment(storedAttachmentId, buffer);
      attachments = [
        {
          id: storedAttachmentId,
          name: path.basename(values.photo),
          type: detected.mimeType,
          ext: detected.name,
        },
      ];
    }

    const fallbackDate = daysAgo(3);
    let dateDetected = values.date || exifDate || fallbackDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateDetected)) {
      throw new Error(`--date must be YYYY-MM-DD, got "${dateDetected}".`);
    }
    if (dateDetected > daysAgo(0)) {
      console.warn(
        `The date ${dateDetected} is in the future; using ${fallbackDate} instead.`,
      );
      dateDetected = fallbackDate;
    }

    const borough = values.borough
      ? parseBorough(values.borough)
      : exifAddress?.borough || 1;
    if (!borough) {
      throw new Error(
        `--borough must be a borough name or 1-5, got "${values.borough}".`,
      );
    }

    const phone = values.phone || '';
    if (phone && phone.replace(/\D/g, '').length !== 10) {
      throw new Error('--phone must contain 10 digits, or be omitted.');
    }

    const fields = {
      firstName: values['first-name'] || 'Recon',
      lastName: values['last-name'] || 'Test',
      email: values.email,
      phone,
      dateDetected,
      houseNumber: values['house-number'] || exifAddress?.houseNumber || '55',
      street: values.street || exifAddress?.street || 'Water Street',
      borough,
      specificLocation:
        values['specific-location'] ?? 'PLEASE IGNORE - AUTOMATED CHECK',
    };

    console.info('Fields:', JSON.stringify(fields, null, 2));
    console.info('Photo:', values.photo || '(none)');

    let lastScreenshot = null;
    const result = await submitPothole({
      jobId: 'local-driver-check',
      fields,
      attachments,
      finalSubmit: false,
      onStep: step => console.info('STEP', step),
      onScreenshot: buffer => {
        lastScreenshot = buffer;
        console.info('SCREENSHOT', buffer.length);
      },
    });

    if (lastScreenshot) {
      fs.writeFileSync('/tmp/potholes-driver-check.png', lastScreenshot);
      console.info('Saved /tmp/potholes-driver-check.png');
    }
    console.info(
      'RESULT',
      JSON.stringify({ status: result.status, error: result.error }),
    );
    if (result.status !== 'ready_to_submit') {
      process.exitCode = 1;
    }
  } finally {
    if (storedAttachmentId) {
      await deleteAttachment(storedAttachmentId);
    }
  }
};

run().catch(error => {
  console.error('FAILED', error.message);
  process.exit(1);
});
