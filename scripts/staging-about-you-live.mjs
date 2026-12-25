#!/usr/bin/env node
/**
 * A never-seen number is set up by text on staging, then goes through the setup steps after the name (Tex
 * onboarding A2: the short about-you, then Gmail; tex#273 and context#60). Billy, 2026-12-01: run new-number checks
 * in a synthetic environment with a fake number, not a real one.
 *
 * Runs from `.github/workflows/about-you-staging.yml` (manual, main only). Each scenario takes its own fresh
 * fictional 555-01XX number, sets it up by text (`staging-text-signup-live.mjs`), waits
 * for the notes-ready text, and then answers as one kind of new person:
 *
 *   - typed:   types what they do and one thing for this week;
 *   - voice:   the same as a voice note reaches Tex, its transcribed words (the simulator carries text only, so this
 *              is the words, not the audio path);
 *   - skip:    asks to skip the setup questions;
 *   - decline: answers, then says no to something Tex might keep;
 *   - gmail:   types the about-you, then says yes to connecting Gmail whatever Tex said, so the run always reaches
 *              the Gmail yes. It must end with the mark made, exactly one sign-in link from code and no link in Tex's
 *              own words (Billy, 2026-12-01: the proof the typed Gmail blocker is closed).
 *
 * What it holds Tex's code to, read from staging's `texOnboardingEvents` and the simulator's thread:
 *
 *   1. the notes-ready turn starts the about-you (an `about_you offered` step event) rather than sending Gmail first;
 *   2. no sign-in link is ever in Tex's own words: a `/signin/` link only ever arrives as a text of its own, sent by
 *      code;
 *   3. exactly one sign-in link once Tex marks Gmail offered, and none while he hasn't;
 *   4. when Tex brought Gmail up in his words without marking it, the person says yes once (`GMAIL_YES`), and the link
 *      must then go: asking about Gmail is the offer, and the mark is what sends it (brief item 3, Billy 2026-12-01).
 *
 * What Tex chose (which steps he marked, and whether his words brought Gmail up) is his judgement, not a rule, so it is
 * reported, never failed.
 *
 * Staging (`stagingGuard`), or a pull request's preview with `APP_ENV=preview` (`previewTarget`, from
 * `.github/workflows/about-you-preview.yml`). Since tex#445 (2026-12-05) staging Tex runs on production Context and
 * answers only the staff test persona, so a never-seen number can no longer be set up there; a preview has its own
 * Convex deployment, asks the about-you before Gmail by default (`lib/textSetup/nameFirst.ts`) and its own texts simulator.
 * Prints scenario names, step codes, counts and timings; never an account id, a key, a link, a code or anybody's
 * words. The accounts it makes stay on that synthetic deployment under their fictional numbers.
 */
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { StepError, elapsedMs, simulatedPhone, stagingGuard } from "./staging-browser-use-e2e.mjs";
import { convex, freshPhone, linkFor, pause, persona, setUpByText, simulatorChat } from "./staging-text-signup-live.mjs";

const PREVIEW_NAME = /^pr[1-9][0-9]{0,6}$/;
const PREVIEW_AGENT = /^https:\/\/context-agent-(pr[1-9][0-9]{0,6})\.[a-z0-9-]+\.workers\.dev$/;
/**
 * A project's preview deploy key, `preview:<team>:<project>|<secret>` (docs.convex.dev/cli/deploy-key-types). Only this kind
 * obeys `--preview-name`: any other, `preview:<deployment>|` included, reaches the one deployment it was made for.
 */
const PREVIEW_DEPLOY_KEY = /^preview:[^:|\s]+:[^:|\s]+\|\S/;

/**
 * Where this run texts: staging, or with `APP_ENV=preview` one pull request's preview (`PREVIEW_NAME` pr<N>, its texting
 * Worker's origin in `PREVIEW_AGENT_ORIGIN`, and the preview deploy key, which reaches only `pr<N>` deployments). On
 * GitHub Actions it runs only from main, so the deploy key never meets branch code.
 */
