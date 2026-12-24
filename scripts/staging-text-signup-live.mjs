#!/usr/bin/env node
/**
 * A never-seen number texts Tex on a preview and is set up by text, end to end,
 * and the sign-up lands with its channel: the "new number texts Tex" half of
 * the production new-account check (Billy, 2026-12-01: run it in a synthetic
 * environment with a fake never-seen number, not a real one).
 *
 * Runs from `.github/workflows/text-signup-preview.yml` (manual, main only), on one pull request's preview: since
 * 2026-12-07 staging Tex runs on production Context and sets nobody up (docs/decisions/app-and-console/test-users.md).
 *
 * 1. Picks a fresh fictional number: +1, a random area code, 555-01XX. The
 *    simulator takes only those (`SIMULATED_PHONE`), and with eight hundred
 *    area codes a run almost never meets a number an earlier run set up; one
 *    that is already linked is refused before anything is texted.
 * 2. Admits the number past the preview's invite-only waitlist (`admitOnPreview`), then texts Tex through that
 *    preview's texts simulator, says hello,
 *    gives its name when asked, then takes the handle Tex suggests ("yes"), or, if that
 *    did not set it up, texts a one-word handle of its own. This is the
 *    setup (`functions/textSetup.ts`) a real new
 *    number gets; nothing is made any other way.
 * 3. Reads the preview's tables with the preview deploy key (`convex data`): the number's
 *    `phoneLinks` row names the new account, and that account's
 *    `signupChannels` row must exist with channel `tex`. Then the usage export
 *    (`usagePeople.exportRows`) must leave that sign-up out: a 555-01XX number is
 *    a test user (docs/decisions/app-and-console/test-users.md), and that export
 *    is what `sign-ups.csv` is written from (a preview names no
 *    usage workspace, so it has no sheet of its own).
 *
 * With `FIRST_TEXTS=sources` it instead sends the first texts of `SOURCE_CASES` (SUPA-326), each from its own fresh
 * number, and checks the saved name and the account's `ref`: the phrase tex.lc types names the source, and a deleted,
 * edited or made-up phrase signs up the same with none.
 *
 * Preview only (`targetFor`). Prints step names, timings, the channel and
 * the ref; never an account id, a key, a code or Tex's words. The account it
 * makes stays on the preview, a synthetic deployment, under its fictional number.
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  StepError,
  elapsedMs,
  parseThread,
  repliesAfter,
  sendFailure,
  simulatedPhone,
  simulatorKeyFor,
  simulatorSendUrl,
  simulatorThreadUrl,
} from "./staging-browser-use-e2e.mjs";

export const REPLY_TIMEOUT_MS = 120_000;
export const SET_UP_TIMEOUT_MS = 90_000;
const POLL_MS = 5_000;

/** A fresh fictional number: +1, an area code 200-999, then 555-0100..0199. */
export function freshPhone(pick = randomInt) {
  const area = String(pick(200, 1000));
  const line = String(pick(0, 100)).padStart(2, "0");
  return simulatedPhone(`+1${area}55501${line}`);
}

/** A run's own name and handle: lowercase letters only, so both pass the name and handle rules. */
export function persona(pick = randomInt) {
  const letters = Array.from({ length: 6 }, () => String.fromCharCode(97 + pick(0, 26))).join("");
  return { name: `Sam ${letters[0].toUpperCase()}${letters.slice(1)}`, handle: `signup${letters}` };
}

/** The newest `phoneLinks` row for `phone`, from `convex data` JSON lines, or null. */
export function linkFor(lines, phone) {
  for (const row of parseLines(lines)) if (row?.phone === phone && typeof row.userId === "string") return row;
  return null;
}

/** The `signupChannels` row for `userId`, from `convex data` JSON lines, or null. */
export function channelFor(lines, userId) {
  for (const row of parseLines(lines)) if (row?.userId === userId && typeof row.channel === "string") return row;
  return null;
}

function parseLines(text) {
  const rows = [];
  for (const line of String(text).split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      rows.push(JSON.parse(trimmed));
    } catch {
      // A line the CLI printed around the data.
    }
  }
  return rows;
}

