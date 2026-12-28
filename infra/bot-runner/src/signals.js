/**
 * Signals to a bot's coordinator (SUPA-325, lane D). The runner, in code and never by asking a model, tells the
 * coordinator when one of its threads finishes, fails, asks a question, goes quiet, has red checks or a merged pull
 * request, or was cut off by the run ending, and when the bot passes its daily limit.
 *
 * - What it leaves to the box: a live coordinator's loop sees a thread finish or fail within a second, from the pool's
 *   own result file, and wakes for it. Those two are signalled only when the run ended badly, so the loop may be the
 *   part that died.
 * - What it reads: `/tmp/botrun/threads.json`, written only by the helper pool, on every poll; and each thread's pull
 *   request, and what ended threads wait on (`waits.mjs`), from GitHub every `PULLS_MS`, through the run's own outbound
 *   intercept, so no token is held here.
 * - What it writes: one inbox item per signal, kind and ids only, never text. Everything one poll finds lands in the
 *   inbox together, so a burst is one wake. A signal the box could not take is found again by the next poll.
 * - What it keeps: `run.signals`, the last state it saw per thread, written only when that changes. Heartbeats and
 *   quiet timers are never stored.
 *
 * Only a coordinator run has a reader for these (`coordinatorPlan.mjs`). The kill switch is the runner Worker's
 * COORDINATOR_SIGNALS variable: on unless it is "0" or "off".
 */

import { boxOf } from "./box.js";
import { BOT_USER, HOME, PATH, RUN_DIR } from "./container.js";
import { CLOUDFLARE_CA } from "./egressPlan.js";
import { charge, coversSignal, enqueue, ledgerFor, runCost } from "./ledger.js";
import { LOOK_COMMAND, MAX_LOOKS, waitKey, waitOf } from "./waits.mjs";
import { within } from "./within.js";