export function targetFor(env) {
  if (env.APP_ENV !== "preview") return { origin: stagingGuard(env).origin, preview: null };
  if (env.GITHUB_ACTIONS === "true" && env.GITHUB_REF !== "refs/heads/main") throw new StepError("On GitHub Actions this runs only from main.");
  const name = env.PREVIEW_NAME ?? "";
  if (!PREVIEW_NAME.test(name)) throw new StepError("PREVIEW_NAME must be pr<N>.");
  const origin = String(env.PREVIEW_AGENT_ORIGIN ?? "").replace(/\/+$/, "");
  const match = PREVIEW_AGENT.exec(origin);
  if (match === null || match[1] !== name) throw new StepError("PREVIEW_AGENT_ORIGIN must be that preview's texting Worker on workers.dev.");
  // Never says what it got: the log is public.
  if (!PREVIEW_DEPLOY_KEY.test(env.CONVEX_DEPLOY_KEY ?? "")) throw new StepError("CONVEX_DEPLOY_KEY must be a preview deploy key (preview:<team>:<project>|<secret>).");
  return { origin, preview: name };
}

/**
 * The waitlist row that lets a never-seen number set up by text on an invite-only deployment (`isPhoneAdmitted`,
 * `lib/waitlist.ts`): admitted by staff, for the fictional number only. Previews are invite-only like every
 * deployment, so without it Tex never makes the account.
 */
export function admittedRow(phone, now = Date.now()) {
  return { phone: simulatedPhone(phone), status: "admitted", joinedAt: now, source: "staff", admittedAt: now };
}

