#!/usr/bin/env node
// Runs inside the per-bot container, serialized by flock. No note bodies or
// credentials are persisted. State lasts for this run, including its helpers.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { SHORT_RUN_MS, fromPerson, personFirstOn } from "./personFirst.mjs";
import { boxStatus, budgetFor, lightCap, lightCounted, lightFull, overviewFor, runningGroups } from "./budget.mjs";
import { STEER_NOTICE, keepSteer, takeSteers } from "./steers.mjs";
export { STEER_NOTICE, takeSteers };

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
const key = (task) => task.id + ":" + task.version;
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
/** The model classes a dispatch may give a group (`packages/shared/src/modelClasses.cjs`). */
export const SIZES = Object.freeze(["small", "medium", "large"]);
/**
 * No new helper group after this long into a run: the run is stopped at 2 hours (`ledger.js` `RUN_SECONDS`), and a
 * group started later rarely finishes, so the stop cut it off and the run ended as a timeout (exit 124).
 */
export const LAST_DISPATCH_MS = 100 * 60_000;
/**
 * How long `work helpers` holds its answer while every group is still running. Orchestrators polled it about 15 times
 * in 3 minutes, decided the 2-hour limit was near, and exited, which stopped every helper (Workhorse, Dec 17, 2026:
 * all helpers "failed" in every run from about 01:30 UTC). A held answer makes each poll mean real time.
 */
export const HELPERS_HOLD_MS = 45_000;
/**
 * From this long into a run, `work helpers` and `work wait` tell the orchestrator to record what finished and end its
 * turn. Helpers still running then keep going until the run's deadline (`helperPool.mjs`) and the next run reconciles
 * them. Without it the orchestrator waited on its last helper until the 2-hour stop killed it (exit 137): no result
 * row, so the run was charged $0 and counted as failed, and three in a row marked the bot failing (Workhorse, Dec 19).
 */
export const WRAP_UP_MS = 110 * 60_000;
export const WRAP_UP = "wrap up: the run is nearly over. Record every finished helper's outcome, save MEMORY.md and end your turn now. Helpers still running keep going until the deadline, and the next run reconciles them.";
const wrappingUp = (startedAt) => Number.isFinite(startedAt) && Date.now() - startedAt > WRAP_UP_MS;
/**
 * A deploy restarts the gateway's workspace objects, and for a few seconds the inbox read fails (SUPA-242, piece 4:
 * runs ended as exit 75, "inbox unavailable", when a restart landed at their start or end). The first and last reads
 * wait these delays, about 23 seconds in all, on a failure a restart causes, before giving up. Never a timeout (each
 * read already waits up to 90 seconds) and never a denial: those still fail at once. RESTART_RETRY=0 turns it off.
 */
export const RESTART_RETRY_DELAYS_MS = Object.freeze([1_000, 2_000, 4_000, 8_000, 8_000]);
const RESTART_CODES = new Set(["network", "unavailable", "http-500", "http-502", "http-503", "http-504"]);
/** Whether a failed start or end read waits out a restart: on unless the runner sets RESTART_RETRY to 0. */
export function restartRetryOn(value = process.env.RESTART_RETRY) {
  return value !== "0";
}
/** The person-first switch inside the box (`personFirst.mjs`): on unless the runner sets PERSON_FIRST to 0. */
export function personFirst(value = process.env.PERSON_FIRST) {
  return personFirstOn(value);
}
/**
 * Said after every work answer while a person's message waits on the bot (`waitingOf`). The row leaves the work list
 * only on a reply or a close (an acknowledgement marks it accepted), so a refresh after the reply clears it.
 */
export const ANSWER_FIRST = "A person's message is waiting on you: answer this in its thread before anything else (claim it, reply, record it), then run work refresh.";
/** Said by work list, wait and helpers once a run is past `SHORT_RUN_MS` and it has held back background work. */
export const SHORT_RUN = "short run: this run is past 15 minutes, so it takes only people's messages now. Finish what you have claimed, record every outcome, save MEMORY.md and end your turn; the next run starts right away and takes the rest. Helpers still running finish on their own.";
/** SUPA-309's switch inside the box: on unless the runner sets RELIABLE_ASKS to 0 (`reliableAsks.js`). */
export function reliable(value = process.env.RELIABLE_ASKS) {
  return value !== "0";
}

// Pin the runner's setting when the run starts. Later shell calls share the same budget.
export function helperLimit() {
  const value = process.env.INBOX_HELPER_LIMIT;
  // 1 to 20, the card's range (MAX_HELPER_LIMIT, SUPA-241); anything else gets the default of 6.
  return /^(?:[1-9]|1[0-9]|20)$/.test(value ?? "") ? Number(value) : 6;
}