export const SIGNALS = Object.freeze(["finished", "failed", "question", "quiet", "budget", "checks_red", "pr_merged", "exited", "wait_passed", "wait_failed", "wait_long"]);
/** No output, no tool call and no child process making progress for this long is quiet (`lastProgressAt`). */
export const QUIET_MS = 10 * 60_000;
/** A thread that stays quiet is told about again after another `QUIET_MS`, this many times in all. */
export const QUIET_TIMES = 2;
export const PULLS_MS = 2 * 60_000;
const READ_MS = 10_000;
const PULLS_READ_MS = 20_000;
const LOOKS_READ_MS = 30_000;
const MAX_THREADS = 200;
const MAX_PULLS = 30;

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const PULL = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})(?:#|\/pull\/)([1-9][0-9]{0,8})\/?$/;
const SHA = /^[0-9a-f]{40}$/;
const STATES = new Set(["working", "waiting", "review", "done", "failed"]);

export function signalsOn(value) {
  return value !== "0" && value !== "off";
}

/** `owner/repo#12` from that or the pull request's address, or null. */
export function pullOf(value) {
  const match = typeof value === "string" ? PULL.exec(value.trim()) : null;
  return match && !match[1].split("/").some((part) => /^\.+$/.test(part)) ? `${match[1]}#${match[2]}` : null;
}

const time = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
const parse = (text) => {
  try {
    return JSON.parse(String(text ?? "").trim());
  } catch {
    return null;
  }
};

/** What `readCommand` printed, checked (the box is untrusted): threads, or null when there is no readable file. */
export function parseRead(text) {
  const raw = parse(text);
  const usage = { usage: raw?.stats?.usage, usageByModel: raw?.stats?.usageByModel };
  if (!Array.isArray(raw?.threads)) return { threads: null, usage };
  const threads = [];
  const ids = new Set();
  for (const each of raw.threads.slice(0, MAX_THREADS)) {
    if (typeof each?.id !== "string" || !ID.test(each.id) || ids.has(each.id) || !STATES.has(each.state)) continue;
    ids.add(each.id);
    const wait = waitOf(each.waits?.kind, each.waits?.which);
    // A pull request it waits on is asked about there, not twice.
    const pull = wait && wait.which === pullOf(each.pr) ? null : pullOf(each.pr);
    threads.push({ id: each.id, state: each.state, ended: time(each.endedAt) > 0, pull, progressAt: Math.max(time(each.lastProgressAt), time(each.startedAt)), ...(wait && each.over !== true ? { wait } : {}) });
  }
  return { threads, usage };
}

/** Prints the threads and the helpers' token counts; `threads` is null when the pool wrote no file. */
export function readCommand(dir = RUN_DIR) {
  const script = `const fs=require("fs");const read=f=>{try{return JSON.parse(fs.readFileSync(process.argv[1]+"/"+f,"utf8"))}catch{return null}};` +
    `const t=read("threads.json")?.threads;` +
    `console.log(JSON.stringify({threads:Array.isArray(t)?t.map(({id,state,pr,startedAt,lastProgressAt,endedAt,waits})=>({id,state,pr,startedAt,lastProgressAt,endedAt,waits,over:waits?fs.existsSync(process.argv[1]+"/thread-waits-over/"+String(id).slice(2)):undefined})):null,stats:(({usage,usageByModel})=>({usage,usageByModel}))(read("helper-stats.json")??{})}))`;
  return ["node", "-e", script, dir];
}

/**
 * Runs in the box: what GitHub says of each pull request in PULLS, all asked in one GraphQL question (SUPA-432: three
 * REST calls each, every `PULLS_MS`, was a large share of the bots' allowance). Missing is unknown, never "not red":
 * a pull request GitHub refused, errored on, or listed only part of the check suites of (none red) is left out of this
 * round. It reads the head's check suites, not its rollup: the rollup leaves out manual runs (`Full checks`).
 * `limit` is what the question cost and what is left, for the log.
 */
export async function readPulls(pulls, api, request) {
  const nothing = { rows: [], limit: null };
  const asked = pulls.map((pull, i) => {
    const [repo, number] = pull.split("#");
    const [owner, name] = repo.split("/");
    return `p${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { pullRequest(number: ${Number(number)}) { merged state headRefOid ` +
      // 20 suites (16 was the most on 120 recent heads): the question's cost grows with this number.
      "commits(last: 1) { nodes { commit { oid status { state } checkSuites(first: 20) { pageInfo { hasNextPage } nodes { " +
      "checkRuns(first: 1, filterBy: { checkType: LATEST, conclusions: [FAILURE, TIMED_OUT] }) { nodes { conclusion } } } } } } } } }";
  });
  let body;
  try {
    const response = await request(api + "/graphql", {
      method: "POST",
      signal: AbortSignal.timeout(18_000),
      headers: { Authorization: "Bearer placeholder-injected", "Content-Type": "application/json", "User-Agent": "context-bot-runner" },
      body: JSON.stringify({ query: `query { rateLimit { cost remaining } ${asked.join(" ")} }` }),
    });
    if (!response.ok) return nothing;
    body = await response.json();
  } catch {
    return nothing;
  }
  const data = body?.data ?? {};
  const limit = data.rateLimit ?? null;
  // An error names the part of the answer it spoiled; one that names none spoils all of it.
  const spoiled = new Set((Array.isArray(body?.errors) ? body.errors : []).map((error) => error?.path?.[0]));
  if (spoiled.has(undefined)) return { rows: [], limit };
  const rows = pulls.map((pull, i) => {
    const found = spoiled.has(`p${i}`) ? null : data[`p${i}`]?.pullRequest;
    if (!found) return null;
    if (found.merged === true || found.state !== "OPEN") return { pull, merged: found.merged === true };
    const commit = found.commits?.nodes?.[0]?.commit;
    // The last listed commit can lag a push; its checks say nothing about the new head.
    if (!commit || commit.oid !== found.headRefOid) return null;
    const suites = commit.checkSuites;
    const red = ["FAILURE", "ERROR"].includes(commit.status?.state) ||
      (suites?.nodes ?? []).some((suite) => (suite?.checkRuns?.nodes ?? []).some((run) => ["FAILURE", "TIMED_OUT"].includes(run?.conclusion)));
    if (!red && (!suites || suites.pageInfo?.hasNextPage)) return null;
    return { pull, merged: false, red: red ? found.headRefOid : null };
  });
  return { rows: rows.filter(Boolean), limit };
}

export function pullsCommand() {
  return ["node", "-e", `const __name=(t)=>t;(${readPulls.toString()})(process.env.PULLS.split("\\n"),"https://api.github.com",fetch).then((answer)=>console.log(JSON.stringify(answer)))`];
}

/** `pullsCommand`'s answer by pull request, checked. What the question cost goes to the log. */
export function parsePulls(text) {
  const answer = parse(text);
  const { cost, remaining } = answer?.limit ?? {};
  if (Number.isFinite(cost) && Number.isFinite(remaining)) console.log(JSON.stringify({ worker: "bot-runner", event: "pulls_read", cost, remaining }));
  const rows = answer?.rows;
  return new Map((Array.isArray(rows) ? rows : []).filter((row) => pullOf(row?.pull) === row?.pull && row?.pull)
    .map((row) => [row.pull, { merged: row.merged === true, red: typeof row.red === "string" && SHA.test(row.red) ? row.red : null }]));
}

/** `LOOK_COMMAND`'s answer, checked: what is over, by `waitKey`. */
export function parseOvers(text, asked = 0) {
  const rows = parse(text)?.over;
  const overs = new Map((Array.isArray(rows) ? rows : []).filter((row) => typeof row?.[0] === "string" && ["passed", "failed"].includes(row[1])));
  console.log(JSON.stringify({ worker: "bot-runner", event: "waits_read", asked, over: overs.size, ...(Array.isArray(rows) ? {} : { unread: true }) }));
  return overs;
}

/** Puts every line of ITEMS in the inbox at once: written aside first, then moved in with one command. */
export function burstCommand(dir = RUN_DIR) {
  return ["bash", "-c", `set -e; mkdir -p "$1/inbox"; aside=$(mktemp -d "$1/signals.XXXXXX"); at=$(date +%s%N); i=0
while IFS= read -r line; do [ -n "$line" ] || continue; i=$((i+1)); printf '%s' "$line" > "$aside/$at-s$i.json"; done <<< "$ITEMS"
mv "$aside"/*.json "$1/inbox/"; rmdir "$aside"`, "signals", dir];
}

const itemOf = (signal, thread, now) => ({ type: "signal", signal, thread, at: new Date(now).toISOString(), unified: "1" });

/** A signal item read back from the box, or null for anything that isn't exactly one. */
export function signalItem(item) {
  if (item?.type !== "signal" || !SIGNALS.includes(item.signal) || typeof item.at !== "string" || !Number.isFinite(Date.parse(item.at))) return null;
  if (item.thread !== "" && !(typeof item.thread === "string" && ID.test(item.thread))) return null;
  return { type: "signal", signal: item.signal, thread: item.thread, at: item.at.slice(0, 40), unified: "1" };
}

/** The endings a live coordinator's loop sees for itself. */
const seenInBox = ({ signal }) => signal === "finished" || signal === "failed";
const FINISHED = new Set(["done", "review"]);

/** The signal a thread's move from `before` to `state` makes, or null. */
function moved(before, state) {
  if (before === state) return null;
  if (FINISHED.has(state)) return FINISHED.has(before) ? null : "finished";
  return state === "failed" ? "failed" : state === "waiting" ? "question" : null;
}

/**
 * The signals `threads` make against what was `seen` before, and what is seen now. Pure. `seen.threads[id]` keeps the
 * state (`s`), a quiet spell's last progress and how often it was told (`p`, `q`), the commit whose red checks were
 * told (`red`), a merge told (`m`) and the end of its wait told (`w`). `overs` is what is over of what threads wait on. `over` is the bot past its daily limit. `ending`: the run is over, so a thread
 * still going was cut off.
 */
export function signalsFrom({ threads, seen, pulls = new Map(), overs = new Map(), over = false, ending = false, now }) {
  const before = seen?.threads ?? {};
  const signals = [];
  const after = {};
  // A box already gone has no file to read: the threads last seen stand in for it.
  const current = threads ?? Object.entries(before).map(([id, was]) => ({ id, state: was.s, ended: was.e === 1, pull: null, progressAt: now }));
  for (const { id, state, ended, pull, wait, progressAt } of current) {
    const was = before[id] ?? {};
    const is = { ...was, s: state, ...(ended ? { e: 1 } : {}) };
    if (!ended) delete is.e;
    const say = (signal) => signals.push(itemOf(signal, id, now));
    const move = moved(was.s, state);
    // A thread ending to wait for GitHub says so through its wait, not as a finished thread: its end wakes nobody.
    const waitsNow = wait !== undefined && ended && was.e !== 1;
    if (move && !(waitsNow && move === "finished")) say(move);
    if (ending && (state === "working" || (state === "waiting" && !ended))) say("exited");
    if (!ending && state === "working" && progressAt > 0) {
      const told = was.p === progressAt ? was.q ?? 0 : 0;
      if (told < QUIET_TIMES && now - progressAt >= QUIET_MS * (told + 1)) {
        is.p = progressAt;
        is.q = told + 1;
        say("quiet");
      }
    }
    const github = pull ? pulls.get(pull) : undefined;
    if (github?.merged && was.m !== 1) {
      is.m = 1;
      say("pr_merged");
    }
    if (github?.red && was.red !== github.red) {
      is.red = github.red;
      say("checks_red");
    }
    const waited = wait ? overs.get(waitKey(wait)) : undefined;
    if (waited && was.w !== 1) {
      is.w = 1;
      say("wait_" + waited);
    }
    after[id] = is;
  }
  if (over && seen?.over !== true) signals.push(itemOf("budget", "", now));
  return { signals, seen: { threads: after, ...(over || seen?.over ? { over: true } : {}) } };
}

const print = (runner, command, env, ms) =>
  within(boxOf(runner.ctx).exec(command, { user: BOT_USER, env: { PATH, HOME, ...env }, stderr: "ignore" }).then((p) => p.output()), ms, "signals")
    .then((out) => new TextDecoder().decode(out.stdout));

async function pullsFor(runner, threads, seen) {
  const wanted = [...new Set(threads.filter((t) => t.pull && seen?.threads?.[t.id]?.m !== 1).map((t) => t.pull))];
  if (!wanted.length) return new Map();
  // More than one read takes: a different slice each time, so none is left out for good.
  const from = wanted.length > MAX_PULLS ? Math.floor(Date.now() / PULLS_MS) * MAX_PULLS % wanted.length : 0;
  const PULLS = [...wanted.slice(from), ...wanted.slice(0, from)].slice(0, MAX_PULLS).join("\n");
  return parsePulls(await print(runner, pullsCommand(), { PULLS, NODE_EXTRA_CA_CERTS: CLOUDFLARE_CA }, PULLS_READ_MS).catch(() => ""));
}

/** What is over of what ended threads wait on: each thing is asked about once, however many threads wait on it. */
async function oversFor(runner, threads, seen) {
  const wanted = [...new Map(threads.filter((t) => t.wait && seen?.threads?.[t.id]?.w !== 1).map((t) => [waitKey(t.wait), t.wait])).values()];
  if (!wanted.length) return new Map();
  const from = wanted.length > MAX_LOOKS ? Math.floor(Date.now() / PULLS_MS) * MAX_LOOKS % wanted.length : 0;
  const LOOKS = JSON.stringify([...wanted.slice(from), ...wanted.slice(0, from)].slice(0, MAX_LOOKS));
  return parseOvers(await print(runner, LOOK_COMMAND, { LOOKS, NODE_EXTRA_CA_CERTS: CLOUDFLARE_CA }, LOOKS_READ_MS).catch(() => ""), wanted.length);
}

/** The bot is past its daily limit: today's finished runs and this run's finished helpers, priced as the run will be. */
async function overLimit(runner, run, usage) {
  if (!Number.isFinite(run.limitUsd)) return false;
  const ledger = ledgerFor(await runner.read("ledger"));
  return charge(ledger, runCost(run, usage)).spentUsd >= run.limitUsd + ledger.raisedUsd;
}

/** On every poll of a coordinator run: what changed goes into the box's inbox as one burst. Returns the signals sent. */
export async function sendSignals(runner, run, { checkPulls = false, now = Date.now() } = {}) {
  const { threads, usage } = parseRead(await print(runner, readCommand(), {}, READ_MS));
  if (threads === null) return [];
  const [pulls, overs] = checkPulls ? await Promise.all([pullsFor(runner, threads, run.signals), oversFor(runner, threads, run.signals)]) : [new Map(), new Map()];
  const { signals: all, seen } = signalsFrom({ threads, seen: run.signals, pulls, overs, over: await overLimit(runner, run, usage), now });
  const signals = all.filter((item) => !seenInBox(item));
  if (signals.length) {
    const burst = await within(boxOf(runner.ctx).exec(burstCommand(), {
      user: BOT_USER, env: { PATH, HOME, ITEMS: signals.map((item) => JSON.stringify(item)).join("\n") }, stdout: "ignore", stderr: "ignore",
    }).then((p) => p.exitCode), READ_MS, "signals");
    if (burst !== 0) throw Error("The box took no signals");
  }
  if (JSON.stringify(seen) !== JSON.stringify(run.signals)) await runner.saveSignals(run, seen);
  return signals;
}

/**
 * As a run ends: what no poll had told yet, and `exited` for every thread the ending cut off, for the bot's queue.
 * `clean`: the coordinator's loop ended on its own, so it saw every thread that finished or failed.
 */
export async function lastSignals(runner, run, { clean, now = Date.now() }) {
  const text = boxOf(runner.ctx).running ? await print(runner, readCommand(), {}, READ_MS).catch(() => "") : "";
  const { signals } = signalsFrom({ threads: parseRead(text).threads, seen: run.signals, ending: true, now });
  return clean ? signals.filter((item) => !seenInBox(item)) : signals;
}

/**
 * Splits what the box left untaken: the signals to hand to the next run, and everything else. A signal this run already
 * started with is not handed on again after a clean end, so one that nothing reads can't start run after run.
 */
export function splitSignals(leftover, run, clean) {
  const signals = leftover.map(signalItem).filter((item) => item && !(clean && coversSignal(run.asks ?? [], item)));
  return { signals: signals.reduce(enqueue, []), rest: leftover.filter((item) => item?.type !== "signal") };
}