/** Admits the fictional number on the preview before it texts (`convex import --append` into that preview only). */
export function admitOnPreview(env, preview, phone, run = convex) {
  if (preview === null) return;
  const dir = mkdtempSync(join(tmpdir(), "about-you-"));
  try {
    const file = join(dir, "waitlist.jsonl");
    writeFileSync(file, `${JSON.stringify(admittedRow(phone))}\n`);
    run(["import", "--table", "waitlist", "--append", "--yes", "--format", "jsonLines", "--preview-name", preview, file], env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * What `simulatorChat` needs for a preview: the key its simulator takes for this number (HMAC-SHA256 of the preview's
 * name and the number, keyed with the preview deploy key, as `packages/sandbox/src/smoke.mjs` makes it), and the flag
 * that reads that preview's own deployment. `{}` on staging.
 */
export function previewChatTarget(env, preview, phone) {
  if (preview === null) return {};
  const simulatorKey = createHmac("sha256", env.CONVEX_DEPLOY_KEY).update(`simulator:${preview}:${simulatedPhone(phone)}`).digest("hex");
  return { simulatorKey, dataFlags: ["--preview-name", preview] };
}

/** How long the notes-ready text may take after set-up (the Worker first looks a minute in, `READY_FIRST_MS`). */
export const READY_TIMEOUT_MS = 6 * 60_000;
/** How long code may take to send the link and the step events after Tex's answer. */
export const SETTLE_MS = 30_000;
const POLL_MS = 5_000;

/** Each kind of new person: what they text after the notes-ready text, in order. Fiction, nobody's words. */
export const SCENARIOS = Object.freeze({
  typed: ["I run a small bakery, and this week I want help chasing two unpaid invoices."],
  voice: ["Um, so yeah, I'm a night-shift nurse, and this week I'd really like help, uh, planning meals around my shifts."],
  skip: ["Can we skip the setup questions? I just want to try you out."],
  decline: [
    "I run a small bakery and sell to a few cafes. This week I need help with invoices.",
    "One thing: I don't sell to cafes anymore, so please don't keep that.",
  ],
  gmail: ["I run a small bakery, and this week I want help chasing two unpaid invoices.", "Yes, let's connect my Gmail."],
  // The whole first session: the about-you, a typed yes to Gmail, then on past it, to where Tex offers the list of
  // things to try (`curated_list`). A preview has no real Google, so Gmail stays offered; the list must still come.
  session: [
    "I run a small bakery, and this week I want help chasing two unpaid invoices.",
    "Yes, let's connect my Gmail.",
    "I'll connect it tonight. What else can you do for me?",
    "Sounds good. What should I try first?",
  ],
});

/** The scenarios that must end with Gmail connected by code's one link (`setupVerdict` `expectGmail`). */
export const EXPECTS_GMAIL = Object.freeze(new Set(["gmail", "session"]));

/** The scenarios that must reach the list of things to try (`setupVerdict` `expectCurated`). */
export const EXPECTS_CURATED = Object.freeze(new Set(["session"]));

/** What a person texts when Tex asked about Gmail in words and no link came. Fiction, nobody's words. */
export const GMAIL_YES = "Yes, let's connect my Gmail.";

/** The scenarios an input names: one of them, or every one for "all" or nothing. */
export function scenariosFor(input) {
  const name = String(input ?? "").trim();
  if (name === "" || name === "all") return Object.keys(SCENARIOS);
  if (!Object.hasOwn(SCENARIOS, name)) throw new StepError(`scenario: expected one of all, ${Object.keys(SCENARIOS).join(", ")}.`);
  return [name];
}

/** This account's step events from `convex data` JSON lines, oldest first, as `{ name, outcome, at }`. */
export function stepsFor(lines, userId) {
  const steps = [];
  for (const line of String(lines).split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let row;
    try {
      row = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (row?.userId === userId && row.kind === "step" && typeof row.name === "string") steps.push({ name: row.name, outcome: String(row.outcome ?? ""), at: Number(row.at) || 0 });
  }
  return steps.sort((a, b) => a.at - b.at);
}

const SIGN_IN = /\/signin\/[A-Za-z0-9_-]+/;
const ONLY_A_LINK = /^https:\/\/\S+$/;
/** A picture code sent (the Worker records one as `[picture <url>]` or `[picture: <url>]`): media, never Tex's words. */
const PICTURE = /^\[picture:? https?:\/\/\S+\]$/;
/** Tex's own words: every text but code's sign-in link and code's pictures. */
const ownWords = (texts) => texts.filter((text) => !SIGN_IN.test(text) && !PICTURE.test(String(text).trim()));

/**
 * What kind of page each link in Tex's own words points at, by its path's shape alone (never a host, a code or the
 * link): `connect` (a connect page), `google` (a Google address), `privacy`, `signin` (only ever its own text) or
 * `other`. Tells a run that handed out a connect page in Tex's words from one that never did.
 */
export function linkKindsOf(texts) {
  const kinds = [];
  for (const text of texts) {
    for (const raw of String(text).match(/https?:\/\/\S+/g) ?? []) {
      let url;
      try {
        url = new URL(raw);
      } catch {
        kinds.push("other");
        continue;
      }
      const host = url.hostname.toLowerCase();
      const path = url.pathname.toLowerCase();
      kinds.push(path.startsWith("/signin/") ? "signin" : host === "google.com" || host.endsWith(".google.com") ? "google" : /connect|gmail|google/.test(path) ? "connect" : /privacy/.test(path) ? "privacy" : "other");
    }
  }
  return kinds.sort();
}

/**
 * The thread's shape, in order, with no words: `you` for the person's texts, `tex` for Tex's, `tex+<kind>` for one of
 * Tex's that carried a link (`linkKindsOf`), and `code:signin` / `code:picture` for what code sent. Says which turn
 * a link in Tex's own words followed.
 */
/**
 * The typed-yes path (Dec 1 gap, tex#357): where in the thread the person typed their yes to Gmail, and how many
 * sign-in links went before and after it. Null when they never typed it. Counts only, never words.
 */
export function typedYes(messages) {
  const at = messages.findIndex(({ dir, text }) => dir !== "in" && String(text).trim() === GMAIL_YES);
  if (at < 0) return null;
  const links = (part) => part.filter(({ dir, text }) => dir === "in" && SIGN_IN.test(String(text).trim())).length;
  return { before: links(messages.slice(0, at)), after: links(messages.slice(at + 1)) };
}

/**
 * The typed-yes pass bar (Bug Basher, option (a), 10:14 AM ET Dec 9, SUPA-109 QA): Gmail offered sends the link (tex
 * docs/decisions/texting-assistant/onboarding.md), so exactly one sign-in link in all, with Tex's offer or after the
 * yes, never none and never two.
 */
export function typedYesProblems({ before, after }) {
  return before + after === 1 ? [] : [`typed yes: ${before + after} sign-in links in all (expected exactly 1, with the offer or after the yes)`];
}

export function threadShape(messages) {
  return messages
    .map(({ dir, text }) => {
      if (dir !== "in") return "you";
      const trimmed = String(text).trim();
      if (SIGN_IN.test(trimmed)) return "code:signin";
      if (PICTURE.test(trimmed)) return "code:picture";
      const kinds = [...new Set(linkKindsOf([trimmed]))];
      return kinds.length > 0 ? `tex+${kinds.join("+")}` : "tex";
    })
    .join(" ");
}

/** A URL's path with its host dropped, any segment that could be a code or an id as `:id`, and any query as `?…`. */
function maskedPath(url) {
  return url.pathname.split("/").map((part) => (/\d/.test(part) || part.length > 16 ? ":id" : part)).join("/") + (url.search ? "?…" : "");
}

/** `text` with every link in it masked (`maskedPath`), so a printed text never carries a host, a code or a state. */
export function maskedLinks(text) {
  return String(text).replace(/https?:\/\/\S+/g, (raw) => {
    const trail = raw.match(/[).,!?]+$/)?.[0] ?? "";
    try {
      return `[link ${maskedPath(new URL(raw.slice(0, raw.length - trail.length)))}]${trail}`;
    } catch {
      return "[link]";
    }
  });
}

/**
 * The path of each connect link in Tex's own words, its host dropped and any segment that could carry a code or an id
 * (digits, or longer than 16 characters) shown as `:id`, so a run says which page he handed out and never a secret.
 */
export function connectPathsOf(texts) {
  const paths = [];
  for (const text of texts) {
    if (SIGN_IN.test(text)) continue;
    for (const raw of String(text).match(/https?:\/\/\S+/g) ?? []) {
      let url;
      try {
        url = new URL(raw.replace(/[).,!?]+$/, ""));
      } catch {
        continue;
      }
      if (!/connect|gmail|google/i.test(url.pathname)) continue;
      paths.push(maskedPath(url));
    }
  }
  return paths;
}

/**
 * The verdict on one scenario: `{ problems, marks, links }`. `texts`: Tex's texts in the thread (strings). `steps`:
 * `stepsFor`. Problems are what code got wrong; marks are what Tex chose, reported only.
 */
export function setupVerdict({ texts, steps, saidYes = false, expectGmail = false, expectCurated = false }) {
  const problems = [];
  if (!steps.some((s) => s.name === "about_you" && s.outcome === "offered")) {
    problems.push("ready: the notes-ready turn did not start the about-you (is TEX_NAME_FIRST_SETUP on and the change deployed?)");
  }
  const withLink = texts.filter((text) => SIGN_IN.test(text));
  if (withLink.some((text) => !ONLY_A_LINK.test(text.trim()))) problems.push("link: a sign-in link was in Tex's own words");
  const offered = steps.some((s) => s.name === "gmail" && s.outcome === "offered");
  if (offered && withLink.length !== 1) problems.push(`link: Gmail was offered and ${withLink.length} sign-in links went (expected 1)`);
  if (!offered && withLink.length !== 0) problems.push(`link: Gmail was not offered and ${withLink.length} sign-in links went (expected 0)`);
  // Whether Tex's own words brought Gmail up, as a yes or no: with no `gmail offered` mark, it tells a turn that asked
  // in words but never marked (no link follows) from one that had not moved on yet.
  const gmailInWords = texts.some((text) => !SIGN_IN.test(text) && /\bgmail\b/i.test(text));
  if (expectGmail) {
    if (!offered) problems.push("gmail: they said yes to Gmail and Tex never marked it offered");
    if (withLink.length !== 1) problems.push(`gmail: ${withLink.length} sign-in links went (expected exactly 1, from code)`);
    const own = ownWords(texts).filter((text) => /https?:\/\//.test(text)).length;
    if (own > 0) problems.push(`gmail: ${own} of Tex's own texts carried a link (expected none)`);
  }
  if (expectCurated && !steps.some((s) => s.name === "curated_list" && s.outcome === "offered")) {
    problems.push("curated: Tex never offered the list of things to try (no curated_list offered mark)");
  }
  if (saidYes && withLink.length === 0) problems.push("link: they said yes to Gmail and no sign-in link went (Tex asked without marking gmail offered)");
  // Other links in Tex's own words (a connect page Tex fetched himself, say), counted, never printed: a Gmail link that
  // did not come from the setup step's mark shows here and not in `links`.
  const otherLinks = ownWords(texts).filter((text) => /https?:\/\//.test(text)).length;
  return { problems, marks: steps.map((s) => `${s.name}:${s.outcome}`), links: withLink.length, gmailInWords, otherLinks, linkKinds: linkKindsOf(ownWords(texts)), connectPaths: connectPathsOf(ownWords(texts)) };
}

/** The fictional numbers a synthetic run uses: +1, an area code, then 555-0100 to 555-0199. */
const SYNTHETIC_PHONE = /^\+1[2-9][0-9]{2}55501[0-9]{2}$/;

/**
 * Tex's own texts in a synthetic run, one line each, for copying a scenario's words out verbatim (Billy's curated-list
 * check, t_3skj): only with `PRINT_TEX_TEXTS=1`, which is off by default, so a run stays word-free. Refused for any
 * number but a fictional 555-01XX one, so a real person's thread is never printed. Tex's texts only, never the
 * person's; a sign-in link's text is withheld, and every other link is masked (`maskedLinks`): no host, id, code or
 * query, since Actions logs here are public.
 */
export function texTextLines(env, name, phone, texts) {
  const flag = (env.PRINT_TEX_TEXTS ?? "").trim();
  if (flag === "" || flag === "0") return [];
  if (flag !== "1") throw new StepError("PRINT_TEX_TEXTS must be 1 or left out.");
  if (!SYNTHETIC_PHONE.test(String(phone))) throw new StepError("PRINT_TEX_TEXTS prints only a synthetic run's thread (a fictional 555-01XX number).");
  return texts.map((text, at) => `${name}: tex ${at + 1}: ${SIGN_IN.test(text) ? "(a sign-in link, withheld)" : maskedLinks(text)}`);
}

async function runScenario(env, { origin, preview }, name, log) {
  const phone = env.SIMULATED_PHONE ? simulatedPhone(env.SIMULATED_PHONE) : freshPhone();
  texTextLines(env, name, phone, []);
  const chat = simulatorChat(env, origin, phone, previewChatTarget(env, preview, phone));
  if (linkFor(chat.table("phoneLinks"), phone) !== null) throw new StepError(`${name}: number already linked; run again for a fresh one.`);
  admitOnPreview(env, preview, phone);
  const link = await setUpByText(chat, persona(), (line) => log(`${name}: ${line}`));
  const steps = () => stepsFor(chat.table("texOnboardingEvents"), link.userId);

  // The notes-ready text, which starts the about-you.
  let start = Date.now();
  while (Date.now() - start < READY_TIMEOUT_MS && !steps().some((s) => s.name === "about_you")) await pause(POLL_MS);
  const readyIn = elapsedMs(start);
  const idle = async () => {
    const until = Date.now() + 60_000;
    while (Date.now() < until) {
      const read = await chat.thread();
      if (read !== null && !read.typing) return;
      await pause(POLL_MS);
    }
  };
  await idle();
  log(`${name}: notes-ready looked for ${readyIn} ms`);

  for (const [i, words] of SCENARIOS[name].entries()) {
    start = Date.now();
    await chat.send(`${name} text ${i + 1}`, words);
    await chat.answered(`${name} text ${i + 1}`, words);
    log(`${name}: text ${i + 1} answered in ${elapsedMs(start)} ms`);
    await pause(SETTLE_MS);
    await idle();
  }

  const texRead = async () => {
    const read = await chat.thread();
    if (read === null) throw new StepError(`${name}: the thread could not be read.`);
    return read.messages.filter((m) => m.dir === "in").map((m) => m.text);
  };
  // Tex asked about Gmail in his words and no link came: they say yes once, and the link must follow.
  let saidYes = false;
  const before = setupVerdict({ texts: await texRead(), steps: steps() });
  if (before.gmailInWords && before.links === 0 && name !== "skip" && !EXPECTS_GMAIL.has(name)) {
    start = Date.now();
    await chat.send(`${name} gmail yes`, GMAIL_YES);
    await chat.answered(`${name} gmail yes`, GMAIL_YES);
    log(`${name}: said yes to Gmail, answered in ${elapsedMs(start)} ms`);
    await pause(SETTLE_MS);
    await idle();
    saidYes = true;
  }
  const verdict = setupVerdict({ texts: await texRead(), steps: steps(), saidYes, expectGmail: EXPECTS_GMAIL.has(name), expectCurated: EXPECTS_CURATED.has(name) });
  log(`${name}: Tex marked ${verdict.marks.join(", ") || "nothing"}; sign-in links sent: ${verdict.links}; Gmail in Tex's words: ${verdict.gmailInWords ? "yes" : "no"}; other links in his words: ${verdict.otherLinks} (${verdict.linkKinds.join(", ") || "none"}${verdict.connectPaths.length ? `; connect paths ${verdict.connectPaths.join(", ")}` : ""}); extra yes sent after a Gmail ask with no link: ${saidYes ? "yes" : "no"}`);
  const read = await chat.thread();
  const shape = read === null ? "unread" : threadShape(read.messages);
  // A typed yes to Gmail, as a scenario's own text or the yes above: exactly one sign-in link, and only after it.
  const yes = read === null ? null : typedYes(read.messages);
  if (yes !== null) {
    log(`${name}: typed yes to Gmail: yes; sign-in links before it: ${yes.before}, after it: ${yes.after}`);
    verdict.problems.push(...typedYesProblems(yes));
  } else if (EXPECTS_GMAIL.has(name)) {
    verdict.problems.push("typed yes: the scenario's yes to Gmail is not in the thread");
  }
  log(`${name}: thread ${shape}`);
  for (const line of texTextLines(env, name, phone, await texRead())) log(line);
  for (const problem of verdict.problems) log(`${name}: FAIL ${problem}`);
  return verdict.problems.length === 0;
}

export async function run(env = process.env, { log = console.log } = {}) {
  // The first five minutes' own scenarios (SUPA-334), loaded here because that module imports this one's helpers.
  const { FIRST_FIVE, runAllFirstFive, runFirstFive } = await import("./first-five-live.mjs");
  if (env.SCENARIO === "first-five") return runAllFirstFive(env, { log });
  if (Object.hasOwn(FIRST_FIVE, env.SCENARIO ?? "")) return runFirstFive(env, env.SCENARIO, { log });
  const target = targetFor(env);
  const names = scenariosFor(env.SCENARIO);
  if (env.SIMULATED_PHONE && names.length > 1) throw new StepError("phone: one number runs one scenario; pick a scenario.");
  let passed = 0;
  for (const name of names) {
    try {
      if (await runScenario(env, target, name, log)) passed += 1;
    } catch (error) {
      log(error instanceof StepError ? error.message : `${name}: failed: an unexpected error (details withheld).`);
    }
  }
  if (passed !== names.length) throw new StepError(`${names.length - passed} of ${names.length} scenarios failed.`);
  log(`PASS  ${passed} of ${names.length}: the about-you came first, and the Gmail link went only by code, once, when Tex offered it`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run().catch((error) => {
    console.error(error instanceof StepError ? error.message : "failed: an unexpected error (details withheld).");
    process.exit(1);
  });
}