// A heavy command (an app export, a full test run) is what fills a standard-1 box, not the helper count or a helper
// editing code: with six Claude processes plus one `expo export`, memory.peak hit 4.29 GB of 4 GiB (SUPA-241,
// 2026-12-19). Heavy commands take turns through the box-wide lock (`heavy-lock.sh`, SUPA-309), so several helper
// groups may hold a code step at once. The default, in MiB of a 4096 MiB box: seven Claude processes (the
// orchestrator and six helpers, about 154 each) are 1075, and the one heavy command the lock lets run is 1408, which
// leaves 1613. Keep 1024 of that free for the page cache and the kernel, and give each code step not holding the lock
// 256 for what it runs outside it (git, a single test file, a script): 589 / 256 is 2, plus the holder makes 3. With
// the lock off (HEAVY_LOCK=0), one code step at a time, as before. INBOX_BUILD_LIMIT overrides either.
// SUPA-317: with helper classes on (HELPER_CLASSES, the `runner.helper-classes` flag), a code step is light until it
// runs a heavy command, so this cap no longer gates dispatch: the light count (`budget.mjs`) and the box's heavy slots
// (`heavy-lock.sh`) do. It still applies with helper classes off, and with the lock off (HEAVY_LOCK=0).
export const BUILD_LIMIT = 3;
export function buildLimit(value = process.env.INBOX_BUILD_LIMIT, lock = process.env.HEAVY_LOCK) {
  if (/^[1-6]$/.test(value ?? "")) return Number(value);
  return lock === "0" ? 1 : BUILD_LIMIT;
}
const isBuild = (task) => task?.step === "code" || task?.thread === "lifecycle:code";

// The small, medium and large models a group's helper may start on (`modelClasses.cjs`), checked again here: the
// value becomes one process's MODEL and nothing else. An unknown or missing class runs the orchestrator's own model.
const MAX_REMAINS = 2000;
const SAFE_MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
export function helperModel(size, classes = process.env.HELPER_MODELS, fallback = process.env.MODEL) {
  try {
    const model = JSON.parse(classes ?? "{}")?.[size];
    if (["small", "medium", "large"].includes(size) && typeof model === "string" && SAFE_MODEL.test(model)) return model;
  } catch { /* no classes: the run's own model */ }
  return fallback;
}

// CLI errors can come from the filesystem, network or workspace. Never print their text.
const hints = new Map([
  ["No claim", "No matching claim. Run work claimed and copy its exact claim field. Only for new assignments, claim the key from work list before dispatch."],
  ["Stale claim", "Run work claimed. Once its helper stops, use work retry OLD_KEY with the reason. Recheck current work and previous results before dispatch."],
  ["Stale", "The key is stale or settled. Run work overview and copy the exact claim field, including its version."],
  ["Unavailable", "Task already claimed. Run work claimed. Wait for its helper and pick a different independent task."],
  ["Helper running", "Check work helpers and wait for the helper to exit before recording outcomes."],
  ["Build limit", "As many helpers are on code steps as this box allows at once. Dispatch that code step after one of their outcomes is recorded, and dispatch other work now."],
  ["Helper limit", "All helper groups are busy. Run work claimed, then finish recording every outcome in a group before claiming another."],
  ["Evidence required", "Include concrete evidence in a quoted argument of at least eight characters. Keep the current claim."],
  ["Blocker required", 'Use work blocked KEY "owner" "resolution condition" "deadline" "what you tried and the Context record". Record a blocker only after trying the step yourself. Deadline must be YYYY-MM-DD or YYYY-MM-DDTHH:mm:ssZ (optionally with milliseconds). Keep the current claim.'],
  ["Size", "Name a group's class once, before its keys: work dispatch large KEY KEY + small KEY. Classes are small, medium and large."],
  ["Fast path", "This run answers a person's messages only, with no helpers: claim each row, reply in its thread yourself, then record it. Hand longer digging on with work retry KEY 'what remains'; the follow-up run takes it."],
  ["Short run", "This run is past 15 minutes and takes only people's messages now. Finish what you have claimed, record every outcome, save MEMORY.md and end your turn; the next run starts right away and takes this row."],
  ["Late", "No new helper groups this late in the run. Keep waiting with work helpers until it says wrap up, record every finished outcome, save MEMORY.md and end your turn; the next run picks up the rest."],
  ["Lock files", "heavy-lock: cannot open the lock files; the dispatch did not run. Keep working on what you hold and try again in a minute."],
  ["Limit", "Use work overview, or work list --limit N with a limit from 1 to 50."],
  ["Unknown command", "Use work overview, budget, list, dispatch, helpers, claim, claimed, verified, blocked, retry, wait or refresh."],
]);

export function correctiveHint(error) {
  // A refusal that carries its own words (SUPA-317's "Light helpers full (10 of 10 ...)").
  if (error?.message === "Light full" && typeof error.hint === "string") return error.hint;
  return hints.get(error?.message) ?? "Inbox unavailable. Retry work refresh --overview before deciding the inbox is empty. Keep existing claims.";
}

