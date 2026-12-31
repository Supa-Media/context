/**
 * A project that waits on an overloaded bot is shown to its manager, with who is free (SUPA-473; Seyi, 2026-12-25, to
 * "Build proactive mode by letting managers move work to free bots?": "Yes, managers move it"). A free bot takes nothing
 * by itself and writes to nobody: whoever assigns the work decides.
 *
 * Every `LOOK_MS` each managed bot's runner is asked how many of its helpers run. Nothing is started by it.
 *
 *   - **Overloaded:** every helper is busy. It stays so while no more than one is free, because a helper that ends is
 *     replaced within a minute or two. Its projects that it could move, and that no thread of this run is or was on, wait.
 *   - **Free:** at least `FREE_HELPERS` helpers have been idle for `STEADY_MS`, it can start, it is under today's limit,
 *     and it has no work left that it can move. It is offered only while it also has room (`projectRoom.js`).
 *
 * A project that has waited `STEADY_MS` while somebody was free goes to the first bot up its ladder (`projectLadder.js`)
 * that can take it up, never the overloaded one. There it is a row of its own in the work list, to review: it starts that
 * bot once (`workWake.js` `stuck`), and is never handed to a helper as a project to build. The project stays its holder's
 * until the manager names another in its note. The row goes when it does, when a helper takes the project, when the holder
 * has helpers again, or while nobody is free.
 *
 * **Off by default** since 2026-12-27: a bot holds up to 4 projects and keeps each until it is finished, so being busy is no
 * reason to move one (Seyi). `CONTEXT_SHARE_WORK=on` (or `1`, `true`, `yes`) turns it on, and it still needs project
 * handoffs and the hourly look. What it keeps: note paths, bot names, priorities and times. Never a word of a note.
 */

import botRunner from "../../../../../packages/shared/src/botRunner.cjs";
import { propsOf } from "../../workspaceStore/commentReach.js";
import { LIMIT_MS } from "./projectLimits.js";
import { movable, notFree, runnerStatus, workTasksNow, workWakeOn } from "../../workspaceStore/workWake.js";

const { runSettings } = botRunner;

/** How often the runners are asked. */
export const LOOK_MS = 10 * 60 * 1000;
/** How long a project waits, and a bot is free, before either is told. */
export const STEADY_MS = 30 * 60 * 1000;
/** Idle helpers a free bot has at least. */
export const FREE_HELPERS = 2;
/** Projects one manager is shown at once, the most urgent first. */
export const MAX_SHOWN = 6;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_share_bots (bot TEXT PRIMARY KEY, up INTEGER NOT NULL, full INTEGER NOT NULL, idle_since INTEGER, free INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ws_share_waits (path TEXT PRIMARY KEY, holder TEXT NOT NULL, since INTEGER NOT NULL, due INTEGER, priority TEXT, manager TEXT)",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Whether the switch is on: only an explicit `on` (or `1`, `true`, `yes`). */
export function shareWorkOn(env) {
  const value = typeof env?.CONTEXT_SHARE_WORK === "string" ? env.CONTEXT_SHARE_WORK.trim().toLowerCase() : "";
  return ["on", "1", "true", "yes"].includes(value);
}

/**
 * What the runner's answer says of a bot's helpers: `{up, full, idle}`, or null when it did not answer. `up`: it runs or
 * could start now. A running bot that has not said how many helpers it has is neither full nor idle.
 */
export function loadOf(status, card, wasFull = false) {
  if (status === null || typeof status !== "object" || typeof status.state !== "string") return null;
  const running = status.state === "running";
  const up = notFree(running ? { ...status, state: "idle" } : status, card) === null;
  const limit = running ? status.helpers?.limit : runSettings(card?.props).helperLimit;
  const busy = running ? status.helpers?.running : 0;
  if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(busy)) return { up, full: false, idle: false };
  return { up, full: busy >= limit || (wasFull && busy >= Math.max(1, limit - 1)), idle: up && limit - busy >= FREE_HELPERS };
}

/** The task ids this run's threads are or were on; one that failed left its work undone. */
export function touchedIn(status) {
  const details = status?.state === "running" && Array.isArray(status.helpers?.details) ? status.helpers.details : [];
  return new Set(details.filter((each) => each.status !== "failed").flatMap((each) => each.claims ?? []).map((claim) => String(claim).split(":")[0]));
}

