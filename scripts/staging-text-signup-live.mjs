#!/usr/bin/env node
/**
 * A never-seen number texts Tex on staging and is set up by text, end to end,
 * and the sign-up lands with its channel: the "new number texts Tex" half of
 * the production new-account check (Billy, 2026-12-01: run it in a synthetic
 * environment with a fake never-seen number, not a real one).
 *
 * Runs from `.github/workflows/text-signup-staging.yml` (manual, main only).
 *
 * 1. Picks a fresh fictional number: +1, a random area code, 555-01XX. The
 *    simulator takes only those (`SIMULATED_PHONE`), and with eight hundred
 *    area codes a run almost never meets a number an earlier run set up; one
 *    that is already linked is refused before anything is texted.
 * 2. Texts Tex through https://staging.context.lc/texts-simulator, says hello,
 *    gives its name when asked, then takes the handle Tex suggests ("yes"), or, if that
 *    did not set it up, texts a one-word handle of its own. This is the fixed
 *    name-first exchange (`functions/textSetup.ts`), the same one a real new
 *    number gets; nothing is made any other way.
 * 3. Reads staging's tables with the deploy key (`convex data`): the number's
 *    `phoneLinks` row names the new account, and that account's
 *    `signupChannels` row must exist with channel `tex`. Then the usage export
 *    (`usagePeople.exportRows`) must carry that sign-up with the same channel:
 *    that export is what `sign-ups.csv` is written from (staging names no
 *    usage workspace, so it has no sheet of its own).
 *
 * Staging only (`stagingGuard`). Prints step names, timings, the channel and
 * the ref; never an account id, a key, a code or Tex's words. The account it
 * makes stays on staging, a synthetic deployment, under its fictional number.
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
  stagingGuard,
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

/** The fixed name-first exchange: introduce, take the suggested handle, else give one. The account's link row. */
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

export async function run(env = process.env, { log = console.log } = {}) {
  const { origin } = stagingGuard(env);
  const phone = env.SIMULATED_PHONE ? simulatedPhone(env.SIMULATED_PHONE) : freshPhone();
  const who = persona();
  const chat = simulatorChat(env, origin, phone);

  // 1. A number nobody holds.
  if (linkFor(chat.table("phoneLinks"), phone) !== null) throw new StepError("number: already linked on staging; run again for a fresh one.");
  log(`number: a fresh fictional 555-01XX number`);

  // 2. The fixed exchange: introduce, take the suggested handle, else give one.
  const link = await setUpByText(chat, who, log);

  // 3. The sign-up's channel, in the table and in the export sign-ups.csv is written from.
  const row = channelFor(chat.table("signupChannels"), link.userId);
  if (row === null) throw new StepError("channel: no signupChannels row for the new account.");
  log(`channel: ${row.channel}; ref: ${row.ref ?? "none"}`);
  if (row.channel !== "tex") throw new StepError(`channel: expected tex, got ${row.channel}.`);
  const since = Date.now() - 60 * 60 * 1000;
  const exported = JSON.parse(convex(["run", "functions/usagePeople:exportRows", JSON.stringify({ since })], env));
  const signup = (exported?.signups ?? []).find((s) => s?.userId === link.userId);
  if (signup === undefined) throw new StepError("export: the sign-up is not in the usage export.");
  log(`export: sign-up row present, channel ${signup.channel ?? "none"}, ref ${signup.ref ?? "none"}`);
  if (signup.channel !== "tex") throw new StepError(`export: expected channel tex, got ${signup.channel ?? "none"}.`);
  log("PASS  a never-seen number texted Tex, was set up, and its sign-up landed with channel tex");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run().catch((error) => {
    console.error(error instanceof StepError ? error.message : "failed: an unexpected error (details withheld).");
    process.exit(1);
  });
}