/** A failed page or changed snapshot must never turn into an empty workload. */
export async function refresh(call, previous = {}) {
  const tasks = new Map();
  const pages = new Set();
  let page = await call(previous.snapshot ? { workSnapshot: previous.snapshot } : {});
  if (page.unchanged && previous.snapshot && previous.snapshot === page.snapshot) return previous;
  const { snapshot, total } = page;
  if (!snapshot || !Number.isSafeInteger(total)) throw Error("Missing work snapshot");
  for (;;) {
    if (page.snapshot !== snapshot || page.total !== total || !Array.isArray(page.tasks)) throw Error("Work changed");
    for (const task of page.tasks) {
      if (!task.id || !task.version || !["actionable", "review", "info", "waiting"].includes(task.disposition)) throw Error("Invalid task");
      tasks.set(key(task), task);
    }
    if (!page.nextPage) break;
    if (!page.tasks.length || tasks.size >= total || pages.has(page.nextPage)) throw Error("Invalid work page");
    pages.add(page.nextPage);
    page = await call({ workPage: page.nextPage });
  }
  if (tasks.size !== total) throw Error("Incomplete work snapshot");
  return { snapshot, tasks: Array.from(tasks.values()) };
}

export async function orient(url, bot, fields, request = fetch, deadline = Infinity) {
  const response = await request(url, {
    method: "POST",
    redirect: "error",
    // Large workspaces can take longer than 20s to assemble a bound inbox.
    signal: AbortSignal.timeout(Math.max(1, Math.min(deadline - Date.now(), process.env.SLOW_INBOX_READ ? 90_000 : 20_000))),
    // The same external intercept as the harness supplies the bound grant.
    headers: { Authorization: "Bearer placeholder-injected", "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "orient", arguments: { for: bot, check: true, work: true, ...fields } },
    }),
  });
  if (!response.ok) throw Object.assign(Error("Check-in failed"), { status: response.status });
  const { result } = await response.json();
  // The gateway's refusal stays on the error as `detail` (its first line only), for a short reason in the transcript.
  if (result?.isError || !result?.content?.[0]?.text) throw Object.assign(Error("Check-in unavailable"), { detail: String(result?.content?.[0]?.text ?? "").split("\n")[0] });
  return JSON.parse(result.content[0].text.split("\n")[0]);
}

const isUrgent = (t) => t.urgent || t.urgency === "urgent";

/**
 * SUPA-309. A fast run's scope (`reliableAsks.js` `scopeOf`), from RUN_SCOPE: the people whose lines woke it and the
 * threads it owes. Null for an ordinary run. Anything malformed is no scope at all, never a wider one: the runner
 * only sets it for a fast run, and a fast run with a broken scope still sees only rows from people.
 */
export function scopeFrom(value = process.env.RUN_SCOPE) {
  if (typeof value !== "string" || value === "") return null;
  try {
    const { people, threads } = JSON.parse(value);
    return {
      people: (Array.isArray(people) ? people : []).filter((p) => typeof p === "string").map((p) => p.toLowerCase()),
      threads: (Array.isArray(threads) ? threads : []).filter((t) => Array.isArray(t) && typeof t[0] === "string").map(([note, thread]) => [note, typeof thread === "string" ? thread : ""]),
    };
  } catch {
    return { people: [], threads: [] };
  }
}

/** A row from a person (`@handle`), not from a bot, a routine or a project: the one definition (`personFirst.mjs`). */
export { fromPerson };

const scopedThread = (scope, t) => !!scope && scope.threads.some(([note, thread]) => t.note === note && !!thread && t.thread === thread);

/** Whether a row belongs to this run: every row in an ordinary run, only the scope's people and triggering threads in a fast one. */
export function inScope(scope, t) {
  if (!scope) return true;
  if (scopedThread(scope, t)) return true;
  if (!fromPerson(t)) return false;
  if (!scope.people.length && !scope.threads.length) return true;
  return scope.people.includes(t.from.toLowerCase()) || scope.threads.some(([note, thread]) => t.note === note && (!thread || (t.thread ?? "") === thread));
}

/**
 * The person asks still waiting on this bot after the final read: actionable rows from people, or in a fast run's exact
 * triggering thread whoever sent them (a person's proxy, such as a driver mailbox), in scope, whatever this
 * run recorded about them locally. Only a change in Context (a reply, an acknowledgement or a close) takes a row out
 * of the work list (a reply or a close), or marks it accepted (an ack), so a row read and recorded without one is
 * still here, and is owed (SUPA-309 part 3).
 */
export function owedOf(state) {
  // An ack is a disposition too: the check-in marks the ask accepted (`workspaceStore/askStates.js` `check`).
  return state.view.tasks.filter((t) => t.disposition === "actionable" && t.state !== "accepted" && (fromPerson(t) || scopedThread(state.scope, t)) && inScope(state.scope, t))
    .slice(0, 10).map((t) => ({ type: "owed", note: t.note, ...(t.thread ? { thread: t.thread } : {}), from: t.from, version: t.version,
      ...(state.asked?.[t.id] ? { dropped: "1" } : {}) }));
}

// Keep urgent rows and priority order. Reserve up to half a bounded window
// for actionable work so review-only projects cannot hide every direct ask.
function windowOf(rows, limit) {
  const visible = rows.slice(0, limit);
  if (visible.length < rows.length) {
    let needed = Math.min(3, Math.floor(limit / 2)) - visible.filter((t) => t.disposition === "actionable").length;
    const extras = [];
    for (let i = limit; needed > 0 && i < rows.length; i++) {
      if (rows[i].disposition !== "actionable") continue;
      const at = visible.findLastIndex((t) => !isUrgent(t) && t.disposition === "review");
      if (at < 0) break;
      visible.splice(at, 1);
      extras.push(rows[i]);
      needed--;
    }
    visible.push(...extras);
  }
  return visible.map((t, i) => ({
    ...t, claim: key(t),
    ...(i === 0 && rows.length > visible.length ? { remaining: rows.length - visible.length } : {}),
  }));
}

