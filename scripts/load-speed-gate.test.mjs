import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { launchBrowser, measureAll } from './load-speed-browser.mjs';
import { judge, loadBaseline, parseGateArgs } from './load-speed-gate.mjs';

const require = createRequire(new URL('../apps/mobile/package.json', import.meta.url));
let playwright;
try { playwright = require('@playwright/test'); } catch { playwright = require('playwright'); }

function page(delayed) {
  return `<!doctype html><title>fixture</title><main id="content">Fixture content</main>
    <div id="late"${delayed ? ' style="display:none"' : ''}>Later</div>
    <script>${delayed ? 'setTimeout(() => { document.querySelector("#late").style.display = "block"; }, 300)' : ''}</script>`;
}

async function serve(delayed) {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(page(delayed));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

function configFor(url, observationMs) {
  const pageConfig = { url, selector: '#content', arrivalSelectors: ['#content', '#late'] };
  return { pages: { project: pageConfig, bot: pageConfig, note: pageConfig }, observationMs };
}

test('the checked-in baseline passes current-main pages and fails a deliberately delayed build', async () => {
  const baseline = await loadBaseline();
  const browser = await launchBrowser(playwright);
  const fast = await serve(false);
  const delayed = await serve(true);
  try {
    const current = await measureAll(browser, configFor(fast.url, 80));
    const passed = judge(current, baseline);
    assert.equal(passed.ok, true, passed.report);

    const slower = await measureAll(browser, configFor(delayed.url, 450));
    const failed = judge(slower, baseline);
    assert.equal(failed.ok, false);
    assert.match(failed.errors.join('\n'), /project\/desktop\/arrivalGapMs: .* exceeds 283\.8ms/);
  } finally {
    await browser.close();
    await new Promise(resolve => fast.server.close(resolve));
    await new Promise(resolve => delayed.server.close(resolve));
  }
});

test('the gate accepts a like-for-like baseline file alongside the default baseline', () => {
  assert.deepEqual(parseGateArgs(['config.json']), { configPath: 'config.json', outputPath: undefined, baselinePath: null });
  assert.deepEqual(parseGateArgs(['config.json', 'out.json', '--baseline', 'base.json']), { configPath: 'config.json', outputPath: 'out.json', baselinePath: 'base.json' });
  assert.throws(() => parseGateArgs([]), /Usage/);
  assert.throws(() => parseGateArgs(['config.json', '--baseline']), /Usage/);
  assert.throws(() => parseGateArgs(['config.json', '--unknown']), /Unknown option/);
});
