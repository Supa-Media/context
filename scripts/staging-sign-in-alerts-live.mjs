#!/usr/bin/env node
/**
 * Sign-in alerts on a phone, live against staging, with nobody's real phone
 * (SUPA-5 step 2 QA, Bug Basher, 2026-12-09: "a staff phone signs in once on a
 * browser that never signed in (one mail), then again on the same browser (no
 * mail)"; Dev2: "find out a way to test this without me").
 *
 * Runs from `.github/workflows/sign-in-alerts-staging.yml` (manual, main only).
 *
 * 1. A fresh fictional 555-01XX number texts Tex through the staging texts
 *    simulator and is set up by text (`setUpByText`), so it has an account and
 *    its sign-in codes come from Tex's line into the simulator thread.
 * 2. Signed in over HTTP with a texted code, the account adds a `+tag` address
 *    on the shared AgentMail test inbox and confirms it with the mailed code.
 *    That HTTP sign-in reports no device, so after the two-minute grace it is
 *    mailed: the "a session that never reports is new" case.
 * 3. A phone browser (Playwright's WebKit with the iPhone profile: mobile
 *    Safari's engine, screen, touch and user agent; `PHONE_ENGINE=chromium`
 *    for Chrome on Android) that never signed in signs in on
 *    https://staging.context.lc/login with a texted code. Its
 *    `/sign-in/device` report must be recorded, and one alert must be mailed.
 * 4. The same browser signs out of the page (its storage cleared, its cookies
 *    kept, as a signed-out phone keeps them) and signs in again: recorded
 *    again, and no alert.
 *
 * Staging only (`stagingGuard`). Prints step names, counts and timings; never
 * a code, a key, an address, a number or an account id.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { StepError, elapsedMs, stagingGuard } from "./staging-browser-use-e2e.mjs";
import { freshPhone, pause, persona, setUpByText, simulatorChat } from "./staging-text-signup-live.mjs";

const AGENTMAIL = "https://api.agentmail.to/v0";
export const ALERT_SUBJECT = /^New sign-in to your Context$/;
const EMAIL_CODE_SUBJECT = /^\d{6} is your Context code$/;
/** The two-minute grace a sign-in's device has to report (`lib/signInDevices.ts` REPORT_GRACE_MS), and room for the send. */
export const ALERT_WAIT_MS = 2 * 60 * 1000 + 90 * 1000;
const CODE_TIMEOUT_MS = 90 * 1000;
const MAIL_TIMEOUT_MS = 3 * 60 * 1000;
const POLL_MS = 5 * 1000;

/** A six-digit code in the newest of Tex's messages after `afterId`, or null. */
export function codeIn(messages, afterId) {
  const fresh = messages.filter((m) => m.dir === "in" && m.id > afterId);
  for (const m of fresh.reverse()) {
    const match = /(?<!\d)(\d{6})(?!\d)/.exec(m.text);
    if (match) return match[1];
  }
  return null;
}

/** The AgentMail messages addressed to `email` whose subject matches. */
export function mailTo(messages, email, subject) {
  const address = email.toLowerCase();
  return messages.filter((m) => {
    const to = Array.isArray(m.to) ? m.to : [m.to];
    return to.some((entry) => String(entry ?? "").toLowerCase().includes(address)) && subject.test(m.subject ?? "");
  });
}

/** A `+tag` address on the shared inbox for this run. */
export function runAddress(sharedInbox, tag = randomBytes(4).toString("hex")) {
  const [local, domain] = sharedInbox.split("@");
  return `${local}+ctx-signin-alerts-${tag}@${domain}`;
}

