#!/usr/bin/env node
/**
 * A red main tells the bots that must act (SUPA-412; docs/decisions/testing/red-main-mail.md). Run by the two mail
 * jobs of `.github/workflows/revert-red-main.yml`, on main's code, with no secret: the run's own read-only token reads
 * the full runs and main's commits, and a GitHub run token (`id-token: write`) opens the gateway's one address for this.
 *
 *   NOTICE=red        as soon as a full run on main fails
 *   NOTICE=still-red  waits until 30 minutes after that run failed, and tells the DevOps lead if main is still red
 *
 * It sends run ids, commit ids and the kind of notice, and nothing else. The gateway looks up who merged, writes the
 * words and picks who gets them (`apps/mcp/src/redMain/`).
 *
 * The notice always names the run that first turned main red, whichever failed run started this, so a second red run
 * on an already red main repeats a notice the gateway has sent, and nobody is written to twice. One exception: two full
 * runs can go at once, so an older one can fail last. It is then the first, and a second, narrower first mail goes out.
 * The reminder asks whether a full run has passed since that one, and nothing else, so later red, cancelled or timed-out
 * runs can't stop it. Then it reads the red spell again, so it says what is true by then, and leaves an older red run's
 * reminder to that run's own job.
 *
 * DRILL=<run id>, only by hand, sends the same two mails about a failed full run on a branch, marked as a test, so the
 * whole path can be tried without breaking main:
 *
 *   gh workflow run full-checks.yml --ref <branch with a broken suite>
 *   gh workflow run revert-red-main.yml --ref main -f drill=<that run's id>
 *
 *   node --test scripts/red-main-mail.test.mjs
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { analyse, api, FULL_CHECKS, runsByCommit } from "./revert-red-main.mjs";

export const NOTICE_URL = "https://mcp.context.lc/internal/red-main/notice";
export const AUDIENCE = "context-red-main";
export const WAIT_MS = 30 * 60_000;
/** The gateway takes at most this many suspects; past it the merges can't be narrowed, so none are named. */
export const MAX_SUSPECTS = 20;
/** GitHub lists at most this many hundred runs. */
const PAGES = 10;
const TRIES = 5;
const ID = /^[1-9]\d{0,19}$/;
/** How long before GitHub is read again after a 5xx, a dropped connection or a broken answer. */
const READ_WAITS = [5_000, 15_000, 45_000, 90_000];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GitHub's reads, each tried again a few times when GitHub or the connection failed: one bad answer must not cost the
 * notice. Its refusals (4xx) fail at once; `api` has waited out a rate limit already.
 */
export function steady(get, { sleep = pause, log = console.log } = {}) {
  return async (path) => {
    for (let failed = 0; ; failed += 1) {
      try {
        return await get(path);
      } catch (error) {
        if (failed === READ_WAITS.length || (error.status !== undefined && error.status < 500)) throw error;
        log(`GitHub could not be read, trying again: ${error.message}`);
        await sleep(READ_WAITS[failed]);
      }
    }
  };
}

/** Main's full runs, newest first, back to the last page with a green one: without it, the first red run is unknown. */
async function fullRuns(get) {
  const runs = [];
  for (let page = 1; page <= PAGES; page += 1) {
    const { workflow_runs: more = [] } = await get(`/actions/workflows/${FULL_CHECKS}/runs?branch=main&event=push&per_page=100&page=${page}`);
    runs.push(...more);
    if (more.length < 100 || more.some(passed)) break;
  }
  return runs;
}

const passed = (run) => run.status === "completed" && run.conclusion === "success";

/** Whether main is still red since run `id` failed: no newer full run passed, nor that one when it was run again. */
export const stillRed = (runs, id) => !runs.some((run) => passed(run) && Number(run.id) >= Number(id));

/**
 * Main's red spell as its runs tell it: `{ run, green, suspects, failedAt }`, or null when main isn't red. Only a pass
 * or a failure counts: a run still going, cancelled or timed out neither ends a red spell nor hides one.
 */
export async function redSpell(runs, history) {
  const told = runs.filter((run) => run.status === "completed" && ["success", "failure"].includes(run.conclusion));
  const plan = await analyse(told, history);
  if (plan.action !== "open" && plan.action !== "report") return null;
  const byCommit = runsByCommit(told);
  // `analyse` lists suspects up to the first red run's commit. With no green commit in reach, it is the oldest failure
  // since the last pass, or of all that GitHub lists.
  const first = plan.green ? byCommit.get(plan.suspects.at(-1)?.sha) : undefined;
  const ours = [...byCommit.values()];
  const pass = ours.findIndex(passed);
  const red = first ?? ours.slice(0, pass === -1 ? undefined : pass).at(-1);
  const suspects = plan.green && plan.suspects.length <= MAX_SUSPECTS ? plan.suspects.map((commit) => commit.sha) : [];
  return { run: String(red.id), green: plan.green ? String(byCommit.get(plan.green).id) : null, suspects, failedAt: Date.parse(red.updated_at) };
}

