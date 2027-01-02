/**
 * An idle bot with work it can move is started again (SUPA-325; Seyi, 2026-12-24: "Yes, build it"). A managed bot's run
 * starts only when something new reaches it, so one that ended with open work slept on it: on 2026-12-24 a bot was off
 * for an hour with 9 open asks. Every hour each managed bot is looked at once, on the object's alarm, or sooner when a
 * movable row is due within that hour (SUPA-459):
 *
 *   1. **Is it free?** The runner says (`status`), or Tex for a bot on its system (`botStatus`): idle, able to start and under today's limit. A bot that is running,
 *      waiting, paused, signed out or out of money is left alone, and none of its work is read.
 *   2. **Has it work it can move?** Its own work list, as a run would read it (`orient/workList.js`), judged at its
 *      person's clearance and without counting as a check-in. An actionable row counts, and a step waiting on its own
 *      approval. A row that has waited `WAITED_MS` on somebody or something also counts, once: the hourly look starts
 *      one run so the bot can try to unblock it (Seyi, 2026-12-24). Later hourly looks leave that same waiting row
 *      alone until a new one joins them (SUPA-459). A row the bot blocked waits until its block ends, and one with no
 *      time it has waited since is left alone. A project's `due` is its deadline, so it holds nothing back. A notice,
 *      one it said it is on in the last 2 hours, and mail about finished projects (`asks/finishedWork.js`) do not count.
 *   3. **Would another run help?** Two wakes in a row that left the same rows, and it rests `REST_MS` or until a row
 *      changes, so work it can't move never costs a run every hour (the same idea as a coordinator's `left`,
 *      `infra/bot-runner/src/coordinatorWake.mjs`). A bot whose last runs failed gets one such wake, not two: the runner
 *      has already retried it.
 *
 * Then the runner gets one `work` item with the plan of what is open (`wakePlan.js`), which becomes part of the run's
 * prompt: why it was woken, and how to unblock each kind of row. It ranks as any mail does, starts one run within a minute,
 * and is dropped by a bot that is no longer idle (`infra/bot-runner/src/runner.js` `deliver`).
 *
 * Bots take turns: one is looked at in each alarm run, spread over the hour. The list of bots is the ones the
 * runner was handed something for, seeded once from recent check-ins, so no card or folder is listed to find them, and a
 * workspace with no managed bot never sets the alarm for this.
 *
 * Mail, a person's line and an interrupt still start a run as they arrive (`botRunner/deliver.js`); this look is only
 * for leftover work. Each look logs `work_wake` with `trigger: "timer"` and why, so a timer-started run can be counted.
 *
 * On by default; `CONTEXT_WORK_WAKE=off` (or `0`, `false`, `no`) is the switch. What it keeps: bot names, task ids and
 * versions (hashes) and times. Never a note, a path or a message's words.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRun from "../../../../packages/shared/src/texContract/botRun.cjs";
import { callRunner } from "../botRunner/runnerClient.js";
import { workTasks, withTaskBlock } from "../orient/workList.js";
import { sentNeedingLook } from "./asks/answerBy.js";
import { finishedWork } from "./asks/finishedWork.js";
import { listedOnce } from "./asks/forPerson.js";
import { handleReader } from "./commentReach.js";
import { WORKING_IDLE_MS } from "./obligations.js";
import { botCommentItems } from "./serveComments.js";
import { kindOf, planOf } from "./wakePlan.js";
import { serveTexLimit } from "./texLimits.js";

const { runSettings } = botRunner;
const { cardOwner } = botFolders;
const { readBotStatus } = botRun;

/** How often each bot is looked at, unless a movable row is due sooner. */
export const LOOK_MS = 60 * 60 * 1000;

/** A due time still ahead, and no later than the next hourly look. Overdue work (`due <= now`) does not count. */
export function dueWithinHour(due, at) {
  return Number.isFinite(due) && due > at && due <= at + LOOK_MS;
}