/** Past the short-run cutoff: an ordinary run (not a fast one) more than `SHORT_RUN_MS` old, with the switch on. */
const cutoff = (state) => personFirst() && !state.scope && Number.isFinite(state.startedAt) && Date.now() - state.startedAt > SHORT_RUN_MS;
/** Background work a run past its cutoff no longer takes: every unclaimed row that is not a person's message. */
const background = (state, t) => !fromPerson(t) && state.jobs[key(t)]?.status !== "claimed";

/** What this run still has to do, in order. Past the cutoff, background work waits for the next run (`heldBack`). */
function ordered(state) {
  const all = candidates(state);
  return cutoff(state) ? all.filter((t) => !background(state, t)) : all;
}

/** The rows a run past its cutoff left for the next run. */
export function heldBack(state) {
  return cutoff(state) ? candidates(state).filter((t) => background(state, t)) : [];
}

/**
 * The person's messages waiting on the bot, at most three, by who, note and thread, never a line of text: signals in
 * the inbox not yet read, and actionable rows from people that Context still lists as unanswered (`owedOf`'s test,
 * minus blocked ones and a proxy's row in a fast run's triggering thread: that run's work list is that thread already,
 * and `owedOf` still owes it). Null with the switch off or with none waiting.
 */
export function waitingOf(dir, state = null) {
  if (!personFirst()) return null;
  const seen = new Map();
  const add = (t) => {
    if (!fromPerson(t) || typeof t.note !== "string") return;
    const at = t.note + "#" + (t.thread ?? "");
    if (!seen.has(at)) seen.set(at, { from: typeof t.from === "string" ? t.from : "a person", note: t.note, ...(t.thread ? { thread: t.thread } : {}) });
  };
  const inbox = join(dir, "inbox");
  for (const name of existsSync(inbox) ? readdirSync(inbox).filter((n) => n.endsWith(".json")).sort() : []) {
    try { add(read(join(inbox, name))); } catch { /* a signal being written: the next answer has it */ }
  }
  for (const t of state?.view?.tasks ?? []) {
    if (t.disposition === "actionable" && t.state !== "accepted" && !t.blocker && state.jobs?.[key(t)]?.status !== "blocked" && inScope(state.scope, t)) add(t);
  }
  if (!seen.size) return null;
  const all = [...seen.values()];
  return { personWaiting: all.slice(0, 3), ...(all.length > 3 ? { more: all.length - 3 } : {}), answerFirst: ANSWER_FIRST };
}

/** An answer with the waiting notice on it: a last row of a list, fields of an object, a JSON line after a string. */
function withNotice(answer, notice) {
  if (!notice) return answer;
  if (Array.isArray(answer)) return [...answer, notice];
  if (answer && typeof answer === "object") return { ...answer, ...notice };
  return String(answer) + "\n" + JSON.stringify(notice);
}

function candidates(state) {
  const build = task => task.disposition === "actionable" && (task.step === "code" || task.thread === "lifecycle:code");
  // A lifecycle step the bot owes (code, QA, UX, live) comes before mail, and an overdue one before everything but
  // urgent work (Dev2, 2026-12-16: steps sat for days while runs answered mail one thread at a time).
  const step = task => task.disposition === "actionable" && (typeof task.step === "string" || /^lifecycle:/.test(task.thread ?? ""));
  const now = Date.now();
  const overdue = task => step(task) && Number.isFinite(task.due) && task.due < now;
  const rank = (t) => (isUrgent(t) ? -1 : /^p[0-4]$/i.test(t.priority) ? Number(t.priority[1]) : 5);
  const active = [...state.view.tasks, ...Object.values(state.forms)].filter((t) => ["actionable", "review"].includes(t.disposition) && inScope(state.scope, t));
  return active
    .filter((t) => !["verified", "blocked"].includes(state.jobs[key(t)]?.status))
    .sort((a, b) => Number(isUrgent(b)) - Number(isUrgent(a)) || Number(overdue(b)) - Number(overdue(a)) || Number(step(b)) - Number(step(a)) ||
      rank(a) - rank(b) || Number(build(b)) - Number(build(a)) || (a.due ?? Infinity) - (b.due ?? Infinity) || (a.at ?? 0) - (b.at ?? 0));
}

function validDeadline(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z)?$/.exec(value);
  if (!match) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(match[1]);
}

// Read a single atomic ledger snapshot. A changed assignment must never be
// substituted for the version the orchestrator reviewed.
export function dispatchedGroups(dir) {
  const state = read(join(dir, "tasks.json"));
  const tasks = new Map(ordered(state).map(t => [key(t), t]));
  const groups = new Map();
  for (const [claim, job] of Object.entries(state.jobs)) {
    if (!job.dispatch || job.status !== "claimed") continue;
    if (!groups.has(job.group)) groups.set(job.group, []);
    groups.get(job.group).push(tasks.has(claim) ? { ...tasks.get(claim), claim, ...(job.size ? { size: job.size } : {}), ...(job.remains ? { remains: job.remains } : {}) } : null);
  }
  return groups;
}

