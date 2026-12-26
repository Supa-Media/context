/**
 * What each position owes in the live office (`orgLive.js`): every open ask, whatever it came through.
 *
 * Two places hold open asks. `ws_obligations` holds what a position was asked by name, in a comment or a review, with
 * who is working on it and when it is due. The obligation log's open set (`ws_obligation_open`, `obligationLog.js`)
 * holds those and the rest: mail from one bot to another, projects and project steps. Both use one id for an ask, so it
 * is counted once. Counting the first alone showed a bot with 19 asks on a break (Seyi, 2026-12-26: "are we showing
 * properly the number of asks/obligations? [...] why are there so many people in it that are active").
 *
 * An ask counts for the position it names; else for the one whoever owes it holds, their first when they hold several.
 * One owed by nobody on the chart, or in a note this reader may not read, is counted nowhere.
 */

import { blockerOf } from "./askBlockers.js";
import { hasTable } from "./hasTable.js";
import { MAX_SUMMARY_ROWS } from "./obligationLog.js";
import * as obligationRows from "./obligations.js";
import { seatOf } from "./positionMail.js";

/** The live office counts obligations cleared this far back (`closed7d`). */
export const CLOSED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const noneOwed = () => ({ open: 0, working: 0, waiting: 0, blocked: 0, overdue: 0, closed7d: 0, oldestAt: null });

/** `isWorking(row, now)` from `obligations.js` when it has one, else nothing is being worked on. */
const workingOf = typeof obligationRows.isWorking === "function" ? obligationRows.isWorking : () => false;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const finite = (value) => (value === null || value === undefined ? null : Number.isFinite(Number(value)) ? Number(value) : null);

/** Whose an ask is, and whether this reader may read its note, each worked out once. */
function readerOf({ seats, sees, pathOf }) {
  const positions = new Map();
  const positionNamed = (name) => {
    if (typeof name !== "string" || name === "") return null;
    if (!positions.has(name)) positions.set(name, (seatOf(seats, name) ?? seats.find((seat) => seat.actor === name || (seat.handle && `@${String(seat.handle).replace(/^@/, "")}` === name)))?.id ?? null);
    return positions.get(name);
  };
  const paths = new Map();
  const readable = (row) => {
    const { note_id: id, source_path: kept = null } = row;
    if (typeof id === "string" && id !== "" && !paths.has(id)) paths.set(id, pathOf(id));
    const path = paths.get(id) ?? kept;
    return typeof path === "string" && path !== "" && sees(path);
  };
  return { positionNamed, readable };
}

/**
 * @param {any} sql
 * @param {{seats: any[], sees: (path: string) => boolean, pathOf: (noteId: string) => string | null, now: number}} deps
 * @returns {{owed: Map<string, ReturnType<typeof noneOwed>>, handledOpen: Map<string, number>}} by position id, and how
 *   many open asks each name handles
 */
export function orgOwed(sql, { seats, sees, pathOf, now }) {
  const owed = new Map();
  const handledOpen = new Map();
  const { positionNamed, readable } = readerOf({ seats, sees, pathOf });
  const countsOf = (position) => {
    if (!owed.has(position)) owed.set(position, noneOwed());
    return owed.get(position);
  };
  const opened = (counts, at) => {
    counts.open += 1;
    if (at !== null && (counts.oldestAt === null || at < counts.oldestAt)) counts.oldestAt = at;
  };
  const formal = hasTable(sql, "ws_obligations");
  const logged = hasTable(sql, "ws_obligation_open");

  if (formal) {
    for (const row of all(sql.exec("SELECT * FROM ws_obligations WHERE receipt IS NULL"))) {
      if (!readable(row)) continue;
      handledOpen.set(row.handled_by, (handledOpen.get(row.handled_by) ?? 0) + 1);
      const position = positionNamed(row.position) ?? positionNamed(row.owed_by);
      if (position === null) continue;
      const counts = countsOf(position);
      opened(counts, finite(row.opened_at));
      // Blocked on someone else (`askBlockers.js`), newer than any claim: neither worked on nor waiting on this seat.
      if (blockerOf(row, now) !== null && Number(row.blocked_at) >= Number(row.worked_at ?? 0)) counts.blocked += 1;
      else if (workingOf(row, now)) counts.working += 1;
      else counts.waiting += 1;
      if (finite(row.due_at) !== null && Number(row.due_at) < now) counts.overdue += 1;
    }
  }
  if (logged) {
    // One `ws_obligations` holds is left to it, answered or not: it says more, and is never behind the log.
    const rest = formal ? "WHERE obligation_id NOT IN (SELECT id FROM ws_obligations)" : "";
    for (const row of all(sql.exec(`SELECT bot, position, note_id, source_path, opened_at FROM ws_obligation_open ${rest} LIMIT ?`, MAX_SUMMARY_ROWS))) {
      if (!readable(row)) continue;
      handledOpen.set(row.bot, (handledOpen.get(row.bot) ?? 0) + 1);
      const position = positionNamed(row.position) ?? positionNamed(row.bot);
      if (position === null) continue;
      const counts = countsOf(position);
      opened(counts, finite(row.opened_at));
      counts.waiting += 1;
    }
  }

  for (const { position: name, debtor, path, count } of closedLately(sql, { formal, logged, pathOf, now })) {
    if (typeof path !== "string" || !sees(path)) continue;
    const position = positionNamed(name) ?? positionNamed(debtor);
    if (position !== null) countsOf(position).closed7d += count;
  }
  return { owed, handledOpen };
}

