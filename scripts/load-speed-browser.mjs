/** Collect cold browser measurements. Layout movement is a diagnostic, not proof of its cause. */
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../apps/mobile/package.json', import.meta.url));

/** Launch Chromium for measurements, using `PLAYWRIGHT_CHROMIUM_EXECUTABLE` where a box keeps its own browser build. */
export async function launchBrowser(playwright) {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  return playwright.chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
}

export async function measurePage(browser, { url, selector, device, storageState, arrivalSelectors = [], observationMs = 8000, markerTimeoutMs = 15000 }) {
  if (!['phone', 'desktop'].includes(device) || !url || !selector || !Array.isArray(arrivalSelectors) || arrivalSelectors.some(value => typeof value !== 'string' || !value) || observationMs <= 0) throw new Error('Invalid measurement configuration');
  const phone = device === 'phone';
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: phone, hasTouch: phone, ...(storageState ? { storageState } : {}),
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(({ selector, arrivalSelectors }) => {
      const sample = { firstContentMs: null, lastMovementMs: null, changes: [], arrivals: {}, lastLayoutShiftMs: null };
      window.__loadSpeed = sample;
      try {
        if (typeof PerformanceObserver === 'function') {
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (entry.hadRecentInput || entry.value < 0.001) continue;
              sample.lastLayoutShiftMs = Math.max(sample.lastLayoutShiftMs ?? 0, entry.startTime);
            }
          });
          observer.observe({ type: 'layout-shift', buffered: true });
        }
      } catch {
        // Layout shifts are best-effort diagnostics; a browser without the observer still measures arrivals.
      }
      let previous;
      function tick() {
        // One clock reading per frame, so elements visible together report the same arrival time.
        const now = performance.now();
        const element = document.querySelector(selector);
        if (element) {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          if (rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && Number(style.opacity) > 0) {
            const current = [rect.x, rect.y, rect.width, rect.height].map(v => Math.round(v * 100) / 100);
            if (sample.firstContentMs === null) {
              sample.firstContentMs = now;
              sample.lastMovementMs = now;
            } else if (previous && current.some((v, i) => Math.abs(v - previous[i]) >= 0.5)) {
              sample.lastMovementMs = now;
              sample.changes.push({ atMs: now, from: previous, to: current });
            }
            previous = current;
          }
        }
        for (const arrivalSelector of arrivalSelectors) {
          if (sample.arrivals[arrivalSelector] !== undefined) continue;
          const arrival = document.querySelector(arrivalSelector);
          if (!arrival) continue;
          const rect = arrival.getBoundingClientRect();
          const style = getComputedStyle(arrival);
          if (rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && Number(style.opacity) > 0) {
            sample.arrivals[arrivalSelector] = now;
          }
        }
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }, { selector, arrivalSelectors });
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: markerTimeoutMs });
    if (!response?.ok()) throw new Error(`Navigation failed: HTTP ${response?.status() ?? 'unknown'}`);
    await page.waitForFunction(() => Number.isFinite(window.__loadSpeed?.firstContentMs), null, { timeout: markerTimeoutMs }).catch(() => { throw new Error('Visible content marker did not appear'); });
    await page.waitForTimeout(observationMs);
    const result = await page.evaluate(() => window.__loadSpeed);
    const missing = arrivalSelectors.filter(value => result.arrivals[value] === undefined);
    if (missing.length) throw new Error(`Arrival markers did not appear: ${missing.join(', ')}`);
    if (arrivalSelectors.length) {
      const times = arrivalSelectors.map(value => result.arrivals[value]);
      const last = Math.max(...times, result.lastLayoutShiftMs ?? 0);
      result.arrivalGapMs = Math.max(0, last - result.firstContentMs);
    }
    return result;
  } finally { await context.close(); }
}

export async function measureAll(browser, config) {
  if (!config.pages) throw new Error('Provide fixture pages');
  const output = {};
  const median = values => [...values].sort((a, b) => a - b)[1];
  for (const page of ['project', 'bot', 'note']) {
    if (!config.pages[page]?.url || !config.pages[page]?.selector || !Array.isArray(config.pages[page]?.arrivalSelectors) || config.pages[page].arrivalSelectors.length < 2) throw new Error(`Missing ${page} fixture or arrival selectors`);
    output[page] = {};
    for (const device of ['phone', 'desktop']) {
      const runs = [];
      for (let run = 0; run < 3; run++) {
        runs.push(await measurePage(browser, { ...config.pages[page], device, ...(config.storageState ? { storageState: config.storageState } : {}), observationMs: config.observationMs }));
      }
      output[page][device] = {
        firstContentMs: median(runs.map(run => run.firstContentMs)),
        movementGapMs: median(runs.map(run => run.lastMovementMs - run.firstContentMs)),
        arrivalGapMs: median(runs.map(run => run.arrivalGapMs)),
        runs,
      };
    }
  }
  return output;
}

async function main() {
  const [configPath, outputPath] = process.argv.slice(2);
  if (!configPath || !outputPath) throw new Error('Usage: node scripts/load-speed-browser.mjs config.json output.json');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  if (!config.pages || !config.storageState) throw new Error('Provide fixture pages and a signed-in storageState file');
  let playwright;
  try { playwright = require('@playwright/test'); } catch { playwright = require('playwright'); }
  const browser = await launchBrowser(playwright);
  try {
    await writeFile(outputPath, JSON.stringify(await measureAll(browser, config), null, 2) + '\n', { mode: 0o600 });
  } finally { await browser.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
