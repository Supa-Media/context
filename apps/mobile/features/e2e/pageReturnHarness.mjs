#!/usr/bin/env node
/**
 * Runner for the SUPA-527 fixture timing harness (`?screen=page-return-memory`).
 *
 * Opens the dev-slot (or any static export) `/e2e-fixture` at the exact PR head in two simulated viewports —
 * 390×844 phone and 1440×900 desktop — waits for the in-page harness result and prints it. Everything it records is
 * synthetic fixture evidence: made-up personas and notes, simulated viewports; not live authentication, not
 * production delivery, not integrations.
 *
 * Usage:
 *   node apps/mobile/features/e2e/pageReturnHarness.mjs http://127.0.0.1:49101 [--trials 12] [--cycles 2]
 *        [--out page-return-result.json] [--browser chromium]
 *
 * The base may also be a full `/e2e-fixture` URL; `flags=app.page-return-memory` is added unless the URL already
 * names flags. `PAGE_RETURN_CHROME=/path/to/chrome` picks a browser binary; otherwise Playwright's own Chromium is used.
 * Exit code is 0 only when both viewports pass every threshold and behaviour check.
 */

import { writeFile } from "node:fs/promises";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : fallback;
};
const base = args.find((each, at) => !each.startsWith("--") && (at === 0 || !args[at - 1].startsWith("--")));
if (base === undefined) {
  console.error("usage: pageReturnHarness.mjs <base-url or /e2e-fixture URL> [--trials 12] [--cycles 2] [--out file.json]");
  process.exit(2);
}
const trials = Number(option("trials", "12"));
const cycles = Number(option("cycles", "2"));
const out = option("out", null);
const browserName = option("browser", "chromium");

const LABEL =
  "dev-slot synthetic fixture evidence; synthetic notes and made-up personas; not live authentication, not production delivery, not integrations";

function targetUrl() {
  const url = new URL(base);
  if (url.pathname.endsWith("/e2e-fixture")) {
    if (!url.searchParams.has("screen")) url.searchParams.set("screen", "page-return-memory");
    if (!url.searchParams.has("flags")) url.searchParams.set("flags", "app.page-return-memory");
    if (!url.searchParams.has("trials")) url.searchParams.set("trials", String(trials));
    if (!url.searchParams.has("cycles")) url.searchParams.set("cycles", String(cycles));
    return url.toString();
  }
  const path = url.pathname.replace(/\/+$/, "") + "/e2e-fixture";
  const query = new URLSearchParams({
    screen: "page-return-memory",
    flags: "app.page-return-memory",
    trials: String(trials),
    cycles: String(cycles),
  });
  return `${url.origin}${path}?${query.toString()}`;
}

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844, mobile: true },
  { name: "desktop", width: 1440, height: 900, mobile: false },
];

function summarize(result) {
  const c = result.checks;
  return [
    `[${result.viewport.phone ? "phone" : "desktop"}] ${result.viewport.width}x${result.viewport.height} pass=${result.pass}`,
    `  first-open Mail: p95 ${result.firstOpenMail.p95Ms} ms, median ${result.firstOpenMail.medianMs} ms, max ${result.firstOpenMail.maxMs} ms (n=${result.firstOpenMail.n}; target p95 <= 2000 ms)`,
    `  returns: median ${result.returns.medianMs} ms, p95 ${result.returns.p95Ms} ms (n=${result.returns.n}; targets median <= 300 ms, p95 <= 1000 ms)`,
    `    notes return: median ${result.notesReturn.medianMs} ms, p95 ${result.notesReturn.p95Ms} ms (n=${result.notesReturn.n})`,
    `    mail return:  median ${result.mailReturn.medianMs} ms, p95 ${result.mailReturn.p95Ms} ms (n=${result.mailReturn.n})`,
    `  frames: sampled ${result.frames.total}, empty ${result.frames.blank}, most in one switch ${result.frames.maxPerSwitch}`,
    `  checks: draftKept=${c.draftKept} notesScrollKept=${c.notesScrollKept} mailScrollKept=${c.mailScrollKept} accountChangeCleared=${c.accountChangeCleared} workspaceChangeCleared=${c.workspaceChangeCleared}`,
    `  thresholds: noEmptyFrame=${c.noEmptyFrame} returnMedian=${c.returnMedian} returnP95=${c.returnP95} firstOpenP95=${c.firstOpenP95}`,
    ...(result.details === null
      ? []
      : [
          `  details: notesScroller=${result.details.notesScroller} notesScroll ${result.details.notesScrollBefore}->${result.details.notesScrollAfter} mailScroll ${result.details.mailScrollBefore}->${result.details.mailScrollAfter} draftKeptWords="${result.details.draftAfterReturn}" clears=${[...result.details.accountClearCalls, ...result.details.workspaceClearCalls].join(",")}`,
        ]),
    ...(result.error === undefined ? [] : [`  error: ${result.error}`]),
  ].join("\n");
}

const playwright = await import("@playwright/test").catch(() => import("playwright"));
const browserType = playwright[browserName];
if (browserType === undefined) {
  console.error(`unknown browser ${browserName}`);
  process.exit(2);
}
const executablePath = process.env.PAGE_RETURN_CHROME || undefined;
const browser = await browserType.launch({ headless: true, ...(executablePath === undefined ? {} : { executablePath }) });
const startedAt = new Date().toISOString();
const results = [];
try {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.mobile,
      hasTouch: viewport.mobile,
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    const origin = new URL(base).origin;
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.origin === origin || url.protocol === "data:" || url.protocol === "blob:" ? route.continue() : route.abort();
    });
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    console.log(`${viewport.name}: opening ${targetUrl()}`);
    await page.goto(targetUrl(), { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(() => window.__pageReturnHarnessResult !== undefined, null, { timeout: 180_000 });
    const result = await page.evaluate(() => window.__pageReturnHarnessResult);
    results.push({ viewport: viewport.name, ...result, ...(pageErrors.length === 0 ? {} : { pageErrors }) });
    console.log(summarize(result));
    if (pageErrors.length > 0) console.error(`  page errors: ${pageErrors.slice(0, 3).join(" | ")}`);
    await context.close();
  }
} finally {
  await browser.close();
}
const payload = { label: LABEL, base, url: targetUrl(), startedAt, finishedAt: new Date().toISOString(), trials, cycles, results };
if (out !== null) await writeFile(out, JSON.stringify(payload, null, 2));
console.log(payload.label);
const pass = results.every((each) => each.pass === true);
console.log(`page-return fixture harness: ${pass ? "PASS" : "FAIL"} (${results.filter((each) => each.pass === true).length}/${results.length} viewports)`);
process.exitCode = pass ? 0 : 1;
