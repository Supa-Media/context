/**
 * The coordinator's side of the work ledger (SUPA-325; `work.mjs` runs it, the box only). A thread is a dispatched
 * group with a name: `t-3` is group 3. Here are its id, the snapshot every wake starts from, the tasks a coordinator
 * makes itself, and the stop and nudge files the helper pool reads (`helperPool.mjs`, `helperMessages.mjs`).
 * Copied into the box beside `work.mjs` (`Dockerfile`), so it imports only Node and other files copied there.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keepBusyOn, threadOn } from "./keepBusy.mjs";
import { messagesOf } from "./threadMessages.mjs";
import { MAX_ROWS, SMALL_MINUTES, SMALL_ROWS, giveMore, isLoose, openMore } from "./threadMore.mjs";
import { earlierThreads, readRecords, recordsOn } from "./threadRecords.mjs";
import { overOf } from "./threadWaits.mjs";
import { waitOf, waitText } from "./waits.mjs";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const keyOf = (task) => task.id + ":" + task.version;
const words = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export const MAX_NAME = 80;
export const MAX_ABOUT = 200;
export const MAX_BRIEF = 4000;
export const MAX_NUDGE = 2000;
const SIZES = ["small", "medium", "large"];

/** Whether this box runs a coordinator: only the runner sets COORDINATOR, and only to "1" (`scripts.js`). */
export const coordinating = (value = process.env.COORDINATOR) => value === "1";

/** `t-3` to 3, or null. */
export function groupOf(id) {
  const match = /^t-([1-9]\d{0,5})$/.exec(String(id ?? ""));
  return match ? Number(match[1]) : null;
}

/**
 * `work thread SIZE NAME BRIEF [about=TEXT] [resume=t-3] [KEY ...]`: the arguments of the dispatch it becomes. `about` is
 * the sentence it is found by later, `resume` the old thread whose conversation it goes on in (`threadRecords.mjs`). With no key the coordinator made
 * the task itself; it is put on the ledger here, so a full box keeps it as waiting work instead of losing it.
 */
export function threadAsk(state, [size, name, brief, ...rest]) {
  const option = (word) => rest.find((each) => each.startsWith(word + "="))?.slice(word.length + 1);
  const description = words(option("about"), MAX_ABOUT), resume = option("resume");
  if (resume !== undefined && groupOf(resume) === null) throw Error("No thread");
  let keys = rest.filter((each) => !/^(?:about|resume)=/.test(each));
  const known = new Map(Object.values(state.forms).filter((t) => t.kind === "task").map((t) => [keyOf(t), t]));
  const own = keys.length === 1 ? known.get(keys[0]) : undefined;
  const ask = { name: words(name, MAX_NAME) || own?.name || "", brief: String(brief ?? "").trim().slice(0, MAX_BRIEF) || own?.brief || "" };
  if (!SIZES.includes(size) || !ask.name || !ask.brief) throw Error("Thread name");
  if (!keys.length) {
    const task = { id: "task-" + randomUUID().slice(0, 8), version: "1", kind: "task", disposition: "actionable", note: ask.name, name: ask.name, brief: ask.brief, at: Date.now() };
    state.forms[task.id] = task;
    keys = [keyOf(task)];
  }
  return { job: { ...ask, ...(description ? { description } : {}), ...(resume ? { resume } : {}), at: Date.now() }, args: [size, ...keys] };
}