/** `work budget` and the top of `work overview` (SUPA-317, `budget.mjs`), with this run's limits. */
const limitsOf = (env) => ({ helperLimit: helperLimit(), buildLimit: buildLimit(env.INBOX_BUILD_LIMIT, env.HEAVY_LOCK) });
export const budgetOf = (dir, state, env = process.env) => budgetFor(dir, state, limitsOf(env), env);
export const overviewText = (dir, rows, state, env = process.env) => overviewFor(dir, rows, state, limitsOf(env), env);

/**
 * One work command. Every answer in a run, except the start and end reads the run script parses, carries the waiting
 * notice when a person's message is waiting (`waitingOf`), and any reply slot's steer not yet shown (`takeSteers`).
 */
export async function work(dir, call, args, options) {
  const answer = await step(dir, call, args, options);
  if (args[0] === "start" || args[0] === "end") return answer;
  const file = join(dir, "tasks.json");
  let state = null;
  try { state = existsSync(file) ? read(file) : null; } catch { state = null; }
  let steers = null;
  try { steers = takeSteers(dir); } catch { steers = null; }
  return withNotice(withNotice(answer, waitingOf(dir, state)), steers);
}

async function step(dir, call, [action, id, ...words], { sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const overview = action === "overview" || (action === "refresh" && id === "--overview" && !words.length);
  let limit;
  if (!overview && ["list", "refresh"].includes(action) && id !== undefined) {
    if (id !== "--limit" || words.length !== 1 || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(words[0])) throw Error("Limit");
    limit = Number(words[0]);
  }
  const file = join(dir, "tasks.json");
  const resume = join(dir, "continue");
  const inbox = join(dir, "inbox");
  if (action === "budget") return budgetOf(dir, existsSync(file) ? read(file) : null);
  if (action === "wait") {
    if (existsSync(file) && wrappingUp(read(file).startedAt)) return WRAP_UP;
    const hasSignal = () => readdirSync(inbox).some((name) => name.endsWith(".json"));
    // Past the cutoff with nothing of its own left (nothing claimed, no person's row), the run ends now.
    if (existsSync(file) && !hasSignal()) {
      const now = read(file);
      if (heldBack(now).length && !ordered(now).length && !Object.values(now.jobs).some((job) => job.status === "claimed")) return SHORT_RUN;
    }
    const until = Date.now() + 30000;
    while (!hasSignal() && Date.now() < until) {
      const ready = Object.values(read(file).jobs).some(job =>
        job.dispatch && job.status === "claimed" && existsSync(join(dir, "helper-" + job.group + ".json")));
      if (ready) return "pending: helper results ready; run work helpers";
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (hasSignal()) return "refresh";

    // The wait runs without the work lock. Read the latest atomically saved state
    // after the timer, so claims and outcomes recorded while waiting are counted.
    const latest = read(file);
    const unclaimed = ordered(latest).filter((task) => latest.jobs[key(task)]?.status !== "claimed");
    const reviews = unclaimed.filter((task) => task.disposition === "review").length;
    const held = Object.values(latest.jobs).filter((job) => job.status === "claimed").length;
    const short = heldBack(latest).length > 0;
    if (!unclaimed.length && !held) return short ? SHORT_RUN : "quiet";
    return `pending: ${unclaimed.length - reviews} actionable, ${reviews} review unclaimed; ${held} held claim${held === 1 ? "" : "s"}` + (short ? "; " + SHORT_RUN : "");
  }
  const state = existsSync(file) ? read(file) : { jobs: {}, forms: {}, urgent: [] };
  state.helperLimit ??= helperLimit();
  state.startedAt ??= Date.now();
  // Pinned at the first command, like the helper limit (SUPA-309).
  if (state.scope === undefined) state.scope = reliable() ? scopeFrom() : null;
  const save = () => {
    writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 });
    renameSync(file + ".tmp", file);
  };
  if (["start", "refresh", "end"].includes(action)) {
    writeFileSync(resume, "");
    const names = readdirSync(inbox).filter((n) => n.endsWith(".json"));
    // Only consume signals seen before this read. A late arrival stays in the inbox.
    // A busy workspace may change between pages while helpers are writing. Restart
    // the final read a few times, then preserve the old view and leave the signals
    // untouched so the next run can reconcile them. No claims, helper runs, state
    // writes or signal consumption are replayed.
    // Keep the whole final read (including pagination and retries) inside the
    // shutdown grace period. Never replay the model, a write or a claim.
    const tries = action === "end" ? 4 : action === "refresh" || process.env.SLOW_INBOX_READ ? 2 : 1;
    // Only the reads whose failure ends the run as exit 75 wait out a restart; an in-run refresh reports at once.
    const restartRetry = (action === "start" || action === "end") && restartRetryOn();
    let restarts = 0;
    for (let attempt = 1; ; attempt++) {
      try {
        state.view = await refresh(call, attempt === 1 ? state.view : {});
        break;
      } catch (error) {
        const code = inboxCode(error);
        const transient = ["timeout","changed","network","unavailable","http-429","http-502","http-503","http-504"].includes(code);
        if (attempt < tries && transient) {
          await sleep(100 * 2 ** (attempt - 1));
          continue;
        }
        if (restartRetry && RESTART_CODES.has(code) && restarts < RESTART_RETRY_DELAYS_MS.length) {
          await sleep(RESTART_RETRY_DELAYS_MS[restarts++]);
          continue;
        }
        if (action !== "end") throw error;
        writeFileSync(join(dir, "inbox-stage"), "end");
        writeFileSync(join(dir, "inbox-error"), code);
        save();
        return "pending";
      }
    }
    // A verified artifact need not have reached the requester. Only an explicit
    // in-run refresh schedules a delivery check. Never wake a new run just for
    // this, and never send, close or re-execute anything from reconciliation.
    if (action === "refresh") {
      state.deliveryReviews ??= {};
      for (const task of state.view.tasks) {
        if (task.kind !== "mail" || !task.note || !task.thread || task.disposition !== "actionable") continue;
        const claim = key(task);
        if (state.jobs[claim]?.status === "verified" && !state.deliveryReviews[claim]) {
          state.deliveryReviews[claim] = true;
          state.jobs[claim].status = "retry";
        }
        if (state.deliveryReviews[claim]) task.deliveryReview = true;
      }
    }
    // A steer can leave the inbox while this read runs (`takeSteers`, from an unlocked `work wait`): skip it.
    const signalOf = (name) => { try { return read(join(inbox, name)); } catch { return null; } };
    for (const name of names) {
      const signal = signalOf(name);
      if (!signal) continue;
      if (signal.urgency === "urgent") state.urgent.push(signal);
      // Forms have no durable inbox row yet. Keep the delivery as a separate task.
      if (signal.type === "form") {
        const id = hash(signal);
        state.forms[id] = { id, version: hash(signal), kind: "form", disposition: "actionable", note: signal.note, form: signal.form };
      }
    }
    for (const t of [...state.view.tasks, ...Object.values(state.forms)]) {
      if (state.urgent.some((s) => s.note && s.note === t.note && (!s.thread || s.thread === t.thread))) t.urgent = true;
    }
    // Every person ask handed to this run, by task id (SUPA-309): one still listed at the end was read and dropped.
    if (reliable() && action !== "end") {
      state.asked ??= {};
      for (const t of state.view.tasks) if (t.disposition === "actionable" && (fromPerson(t) || scopedThread(state.scope, t)) && inScope(state.scope, t)) state.asked[t.id] = true;
    }
    save();
    if (action === "end" && reliable()) {
      const owed = owedOf(state);
      if (owed.length) writeFileSync(join(dir, "owed"), owed.map((line) => JSON.stringify(line)).join("\n") + "\n");
      else rmSync(join(dir, "owed"), { force: true });
    }
    for (const name of names) {
      const signal = signalOf(name);
      if (!signal) continue;
      if (signal.type === "form" && state.jobs[key(state.forms[hash(signal)])]?.status !== "verified") continue;
      if (signal.type === "steer") {
        keepSteer(dir, name, signal, action === "start");
        continue;
      }
      renameSync(join(inbox, name), join(dir, "taken", name));
    }
    if (action === "end" || action === "start") {
      // Background work held back past the cutoff is left for the next run, which starts at once and counts toward
      // no park (`runner.js`, the `cutoff` line in `leftoverCommand`).
      const held = action === "end" ? heldBack(state).length : 0;
      if (held) writeFileSync(join(dir, "cutoff"), "");
      else if (action === "end") rmSync(join(dir, "cutoff"), { force: true });
      const pending = ordered(state).length || held || Object.values(state.jobs).some((j) => j.status === "claimed");
      if (!pending) rmSync(resume, { force: true });
      return pending ? "pending" : "idle";
    }
  }
  const pending = ordered(state);
  const held = Object.entries(state.jobs).filter(([, job]) => job.status === "claimed");
  const current = new Set(pending.map(key));
  // Keep the original version and only enough routing information to match each helper.
  // Keep older claims visible until the orchestrator explicitly releases them.
  if (action === "claimed") {
    return held.map(([claim, job]) => ({ claim, group: job.group ?? claim, stale: !current.has(claim), ...job.route }));
  }
  const claimed = new Set(held.map(([k]) => k.split(":")[0]));
  const later = new Set(heldBack(state).map(key));
  if (overview) {
    // Include every disposition. Full task metadata is returned when a group is claimed.
    const other = [...state.view.tasks, ...Object.values(state.forms)].filter(t => !current.has(key(t)) && inScope(state.scope, t));
    return [...pending, ...other].map(t => ({
      claim: key(t), kind: t.kind, note: t.note, disposition: t.disposition,
      status: state.jobs[key(t)]?.status ?? (current.has(key(t)) ? "unclaimed" : later.has(key(t)) ? "next run" : undefined), priority: t.priority, due: t.due,
      urgent: isUrgent(t) || undefined, step: t.step, thread: t.thread,
      from: t.from, position: t.position, role: t.role, roles: t.roles, area: t.area,
      deliveryReview: t.deliveryReview, blocker: t.blocker, stepOwner: t.stepOwner, since: t.since, via: t.via,
      project: t.project, decision: t.decision, authority: t.authority,
    }));
  }
  const resultFile = group => join(dir, "helper-" + group + ".json");
  if (action === "helpers") {
    const groups = new Map();
    for (const [claim, job] of held) {
      if (!job.dispatch) continue;
      if (!groups.has(job.group)) groups.set(job.group, []);
      groups.get(job.group).push(claim);
    }
    // Hold the answer while every group is still running and no new mail has come, so polling can't race the clock.
    const signal = () => existsSync(inbox) && readdirSync(inbox).some((name) => name.endsWith(".json"));
    const late = wrappingUp(state.startedAt);
    const until = late ? 0 : Date.now() + (/^\d+$/.test(process.env.WORK_HELPERS_HOLD_MS ?? "") ? Number(process.env.WORK_HELPERS_HOLD_MS) : HELPERS_HOLD_MS);
    while (groups.size > 0 && Date.now() < until && !signal() && [...groups.keys()].every((group) => !existsSync(resultFile(group)))) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const answer = Array.from(groups, ([group, keys]) => ({
      group, keys, ...(existsSync(resultFile(group)) ? read(resultFile(group)) : { status: "running" }),
    }));
    return late ? [...answer, { note: WRAP_UP }] : later.size ? [...answer, { note: SHORT_RUN }] : answer;
  }
  if (action === "claim" || action === "dispatch") {
    if (action === "dispatch" && Date.now() - state.startedAt > LAST_DISPATCH_MS) throw Error("Late");
    if (action === "dispatch" && state.scope) throw Error("Fast path");
    // Validate the entire wave under the work lock before publishing any group.
    const byKey = new Map(pending.map(t => [key(t), t]));
    const groups = [[]];
    // A dispatch may name each group's model class first (`work dispatch large K1 K2 + small K3`): the helper starts on
    // that class's model (`modelClasses.cjs`). A group with none is medium.
    const sizes = [null];
    for (const claim of [id, ...words]) {
      if (action === "dispatch" && claim === "+") {
        if (!groups.at(-1).length) throw Error("Stale");
        groups.push([]);
        sizes.push(null);
        continue;
      }
      if (action === "dispatch" && SIZES.includes(claim)) {
        if (groups.at(-1).length || sizes.at(-1) !== null) throw Error("Size");
        sizes[sizes.length - 1] = claim;
        continue;
      }
      const task = byKey.get(claim);
      if (!task && later.has(claim)) throw Error("Short run");
      if (!task) throw Error("Stale");
      if (claimed.has(task.id)) throw Error("Unavailable");
      claimed.add(task.id);
      groups.at(-1).push({ ...task, claim });
    }
    if (!groups.at(-1).length) throw Error("Stale");
    const busy = new Set(held.map(([claim, job]) => job.group ?? claim)).size;
    if (busy + groups.length > state.helperLimit) throw Error("Helper limit");
    if (action === "dispatch" && lightCounted()) {
      // SUPA-317: every helper is light; a group starts only while the box's bound allows one more light helper.
      const status = boxStatus(dir);
      const running = runningGroups(dir, state);
      const cap = lightCap(status, state.helperLimit);
      if (running + groups.length > cap) throw Object.assign(Error("Light full"), { hint: lightFull(status, running, cap) });
    } else if (action === "dispatch") {
      const building = new Set(held.filter(([, job]) => job.dispatch && isBuild(job.route)).map(([, job]) => job.group));
      const adding = groups.filter((tasks) => tasks.some(isBuild)).length;
      if (building.size + adding > buildLimit()) throw Error("Build limit");
    }
    const dispatched = [];
    for (const [index, tasks] of groups.entries()) {
      const group = state.lastGroup = (state.lastGroup ?? 0) + 1;
      dispatched.push(group);
      const size = action === "dispatch" ? sizes[index] ?? "medium" : undefined;
      for (const { claim, kind, note, thread, step } of tasks) {
        const remains = action === "dispatch" && state.jobs[claim]?.remains;
        state.jobs[claim] = { status: "claimed", group, route: { kind, note, thread, step },
          dispatch: action === "dispatch", ...(size ? { size } : {}), ...(remains ? { remains } : {}) };
      }
    }
    save();
    if (action === "dispatch") return { dispatched };
    return groups[0].length === 1 ? groups[0][0] : groups[0];
  }
  if (["verified", "blocked", "retry"].includes(action)) {
    if (state.jobs[id]?.status !== "claimed") throw Error("No claim");
    const job = state.jobs[id];
    if (job.dispatch) {
      if (!existsSync(resultFile(job.group))) throw Error("Helper running");
      if (action === "verified" && read(resultFile(job.group)).status !== "done") throw Error("Stale claim");
    }
    if (action !== "retry" && !current.has(id)) throw Error("Stale claim");
    if (action === "blocked") {
      const [owner, condition, deadline, reference] = words.map(word => word.trim());
      if (words.length !== 4 || !owner || !condition || !reference ||
          !validDeadline(deadline)) throw Error("Blocker required");
    }
    const evidence = words.join(" ").trim();
    if (evidence.length < 8 || /^(acknowledged|received|will do|on it|accepted|noted|done)\W*$/i.test(evidence)) throw Error("Evidence required");
    const route = state.jobs[id]?.route;
    state.jobs[id] = { status: action, evidence: hash(evidence) };
    // The next helper on this row reads these words (`dispatchedGroups`): with only a hash, a retry repeated the first try.
    if (action === "retry") state.jobs[id].remains = evidence.slice(0, MAX_REMAINS);
    let saved = "";
    if (action === "blocked") {
      const deadline = words[2].trim();
      const due = Date.parse(deadline.length === 10 ? deadline + "T23:59:59Z" : deadline);
      // Overdue holds get a short cooldown. External dependencies may change
      // without a Context revision, so recheck even long holds within a day.
      const now = Date.now();
      const until = due <= now ? now + 30*60_000 : Math.min(due, now + 86400_000);
      state.jobs[id].until = until;
      // The blocker is kept on the ask itself in Context (its inbox row and its obligation), where the office, the
      // Owed tab and every later run read it; a newer line in the thread, or `until`, reopens it. Nothing private.
      const [taskId, version] = id.split(":");
      const on = words[0].trim().slice(0, 80);
      const keep = async (at, task = taskId) => {
        const answer = await call({ block: { id: task, version: at, on, until } });
        return answer?.blocked === true ? "" : " (kept for this run only: this kind of row carries its own blocker)";
      };
      // Why a save failed, in the gateway's own words cut to a short plain phrase, so the transcript says which step
      // refused (Tex Worker, 2026-12-18: three blocks on pair mail never saved and the bot parked after 3 retries).
      const why = (error) => String(error?.detail || error?.message || error || "").replace(/[^A-Za-z0-9 .,:'-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "no answer";
      let first = "";
      try {
        saved = await keep(version);
      } catch (error) {
        first = why(error);
        // The helper that found the blocker often wrote to the row or thread itself (a status, a link, a reply), so the
        // gateway now lists the same task at a newer version and refuses the one claimed as stale. The orchestrator has
        // just reviewed that task, so the blocker goes on its current version (Dev2, 2026-12-17: blocked rows kept
        // coming back as actionable on every run).
        try {
          const { tasks } = await refresh(call);
          // A reply the helper sent can move the ask to another kind of row (mail it answered is listed as sent), so
          // its task id changes too: the same note and thread, still open, is the same ask (Tex Worker, 2026-12-18:
          // "Stale: that task isn't in your work list at that version", then gone from the list).
          const same = (task) => route?.note && task.note === route.note && (task.thread ?? null) === (route.thread ?? null) &&
            ["actionable", "review"].includes(task.disposition);
          const latest = tasks.find((task) => task.id === taskId) ?? tasks.find(same);
          if (!latest || (latest.id === taskId && latest.version === version)) throw Error(latest ? "Stale" : "Gone from the work list");
          saved = await keep(latest.version, latest.id);
        } catch (error) {
          saved = ` (not saved in Context: ${first}; then ${why(error)}; the next run will see it again)`;
        }
      }
    }
    save();
    return action + saved;
  }
  if (!["list", "refresh"].includes(action)) throw Error("Unknown command");
  const rows = windowOf(pending.filter((t) => !claimed.has(t.id)), limit);
  return later.size ? [...rows, { note: SHORT_RUN, heldBack: later.size }] : rows;
}

export function inboxCode(error) {
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 600) return "http-" + error.status;
  if (error?.name === "TimeoutError") return "timeout";
  if (error?.message === "Work changed") return "changed";
  if (error?.message === "Check-in unavailable") return "unavailable";
  if (error?.name === "TypeError" && error?.message === "fetch failed") return "network";
  if (error?.name === "SyntaxError" || ["Missing work snapshot", "Invalid task", "Invalid work page", "Incomplete work snapshot"].includes(error?.message)) return "invalid";
  return "unavailable";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const dir = "/tmp/botrun";
    const { url } = read(dir + "/mcp.json").mcpServers.context;
    const deadline = ["end","refresh"].includes(process.argv[2]) ? Date.now() + 90_000 : Infinity;
    const result = await work(dir, (fields) => orient(url, process.env.INBOX_BOT, fields, fetch, deadline), process.argv.slice(2));
    // Give summaries line breaks so long tool results can be read in ranges.
    const summary = process.argv[2] === "overview" || (process.argv[2] === "refresh" && process.argv[3] === "--overview");
    if (summary) {
      let state = null;
      try { state = read(dir + "/tasks.json"); } catch { /* no ledger yet */ }
      console.log(Array.isArray(result) ? overviewText(dir, result, state) : JSON.stringify(result));
    }
    else console.log(typeof result === "string" ? result : JSON.stringify(result));
  } catch (error) {
    if (["start", "end"].includes(process.argv[2])) {
      try { writeFileSync("/tmp/botrun/inbox-error", inboxCode(error)); } catch { /* keep the original failure */ }
    }
    console.error(correctiveHint(error));
    process.exitCode = 1;
  }
}
