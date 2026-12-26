import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { measurePage } from './load-speed-browser.mjs';
import { compare } from './load-speed-compare.mjs';

const require = createRequire(new URL('../apps/mobile/package.json', import.meta.url));
let playwright;
try { playwright = require('@playwright/test'); } catch { playwright = require('playwright'); }
const { chromium } = playwright;

test('a real browser measures a late movement and rejects a missing marker', async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><div id="arrival"></div><main id="content">Synthetic content</main>
      <script>setTimeout(() => { document.querySelector('#arrival').style.height = '40px'; }, 400)</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    const url = `http://127.0.0.1:${server.address().port}/`;
    const result = await measurePage(browser, { url, selector: '#content', device: 'phone', observationMs: 900 });
    assert.ok(result.firstContentMs >= 0);
    assert.ok(result.lastMovementMs > result.firstContentMs + 100, JSON.stringify(result));
    const unchanged = Object.fromEntries(['project', 'bot', 'note'].map(page => [page,
      Object.fromEntries(['phone', 'desktop'].map(device => [device, { firstContentMs: 100, arrivalGapMs: 0 }]))
    ]));
    assert.deepEqual(compare(unchanged, unchanged), []);
    const delayed = structuredClone(unchanged);
    delayed.project.phone.arrivalGapMs = result.lastMovementMs - result.firstContentMs;
    assert.match(compare(unchanged, delayed)[0], /project\/phone\/arrivalGapMs/);
    await assert.rejects(measurePage(browser, { url, selector: '#missing', device: 'desktop', observationMs: 500, markerTimeoutMs: 300 }), /marker/);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