function writeAtomic(file, text) {
  writeFileSync(file + ".tmp", text, { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

function runningGroup(dir, state, id) {
  const group = groupOf(id);
  const held = group !== null && Object.values(state.jobs).some((job) => job.dispatch && job.status === "claimed" && job.group === group);
  if (!held || existsSync(join(dir, "helper-" + group + ".json"))) throw Error("No thread");
  return group;
}

/** `work stop t-3`: the pool stops that thread within a second and keeps its last words. */
export function stopThread(dir, state, id, _text, harness = process.env.HELPER_HARNESS) {
  if (harness === "antigravity") throw Error("Can't stop");
  const group = runningGroup(dir, state, id);
  mkdirSync(join(dir, "thread-stop"), { recursive: true });
  writeAtomic(join(dir, "thread-stop", String(group)), "");
  return "stopping t-" + group;
}

/** Whether a running thread can be given more: its conversation can be reopened, and THREAD_MORE is not "0". */
export const canAdd = (env = process.env) => recordsOn(env) && env.THREAD_MORE !== "0";

/**
 * `work add t-3 "text" [KEY ...]`: gives a running thread more to do, once it is through with what it is on. `rows` are
 * the listed rows of those keys. A row it already has in an older version is replaced: there is something new in it.
 */
export function addToThread(dir, state, id, text, rows, env = process.env) {
  if (!canAdd(env)) throw Error("Can't nudge");
  const group = runningGroup(dir, state, id);
  const line = String(text ?? "").trim().slice(0, MAX_BRIEF);
  if (!line) throw Error("Evidence required");
  const mine = Object.entries(state.jobs).filter(([, job]) => job.status === "claimed" && job.group === group);
  const ids = new Set(rows.map((row) => row.id));
  const others = Object.entries(state.jobs).filter(([claim, job]) => job.status === "claimed" && job.group !== group && ids.has(claim.split(":")[0]));
  if (others.length || rows.some((row) => state.jobs[keyOf(row)]?.status === "claimed")) throw Error("Unavailable");
  const old = mine.filter(([claim]) => ids.has(claim.split(":")[0]));
  if (rows.length && mine.length - old.length + rows.length > MAX_ROWS) throw Error("Thread full");
  const { route: _route, remains: _remains, ...thread } = mine[0][1];
  // Dispatched a moment ago and not started yet: the pool lists it the moment it starts it, and only then may it close.
  if (!poolThreads(dir).has("t-" + group)) openMore(dir, group);
  giveMore(dir, group, { text: line, tasks: rows.map((row) => ({ ...row, claim: keyOf(row), ...(state.jobs[keyOf(row)]?.remains ? { remains: state.jobs[keyOf(row)].remains } : {}) })) });
  for (const [claim] of old) delete state.jobs[claim];
  for (const row of rows) state.jobs[keyOf(row)] = { ...thread, route: { kind: row.kind, note: row.note, thread: row.thread, step: row.step } };
  return "added to t-" + group;
}

/** `work nudge t-3 "text"`: a Claude Code thread reads it at its next step, a Codex one when it is through with what it is on. */
export function nudgeThread(dir, state, id, text, harness = process.env.HELPER_HARNESS) {
  if (harness === "codex" && canAdd()) return addToThread(dir, state, id, String(text ?? "").slice(0, MAX_NUDGE), []);
  if ((harness ?? "claude-code") !== "claude-code") throw Error("Can't nudge");
  const group = runningGroup(dir, state, id);
  const line = String(text ?? "").trim().slice(0, MAX_NUDGE);
  if (!line) throw Error("Evidence required");
  const folder = join(dir, "thread-nudges", String(group));
  mkdirSync(folder, { recursive: true });
  const at = new Date();
  writeAtomic(join(folder, `${at.getTime()}-${randomUUID().slice(0, 4)}.json`), JSON.stringify({ at: at.toISOString(), text: line }));
  return "nudged t-" + group;
}

/** The pool's own list of threads by id (`helperPool.mjs`), or an empty one while there is none. */
function poolThreads(dir) {
  try {
    return new Map(read(join(dir, "threads.json")).threads.filter((t) => groupOf(t?.id) !== null).map((t) => [t.id, t]));
  } catch {
    return new Map();
  }
}

const gib = (mib) => (mib / 1024).toFixed(1) + " GiB";

/** Why the pool stopped a thread for its memory, in a sentence: what it held and what it was running. */
export function stoppedFor({ memoryMiB, running }) {
  const held = Number.isFinite(memoryMiB) ? `It held ${gib(memoryMiB)} of memory, over one thread's limit` : "It went over one thread's memory limit";
  if (!running?.command) return held + ".";
  const inside = running.process && running.process !== running.command ? `, mostly in "${words(running.process, 120)}"` : "";
  return `${held}, while running "${words(running.command, 120)}"${inside}${Number.isFinite(running.mib) ? ` (${gib(running.mib)})` : ""}.`;
}

/** `waits`, in words, while an ended thread waits for GitHub; `waited` with how it went once that is over. */
function waitedOn(dir, group, listed, result) {
  const wait = result?.status === "done" ? waitOf(listed?.waits?.kind, listed?.waits?.which) : null;
  if (!wait) return {};
  const over = overOf(dir, group);
  return over === null ? { waits: waitText(wait) } : { waited: { on: waitText(wait), over } };
}

/**
 * Every thread the coordinator has not settled: working ones, and ended ones with their report. States are the pool's
 * where it says one; `ended` is the result file's, so a thread is never shown as working after it stopped.
 */
export function openThreads(dir, state, now = Date.now()) {
  const pool = poolThreads(dir);
  const threads = new Map();
  for (const [claim, job] of Object.entries(state.jobs)) {
    if (!job.dispatch || job.status !== "claimed") continue;
    const id = "t-" + job.group;
    if (!threads.has(id)) {
      const listed = pool.get(id);
      let result = null;
      try { result = read(join(dir, "helper-" + job.group + ".json")); } catch { /* still working */ }
      const started = Number.isFinite(listed?.startedAt) && listed.startedAt > 0 ? listed.startedAt : job.at;
      threads.set(id, {
        id, name: job.name ?? listed?.name ?? words(job.route?.note, MAX_NAME), size: job.size, keys: [],
        state: result ? (result.status === "done" ? (["review", "waiting"].includes(listed?.state) ? listed.state : "done") : "failed") : "working",
        ended: result !== null,
        ...(Number.isFinite(started) ? { minutes: Math.max(0, Math.round((now - started) / 60_000)) } : {}),
        ...(listed?.pr ? { pr: listed.pr } : {}),
        ...(Array.isArray(listed?.steps) && listed.steps.length ? { steps: listed.steps } : {}),
        ...(job.brief ? { brief: job.brief } : {}),
        ...(job.description ? { description: job.description } : {}),
        ...(result?.reason ? { reason: String(result.reason).slice(0, 40) } : {}),
        ...(result?.reason === "killed-memory" ? { stopped: stoppedFor(result) } : {}),
        ...waitedOn(dir, job.group, listed, result),
        ...(typeof result?.report === "string" ? { report: result.report } : {}),
      });
    }
    threads.get(id).keys.push(claim);
  }
  return [...threads.values()];
}

const compact = (t) => Object.fromEntries(Object.entries({
  key: keyOf(t), kind: t.kind, name: t.name, note: t.kind === "task" ? undefined : t.note, thread: t.thread, from: t.from, step: t.step, priority: t.priority,
  due: Number.isFinite(t.due) ? new Date(t.due).toISOString() : undefined, urgent: t.urgent || undefined, disposition: t.disposition,
  overloaded: t.overloaded, onIt: t.state === "accepted" || undefined, project: t.project, role: t.role, position: t.position,
}).filter(([, value]) => value !== undefined && value !== null));

/**
 * `work snapshot`: what a wake starts from, read without the work lock. `people` still wait for an answer, `threads`
 * are the unsettled ones, `room` is there when the box has room for fewer threads than are `free`, `work` is the rest of the list in order, each row `with` the thread already on its project, and
 * `rest` the rows after those a wake prints (`keepBusy.mjs` reads them). `moved` changes whenever the ledger does.
 */
export function snapshotOf(dir, state, { rows, people, limit, late, room = null, max = 40 }) {
  const held = new Set(Object.entries(state.jobs).filter(([, job]) => job.status === "claimed").map(([claim]) => claim.split(":")[0]));
  const waiting = new Set(people.map(keyOf));
  const work = rows.filter((t) => !held.has(t.id) && !waiting.has(keyOf(t)));
  const threads = openThreads(dir, state);
  // Something new in a row a running thread has: it can be given that too, instead of a new thread once this one ends.
  if (canAdd()) for (const t of rows) {
    const [, job] = Object.entries(state.jobs).find(([claim, each]) => each.status === "claimed" && each.dispatch && claim.startsWith(t.id + ":")) ?? [];
    if (!job || t.disposition !== "actionable" || t.state === "accepted" || state.jobs[keyOf(t)]?.status === "claimed") continue;
    const thread = threads.find((each) => each.id === "t-" + job.group && !each.ended);
    if (thread) (thread.news ??= []).push(keyOf(t));
  }
  // A thread just started on small asks about no project has room for others like them (`coordinatorTools.mjs`).
  if (canAdd()) for (const t of threads) {
    if (!t.ended && t.size === "small" && t.keys.length < SMALL_ROWS && (t.minutes ?? 0) < SMALL_MINUTES && t.keys.every((claim) => isLoose(state.jobs[claim].route))) t.takes = SMALL_ROWS - t.keys.length;
  }
  const running = threads.filter((t) => !t.ended).length;
  // The old thread that last worked on a row, so a follow-up can go back to the one that knows it.
  const earlier = earlierThreads(process.env.COORDINATOR_HOME);
  const more = (t) => {
    const on = keepBusyOn() ? threadOn(state, threads, t) : null;
    const changes = state.projects?.[t.id]?.pulls.length;
    return { ...(on ? { with: on } : {}), ...(changes ? { changes } : {}) };
  };
  const row = (t) => ({ ...compact(t), ...(t.note && earlier.has(t.note + "#" + (t.thread ?? "")) ? { earlier: earlier.get(t.note + "#" + (t.thread ?? "")) } : {}) });
  const shown = work.slice(0, Math.max(max, 50)).map((t) => ({ ...row(t), ...more(t), ...(state.jobs[keyOf(t)]?.remains ? { remains: state.jobs[keyOf(t)].remains } : {}) }));
  const free = Math.max(0, limit - running);
  return {
    people: people.map(row), threads, work: shown.slice(0, max), rest: shown.slice(max), moreWork: Math.max(0, work.length - max),
    running, free, ...(room !== null && room < free ? { room } : {}), late, messages: messagesOf(dir),
    moved: Object.entries(state.jobs).map(([claim, job]) => claim + job.status + (job.group ?? "")).sort().join("|") + "#" + Object.keys(state.forms).length,
  };
}

const carriedFile = (home) => join(home, "tasks.json");

/**
 * Tasks a coordinator made itself have no row in Context, so the unfinished ones are kept in its folder in the bot's
 * home (part of the kept workspace) when a run ends, and put back when the next one starts.
 */
export function carryTasks(state, home = process.env.COORDINATOR_HOME) {
  if (!home) return 0;
  const open = Object.values(state.forms).filter((t) => t.kind === "task" && !["verified", "blocked"].includes(state.jobs[keyOf(t)]?.status))
    .map((t) => {
      const job = state.jobs[keyOf(t)];
      const remains = job?.status === "claimed" ? `The last run ended while a thread was on this. Check what it already did before starting again.${job.group ? ` It was t-${job.group}; resume_thread reopens it.` : ""}` : job?.remains;
      return { ...t, ...(remains ? { remains } : {}) };
    });
  mkdirSync(home, { recursive: true });
  writeAtomic(carriedFile(home), JSON.stringify(open));
  return open.length;
}

export function restoreTasks(state, home = process.env.COORDINATOR_HOME) {
  if (!home) return 0;
  // Thread numbers go on from the last run's, so an id is one thread for good.
  state.lastGroup ??= readRecords(home).last;
  let open = [];
  try { open = read(carriedFile(home)); } catch { return 0; }
  let count = 0;
  for (const { remains, ...task } of Array.isArray(open) ? open : []) {
    if (task?.kind !== "task" || !/^task-[0-9a-f]{8}$/.test(task.id ?? "") || state.forms[task.id]) continue;
    state.forms[task.id] = task;
    if (remains) state.jobs[keyOf(task)] = { status: "retry", remains };
    count += 1;
  }
  return count;
}

/** Keeps a runner signal (`signals.js`) for the coordinator's next wake instead of filing it as read mail. */
export function keepSignal(dir, name) {
  mkdirSync(join(dir, "signals"), { recursive: true });
  try { renameSync(join(dir, "inbox", name), join(dir, "signals", name)); } catch { /* taken meanwhile */ }
}
