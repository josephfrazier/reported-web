#!/usr/bin/env node

/**
 * Verify the Playwright Chromium build in this deployment can launch.
 *
 * Runs after `npx playwright install chromium` during a Heroku build, and can
 * be run on a dyno with:
 *   heroku run node tools/potholes-browser-smoke.js -a <app>
 *
 * It launches the full Chrome for Testing build (not the headless shell,
 * whose reCAPTCHA v3 token DOT rejects) and opens about:blank.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

const readFile = file => {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
};

const directorySize = dir => {
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += directorySize(entryPath) || 0;
    } else {
      try {
        total += fs.statSync(entryPath).size;
      } catch {
        // Ignore files that vanish while walking.
      }
    }
  }
  return total;
};

const main = async () => {
  console.info(
    'PLAYWRIGHT_BROWSERS_PATH:',
    process.env.PLAYWRIGHT_BROWSERS_PATH || '(unset)',
  );
  console.info(
    'cgroup memory.max:',
    readFile('/sys/fs/cgroup/memory.max') ||
      readFile('/sys/fs/cgroup/memory/memory.limit_in_bytes') ||
      '(unavailable)',
  );
  console.info(
    'os total/free memory (MB):',
    `${(os.totalmem() / 1024 / 1024).toFixed(0)}/${(
      os.freemem() /
      1024 /
      1024
    ).toFixed(0)}`,
  );

  const executablePath = chromium.executablePath();
  console.info('chromium.executablePath():', executablePath);
  console.info('executable exists:', fs.existsSync(executablePath));

  const browsersPath =
    process.env.PLAYWRIGHT_BROWSERS_PATH &&
    process.env.PLAYWRIGHT_BROWSERS_PATH !== '0'
      ? path.resolve(process.env.PLAYWRIGHT_BROWSERS_PATH)
      : path.join(
          path.dirname(require.resolve('playwright-core/package.json')),
          '.local-browsers',
        );
  const size = directorySize(browsersPath);
  if (size !== null) {
    console.info(
      `browsers (${browsersPath}): ${(size / 1024 / 1024).toFixed(1)} MB`,
    );
  }

  const browser = await chromium.launch({
    headless: true,
    channel: 'chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  try {
    console.info('browser.version():', browser.version());
    const page = await browser.newPage();
    await page.goto('about:blank');
    console.info('page title:', await page.title());
  } finally {
    await browser.close().catch(() => {});
  }
  console.info('Chromium launch OK');
};

main().catch(error => {
  console.error('Chromium launch FAILED:', error);
  process.exit(1);
});