export async function run(env = process.env, { log = console.log } = {}) {
  const { origin, convexUrl } = stagingGuard(env);
  const agentmailKey = env.AGENTMAIL_API_KEY;
  const sharedInbox = (env.AGENTMAIL_INBOX ?? "").trim().toLowerCase();
  if (!agentmailKey) throw new StepError("AGENTMAIL_API_KEY is required (GitHub staging environment).");
  if (!/^[^\s@+]+@[^\s@]+$/.test(sharedInbox)) throw new StepError("AGENTMAIL_INBOX (the shared test inbox) is required.");

  // Loaded here, not at the top: the pure helpers' tests run in Fast repository guards, which installs nothing.
  const { ConvexHttpClient } = await import("convex/browser");
  const { makeFunctionReference } = await import("convex/server");
  const ref = (name) => makeFunctionReference(name);
  const phone = freshPhone();
  const email = runAddress(sharedInbox);
  const chat = simulatorChat(env, origin, phone);

  const inbox = async () => {
    const response = await fetch(`${AGENTMAIL}/inboxes/${encodeURIComponent(sharedInbox)}/messages?limit=100`, {
      headers: { Authorization: `Bearer ${agentmailKey}` },
    });
    if (!response.ok) throw new StepError(`mail: AgentMail answered HTTP ${response.status}.`);
    return (await response.json()).messages ?? [];
  };
  const alerts = async () => mailTo(await inbox(), email, ALERT_SUBJECT).length;
  /** Wait out the grace, then the alert count; returns early once it exceeds `before`. */
  const alertsAfterGrace = async (before) => {
    const start = Date.now();
    await pause(2 * 60 * 1000);
    let count = await alerts();
    while (count <= before && Date.now() - start < ALERT_WAIT_MS) {
      await pause(POLL_MS);
      count = await alerts();
    }
    return count;
  };
  const lastTexId = async () => {
    const read = await chat.thread();
    return read === null ? 0 : Math.max(0, ...read.messages.map((m) => m.id));
  };
  const textedCode = async (step, afterId) => {
    const start = Date.now();
    while (Date.now() - start < CODE_TIMEOUT_MS) {
      const read = await chat.thread();
      const code = read === null ? null : codeIn(read.messages, afterId);
      if (code !== null) return code;
      await pause(3000);
    }
    throw new StepError(`${step}: no code reached the simulator thread within ${CODE_TIMEOUT_MS / 1000} s (is Tex's line sending sign-in codes on staging?).`);
  };

  // 1. A number with an account, set up by text.
  await setUpByText(chat, persona(), log);

  // 2. Sign in over HTTP and confirm a readable address.
  const api = new ConvexHttpClient(convexUrl, { logger: false });
  let mark = await lastTexId();
  const started = await api.action(ref("functions/phoneSignIn:start"), { phone });
  if (started.status !== "sent") throw new StepError(`http sign-in: start answered ${started.status}.`);
  const signed = await api.action(ref("auth:signIn"), { provider: "phone-verify", params: { phone, code: await textedCode("http sign-in", mark) } });
  if (!signed.tokens?.token) throw new StepError("http sign-in: the texted code did not sign in.");
  api.setAuth(signed.tokens.token);
  const httpAt = Date.now();
  const add = await api.action(ref("functions/signInEmails:startAddEmail"), { email });
  if (add.status !== "sent") throw new StepError(`email: startAddEmail answered ${add.status}.`);
  let mailed = null;
  for (const start = Date.now(); mailed === null && Date.now() - start < MAIL_TIMEOUT_MS; ) {
    const hit = mailTo(await inbox(), email, EMAIL_CODE_SUBJECT)[0];
    if (hit) mailed = /^(\d{6}) /.exec(hit.subject)[1];
    else await pause(POLL_MS);
  }
  if (mailed === null) throw new StepError("email: the add-email code never reached the test inbox.");
  const confirmed = await api.action(ref("functions/signInEmails:confirmAddEmail"), { code: mailed });
  if (confirmed.status !== "added") throw new StepError(`email: confirmAddEmail answered ${confirmed.status}.`);
  log(`email: a test address confirmed ${elapsedMs(httpAt)} ms after the http sign-in`);
  const baseline = await alertsAfterGrace(0);
  log(`http sign-in (reports no device): ${baseline} alert(s)`);

  // 3 and 4. A phone browser that never signed in, twice.
  // `@playwright/test` is the app's dependency; WebKit with the iPhone profile is mobile Safari's engine.
  const require = createRequire(new URL("../apps/mobile/package.json", import.meta.url));
  const playwright = require("@playwright/test");
  const engine = env.PHONE_ENGINE === "chromium" ? "chromium" : "webkit";
  const profile = engine === "webkit" ? "iPhone 13" : "Pixel 7";
  log(`phone browser: ${engine}, ${profile} profile`);
  const browser = await playwright[engine].launch();
  const results = [];
  try {
    const context = await browser.newContext({ ...playwright.devices[profile] });
    for (const attempt of ["first", "second"]) {
      const page = await context.newPage();
      const reported = page.waitForResponse((r) => r.url().endsWith("/sign-in/device") && r.request().method() === "POST", { timeout: 120_000 });
      await page.goto(`${origin}/login`, { waitUntil: "networkidle", timeout: 60_000 });
      await page.getByText("Sign in with your phone instead").click();
      await page.getByLabel("Phone number").fill(phone.slice(2));
      mark = await lastTexId();
      await page.getByTestId("login-phone-send").click();
      const code = await textedCode(`${attempt} phone sign-in`, mark);
      // One hidden input behind the six boxes (`CodeBoxes.tsx`): focus it and type, as a phone's keyboard would.
      await page.getByTestId("login-phone-code").focus();
      await page.keyboard.type(code);
      const answer = await reported.catch(() => null);
      const body = answer === null ? null : await answer.json().catch(() => null);
      const cookie = (await context.cookies(`${origin}/sign-in/device`)).some((c) => c.name === "__Secure-context-device" && c.httpOnly);
      log(`${attempt} phone sign-in: device report ${answer === null ? "never sent" : `HTTP ${answer.status()} recorded=${body?.recorded === true}`}, httpOnly device cookie ${cookie ? "kept" : "missing"}`);
      const before = await alerts();
      const after = await alertsAfterGrace(before);
      results.push({ attempt, recorded: body?.recorded === true, cookie, mailed: after - before });
      log(`${attempt} phone sign-in: ${after - before} new alert(s)`);
      // Signed out of the page: its storage goes, the browser's cookies stay.
      await page.evaluate(() => window.localStorage.clear());
      await page.close();
    }
  } finally {
    await browser.close();
  }

  const [first, second] = results;
  assert.ok(first.recorded && first.cookie, "the first phone sign-in's device was not recorded");
  assert.equal(first.mailed, 1, "a phone browser that never signed in must be mailed once");
  assert.ok(second.recorded, "the second phone sign-in's device was not recorded");
  assert.equal(second.mailed, 0, "the same phone browser signing in again must not be mailed");
  log("PASS  a new phone browser was mailed once; the same browser signing in again was not");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run().catch((error) => {
    // Step and assertion messages are this script's own words; anything else is cut short (it names no code or key).
    console.error(`FAIL  ${error instanceof StepError || error?.code === "ERR_ASSERTION" ? error.message : String(error?.message ?? error).slice(0, 300)}`);
    process.exitCode = 1;
  });
}
