#!/usr/bin/env node
/**
 * The web "Text Tex" handoff, end to end on one pull request's preview, with no person and no phone (Steve Jobs,
 * 2026-12-09, t_o63n). Staging can't run it: staging Tex runs on production Context, so it never knows a staging
 * account's number. A preview has its own Convex, its own Tex Worker and texts simulator, a fictional stand-in Tex
 * number, and a held sign-in code for a fictional number that this run reissues with the deploy key
 * (`apps/convex/functions/lib/previewTexLine.ts`).
 *
 * Twice, once in an iPhone browser (WebKit, iPhone 13) and once in a Mac browser (WebKit, desktop Safari):
 *  1. a fresh fictional 555-01XX number, admitted past the preview's waitlist, signs up on the web by phone: the
 *     sign-in page's send, the held code reissued here, typed into the code boxes;
 *  2. it answers "What's your email?" (`EmailGate`, asked of every account a phone made) with a reserved
 *     `example.com` address, the code the app's send left waiting reissued here (`signInEmails:previewReissue`);
 *  3. `onboarding.text-tex` is checked, read-only, to be on for everyone by default (`defaultOn: true` in
 *     `packages/shared/src/texShared/flags.cjs` and no console row on the preview, or a row set to `everyone`), and
 *     the first run finishes. Nothing puts the account on the flag, so a pass proves the default (SUPA-190);
 *  4. it lands on the handoff. iPhone: "Text Tex" opens `sms:` to the stand-in number with "Hi Tex, I just signed up"
 *     typed in. Mac: "Text from your phone instead" shows a QR, decoded here, which is that same link;
 *  5. that text, sent from the number through the simulator, gets Tex's reply, and the number still belongs to the
 *     one account the web made: one account with that number, every texting link to it, no text setup started;
 *  6. "Skip for now" lands in the console.
 *
 * Logs check names, timings and PASS/FAIL only: never a code, a key, an id or Tex's words. Every account stays on the
 * preview under its fictional number. Runs from `.github/workflows/text-tex-handoff-preview.yml` (main only).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { StepError, elapsedMs } from "./staging-browser-use-e2e.mjs";
import { convex, freshPhone, linkFor, pause, persona, simulatorChat } from "./staging-text-signup-live.mjs";

export const FLAG = "onboarding.text-tex";
export const FIRST_TEXT = "Hi Tex, I just signed up";
/** `PREVIEW_TEX_NUMBER` in `apps/convex/functions/lib/previewTexLine.ts`. */
export const PREVIEW_TEX_NUMBER = "+15555550100";
const STEP_MS = 120_000;
const { FLAGS } = createRequire(import.meta.url)("../packages/shared/src/texShared/flags.cjs");

/** The link the handoff must open: `textBackHref` in `apps/mobile/features/texts/textsLink.ts`. */
export function expectedHref(line = PREVIEW_TEX_NUMBER) {
  return `sms:${line}?&body=${encodeURIComponent(FIRST_TEXT)}`;
}

/** The preview app's own origin, `https://pr<N>.preview.context.lc`, and nothing else. */
export function appOriginFor(env) {
  const origin = String(env.PREVIEW_APP_ORIGIN ?? "").replace(/\/+$/, "");
  const match = /^https:\/\/(pr[1-9][0-9]{0,6})\.preview\.context\.lc$/.exec(origin);
  if (match === null || match[1] !== env.PREVIEW_NAME) throw new StepError("PREVIEW_APP_ORIGIN must be that preview's app.");
  return origin;
}

/** Whether a number's account stayed one account: what check 2 asks after the first text. */
export function oneAccount({ users, links, setups }, phone) {
  const holders = users.filter((row) => row?.phone === phone);
  if (holders.length !== 1) return `expected one account with the number, found ${holders.length}`;
  const own = links.filter((row) => row?.phone === phone);
  if (own.length === 0) return "the number has no texting link";
  if (own.some((row) => row.userId !== holders[0]._id)) return "a texting link names another account";
  if (setups.some((row) => row?.phone === phone)) return "a text setup was started for the number (a second account by text)";
  return null;
}