/** Wakes in a row that may leave every row as it was before the bot rests. */
export const MAX_STILL = 2;
/** How long it rests then, unless a row changes. */
export const REST_MS = 6 * 60 * 60 * 1000;
/** A wait younger than this is left out of a wake's plan: whoever was asked gets this long. */
export const WAITED_MS = 30 * 60 * 1000;
/** A bot that has not checked in for this long is not taken up when the list is first made. */
const SEED_MS = 7 * 24 * 60 * 60 * 1000;
/** Looks at two bots are at least this far apart. */
const APART_MS = 60 * 1000;
/** The runner answers within this, or the bot is looked at next time: the alarm has other jobs to do. */
const STATUS_TIMEOUT_MS = 5_000;
/** `why` of a bot whose last runs failed (`infra/bot-runner/src/health.js`), the runner's retries included. */
const FAILING = "failing";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_work_wakes (bot TEXT PRIMARY KEY, look_at INTEGER NOT NULL, woke_at INTEGER, work TEXT, still INTEGER NOT NULL DEFAULT 0, rested INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS ws_work_wakes_look ON ws_work_wakes (look_at)",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Whether the switch is on: everything but an explicit `off` (or `0`, `false`, `no`). */
export function workWakeOn(env) {
  const value = typeof env?.CONTEXT_WORK_WAKE === "string" ? env.CONTEXT_WORK_WAKE.trim().toLowerCase() : "";
  return !["off", "0", "false", "no"].includes(value);
}

/** Whether a row of the work list is one its bot can move by itself now. */
export function movable(task, at) {
  if (task?.disposition === "actionable") {
    // "On it" is not left undone: it counts again when it is late, or once the claim is as old as one that lapses.
    if (task.state !== "accepted") return true;
    return task.overdue === true || (Number.isFinite(task.due) && task.due < at) || !(Number(task.at) > at - WORKING_IDLE_MS);
  }
  return task?.disposition === "review" && Array.isArray(task.roles) && task.roles.includes("approve") && !(task.via?.length > 0);
}

/** Whether the bot's own block on a row still runs: nothing is tried until it ends (SUPA-459). Not `blocker.due`. */
export function heldToDate(task, at) {
  return Number.isFinite(task?.until) && task.until > at;
}

/**
 * Whether a row that waits is one to look at again: it has a way to be unblocked, and has waited long enough to ask.
 * A row the bot blocked waits for the end of that block, and one that doesn't say since when it has waited is not stuck.
 */
export function stuck(task, at) {
  // A late ask its asker has already chased (`asks/answerBy.js`) is no reason to wake it again.
  if (task?.state === "accepted" || task?.chased === true || kindOf(task) === null || heldToDate(task, at)) return false;
  const since = Number(task.since ?? task.at ?? NaN);
  return Number.isFinite(since) && since <= at - WAITED_MS;
}

/** Whether every row in `work` was in `was`, ignoring versions a bot's own reply would change. Rows may have left. */
export function noNewRows(work, was) {
  if (!Array.isArray(work) || !Array.isArray(was)) return false;
  const ids = new Set(was.map(([id]) => id));
  return work.every(([id]) => ids.has(id));
}

/** Why the runner's answer says to leave the bot alone, or null when it is free to start. */
export function notFree(status, card) {
  if (status === null || typeof status !== "object" || typeof status.state !== "string") return "no_answer";
  if (status.state !== "idle") return status.state;
  // One whose runs failed was left by the runner after its own retries, and only a new wake starts it again.
  if (status.health?.ok === false && status.health.why !== FAILING) return "unhealthy";
  const limit = runSettings(card?.props).dailyLimit + (Number(status.raisedUsd) || 0);
  return (Number(status.spentUsd) || 0) >= limit ? "limit" : null;
}

/**
 * Whether to wake for `work` (`[[id, version]]`), and what to remember. `before` is what the last look kept: `work` as it was, `still` (wakes in a row that moved no
 * row), `wokeAt`, and `rested` once the bot was left to rest.
 *
 * The first look after a wake compares rows, not versions: a bot's own reply changes a row's version, and that is not new
 * work. Once it rests, the list it left is the one to compare with, so any row that is new or changed since wakes it.
 */
export function wakesFor(work, { work: was = null, still = 0, wokeAt = null, rested = false } = {}, at) {
  if (work.length === 0) return { wake: false, still: 0, rested: false };
  if (was === null || wokeAt === null) return { wake: true, still: 0, rested: false };
  if (rested) {
    const kept = new Set(was.map(([id, version]) => `${id}@${version}`));
    const news = ([id, version]) => !kept.has(`${id}@${version}`);
    if (work.some(news)) return { wake: true, still: 0, rested: false };
    // Rested long enough: one more try, not another pair of them.
    return at - wokeAt >= REST_MS ? { wake: true, still: MAX_STILL - 1, rested: false } : { wake: false, still, rested: true };
  }
  const [then, now] = [new Set(was.map(([id]) => id)), new Set(work.map(([id]) => id))];
  if ([...now].some((id) => !then.has(id)) || [...then].some((id) => !now.has(id))) return { wake: true, still: 0, rested: false };
  return still + 1 < MAX_STILL ? { wake: true, still: still + 1, rested: false } : { wake: false, still, rested: true };
}

/**
 * `{noted, wake, run}` over the object's SQL. `cardOf(bot)` is the bot's card when the runner runs it here, else null;
 * `statusOf(bot)` the runner's own answer; `workOf(bot, card, at)` its open rows as `[[id, version]]`, how many it can move itself, and
 * the plan the run is shown; `recent(since)`
 * the bots that checked in since then; `tell(message)` the object's one bot call.
 *
 * @param {any} sql
 * @param {{cardOf: (bot: string) => any, statusOf: (bot: string) => Promise<any>, workOf: (bot: string, card: any, at: number) => Promise<{work: string[][], moves?: number, plan?: object}>, recent?: (since: number) => string[], tell: (message: object) => any, atRest?: (bot: string, projects: string[]) => void, enabled?: () => boolean, arm?: () => void, now?: () => number}} deps
 */
export function workWake(sql, { cardOf, statusOf, workOf, recent = () => [], tell, atRest = () => {}, enabled = () => true, arm = () => {}, now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  const known = new Set(all(sql.exec("SELECT bot FROM ws_work_wakes")).map((row) => row.bot)); // full-scan-ok: one row for each managed bot, once per object start
  let seeded = false;

  /** Takes `bot` up: its first look is a full hour off, and at least a minute from any other bot's. */
  function take(bot, at) {
    if (known.has(bot)) return false;
    const last = Number(all(sql.exec("SELECT MAX(look_at) AS at FROM ws_work_wakes"))[0]?.at ?? 0);
    sql.exec("INSERT INTO ws_work_wakes (bot, look_at) VALUES (?, ?) ON CONFLICT(bot) DO NOTHING", bot, Math.max(at + LOOK_MS, last + APART_MS));
    known.add(bot);
    return true;
  }

  function forget(bot) {
    sql.exec("DELETE FROM ws_work_wakes WHERE bot = ?", bot);
    known.delete(bot);
  }

  /** Once per object start: bots that checked in lately and run here, so one already idle is found without new mail. */
  function seed(at) {
    if (seeded) return;
    seeded = true;
    for (const bot of recent(at - SEED_MS)) if (!known.has(bot) && cardOf(bot) !== null) take(bot, at);
  }

  /** What the last look kept for a bot, as `wakesFor` takes it. */
  function before(row) {
    let work = null;
    try {
      work = JSON.parse(row.work ?? "null");
    } catch {
      // Written by nothing else: a value that can't be read counts as never woken.
    }
    return { work: Array.isArray(work) ? work : null, still: Number(row.still), wokeAt: row.woke_at === null ? null : Number(row.woke_at), rested: Number(row.rested) === 1 };
  }

  /** One look at one bot: `{bot, woke, why?, work?}`. */
  async function look(row, at) {
    const { bot } = row;
    const card = cardOf(bot);
    if (card === null) {
      forget(bot);
      return { bot, woke: false, why: "not_here" };
    }
    const status = await statusOf(bot);
    const why = notFree(status, card);
    if (why !== null) return { bot, woke: false, why };
    const { work: seen, plan = {}, moves = seen.length, soonestDue = null, held = [], young = [], projects = [] } = await workOf(bot, card, at);
    const due = Number.isFinite(soonestDue) ? soonestDue : null;
    const prior = before(row);
    // A project already tried and saved again, by the bot's own run perhaps, is not forgotten: its return is no news.
    const carried = prior.work?.filter(([id]) => young.includes(id) && !seen.some(([each]) => each === id)) ?? [];
    const work = [...seen, ...carried];
    // A row the bot blocked is forgotten: its going is no change, and it is new again when the block ends.
    if (prior.work?.some(([id]) => held.includes(id))) {
      prior.work = prior.work.filter(([id]) => !held.includes(id));
      sql.exec("UPDATE ws_work_wakes SET work = ? WHERE bot = ?", JSON.stringify(prior.work), bot);
    }
    let { wake, still: tries, rested } = wakesFor(work, prior, at);
    // Waiting-only work gets one try. The six-hour rest is for work the bot can move; a wait that never changes
    // must not start another run at the next hourly look, or after that rest.
    const onlyOldWaits = moves === 0 && work.length > 0 && prior.wokeAt !== null && noNewRows(work, prior.work);
    if (onlyOldWaits) {
      wake = false;
      rested = true;
    }
    const still = wake && (moves === 0 || status.health?.why === FAILING) ? MAX_STILL - 1 : tries;
    const keep = (wokeAt) => sql.exec("UPDATE ws_work_wakes SET woke_at = ?, work = ?, still = ?, rested = ? WHERE bot = ?", wokeAt, JSON.stringify(work), still, rested ? 1 : 0, bot);
    if (!wake) {
      // Two tries and nothing moved: the projects it could have moved are its manager's now (`projectLimits.js`).
      if (rested && Number(row.rested) !== 1 && projects.length > 0) atRest(bot, projects);
      // The list as it stands now the run is over is what a later change is told from.
      // A wait that left is dropped from the list, so it counts as new if it comes back.
      const left = onlyOldWaits && work.length < prior.work.length;
      if (work.length === 0 || left || (rested && Number(row.rested) !== 1)) keep(work.length === 0 ? null : row.woke_at);
      return { bot, woke: false, why: work.length === 0 ? "no_work" : "left", work: work.length, soonestDue: due };
    }
    const answer = await tell({ type: "work", bot, plan });
    // A wake the runner never took is no try: the next look sends it again.
    if (answer?.ok !== true) return { bot, woke: false, why: "not_taken", work: work.length, soonestDue: due };
    keep(at);
    return { bot, woke: true, work: work.length, moves, kinds: Object.keys(plan), soonestDue: due };
  }

  return {
    /** The bots looked at. */
    bots: () => [...known],
    /** The runner was handed something for `bot`: it is one to look at from now on. */
    noted(bot, at = now()) {
      if (typeof bot !== "string" || bot === "" || !enabled() || !take(bot, at)) return;
      arm();
    },
    /** A project was just passed to `bot`: look at it now. Only a bot already looked at, so a person's name is nobody. */
    soon(bot, at = now()) {
      if (!enabled() || !known.has(bot)) return;
      sql.exec("UPDATE ws_work_wakes SET look_at = MIN(look_at, ?) WHERE bot = ?", at, bot);
      arm();
    },
    /** Bots is on again (`botsSwitch.js`): every bot is looked at now, one in each alarm run, a minute or so apart. */
    resume(at = now()) {
      if (!enabled()) return;
      // full-scan-ok: one row for each managed bot, when a person turns Bots on.
      const bots = all(sql.exec("SELECT bot FROM ws_work_wakes ORDER BY look_at, bot"));
      bots.forEach(({ bot }, index) => sql.exec("UPDATE ws_work_wakes SET look_at = MIN(look_at, ?) WHERE bot = ?", at + index * APART_MS, bot));
      arm();
    },
    /** Whether this looks at `bot` by itself, and can call it. A row may outlive its use: a bot on a computer has one until its next look. */
    holds: (bot) => enabled() && cardOf(bot) !== null && all(sql.exec("SELECT 1 AS held FROM ws_work_wakes WHERE bot = ?", bot)).length > 0,
    /** When the next bot is due a look, or null when there is none. */
    wake(at = now()) {
      if (!enabled()) return null;
      seed(at);
      const next = all(sql.exec("SELECT MIN(look_at) AS at FROM ws_work_wakes"))[0]?.at;
      return Number.isSafeInteger(next) ? next : null;
    },
    /** Looks at the one bot most overdue; null when none is due. */
    async run(at = now()) {
      if (!enabled()) return null;
      const row = all(sql.exec("SELECT * FROM ws_work_wakes WHERE look_at <= ? ORDER BY look_at, bot LIMIT 1", at))[0];
      if (row === undefined) return null;
      // Moved on first, so a look that fails waits its turn. Kept in step, unless the object slept through a turn.
      const next = Number(row.look_at) + LOOK_MS;
      sql.exec("UPDATE ws_work_wakes SET look_at = ? WHERE bot = ?", next > at ? next : at + LOOK_MS, row.bot);
      const seen = await look(row, at);
      // A movable row coming due within the hour is looked at then. Already overdue work does not pull the look forward.
      if (dueWithinHour(seen?.soonestDue, at)) {
        sql.exec("UPDATE ws_work_wakes SET look_at = ? WHERE bot = ?", seen.soonestDue, row.bot);
      }
      console.log(JSON.stringify({ event: "work_wake", trigger: "timer", reason: seen.woke ? (seen.moves === 0 ? "waiting" : "movable") : seen.why, ...seen }));
      return seen;
    },
  };
}

/** Every row of `bot`'s work list as its next run would read it, at its person's clearance, without counting as a check-in. */
export async function workTasksNow(store, bot, card, at, { reader = handleReader(store, store.commentPings, cardOwner(card), at) } = {}) {
  const known = new Map();
  const sees = (path) => {
    if (!known.has(path)) known.set(path, reader(path) === true);
    return known.get(path);
  };
  const inbox = store.areaRoutines.inbox;
  const queued = inbox.list(bot, sees, at, true);
  let items = [...botCommentItems(store, bot, sees), ...(store.apps?.describe(bot, queued) ?? queued)];
  store.apps?.mark(bot, items, sees);
  // The asks on whoever this bot assists are its to go through too, until it closes or leaves each one.
  let forPeople = [];
  if (store.mailRows) ({ items, forPeople } = listedOnce(store, bot, { sees: (row) => sees(row?.path) }, items, { now: at }));
  const workOver = store.mailRows ? finishedWork(store, sees) : () => null;
  const over = (item) => {
    const noteId = item.kind === "mail" && typeof item.thread === "string" ? store.rows.byPath(item.note)?.noteId : null;
    return Boolean(noteId) && workOver(`${noteId}:${item.thread}`) !== null;
  };
  const left = items.filter((item) => !over(item)).map(({ owedBy: _owedBy, ...item }) => item);
  const projects = store.apps?.work(bot, sees, at) ?? [];
  const blocks = inbox.taskBlocks(bot, at);
  const sent = sentNeedingLook(store, bot, sees, at);
  return (await workTasks(bot, { items: left, projects, sent, forPeople })).map((task) => withTaskBlock(task, blocks));
}

/**
 * `bot`'s open rows, as `workWake` takes them: a row it can move, and one that has waited `WAITED_MS` on somebody or
 * something, for one try to unblock (`wakePlan.js`).
 */
export async function openWork(store, bot, card, at, options = {}) {
  const tasks = await workTasksNow(store, bot, card, at, options);
  const moves = tasks.filter((task) => movable(task, at));
  const waits = tasks.filter((task) => !moves.includes(task) && stuck(task, at));
  const open = [...moves, ...waits];
  // Rows the bot blocked. A block that ends within the hour pulls the next look to it.
  const dated = tasks.filter((task) => !moves.includes(task) && kindOf(task) !== null && heldToDate(task, at));
  const dues = [...moves.map((task) => task.due), ...dated.map((task) => task.until)].filter((due) => dueWithinHour(due, at));
  // A late ask to another bot wakes its asker once: asking again is one try, so it earns no second wake.
  return {
    work: open.map((task) => [task.id, task.version]).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    moves: moves.filter((task) => task.kind !== "sent").length,
    plan: planOf(open),
    projects: moves.filter((task) => task.kind === "project").map((task) => task.note),
    soonestDue: dues.length === 0 ? null : Math.min(...dues),
    held: dated.map((task) => task.id),
    // Projects saved too lately to count as waiting yet. A blocked one is `held` alone, or its carried row reads as new.
    young: tasks.filter((task) => task.kind === "project" && !open.includes(task) && !dated.includes(task) && Number(task.since) > at - WAITED_MS).map((task) => task.id),
  };
}

/** The runner's own answer for a bot, or null when it does not say in time. */
export const runnerStatus = (store, env, bot) => callRunner(env, "/status", { workspaceId: store.rows.workspaceId(), bot }, { timeoutMs: STATUS_TIMEOUT_MS });

/** Tex's answer for a bot on its system, in the runner's words, or null when it does not say in time. */
async function texStatus(store, env, bot, card) {
  if (String(card?.props?.paused) === "true") return { state: "paused" };
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), STATUS_TIMEOUT_MS);
  });
  const asked = Promise.resolve().then(() => env.TEXTING.botStatus({ workspaceId: store.rows.workspaceId(), bot }));
  const state = readBotStatus(await Promise.race([asked.catch(() => null), late]).finally(() => clearTimeout(timer)));
  // What it spent can't be read: that is no answer, never nothing spent.
  const day = state === null ? null : serveTexLimit(store, { act: "today", bot });
  // At the bots' total no run would start, whatever this bot has left.
  if (day?.totalUsd !== undefined) return { state: "paused" };
  return day?.ok === true ? { state, spentUsd: day.spentUsd, raisedUsd: day.raisedUsd } : null;
}

/**
 * The workspace object's own wiring (`workspaceStore.js`). `managed(bot)` says whether the runner runs it from one inbox.
 * A bot whose last message Tex took is Tex's to answer for (`texBatch.js` `onTex`), and any other the runner's.
 */
export function workWakeHere(store, { env, managed, cardOf, tell, arm }) {
  return workWake(store.sql, {
    cardOf: (bot) => (managed(bot) || store.texBatch?.onTex(cardOf(bot)) ? cardOf(bot) : null),
    statusOf: (bot) => store.texBatch?.onTex(cardOf(bot)) ? texStatus(store, env, bot, cardOf(bot)) : runnerStatus(store, env, bot),
    workOf: (bot, card, at) => openWork(store, bot, card, at),
    recent: (since) => store.areaRoutines.inbox.checks().filter((each) => each.at >= since).map((each) => each.bot),
    enabled: () => workWakeOn(env) && store.botsSwitch?.isOn() !== false,
    atRest: (bot, projects) => store.apps?.atRest(bot, projects),
    tell,
    arm,
  });
}