/** Why the usage export fails the check for test user `userId`, or null: it must hold sign-ups and leave this one out. */
export function exportProblem(exported, userId) {
  if (!Array.isArray(exported?.signups)) return "export: the usage export has no sign-ups list.";
  if (exported.signups.some((s) => s?.userId === userId)) return "export: a test user's sign-up is in the usage export; sign-ups.csv would count it.";
  return null;
}

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `convex` against the deployment the deploy key names; its output, never echoed. */
export function convex(args, env) {
  try {
    return execFileSync("pnpm", ["--filter", "@context/convex", "exec", "convex", ...args], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch {
    throw new StepError(`convex ${args[0]}: failed.`);
  }
}

/**
 * One simulated 1:1 on staging, for this check and the setup-steps check (`staging-about-you-live.mjs`): send a text,
 * read the thread, wait for Tex's answer, read a staging table, and wait for the number's account. `target` points it at
 * a pull request's preview instead (`previewTarget` in `staging-about-you-live.mjs`): the simulator key that preview
 * accepts, and the `convex data` flags that read its own deployment.
 */
export function simulatorChat(env, origin, phone, target = {}) {
  const key = target.simulatorKey ?? simulatorKeyFor({ deployKey: env.CONVEX_DEPLOY_KEY, phone });
  const dataFlags = target.dataFlags ?? [];
  const headers = { "content-type": "application/json", "x-simulator-key": key };
  const table = (name) => convex(["data", name, "--limit", "200", "--order", "desc", "--format", "jsonLines", ...dataFlags], env);
  const send = async (step, text) => {
    const response = await fetch(simulatorSendUrl(origin), { method: "POST", headers, body: JSON.stringify({ phone, text }) }).catch(() => {
      throw new StepError(`${step}: the simulator did not answer.`);
    });
    const failure = sendFailure(response.status);
    if (failure !== null) throw new StepError(`${step}: ${failure}.`);
  };
  const thread = async () => {
    const response = await fetch(simulatorThreadUrl(origin, phone), { headers }).catch(() => null);
    return response !== null && response.status === 200 ? parseThread(await response.json()) : null;
  };
  const answered = async (step, sentText) => {
    const start = Date.now();
    while (Date.now() - start < REPLY_TIMEOUT_MS) {
      const read = await thread();
      if (read !== null && !read.typing && repliesAfter(read.messages, sentText).length > 0) return;
      await pause(POLL_MS);
    }
    throw new StepError(`${step}: Tex did not answer within ${REPLY_TIMEOUT_MS / 1000} seconds.`);
  };
  const setUp = async (timeoutMs) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const link = linkFor(table("phoneLinks"), phone);
      if (link !== null) return link;
      await pause(POLL_MS);
    }
    return null;
  };
  return { send, thread, answered, table, setUp };
}

/** A new person's setup by text: introduce, take the suggested handle, else give one. The account's link row. */
export async function setUpByText(chat, who, log) {
  const start = Date.now();
  const hello = `Hi Tex, I'm ${who.name}`;
  await chat.send("hello", hello);
  await chat.answered("hello", hello);
  log(`hello: Tex answered in ${elapsedMs(start)} ms`);
  // Name first (tex#264): a greeting is not a name, so Tex asks for one, and a short name of its own gets a suggested
  // username back.
  const named = Date.now();
  await chat.send("name", who.name);
  await chat.answered("name", who.name);
  log(`name: Tex answered in ${elapsedMs(named)} ms`);
  const asked = Date.now();
  await chat.send("yes", "yes");
  let link = await chat.setUp(SET_UP_TIMEOUT_MS);
  if (link === null) {
    await chat.send("handle", who.handle);
    link = await chat.setUp(SET_UP_TIMEOUT_MS);
  }
  if (link === null) throw new StepError("set up: no account was linked to the number.");
  log(`set up: account made and linked by text in ${elapsedMs(asked)} ms (via ${link.via ?? "unknown"})`);
  return link;
}

/** First texts a new number may open with (SUPA-326), and the `ref` its account must keep: null is none. */
export const SOURCE_CASES = {
  x: { text: (name) => `Hey Tex, found you on X. My name is ${name}`, ref: "x" },
  instagram: { text: (name) => `Hey Tex, found you on Instagram. My name is ${name}`, ref: "instagram" },
  tiktok: { text: (name) => `Hey Tex, found you on TikTok. My name is ${name}`, ref: "tiktok" },
  google: { text: (name) => `Hey Tex, found you on Google. My name is ${name}`, ref: "google" },
  deleted: { text: (name) => `Hey Tex, my name is ${name}`, ref: null },
  edited: { text: (name) => `Hey Tex, found you on X. I'm ${name}`, ref: null },
  "made up": { text: (name) => `Hey Tex, found you on Myspace. My name is ${name}`, ref: null },
};

/** What is wrong with a finished sign-up, or null: the channel is `tex`, the `ref` is the one expected, the name is theirs. */
export function sourceProblem({ channel, ref, name }, expected) {
  if (channel !== "tex") return `expected channel tex, got ${channel ?? "none"}`;
  if ((ref ?? null) !== expected.ref) return `expected ref ${expected.ref ?? "none"}, got ${ref ?? "none"}`;
  return name === expected.name ? null : "the saved name is not the one texted";
}

/**
 * Whether the first text gave Tex the name: the account is made already (Tex may finish in one turn, which deletes the
 * setup row), or the row holds the name and offers a username. Otherwise Tex is waiting for the name.
 */
export function nameReadBy(links, setups, phone) {
  if (linkFor(links, phone) !== null) return true;
  return parseLines(setups).some((row) => row?.phone === phone && typeof row.name === "string" && row.step === "handle");
}