function rows(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // A line the CLI printed around the data.
    }
  }
  return out;
}

/**
 * Why `onboarding.text-tex` would not be on for a fresh account by default, or null when it is: on in code
 * (`defaultOn: true`) and the preview's console row absent or `everyone`. Mirrors `flagOnFor` in
 * `apps/convex/functions/lib/featureFlags.ts`; a `people` or `off` row means the default is not what runs.
 */
export function flagDefaultProblem(flagRows, defaultOn = FLAGS[FLAG]?.defaultOn === true) {
  if (!defaultOn) return `${FLAG} is not defaultOn in packages/shared/src/texShared/flags.cjs`;
  const row = flagRows.find((r) => r?.flagId === FLAG);
  if (row === undefined || row.mode === "everyone") return null;
  return `${FLAG} is set to ${String(row.mode)} on this preview, not on for everyone by default; clear its row in the console`;
}

/** Reads the preview's flag row and fails unless the flag is on by default. Writes nothing. */
function assertFlagDefaultOn(chat) {
  const problem = flagDefaultProblem(rows(chat.table("featureFlags")));
  if (problem !== null) throw new StepError(`flag: ${problem}.`);
}

async function until(step, test, timeoutMs = STEP_MS) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await test();
    if (value) return value;
    await pause(2_000);
  }
  throw new StepError(`${step}: timed out after ${timeoutMs / 1000} s.`);
}

/** The code the sign-in page's send left waiting, reissued once. Never printed. */
function reissuedCode(env, preview, phone) {
  const out = convex(["run", "--preview-name", preview, "functions/phoneCodes:previewReissue", JSON.stringify({ phone })], env);
  const code = /"code"\s*:\s*"(\d{6})"/.exec(out)?.[1];
  if (!code) throw new StepError("code: the preview gave no code back.");
  return code;
}

/** The address the email gate gets: reserved `example.com` (RFC 2606), one per fictional number, never a real inbox. */
export function gateEmailFor(phone) {
  const digits = String(phone).replace(/\D/g, "");
  if (!/^1\d{3}55501\d{2}$/.test(digits)) throw new StepError("email: not a fictional number.");
  return `text-tex-${digits}@example.com`;
}

/** The code "Email me a code" left waiting for the account, reissued once. Never printed. */
function reissuedEmailCode(env, preview, userId) {
  const out = convex(["run", "--preview-name", preview, "functions/signInEmails:previewReissue", JSON.stringify({ userId })], env);
  const code = /"code"\s*:\s*"(\d{6})"/.exec(out)?.[1];
  if (!code) throw new StepError("email: the preview gave no code back.");
  return code;
}

/**
 * "What's your email?", the gate every phone-made account meets before the first run (`EmailGate` in
 * `apps/mobile/app/(app)/_layout.tsx`). Passed the way a person passes it, not skipped: type the address, press
 * "Email me a code", type the code. Run 49060403487 sat here 180 s on both devices before this step existed.
 */
async function passEmailGate(page, env, preview, userId, phone) {
  const gate = await until("email gate", async () => {
    if (await page.getByTestId("gmail-first").isVisible().catch(() => false)) return "gmail";
    if (await page.getByTestId("email-check").isVisible().catch(() => false)) return "typed";
    if (await page.getByTestId("welcome-name").isVisible().catch(() => false)) return "none";
    if (await page.getByTestId("text-tex-handoff").isVisible().catch(() => false)) return "none";
    return null;
  }, 60_000);
  if (gate === "none") return false;
  if (gate === "gmail") await page.getByTestId("gmail-first-type-email").click();
  await page.getByTestId("email-check-address").fill(gateEmailFor(phone));
  await page.getByTestId("email-check-send").click();
  await page.getByTestId("email-check-code").waitFor({ timeout: 30_000 });
  const code = await until("email code", async () => {
    try {
      return reissuedEmailCode(env, preview, userId);
    } catch {
      return null;
    }
  }, 30_000);
  await page.getByTestId("email-check-code").focus();
  await page.keyboard.type(code);
  await until("email confirmed", async () => !(await page.getByTestId("email-check").isVisible().catch(() => false)), 30_000);
  return true;
}

