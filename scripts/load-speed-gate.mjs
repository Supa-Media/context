#!/usr/bin/env node
/** Pre-ship load-speed gate: a screen may not load or arrive more than 10% slower than the recorded baseline. */
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { launchBrowser, measureAll } from './load-speed-browser.mjs';
import { compare } from './load-speed-compare.mjs';

export const ALLOWANCE = 0.1;
const BASELINE_URL = new URL('./load-speed-baseline.json', import.meta.url);

export async function loadBaseline(file = BASELINE_URL) {
  return JSON.parse(await readFile(file, 'utf8'));
}

/** Compare measurements with the checked-in baseline at the 10% budget. */
export function judge(candidate, baseline, allowance = ALLOWANCE) {
  const errors = compare(baseline, candidate, allowance);
  return {
    ok: errors.length === 0,
    allowance,
    errors,
    report: errors.length === 0
      ? `Load-speed gate passed within ${Math.round(allowance * 100)}% of baseline`
      : `Load-speed gate failed:\n${errors.join('\n')}`,
  };
}

export async function measureAndJudge(config, baseline = null, allowance = ALLOWANCE) {
  const against = baseline ?? await loadBaseline();
  let playwright;
  try { playwright = createRequire(new URL('../apps/mobile/package.json', import.meta.url))('@playwright/test'); }
  catch { playwright = createRequire(new URL('../apps/mobile/package.json', import.meta.url))('playwright'); }
  const browser = await launchBrowser(playwright);
  try {
    const measured = await measureAll(browser, config);
    return { measured, ...judge(measured, against, allowance) };
  } finally { await browser.close(); }
}

async function main() {
  const [configPath, outputPath] = process.argv.slice(2);
  if (!configPath) throw new Error('Usage: node scripts/load-speed-gate.mjs config.json [output.json]');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const result = await measureAndJudge(config);
  if (outputPath) await writeFile(outputPath, JSON.stringify({ ...result.measured, gate: { ok: result.ok, allowance: result.allowance, errors: result.errors } }, null, 2) + '\n', { mode: 0o600 });
  console.log(result.report);
  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 2; });
}