/** How long the week's cleared asks are kept once counted. */
export const CLOSED_KEPT_MS = 10 * 60 * 1000;
const closedKept = new WeakMap();
/**
 * What was cleared in the last week (a done rate), each ask once however often it was asked again, as
 * `[{position, debtor, path, count}]` by note and by whose it was. A week is thousands of asks and as many notes, and the
 * office asks every minute, so it is counted once every `CLOSED_KEPT_MS` for everyone. Who may read each note is still
 * asked for every reader, every time, against where the note was when it was counted.
 */
function closedLately(sql, { formal, logged, pathOf, now }) {
  const kept = closedKept.get(sql);
  if (kept !== undefined && now >= kept.at && now - kept.at < CLOSED_KEPT_MS) return kept.groups;
  const since = now - CLOSED_WINDOW_MS;
  const ids = new Set();
  const groups = new Map();
  const add = (id, row, debtor) => {
    if (ids.has(id)) return;
    ids.add(id);
    const key = JSON.stringify([row.note_id, row.source_path ?? null, row.position, debtor]);
    const group = groups.get(key);
    if (group !== undefined) group.count += 1;
    else groups.set(key, { position: row.position, debtor, path: (row.note_id ? pathOf(row.note_id) : null) ?? row.source_path ?? null, count: 1 });
  };
  if (formal) {
    const rows = all(sql.exec("SELECT o.id, o.note_id, o.position, o.owed_by FROM ws_obligations o JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE r.at >= ?", since));
    for (const row of rows) add(row.id, row, row.owed_by);
  }
  if (logged) {
    const rows = all(sql.exec("SELECT obligation_id, bot, position, note_id, source_path FROM ws_obligation_events WHERE at >= ? AND event IN ('fulfilled', 'cleared') ORDER BY at DESC LIMIT ?", since, MAX_SUMMARY_ROWS));
    for (const row of rows) add(row.obligation_id, row, row.bot);
  }
  closedKept.set(sql, { at: now, groups: [...groups.values()] });
  return closedKept.get(sql).groups;
}

/** The most closings one replay reads back through, newest first. */
const MAX_CLOSINGS = 60_000;

/**
 * Every ask open at some time in `[from, to]`, for a replay: `[{key, position, handledBy, openedAt, closedAt, startedAt,
 * dueAt}]`, with `closedAt` null while it is open. The log says when each was opened and closed, a reopened one once
 * for each time; what it does not have (from before it was kept) comes from `ws_obligations`. Read at this reader's
 * clearance, like `orgOwed`.
 */
export function asksBetween(sql, { seats, sees, pathOf, from, to }) {
  const read = readerOf({ seats, sees, pathOf });
  const formal = new Map();
  if (hasTable(sql, "ws_obligations")) {
    // Two reads, each by its index: one that joined them read every ask ever made of a position.
    const rows = [
      ...all(sql.exec("SELECT *, NULL AS cleared_at FROM ws_obligations WHERE receipt IS NULL AND opened_at <= ?", to)),
      ...all(sql.exec("SELECT o.*, r.at AS cleared_at FROM ws_obligations o JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE r.at >= ? AND o.opened_at <= ?", from, to)),
    ];
    for (const row of rows) formal.set(row.id, row);
  }
  const out = [];
  const add = (row, debtor, fields) => {
    if (read.readable(row)) out.push({ position: read.positionNamed(row.position) ?? read.positionNamed(debtor), startedAt: null, dueAt: null, ...fields });
  };
  const known = new Set();
  if (hasTable(sql, "ws_obligation_open")) {
    const closings = all(sql.exec("SELECT obligation_id, bot, position, note_id, source_path, opened_at, at FROM ws_obligation_events WHERE at > ? AND event != 'opened' AND opened_at <= ? ORDER BY at DESC LIMIT ?", from, to, MAX_CLOSINGS));
    // full-scan-ok: a replay needs every ask open now, and answered ones leave this table
    const open = all(sql.exec("SELECT obligation_id, bot, position, note_id, source_path, opened_at, NULL AS at FROM ws_obligation_open WHERE opened_at <= ? LIMIT ?", to, MAX_SUMMARY_ROWS));
    for (const row of [...closings, ...open]) {
      const id = row.obligation_id;
      const more = formal.get(id);
      const closedAt = finite(row.at) ?? (more === undefined ? null : finite(more.cleared_at));
      if (closedAt !== null && closedAt <= from) continue;
      known.add(id);
      const [openedAt, startedAt] = [Number(row.opened_at), finite(more?.started_at)];
      const claimed = startedAt !== null && startedAt >= openedAt && (closedAt === null || startedAt <= closedAt);
      add(row, row.bot, { key: id, handledBy: row.bot, openedAt, closedAt, startedAt: claimed ? startedAt : null, dueAt: finite(more?.due_at) });
    }
  }
  for (const [id, row] of formal) {
    if (known.has(id)) continue;
    add(row, row.owed_by, { key: id, handledBy: row.handled_by, openedAt: Number(row.opened_at), closedAt: finite(row.cleared_at), startedAt: finite(row.started_at), dueAt: finite(row.due_at) });
  }
  return out;
}