function decodeQr(file) {
  try {
    return execFileSync("zbarimg", ["--raw", "-q", file], { encoding: "utf8" }).trim();
  } catch {
    throw new StepError("qr: the QR on the screen could not be read.");
  }
}

async function oneDevice(ctx, device) {
  const { env, preview, appOrigin, agentOrigin, playwright, browser, shots, log, results } = ctx;
  const check = (name, ok, why = "") => {
    results.push({ name: `${device}: ${name}`, ok });
    log(`${ok ? "PASS" : "FAIL"}  ${device}: ${name}${ok || !why ? "" : ` (${why})`}`);
    return ok;
  };
  const phone = freshPhone();
  const chat = simulatorChat(env, agentOrigin, phone, ctx.target(phone));
  if (linkFor(chat.table("phoneLinks"), phone) !== null) throw new StepError(`${device}: the number is already linked; run again.`);
  ctx.admit(phone);

  const profile = device === "iphone" ? playwright.devices["iPhone 13"] : playwright.devices["Desktop Safari"];
  const context = await browser.newContext({ ...profile });
  await context.addInitScript(() => {
    window.__opened = [];
    window.open = (url) => {
      window.__opened.push(String(url));
      return null;
    };
  });
  const page = await context.newPage();
  const shot = async (name) => page.screenshot({ path: join(shots, `${device}-${name}.png`) }).catch(() => undefined);
  try {
    // 1. A web sign-up by phone.
    let start = Date.now();
    await page.goto(`${appOrigin}/login`, { waitUntil: "networkidle", timeout: 60_000 });
    await page.getByText("Sign in with your phone instead").click();
    await page.getByLabel("Phone number").fill(phone.slice(2));
    await page.getByTestId("login-phone-send").click();
    await page.getByTestId("login-phone-code").waitFor({ timeout: 60_000 });
    const code = await until("code", async () => {
      try {
        return reissuedCode(env, preview, phone);
      } catch {
        return null;
      }
    }, 30_000);
    await page.getByTestId("login-phone-code").focus();
    await page.keyboard.type(code);
    const userId = await until("sign-up", async () => rows(chat.table("users")).find((row) => row.phone === phone)?._id ?? null);
    log(`${device}: signed up on the web by phone in ${elapsedMs(start)} ms`);

    // 2. "What's your email?", answered and confirmed.
    start = Date.now();
    const gated = await passEmailGate(page, env, preview, userId, phone).catch(async (error) => {
      await shot("email-gate");
      throw new StepError(`${device}: did not pass the email gate (${error.message}).`);
    });
    log(`${device}: ${gated ? `passed the email gate in ${elapsedMs(start)} ms` : "no email gate"}`);

    // 3. The flag, on by default and never put on here, then the rest of the first run.
    assertFlagDefaultOn(chat);
    const who = persona();
    start = Date.now();
    let named = false;
    await until("first run", async () => {
      if (await page.getByTestId("text-tex-handoff").isVisible().catch(() => false)) return true;
      if (!named && (await page.getByTestId("welcome-name").isVisible().catch(() => false))) {
        await page.getByTestId("welcome-name").fill(who.handle);
        await pause(1_500);
        await page.getByTestId("welcome-name-submit").click().catch(() => undefined);
        named = true;
        return false;
      }
      const heard = page.locator('[data-testid^="welcome-heard-"]').first();
      if (await heard.isVisible().catch(() => false)) await heard.click().catch(() => undefined);
      const confirm = page.getByTestId("managed-confirm-continue");
      if (await confirm.isVisible().catch(() => false)) await confirm.click().catch(() => undefined);
      return false;
    }, 180_000).catch(async (error) => {
      await shot("stuck");
      throw new StepError(`${device}: never reached the Text Tex screen (${error.message}; path ${new URL(page.url()).pathname}).`);
    });
    log(`${device}: first run finished on the Text Tex screen in ${elapsedMs(start)} ms`);
    await shot("handoff");

    // 4. The way to text.
    const href = expectedHref();
    if (device === "iphone") {
      await page.getByTestId("text-tex-open").click();
      const opened = await page.evaluate(() => window.__opened);
      check("Text Tex opens Messages to Tex's number with 'Hi Tex, I just signed up'", opened.includes(href), `opened ${opened.length} link(s), none the expected one`);
    } else {
      await page.getByTestId("text-tex-from-phone").click();
      const qr = page.getByTestId("text-tex-qr").locator("svg").first();
      await qr.waitFor({ timeout: 15_000 });
      await shot("qr");
      const file = join(shots, `${device}-qr-code.png`);
      await qr.screenshot({ path: file });
      const read = decodeQr(file);
      const number = (await page.getByTestId("text-tex-number").textContent())?.replace(/\D/g, "") ?? "";
      check("'Text from your phone instead' shows a QR that opens the same text", read === href && number === PREVIEW_TEX_NUMBER.slice(1), read === href ? "number under it differs" : "QR is another link");
    }

    // 5. The first text, from the number, and whose account answers.
    start = Date.now();
    await chat.send(`${device} first text`, FIRST_TEXT);
    await chat.answered(`${device} first text`, FIRST_TEXT);
    await pause(5_000);
    const problem = oneAccount({ users: rows(chat.table("users")), links: rows(chat.table("phoneLinks")), setups: rows(chat.table("textSetups")) }, phone);
    check("the first text gets Tex's reply in the same account, with no second account", problem === null, problem ?? "");
    log(`${device}: Tex answered the first text in ${elapsedMs(start)} ms`);

    // 6. The way out.
    await page.getByTestId("text-tex-skip").click();
    const landed = await until("skip", async () => (new URL(page.url()).pathname.startsWith("/console") ? true : null), 30_000).catch(() => false);
    check("Skip for now lands in the console", landed === true, `path ${new URL(page.url()).pathname}`);
    await shot("after-skip");
  } finally {
    await context.close();
  }
}