/** The failed full run on a branch a drill names, in the same shape, or null when it isn't one or now passes. */
export async function drillSpell(get, id) {
  if (!ID.test(id)) throw new Error("a drill names one run id");
  const run = await get(`/actions/runs/${id}`);
  if (run.path?.split("@")[0] !== `.github/workflows/${FULL_CHECKS}`) throw new Error(`run ${id} is not a ${FULL_CHECKS} run`);
  if (run.head_branch === "main") throw new Error("a drill is about a branch, never main");
  if (run.status !== "completed" || run.conclusion !== "failure") return null;
  return { run: String(run.id), green: null, suspects: [run.head_sha], failedAt: Date.parse(run.updated_at) };
}

/** A GitHub run token for the gateway's address. A new one each time: each is taken once. */
export async function runToken(env, request = fetch) {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: bearer } = env;
  if (!url || !bearer) throw new Error("no run token here: the job needs id-token: write");
  const response = await request(`${url}&audience=${AUDIENCE}`, { headers: { Authorization: `Bearer ${bearer}` } });
  if (!response.ok) throw new Error(`GitHub gave no run token (HTTP ${response.status})`);
  return (await response.json()).value;
}

/** Sends one notice. A busy gateway is tried again; a refusal fails at once, in the gateway's words. */
export async function send(env, notice, { request = fetch, sleep = pause, log = console.log } = {}) {
  let last = "";
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    if (attempt > 0) await sleep(15_000 * 2 ** (attempt - 1));
    let response;
    let answer;
    try {
      const token = await runToken(env, request);
      response = await request(NOTICE_URL, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(notice) });
      answer = await response.json().catch(() => ({}));
    } catch (error) {
      last = error.message;
      log(`try ${attempt + 1}: ${last}`);
      continue;
    }
    if (response.ok) return answer;
    last = `HTTP ${response.status}${typeof answer.error === "string" ? `: ${answer.error.slice(0, 200)}` : ""}`;
    if (response.status < 500 && response.status !== 429) throw new Error(`the gateway refused the notice (${last})`);
    log(`try ${attempt + 1}: ${last}`);
  }
  throw new Error(`the notice was not sent after ${TRIES} tries (${last})`);
}

export async function main(env, { request = fetch, sleep = pause, now = Date.now, log = console.log } = {}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY ?? "")) throw new Error("GITHUB_REPOSITORY is missing");
  const late = env.NOTICE === "still-red";
  if (!late && env.NOTICE !== "red") throw new Error("NOTICE is red or still-red");
  const drill = String(env.DRILL ?? "").trim();
  const get = steady(api(env, request, { now, sleep, log }), { sleep, log });
  const history = async (sha) => get(`/commits?sha=${sha}&per_page=100`);
  let spell = drill ? await drillSpell(get, drill) : await redSpell(await fullRuns(get), history);
  if (spell && late) {
    const left = Math.min(WAIT_MS, spell.failedAt + WAIT_MS - now());
    if (left > 0) await sleep(left);
    // Green in between, even if red again since: that is a new red run, with 30 minutes and a job of its own.
    const runs = drill ? [] : await fullRuns(get);
    const red = drill ? await drillSpell(get, drill) : stillRed(runs, spell.run);
    // An older run that ended meanwhile clears merges with a pass. Red, it is the first one, and its own job reminds 30
    // minutes after it. A newer first one means only that ours has left GitHub's list.
    const told = red && !drill ? await redSpell(runs, history) : null;
    if (!red || (told && Number(told.run) < Number(spell.run))) spell = null;
    else if (told?.run === spell.run) spell = told;
  }
  if (!spell) {
    log(drill ? "That run is not failed, so there is nothing to test with." : "Main is not red now, or an older red run's job reminds. No mail.");
    return { sent: 0 };
  }
  const { run, green, suspects } = spell;
  const answer = await send(env, { kind: `${drill ? "drill-" : ""}${env.NOTICE}`, run, green, suspects }, { request, sleep, log });
  log(answer.off ? "The mail is switched off at the gateway. Nothing was sent." : answer.already ? `Already sent for run ${run}.` : `Sent to ${answer.sent} bot${answer.sent === 1 ? "" : "s"} about run ${run}.`);
  return answer;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    await main(process.env);
  } catch (error) {
    console.error(`::error::red-main-mail: ${error.message}`);
    process.exitCode = 1;
  }
}
