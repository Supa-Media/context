/** Collect cold browser measurements. Layout movement is a diagnostic, not proof of its cause. */
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../apps/mobile/package.json', import.meta.url));

export async function measurePage(browser, { url, selector, device, storageState, observationMs = 8000, markerTimeoutMs = 15000 }) {
  if (!['phone', 'desktop'].includes(device) || !url || !selector || observationMs <= 0) throw new Error('Invalid measurement configuration');
  const phone = device === 'phone';
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: phone, hasTouch: phone, ...(storageState ? { storageState } : {}),
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(({ selector }) => {
      const sample = { firstContentMs: null, lastMovementMs: null, changes: [] };
      window.__loadSpeed = sample;
      let previous;
      function tick() {
        const element = document.querySelector(selector);
        if (element) {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          if (rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && Number(style.opacity) > 0) {
            const current = [rect.x, rect.y, rect.width, rect.height].map(v => Math.round(v * 100) / 100);
            const now = performance.now();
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
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }, { selector });
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: markerTimeoutMs });
    if (!response?.ok()) throw new Error(`Navigation failed: HTTP ${response?.status() ?? 'unknown'}`);
    await page.waitForFunction(() => Number.isFinite(window.__loadSpeed?.firstContentMs), null, { timeout: markerTimeoutMs }).catch(() => { throw new Error('Visible content marker did not appear'); });
    await page.waitForTimeout(observationMs);
    return await page.evaluate(() => window.__loadSpeed);
  } finally { await context.close(); }
}

async function main() {
  const [configPath, outputPath] = process.argv.slice(2);
  if (!configPath || !outputPath) throw new Error('Usage: node scripts/load-speed-browser.mjs config.json output.json');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  if (!config.pages || !config.storageState) throw new Error('Provide fixture pages and a signed-in storageState file');
  let playwright;
  try { playwright = require('@playwright/test'); } catch { playwright = require('playwright'); }
  const browser = await playwright.chromium.launch({ headless: true });
  const output = {};
  const median = values => [...values].sort((a, b) => a - b)[1];
  try {
    for (const page of ['project', 'bot', 'note']) {
      if (!config.pages[page]?.url || !config.pages[page]?.selector) throw new Error(`Missing ${page} fixture`);
      output[page] = {};
      for (const device of ['phone', 'desktop']) {
        const runs = [];
        for (let run = 0; run < 3; run++) {
          runs.push(await measurePage(browser, { ...config.pages[page], device, storageState: config.storageState, observationMs: config.observationMs }));
        }
        output[page][device] = {
          firstContentMs: median(runs.map(run => run.firstContentMs)),
          movementGapMs: median(runs.map(run => run.lastMovementMs - run.firstContentMs)),
          runs,
        };
      }
    }
    await writeFile(outputPath, JSON.stringify(output, null, 2) + '\n', { mode: 0o600 });
  } finally { await browser.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