export async function run(env = process.env, { log = console.log } = {}) {
  if (env.APP_ENV !== "preview") throw new StepError("target: this runs on a pull request's preview only.");
  const { admitOnPreview, previewChatTarget, targetFor } = await import("./staging-about-you-live.mjs");
  const { origin: agentOrigin, preview } = targetFor(env);
  const appOrigin = appOriginFor(env);
  const shots = env.SCREENSHOT_DIR || "text-tex-shots";
  mkdirSync(shots, { recursive: true });
  const require = createRequire(new URL("../apps/mobile/package.json", import.meta.url));
  const playwright = require("@playwright/test");
  const browser = await playwright.webkit.launch();
  const results = [];
  const ctx = {
    env,
    preview,
    appOrigin,
    agentOrigin,
    playwright,
    browser,
    shots,
    log,
    results,
    target: (phone) => previewChatTarget(env, preview, phone),
    admit: (phone) => admitOnPreview(env, preview, phone),
  };
  try {
    for (const device of ["iphone", "mac"]) {
      try {
        await oneDevice(ctx, device);
      } catch (error) {
        results.push({ name: `${device}: run`, ok: false });
        log(`FAIL  ${error instanceof StepError ? error.message : `${device}: an unexpected error (details withheld).`}`);
      }
    }
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  log(failed.length === 0 ? `PASS  all ${results.length} checks` : `FAIL  ${failed.length} of ${results.length} checks`);
  if (failed.length > 0) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run().catch((error) => {
    console.error(error instanceof StepError ? error.message : "failed: an unexpected error (details withheld).");
    process.exit(1);
  });
}