/** The projects among `tasks` that their holder could move and that nobody in `touched` works on, their steps included. */
export function waitingIn(tasks, touched, at) {
  const busy = tasks.filter((task) => touched.has(task.id) && typeof task.note === "string").map((task) => task.note);
  return tasks.filter((task) => {
    if (task.kind !== "project" || task.holds !== true || task.unassigned === true || !movable(task, at)) return false;
    const folder = task.note.slice(0, task.note.lastIndexOf("/") + 1);
    return !busy.some((note) => note.startsWith(folder));
  });
}

/** What the manager is asked. The same words while it waits, so the row starts nobody twice. */
export const shareAsk = (holder) =>
  `Every helper of ${holder} is busy and this project waits for one. room lists the bots that are free. If its next step fits the job of one of them, in its about.md set assignee to that bot and ask to exactly what it does first. ${holder} still finishes any pull request it has open on it. If none fits, leave it: no reply is needed.`;

const rank = (row) => (/^p\d$/i.test(row.priority ?? "") ? Number(row.priority.slice(1)) : 9);

/**
 * `{rowsFor, wake, run}` over the object's SQL.
 *
 * @param {any} sql
 * @param {{bots: () => string[], cardOf: (bot: string) => any, statusOf: (bot: string) => Promise<any>, tasksOf: (bot: string, card: any, at: number) => Promise<any[]>,
 *   holderOf: (path: string) => string | null, ladder: (path: string) => string[], lastCheck: (bot: string) => number | null,
 *   soon?: (bot: string) => void, enabled?: () => boolean, now?: () => number}} deps
 *   `tasksOf`: a bot's work list, not counted as a check-in. `holderOf`: the bot a project's `assignee:` names now.
 */
