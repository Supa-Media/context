// The helpers Tex started, in a bot's own box (SUPA-367). The box only; `texHelpers.js` is the runner's side.
//
//   texPool.mjs run              one pool (`helperPool.mjs` `supervise`) until `model-exit` is written
//   texPool.mjs read 3,4         what those helpers said and did, as one JSON line
//   texPool.mjs reap 3 20000     kills every process of helper 3; exits 0 only once none is left and none can start
//
// A bot on the runner's own coordinator dispatches through its work ledger. Here there is no main session: the runner
// writes one file for each helper Tex asked for, `tex/<group>.json`, and the pool starts what it finds there. Everything
// after that (the prompt, the checklist, messages, memory limits, kept conversations) is what any helper of a bot has.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { helperTag, supervise } from "./helperPool.mjs";
import { withoutSecrets } from "./scrub.mjs";
import { closedFor, currentOf, readRecords } from "./threadRecords.mjs";
import { processTable, stopAsked, threadProcesses } from "./threads.mjs";

const RUN_DIR = "/tmp/botrun";
const FOLDER = "tex";
const ASSIGNED = /^([1-9]\d{0,5})\.json$/;

function readJson(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

function publish(file, value) {
  writeFileSync(file + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

const resultOf = (dir, group) => join(dir, "helper-" + group + ".json");

/** The groups the runner wrote a file for, lowest first. */
function assignedIn(dir) {
  let names = [];
  try { names = readdirSync(join(dir, FOLDER)); } catch { /* none yet */ }
  return names.map((name) => Number(ASSIGNED.exec(name)?.[1])).filter(Boolean).sort((a, b) => a - b);
}

/**
 * The pool's snapshot: what to start, `Map<group, [task]>`. A helper asked to stop before it started never does, and one
 * told to go on with a conversation this box can't open is refused: started without it, it would do the work twice.
 */
export function assignedGroups(dir, env = process.env) {
  const groups = new Map();
  let threads = null;
  for (const group of assignedIn(dir)) {
    if (existsSync(resultOf(dir, group)) || startedIn(dir, group)) continue;
    if (stopAsked(dir, group)) {
      publish(resultOf(dir, group), { status: "failed", reason: "killed-stopped", killed: "stopped" });
      continue;
    }
    const task = readJson(join(dir, FOLDER, group + ".json"));
    if (typeof task?.brief !== "string" || typeof task.name !== "string") {
      publish(resultOf(dir, group), { status: "failed", reason: "error" });
      continue;
    }
    const { session, ...rest } = task;
    let resume;
    if (session !== undefined) {
      threads ??= readRecords(env.COORDINATOR_HOME).threads;
      const last = threads.findLast((each) => each.session === session);
      const from = last ? currentOf(threads, last.id) : null;
      if (from === null || closedFor(from, env) !== null) {
        publish(resultOf(dir, group), { status: "failed", reason: "error", sessionGone: true });
        continue;
      }
      // One conversation is one file: the helper still writing it ends first.
      if (!from.endedAt) continue;
      resume = from.id;
    }
    groups.set(group, [{ kind: "task", claim: "tex-" + group, ...rest, ...(resume ? { resume } : {}) }]);
  }
  return groups;
}

/** Whether the pool has started this helper: it is on the board (`threads.mjs` `threadBoard`), whose only writer it is. */
function startedIn(dir, group) {
  return (readJson(join(dir, "threads.json"))?.threads ?? []).some((each) => each?.id === "t-" + group);
}

/** What `read` prints: only facts the runner keeps, with every known secret shape taken out of the helper's own words. */
export function readHelpers(dir, groups, env = process.env) {
  const board = readJson(join(dir, "threads.json"))?.threads ?? [];
  const { threads: records } = readRecords(env.COORDINATOR_HOME ?? "/nonexistent");
  const stats = readJson(join(dir, "helper-stats.json")) ?? {};
  const assigned = new Set(assignedIn(dir));
  const helpers = {};
  for (const group of groups) {
    const row = board.find((each) => each?.id === "t-" + group);
    const result = readJson(resultOf(dir, group));
    helpers[group] = {
      assigned: assigned.has(group),
      ...(row ? { state: row.state, lastProgressAt: row.lastProgressAt, steps: row.steps, pr: row.pr } : {}),
      session: records.findLast((each) => each.id === "t-" + group)?.session ?? null,
      ...(result ? { result: { ...result, ...(typeof result.report === "string" ? { report: withoutSecrets(result.report) } : {}) } } : {}),
    };
  }
  return { ended: existsSync(join(dir, "exit")), helpers, usageByModel: stats.usageByModel ?? {} };
}

/**
 * Every live process of a helper: each one started with its mark in its environment (`helperPool.mjs` sets it), and
 * whatever those started. By that mark and not by the pool's own record, so a background process whose parents are gone
 * is still found.
 */
export function processesOf(dir, group, proc = "/proc") {
  const table = processTable(proc);
  const found = new Set();
  for (const pid of table.keys()) {
    if (pid === process.pid || pid === 1) continue;
    let environ;
    try { environ = readFileSync(join(proc, String(pid), "environ"), "utf8"); } catch { continue; }
    if (!environ.split("\0").includes("HELPER_OF=" + helperTag(dir, group))) continue;
    for (const each of threadProcesses(table, pid, new Set())) if (each !== process.pid && each !== 1) found.add(each);
  }
  return found;
}

/**
 * Kills helper `group` until nothing of it is left and nothing of it can start again. True then. It can't start once its
 * result is written, once the pool has ended, or when its stop was asked before its file ever came.
 */
export async function reap(dir, group, ms, { proc = "/proc", kill = process.kill.bind(process) } = {}) {
  for (const until = Date.now() + ms; ; await sleep(100)) {
    const left = processesOf(dir, group, proc);
    const over = existsSync(resultOf(dir, group)) || existsSync(join(dir, "exit")) || (stopAsked(dir, group) && !existsSync(join(dir, FOLDER, group + ".json")));
    if (left.size === 0 && over) return true;
    if (Date.now() >= until) return false;
    // Only one that is ending: a helper nobody stopped and that has no result yet is still at work.
    if (over || stopAsked(dir, group)) for (const pid of left) try { kill(pid, "SIGKILL"); } catch { /* already gone */ }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, script, command, first, second] = process.argv;
  if (command === "run") {
    // An image from before a change to either script has both or neither: they are copied in together (Dockerfile).
    mkdirSync(join(RUN_DIR, FOLDER), { recursive: true, mode: 0o700 });
    await supervise(RUN_DIR, assignedGroups, process.env.HELPER_COMMAND, Number(process.env.INBOX_HELPER_LIMIT) || 1);
  } else if (command === "read") {
    process.stdout.write(JSON.stringify(readHelpers(RUN_DIR, first.split(",").map(Number))));
  } else if (command === "reap" && /^[1-9]\d{0,5}$/.test(first ?? "")) {
    process.exitCode = (await reap(RUN_DIR, Number(first), Number(second) || 0)) ? 0 : 1;
  } else {
    console.error("Use: " + dirname(script) + "/texPool.mjs run | read GROUPS | reap GROUP MS");
    process.exitCode = 64;
  }
}