/** One of `SOURCE_CASES`, end to end from its own fresh number. */
async function sourceCase(label, env, { origin, preview, admitOnPreview, previewChatTarget, log }) {
  const phone = freshPhone();
  const who = persona();
  const chat = simulatorChat(env, origin, phone, previewChatTarget(env, preview, phone));
  if (linkFor(chat.table("phoneLinks"), phone) !== null) throw new StepError("number: already linked on the preview; run again for a fresh one.");
  admitOnPreview(env, preview, phone);
  const first = SOURCE_CASES[label].text(who.name);
  await chat.send("first text", first);
  await chat.answered("first text", first);
  const nameRead = nameReadBy(chat.table("phoneLinks"), chat.table("textSetups"), phone);
  if (!nameRead) {
    await chat.send("name", who.name);
    await chat.answered("name", who.name);
  }
  // Tex may have set them up in that one turn; "yes" then only agrees with the username it took.
  await chat.send("yes", "yes");
  const link = await chat.setUp(SET_UP_TIMEOUT_MS);
  if (link === null) throw new StepError("set up: no account was linked to the number.");
  // The channel row is scheduled as the account is made, so it may land a moment after the link.
  let row = null;
  for (let i = 0; row === null && i < 6; i++) {
    if (i > 0) await pause(POLL_MS);
    row = channelFor(chat.table("signupChannels"), link.userId);
  }
  const user = parseLines(chat.table("users")).find((u) => u._id === link.userId);
  const problem = sourceProblem({ channel: row?.channel, ref: row?.ref, name: user?.name }, { ref: SOURCE_CASES[label].ref, name: who.name });
  if (problem !== null) throw new StepError(problem);
  log(`${label}: PASS  channel ${row.channel}; ref ${row.ref ?? "none"}; name saved as texted; name read from the first text: ${nameRead ? "yes" : "no, asked for"}`);
}

/** Every one of `SOURCE_CASES`, side by side; fails naming each that failed. */
export async function runSources(env, { log = console.log } = {}, one = sourceCase) {
  const { admitOnPreview, previewChatTarget, targetFor } = await import("./staging-about-you-live.mjs");
  const target = { ...targetFor(env), admitOnPreview, previewChatTarget, log };
  const labels = Object.keys(SOURCE_CASES);
  const results = await Promise.allSettled(labels.map((label) => one(label, env, target)));
  const failed = labels.filter((label, i) => {
    const { status, reason } = results[i];
    if (status === "rejected") log(`${label}: FAIL  ${reason instanceof StepError ? reason.message : "an unexpected error (details withheld)."}`);
    return status === "rejected";
  });
  if (failed.length > 0) throw new StepError(`first texts: ${failed.length} of ${labels.length} failed (${failed.join(", ")}).`);
  log(`PASS  all ${labels.length} first texts signed up with the right ref`);
}

export async function run(env = process.env, { log = console.log } = {}) {
  // Staging Tex runs on production Context and `/agent-texts/setup` is closed to it (Dev, 2026-12-07), so a never-seen
  // number is set up on a pull request's preview: its own Convex, its own texts simulator.
  // Loaded here: the about-you check imports this module's helpers.
  if (env.APP_ENV !== "preview") throw new StepError("target: staging Tex sets nobody up since 2026-12-07; run on a preview (APP_ENV=preview).");
  if (env.FIRST_TEXTS === "sources") return runSources(env, { log });
  const { admitOnPreview, previewChatTarget, targetFor } = await import("./staging-about-you-live.mjs");
  const { origin, preview } = targetFor(env);
  const phone = env.SIMULATED_PHONE ? simulatedPhone(env.SIMULATED_PHONE) : freshPhone();
  const who = persona();
  const chat = simulatorChat(env, origin, phone, previewChatTarget(env, preview, phone));

  // 1. A number nobody holds, admitted past the invite-only waitlist for this run.
  if (linkFor(chat.table("phoneLinks"), phone) !== null) throw new StepError("number: already linked on the preview; run again for a fresh one.");
  admitOnPreview(env, preview, phone);
  log(`number: a fresh fictional 555-01XX number on ${preview}`);

  // 2. The fixed exchange: introduce, take the suggested handle, else give one.
  const link = await setUpByText(chat, who, log);

  // 3. The sign-up's channel, in the table and in the export sign-ups.csv is written from.
  const row = channelFor(chat.table("signupChannels"), link.userId);
  if (row === null) throw new StepError("channel: no signupChannels row for the new account.");
  log(`channel: ${row.channel}; ref: ${row.ref ?? "none"}`);
  if (row.channel !== "tex") throw new StepError(`channel: expected tex, got ${row.channel}.`);
  const since = Date.now() - 60 * 60 * 1000;
  const exported = JSON.parse(convex(["run", "functions/usagePeople:exportRows", JSON.stringify({ since }), "--preview-name", preview], env));
  // A 555-01XX number makes a test user, which the usage export leaves out by design (Dev, 2026-12-07;
  // docs/decisions/app-and-console/test-users.md): its sign-up must be absent, or the sheets would count fake people.
  const problem = exportProblem(exported, link.userId);
  if (problem !== null) throw new StepError(problem);
  log("export: the test user's sign-up is left out of the usage export, as for every 555-01XX number");
  log("PASS  a never-seen number texted Tex, was set up, its sign-up landed with channel tex, and the usage export left the test user out");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run().catch((error) => {
    console.error(error instanceof StepError ? error.message : "failed: an unexpected error (details withheld).");
    process.exit(1);
  });
}
