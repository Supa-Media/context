#!/usr/bin/env node
/**
 * Sign-in alerts on a phone, live against staging, with nobody's real phone
 * (SUPA-5 step 2 QA, Bug Basher, 2026-12-09: "a staff phone signs in once on a
 * browser that never signed in (one mail), then again on the same browser (no
 * mail)"; Dev2: "find out a way to test this without me").
 *
 * Runs from `.github/workflows/sign-in-alerts-staging.yml` (manual, main only).
 *
 * 1. Staging's alpha persona signs in by email with an issued code.
 * 2. Its fictional 555-01XX number (the Browser Use check's), linked on staging's
 *    own deployment with the staging deploy key if it is not yet (staging Tex
 *    runs on production Context, so its connect link can never claim alpha
 *    here), texts Tex in the staging simulator so the number has its own 1:1,
 *    and its sign-in codes come from Tex's line into that thread.
 * 2b. Alpha adds a `+tag` address on the shared AgentMail test inbox, which
 *    every alert also goes to, and removes it at the end.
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
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  HELLO_TEXT,
  PERSONA,
  StepError,
  simulatedPhone,
  stagingGuard,
} from "./staging-browser-use-e2e.mjs";
import { convex, linkFor, pause, simulatorChat } from "./staging-text-signup-live.mjs";

const SIMULATED = /^\+1\d{3}55501\d{2}$/;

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

/** The account id in a Convex Auth token: its `sub` is `<userId>|<sessionId>`. Never printed. */
export function userIdOfToken(token) {
  const payload = String(token).split(".")[1] ?? "";
  let sub = "";
  try {
    sub = String(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).sub ?? "");
  } catch {
    // Not a token.
  }
  const userId = sub.split("|")[0];
  if (!/^[a-z0-9]{10,64}$/.test(userId)) throw new StepError("persona: alpha's sign-in token names no account.");
  return userId;
}

/** The `phoneLinks` row a code texted to Tex makes (`functions/textLinks.ts`), for a fictional number only. */
export function phoneLinkRow(userId, phone, now = Date.now()) {
  if (!SIMULATED.test(phone)) throw new StepError("link: only a fictional 555-01XX number is linked.");
  return { userId, phone, linkedAt: now, via: "text" };
}

/** Appends `row` to staging's `phoneLinks` with the staging deploy key (`convex import --append`). */
export function linkOnStaging(env, row, run = convex) {
  const dir = mkdtempSync(join(tmpdir(), "sign-in-alerts-"));
  try {
    const file = join(dir, "phoneLinks.jsonl");
    writeFileSync(file, `${JSON.stringify(row)}\n`);
    run(["import", "--table", "phoneLinks", "--append", "--yes", "--format", "jsonLines", file], env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
  const email = runAddress(sharedInbox);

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

  // 1. The alpha persona signs in by email (no phone alert) with a code issued for this run, never printed.
  const { stagingSignInCode } = await import("./staging-sign-in-code.mjs");
  const api = new ConvexHttpClient(convexUrl, { logger: false });
  const signed = await api.action(ref("auth:signIn"), { provider: "email", params: { email: PERSONA, code: stagingSignInCode(PERSONA) } });
  if (!signed?.tokens?.token) throw new StepError("persona: alpha's issued code did not sign in.");
  api.setAuth(signed.tokens.token);

  // 2. Alpha's simulated number: linked already, or linked now through Tex's "connect your account" link.
  const linked = async () => (await api.query(ref("functions/textLinks:myPhoneLink"), {}))?.phone ?? null;
  let phone = await linked();
  if (phone !== null && !SIMULATED.test(phone)) throw new StepError("persona: alpha's linked number is not a fictional 555-01XX one.");
  if (phone === null) {
    // Linked on staging's own deployment, not through Tex's connect link: staging Tex runs on production Context, so
    // a link it texts is minted there and never claims alpha here (2026-12-09; it sent none at all once
    // `/agent-texts/setup` closed to it on 2026-12-07). The row is the one a texted code makes (`via: "text"`).
    phone = simulatedPhone(env.SIMULATED_PHONE);
    if (linkFor(simulatorChat(env, origin, phone).table("phoneLinks"), phone) !== null) throw new StepError("link: that number is linked to another staging account; pass another SIMULATED_PHONE.");
    linkOnStaging(env, phoneLinkRow(userIdOfToken(signed.tokens.token), phone));
    for (const start = Date.now(); (await linked()) !== phone; await pause(POLL_MS)) {
      if (Date.now() - start > CODE_TIMEOUT_MS) throw new StepError("link: the number never linked to alpha.");
    }
  }
  log("number: alpha's simulated number is linked, so its codes come from Tex's line");
  const chat = simulatorChat(env, origin, phone);
  // Tex's line texts a code only into a 1:1 the number started (Tex's `signInCode.ts` `no_chat`); its answer is not read.
  await chat.send("hello", HELLO_TEXT);

  // 3. A readable address on alpha, taken off again at the end. Staging's personas need no emailed proof for it.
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
  log("email: a test address added to alpha");
  let mark;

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
      // Settled to null at once, so a step that throws first (a code that never came) is the error the run prints,
      // not this wait's "page closed" rejection when the browser shuts.
      const reported = page.waitForResponse((r) => r.url().endsWith("/sign-in/device") && r.request().method() === "POST", { timeout: 120_000 }).catch(() => null);
      await page.goto(`${origin}/login`, { waitUntil: "networkidle", timeout: 60_000 });
      await page.getByText("Sign in with your phone instead").click();
      await page.getByLabel("Phone number").fill(phone.slice(2));
      mark = await lastTexId();
      await page.getByTestId("login-phone-send").click();
      const code = await textedCode(`${attempt} phone sign-in`, mark);
      // One hidden input behind the six boxes (`CodeBoxes.tsx`): focus it and type, as a phone's keyboard would.
      await page.getByTestId("login-phone-code").focus();
      await page.keyboard.type(code);
      const answer = await reported;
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
    await api.mutation(ref("functions/signInEmails:removeEmail"), { email }).then(
      () => log("email: the test address removed from alpha"),
      () => log("email: removing the test address failed; remove it from alpha by hand"),
    );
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