export function shareWork(sql, { bots, cardOf, statusOf, tasksOf, holderOf, ladder, lastCheck, soon = () => {}, enabled = () => true, now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  let lookAt = null;
  const loads = () => new Map(all(sql.exec("SELECT * FROM ws_share_bots")).map((row) => [row.bot, row])); // full-scan-ok: one row for each managed bot
  const waits = () => all(sql.exec("SELECT * FROM ws_share_waits")); // full-scan-ok: only projects waiting on an overloaded bot now
  /** Heard from lately enough to go by. */
  const fresh = (row, at) => row !== undefined && at - Number(row.at) < STEADY_MS;

  /** The first bot up the project's ladder that can take it up: one the runner says is up, or one that checks in. */
  function managerOf(path, holder, known, at) {
    return ladder(path).find((bot) => {
      if (bot === holder) return false;
      if (fresh(known.get(bot), at)) return Number(known.get(bot).up) === 1;
      const checked = lastCheck(bot);
      return !Number.isFinite(checked) || checked === null || at - checked <= LIMIT_MS;
    }) ?? null;
  }

  /** Every bot's answer, kept: `[{bot, card, status, load}]` for those that gave one. */
  async function heard(at) {
    const before = loads();
    const asked = bots().map((bot) => ({ bot, card: cardOf(bot) })).filter(({ card }) => card !== null);
    for (const bot of before.keys()) if (!asked.some((each) => each.bot === bot)) sql.exec("DELETE FROM ws_share_bots WHERE bot = ?", bot);
    const answers = await Promise.all(asked.map(async (each) => ({ ...each, status: await statusOf(each.bot).catch(() => null) })));
    return answers.flatMap(({ bot, card, status }) => {
      const was = before.get(bot);
      const load = loadOf(status, card, fresh(was, at) && Number(was.full) === 1);
      if (load === null) return [];
      const idleSince = load.idle ? (fresh(was, at) ? was.idle_since : null) ?? at : null;
      sql.exec("INSERT INTO ws_share_bots (bot, up, full, idle_since, free, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(bot) DO UPDATE SET up = excluded.up, full = excluded.full, idle_since = excluded.idle_since, free = excluded.free, at = excluded.at",
        bot, load.up ? 1 : 0, load.full ? 1 : 0, idleSince, idleSince !== null && was !== undefined ? Number(was.free) : 0, at);
      return [{ bot, card, status, load, idleSince }];
    });
  }

  return {
    /**
     * What `bot` is to share out now, as projects of its work list. `roomFor(free)` is the ones of `free` that have
     * room, as `bot` may be told (`projectRoom.js`).
     */
    rowsFor(bot, sees, roomFor, at = now()) {
      if (!enabled()) return [];
      const mine = waits().filter((row) => row.manager === bot && sees(row.path) && holderOf(row.path) === row.holder);
      if (mine.length === 0) return [];
      const room = roomFor([...loads().values()].filter((row) => Number(row.free) === 1 && fresh(row, at)).map((row) => row.bot));
      return mine
        .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || rank(a) - rank(b) || (a.path < b.path ? -1 : 1))
        .map(({ path, holder, since, due, priority }) => ({
          path, status: "waiting for a free helper", priority, role: "to hand over", due, step: null, since: Number(since), overloaded: holder,
          ask: shareAsk(holder), room: room.filter((each) => each.bot !== holder), workKey: [path, "share", holder],
        }))
        .filter((row) => row.room.length > 0)
        .slice(0, MAX_SHOWN);
    },
    /** When the runners are next asked, or null with no managed bot. */
    wake(at = now()) {
      return enabled() && bots().length > 0 ? lookAt ?? at : null;
    },
    /** One look at every bot: `{full, waiting, free, told}`, counts only. */
    async run(at = now()) {
      if (!enabled()) return null;
      lookAt = at + LOOK_MS;
      const answers = await heard(at);
      const kept = new Map(waits().map((row) => [row.path, row]));
      const waiting = new Set();
      for (const { bot, card, status, load } of answers) {
        if (!load.full) continue;
        for (const task of waitingIn(await tasksOf(bot, card, at), touchedIn(status), at)) {
          waiting.add(task.note);
          const same = kept.get(task.note)?.holder === bot;
          sql.exec("INSERT INTO ws_share_waits (path, holder, since, due, priority, manager) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET holder = excluded.holder, since = excluded.since, due = excluded.due, priority = excluded.priority, manager = excluded.manager",
            task.note, bot, same ? kept.get(task.note).since : at, Number.isFinite(task.due) ? task.due : null, task.priority ?? null, same ? kept.get(task.note).manager : null);
        }
      }
      // One whose holder did not answer this time stays as it was, until that holder has been silent too long to go by.
      const known = loads();
      const silent = (holder) => !answers.some((each) => each.bot === holder) && fresh(known.get(holder), at);
      for (const row of kept.values()) if (!waiting.has(row.path) && !silent(row.holder)) sql.exec("DELETE FROM ws_share_waits WHERE path = ?", row.path);

      const ready = waits().filter((row) => at - Number(row.since) >= STEADY_MS);
      // Work lists are read for free bots only while something waits for one.
      const free = new Set();
      for (const { bot, card, status, idleSince } of answers) {
        const steady = ready.length > 0 && idleSince !== null && at - Number(idleSince) >= STEADY_MS;
        const touched = touchedIn(status);
        const isFree = steady && !(await tasksOf(bot, card, at)).some((task) => !touched.has(task.id) && movable(task, at));
        if (isFree) free.add(bot);
        sql.exec("UPDATE ws_share_bots SET free = ? WHERE bot = ?", isFree ? 1 : 0, bot);
      }
      const told = new Set();
      for (const { path, holder, manager: was } of ready) {
        if (![...free].some((bot) => bot !== holder)) continue;
        const manager = managerOf(path, holder, known, at);
        if (manager === null || manager === was) continue;
        sql.exec("UPDATE ws_share_waits SET manager = ? WHERE path = ?", manager, path);
        told.add(manager);
      }
      for (const manager of told) soon(manager);
      const seen = { full: answers.filter(({ load }) => load.full).length, waiting: waits().length, free: free.size, told: told.size };
      console.log(JSON.stringify({ event: "share_work", bots: answers.length, ...seen }));
      return seen;
    },
  };
}

/** The workspace object's own wiring (`workspaceStore.js`). `managed(bot)`: whether the runner runs it. */
export function shareWorkHere(store, { env, managed, cardOf }) {
  return shareWork(store.sql, {
    bots: () => store.workWake?.bots() ?? [],
    cardOf: (bot) => (managed(bot) && !store.texBatch?.onTex(cardOf(bot)) ? cardOf(bot) : null),
    statusOf: (bot) => runnerStatus(store, env, bot),
    tasksOf: (bot, card, at) => workTasksNow(store, bot, card, at),
    holderOf: (path) => store.projectStalls?.heldBy(path) ?? null,
    ladder: (path) => store.projectLadder?.(propsOf(store.facts, path), path) ?? [],
    lastCheck: (bot) => store.areaRoutines?.inbox?.lastCheck?.(bot) ?? null,
    soon: (bot) => store.workWake?.soon(bot),
    enabled: () => store.projectHandoff === true && workWakeOn(env) && shareWorkOn(env),
  });
}
