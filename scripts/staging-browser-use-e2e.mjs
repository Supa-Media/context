#!/usr/bin/env node
/**
 * Tex's browser on staging, end to end: a load-only Air France check-in page,
 * asked for by text through https://staging.context.lc/texts-simulator.
 *
 * Runs from `.github/workflows/browser-use-staging.yml` (manual, main only).
 * The staging Tex Worker's browser is Browser Use; this is the proof that the
 * whole path works — a text, the Worker's turn, the browser, the answer —
 * and not a direct call to Browser Use's API (`scripts/browser-use-lab.mjs`
 * is that, and is no substitute).
 *
 * 1. The alpha persona signs in to staging's control plane with a code issued
 *    for this run (`staging-sign-in-code.mjs`: single-use, ten minutes).
 * 2. If the simulated number is not alpha's yet, it texts Tex, Tex answers
 *    with its "connect your account" link (`/texts/<token>`), alpha's session
 *    opens that link (`textLinks:claimPhoneLinkInvite`, what the app's page
 *    calls) and the number texts back `link CODE`, what that page shows. That is the real
 *    sign-in link; nothing is linked any other way.
 * 3. The number asks Tex to open the check-in page and, if the fields are
 *    not on the first screen, the guest "booking details" path, then say what
 *    it sees. No sign-in, and nothing is typed or submitted on the airline's
 *    form. The run passes when
 *    Tex reports the form's fields (booking reference and last name) and no
 *    bot wall or Chrome error.
 *
 * Staging only: it refuses unless APP_ENV is staging and the origin is
 * exactly https://staging.context.lc, and on GitHub Actions unless the ref is
 * main. The simulated number is a fictional 555-0100..0199 one. The
 * simulator key that claims it is derived from the deploy key, so a rerun
 * presents the same key, and it is never printed.
 *
 * Nothing printed is a code, token, key or cookie. Of Tex's answers only the
 * browse reply is printed, once its verdict is in, and only through
 * `loggableReply`: one line, truncated to LOGGABLE_REPLY_MAX characters, with
 * sign-in links, `link CODE` commands and anything token-shaped masked. The
 * hello thread, which carries the connect link, is never printed. Exit status
 * 1 names the step that failed.
 */
import { createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";

export const STAGING_ORIGIN = "https://staging.context.lc";
/** Staging's seeded alpha persona (docs/staging.md). */
export const PERSONA = `${"alpha"}@supa.media`;
/** The default simulated number. 555-0177 was claimed by the 2026-11-29 hand run's random key, so not that one. */
export const DEFAULT_PHONE = "+12125550190";
export const CHECK_IN_PAGE = "https://wwws.airfrance.us/check-in";
export const HELLO_TEXT = "Hi Tex, this is the staging browser check.";
/** The browse ask. Its AF-FORM-VISIBLE tag is optional for a pass: browseVerdict reads the fields Tex names. */
export const BROWSE_TEXT =
  `Please open ${CHECK_IN_PAGE} in your browser and get far enough to see the check-in form's fields ` +
  "(the booking reference and the last name). If they are not on the first screen, you may click the control " +
  'that lets a guest check in with booking details (today it reads "Enter my booking details"). ' +
  "If a browser step reports a failure but the check-in chooser is on screen, still click " +
  '"Enter my booking details". ' +
  "Do not sign in to an Air France account, do not type into the form, do not submit it, " +
  "and do not complete a captcha challenge. " +
  "Tell me the labels of the check-in form fields you can see, then end your answer with exactly one of: " +
  "AF-FORM-VISIBLE (the booking reference and last name fields are themselves visible, not just a check-in page), " +
  "AF-BOT-WALL (a captcha, access denied or bot check) only when an actual challenge, an access-denied page " +
  "or a bot check blocks the form; an idle reCAPTCHA badge with no challenge showing is not AF-BOT-WALL, " +
  "or AF-LOAD-ERROR (the page did not load).";
export const LINK_REPLY_TIMEOUT_MS = 120_000;
export const LINKED_TIMEOUT_MS = 120_000;
/**
 * Twelve minutes for Tex's browse verdict: Tex's browser job may run up to 15,
 * and the workflow's job stops at 20, so a slow browse is still read here.
 */
export const BROWSE_TIMEOUT_MS = 12 * 60_000;
const POLL_MS = 3_000;

/** +1, a real area code, then 555-01XX: the numbers the simulator takes (Tex's `simulatorLog.ts`). */
const SIMULATED_PHONE = /^\+1[2-9]\d{2}55501\d{2}$/;

/**
 * What the number texts back to link itself: `link CODE`, the same string the
 * app's /texts/<token> page shows (`linkMessage` in
 * apps/mobile/features/texts/textsLink.ts) and the only shape Tex's Worker
 * reads as a link command (its `LINK_COMMAND`). A bare code is not one, so
 * Tex never consumes it and the number never links.
 */
export function linkReply(code) {
  return `link ${code}`;
}

/** A step that failed names itself and its reason, with no URL or value in it. Only these are printed. */
export class StepError extends Error {}

/** Refuse anything but staging: APP_ENV, the exact origin, and main on GitHub Actions. */
export function stagingGuard(env) {
  if (env.APP_ENV !== "staging") throw new StepError("APP_ENV must be staging.");
  if ((env.STAGING_ORIGIN ?? STAGING_ORIGIN) !== STAGING_ORIGIN) throw new StepError(`The origin must be ${STAGING_ORIGIN}.`);
  if (env.GITHUB_ACTIONS === "true" && env.GITHUB_REF !== "refs/heads/main") throw new StepError("On GitHub Actions this runs only from main.");
  const deployment = env.STAGING_CONVEX_DEPLOYMENT ?? "";
  if (!/^[a-z0-9-]+$/.test(deployment)) throw new StepError("STAGING_CONVEX_DEPLOYMENT is required.");
  if (!env.CONVEX_DEPLOY_KEY) throw new StepError("CONVEX_DEPLOY_KEY (the staging deploy key) is required.");
  return { origin: STAGING_ORIGIN, convexUrl: `https://${deployment}.convex.cloud` };
}

/** The simulated number: a fictional 555-01XX one, the default when none is given. */
export function simulatedPhone(value) {
  const phone = (value ?? "").trim() || DEFAULT_PHONE;
  if (!SIMULATED_PHONE.test(phone)) throw new StepError("The simulated number must be +1, an area code, then 555-0100 to 555-0199.");
  return phone;
}

/**
 * The simulator key for staging and one number: HMAC-SHA256 of the number,
 * keyed with the staging deploy key. Stable, so every run presents the key
 * that claimed the number; 64 hex digits, which the simulator accepts.
 */
export function simulatorKeyFor({ deployKey, phone }) {
  if (typeof deployKey !== "string" || deployKey === "") throw new Error("A deploy key is needed for the simulator key.");
  return createHmac("sha256", deployKey).update(`simulator:staging:${simulatedPhone(phone)}`).digest("hex");
}

export function simulatorSendUrl(origin) {
  return `${origin}/texts-simulator/api/send`;
}

export function simulatorThreadUrl(origin, phone) {
  return `${origin}/texts-simulator/api/thread?phone=${encodeURIComponent(phone)}`;
}

/** The send's answer: 200 is queued. Anything else names what went wrong, never the body. */
export function sendFailure(status) {
  if (status === 200) return null;
  if (status === 404) return "the simulator is off (is SIMULATOR on for the staging Tex Worker?)";
  if (status === 409) return "the simulated number is claimed by another key; dispatch with another 555-01XX number";
  if (status === 429) return "the reply queue for the simulated number is full";
  if (status === 401) return "the simulator key was refused";
  return `the simulator answered HTTP ${status}`;
}

/** A thread read, checked: `in` is Tex, `out` is the simulated phone. */
export function parseThread(body) {
  if (body === null || typeof body !== "object" || !Array.isArray(body.messages)) throw new Error("the simulator thread could not be read");
  const messages = body.messages.map((m) => {
    if (m === null || typeof m !== "object" || typeof m.id !== "number" || (m.dir !== "in" && m.dir !== "out") || typeof m.text !== "string") {
      throw new Error("the simulator thread has a malformed message");
    }
    return { id: m.id, dir: m.dir, text: m.text, ...(typeof m.at === "number" ? { at: m.at } : {}) };
  });
  return { messages, typing: body.typing === true };
}

/** Tex's answers after the latest `out` message carrying `sentText`, oldest first. */
export function repliesAfter(messages, sentText) {
  let sent = null;
  for (const m of messages) if (m.dir === "out" && m.text === sentText && (sent === null || m.id > sent.id)) sent = m;
  if (sent === null) return [];
  return messages.filter((m) => m.dir === "in" && m.id > sent.id && m.text.trim() !== "");
}

/** The token of a "connect your account" link on staging (`/texts/<token>`) in Tex's answers, or null. */
export function linkTokenIn(replies, origin = STAGING_ORIGIN) {
  const pattern = new RegExp(`${origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/texts/([A-Za-z0-9_-]{16,128})`);
  for (const reply of replies) {
    const match = pattern.exec(reply.text);
    if (match) return match[1];
  }
  return null;
}

/** Final failures: Tex's own verdict words, or a Chrome error page's marks (which no answer would say in passing). */
const FAIL_SIGNS = [/AF-BOT-WALL/, /AF-LOAD-ERROR/, /chrome-error|chromewebdata|\bERR_[A-Z_]{4,}/];

/** A booking reference field, by meaning. */
const BOOKING_FIELD = /booking (reference|code|number)|reservation (code|number|reference)|\bPNR\b|ticket number|confirmation (code|number)/i;
/** A last name field, by meaning. */
const LAST_NAME_FIELD = /last name|surname|family name/i;
/** A sentence that says what Tex will do or was asked to do, not what it saw. */
const INTENT = /\b(i'll|i will|i'm going to|i am going to|let me|look for|get far enough|please)\b/i;
/** A negation: "I haven't typed anything or submitted it" is not a submit. */
const NEGATION = /\b(not|never|no|nothing|without)\b|n't\b/i;
/** Tex saying it typed into or submitted the form. */
const TYPED_OR_SUBMITTED =
  /\b(i|i've|i have|i just)\s+(submitted|typed|entered|filled)\b|\b(submitted|typed (in|into)|filled (in|out)) (the|your|my) (form|details|booking)|\bform (was|has been) submitted\b/i;
/** A run of this many words copied from BROWSE_TEXT marks a sentence as an echo of the ask. */
const ECHO_RUN_WORDS = 8;

const wordsOf = (text) => text.toLowerCase().replace(/[\u2018\u2019]/g, "'").match(/[a-z0-9'-]+/g) ?? [];
const PROMPT_RUNS = (() => {
  const words = wordsOf(BROWSE_TEXT);
  const runs = new Set();
  for (let i = 0; i + ECHO_RUN_WORDS <= words.length; i++) runs.add(words.slice(i, i + ECHO_RUN_WORDS).join(" "));
  return runs;
})();
function echoesPrompt(sentence) {
  const words = wordsOf(sentence);
  for (let i = 0; i + ECHO_RUN_WORDS <= words.length; i++) {
    if (PROMPT_RUNS.has(words.slice(i, i + ECHO_RUN_WORDS).join(" "))) return true;
  }
  return false;
}
const sentencesOf = (text) => text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());

/**
 * What Tex says it saw: its answers with the e2e's own ask removed. Drops
 * BROWSE_TEXT itself, any sentence copying a long run of it, and any sentence
 * of intent ("I'll look for the booking reference and the last name"), so a
 * reply that only repeats the question names no field.
 */
export function observedText(text) {
  return sentencesOf(text.split(BROWSE_TEXT).join("\n"))
    .filter((s) => !INTENT.test(s) && !echoesPrompt(s))
    .join("\n");
}

/**
 * The verdict on Tex's answers to the browse: pass when one names a booking
 * reference field and a last name field by meaning, in what Tex says it saw
 * (observedText, so an echo of the ask does not count), and no answer shows a
 * bot wall or a Chrome error or says Tex typed into or submitted the form.
 * AF-FORM-VISIBLE is optional: it makes a reply naming fewer than both fields
 * a failure rather than a wait. `null` while undecided, including while Tex is
 * still typing an answer that may name the fields. The reason never quotes an
 * answer.
 */
export function browseVerdict(replies, typing = false) {
  const text = replies.map((r) => r.text).join("\n");
  for (const sign of FAIL_SIGNS) {
    if (sign.test(text)) return { pass: false, reason: "Tex reported a bot wall, a Chrome error or a failed load" };
  }
  const own = text.split(BROWSE_TEXT).join("\n");
  if (sentencesOf(own).some((s) => TYPED_OR_SUBMITTED.test(s) && !NEGATION.test(s))) {
    return { pass: false, reason: "Tex said it typed into or submitted the check-in form" };
  }
  const seen = observedText(text);
  const booking = BOOKING_FIELD.test(seen);
  const lastName = LAST_NAME_FIELD.test(seen);
  if (booking && lastName) {
    return { pass: true, reason: "the check-in form is visible, with its booking reference and last name fields" };
  }
  if (typing) return null;
  if (!booking && !lastName && !/AF-FORM-VISIBLE/.test(text)) return null;
  return { pass: false, reason: "Tex did not name both the booking reference and last name fields as seen on the form" };
}

/** The most characters of Tex's browse reply the log shows; past it, one ellipsis. */
export const LOGGABLE_REPLY_MAX = 800;

/**
 * Tex's reply as one line that is safe in a public Actions log. Masks, in
 * order: sign-in and connect links (`…/texts/<token>`) and bare `/texts/<token>`
 * paths, a `link CODE` command (the Worker's LINK_COMMAND), JWT- and
 * bearer-shaped tokens, 32+ hex digits and any other 40+ character run of
 * token characters. Verdict words (AF-FORM-VISIBLE, AF-BOT-WALL,
 * AF-LOAD-ERROR) and field names are kept: they are what the log is for.
 * Whitespace collapses to single spaces, so no reply line can start a
 * workflow command. Then truncated to LOGGABLE_REPLY_MAX with one ellipsis.
 * Never returns the raw text.
 */
export function loggableReply(text) {
  if (typeof text !== "string") return "";
  const masked = text
    .replace(/https?:\/\/[^\s]*?\/texts\/[A-Za-z0-9_-]{16,128}/g, "[link]")
    .replace(/\/texts\/[A-Za-z0-9_-]{16,128}/g, "/texts/[token]")
    .replace(/\blink\s+[A-Za-z0-9]{6,10}\b/gi, "link [code]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[token]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]+/gi, "Bearer [token]")
    .replace(/\b[0-9a-fA-F]{32,}\b/g, "[secret]")
    .replace(/[A-Za-z0-9_+\/=-]{40,}/g, "[secret]")
    .replace(/\s+/g, " ")
    .trim();
  return masked.length > LOGGABLE_REPLY_MAX ? `${masked.slice(0, LOGGABLE_REPLY_MAX)}…` : masked;
}

/** Never print what an error carries: a Convex error's data names only its code. */
export function errorCode(error) {
  const data = error?.data;
  if (data && typeof data === "object" && typeof data.code === "string") return data.code;
  return error?.name ?? "unknown";
}

export function elapsedMs(start, now = Date.now()) {
  return Math.max(0, now - start);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(step, action) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof StepError) throw error;
    throw new StepError(`${step}: failed (${errorCode(error)}).`);
  }
}

async function pollUntil(step, read, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await read();
    if (found !== null && found !== undefined) return found;
    await pause(POLL_MS);
  }
  throw new StepError(`${step}: nothing within ${Math.round(timeoutMs / 1000)} seconds.`);
}

export async function run(env = process.env, { log = console.log } = {}) {
  const { origin, convexUrl } = stagingGuard(env);
  const phone = simulatedPhone(env.SIMULATED_PHONE);
  const headers = { "content-type": "application/json", "x-simulator-key": simulatorKeyFor({ deployKey: env.CONVEX_DEPLOY_KEY, phone }) };
  const { ConvexHttpClient } = await import("convex/browser");
  const { makeFunctionReference } = await import("convex/server");
  const { stagingSignInCode } = await import("./staging-sign-in-code.mjs");
  const ref = (name) => makeFunctionReference(name);
  const convex = new ConvexHttpClient(convexUrl, { logger: false });

  const send = async (step, text) => {
    const response = await call(step, () => fetch(simulatorSendUrl(origin), { method: "POST", headers, body: JSON.stringify({ phone, text }) }));
    const failure = sendFailure(response.status);
    if (failure !== null) throw new StepError(`${step}: ${failure}.`);
  };
  const replies = async (step, sentText) => {
    const response = await call(step, () => fetch(simulatorThreadUrl(origin, phone), { headers }));
    const failure = sendFailure(response.status);
    if (failure !== null) throw new StepError(`${step}: ${failure}.`);
    const thread = parseThread(await response.json());
    return { replies: repliesAfter(thread.messages, sentText), typing: thread.typing };
  };

  let signedIn = false;
  try {
    // 1. alpha signs in with a code issued for this run, never printed.
    let start = Date.now();
    const signed = await call("sign in", () =>
      convex.action(ref("auth:signIn"), { provider: "email", params: { email: PERSONA, code: stagingSignInCode(PERSONA) } }),
    );
    if (!signed?.tokens?.token) throw new StepError("sign in: refused.");
    convex.setAuth(signed.tokens.token);
    signedIn = true;
    log(`sign in: alpha signed in in ${elapsedMs(start)} ms`);

    // 2. The number answers as alpha: linked already, or linked now through Tex's own link.
    const linkedHere = async () => (await call("phone link", () => convex.query(ref("functions/textLinks:myPhoneLink"), {})))?.phone === phone;
    if (await linkedHere()) {
      log(`link: ${phone} is already alpha's`);
    } else {
      start = Date.now();
      await send("hello send", HELLO_TEXT);
      // A number nobody has linked gets Tex's "connect your account" link (`/texts/<token>`).
      const token = await pollUntil("connect link (Tex sent no /texts/ link)", async () => linkTokenIn((await replies("hello thread", HELLO_TEXT)).replies, origin), LINK_REPLY_TIMEOUT_MS);
      log(`connect link: Tex asked to connect the account in ${elapsedMs(start)} ms`);
      start = Date.now();
      let claimed;
      try {
        claimed = await convex.action(ref("functions/textLinks:claimPhoneLinkInvite"), { token });
      } catch (error) {
        const code = errorCode(error);
        if (code === "EMAIL_PROOF_REQUIRED") {
          throw new StepError("claim link: alpha already signs in with another phone, and moving it needs an emailed code. Unlink alpha's phone in staging, or dispatch with alpha's simulated number.");
        }
        throw new StepError(`claim link: failed (${code}).`);
      }
      if (typeof claimed?.code !== "string" || claimed.code === "") throw new StepError("claim link: no code shown.");
      await send("code send", linkReply(claimed.code));
      await pollUntil("linked", async () => ((await linkedHere()) ? true : null), LINKED_TIMEOUT_MS);
      log(`link: ${phone} linked to alpha in ${elapsedMs(start)} ms`);
    }

    // 3. The load-only browse, answered by Tex's Worker and its browser.
    start = Date.now();
    await send("browse send", BROWSE_TEXT);
    log("browse send: queued");
    // Tex may answer "on it" first; wait for its verdict word or a failure sign.
    // The last browse-thread text read is kept, so a timeout still shows what Tex said.
    let said = "(none)";
    let verdict;
    try {
      verdict = await pollUntil("browse reply (no verdict from Tex)", async () => {
        const read = await replies("browse thread", BROWSE_TEXT);
        said = read.replies.map((r) => r.text).join("\n") || "(none)";
        return browseVerdict(read.replies, read.typing);
      }, BROWSE_TIMEOUT_MS);
      log(`browse reply: Tex answered in ${elapsedMs(start)} ms`);
    } finally {
      // What Tex said, on a pass, a fail or a timeout: masked and truncated, never raw.
      log(`browse text: ${loggableReply(said)}`);
    }
    if (!verdict.pass) throw new StepError(`browse: ${verdict.reason}.`);
    log(`PASS: ${verdict.reason}; nothing was typed or submitted.`);
  } finally {
    if (signedIn) await convex.action(ref("auth:signOut"), {}).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await run(process.env);
  } catch (error) {
    // Only a StepError's words are printed: any other error may carry a value from a response.
    console.error(`FAIL: ${error instanceof StepError ? error.message : `unexpected error (${errorCode(error)})`}`);
    process.exitCode = 1;
  }
}
