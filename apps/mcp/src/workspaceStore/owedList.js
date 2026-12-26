/**
 * The unified inbox (SUPA-226, Dev2 2026-12-16: "I don't see a unified mailbox"): every open obligation the reader owes,
 * whatever it came from (role mail, a tag in a doc or comment, a review), in one list, and the open obligations of the
 * positions under theirs, so a manager sees what their team owes beside their own.
 *
 * Read from this object's own tables in one turn (`obligations.js`, the chart's seats, read from the position notes (`orgChart.js`)) and judged at
 * the reader's clearance: a row whose note the reader cannot open is left out and counted nowhere.
 *
 * - **Yours**: owed by, or handled by, one of `actors` (the person's account id, or the bots a bound connection acts
 *   as), or owed by a position one of them holds in the org chart. An obligation an executive assistant handles
 *   for the reader is theirs too, and says who handles it and under which power.
 * - **Team**: owed by a position under one the reader holds (its parent chain in the chart), and not theirs.
 * - **State**: `blocked` while a blocker its debtor recorded holds (`askBlockers.js`, newer than any claim), `working`
 *   while someone's claim is live (`isWorking`, lapsing after two idle hours), else `waiting`;
 *   `overdue` once past `due_at`.
 *
 * **Claim** ("On it"): the reader marks one of their own open obligations as being worked on (`obligations.js`
 * `startOne`). Nothing is cleared and nobody is woken; only a receipt (a reply, a close, a resolve, a decision) ends it.
 * A team row, or one the reader cannot open, is not theirs to claim.
 *
 * What it hands back: `ob-` handles (never an obligation's own id, which names its debtor), note paths the reader may open, thread keys, position ids and titles, bot names,
 * times and counts. Never a message's words. A person is never named by account id: the reader's own id reads `you`,
 * another person's is left out (their position's title says who).
 */

import { isWorking, obligations } from "./obligations.js";
import { blockerOf } from "./askBlockers.js";
import { chart as publishedChart, seatOf } from "./positionMail.js";
import { TEX, texInboxIn } from "./texInbox.js";
import { positionReviews, REVIEW_ID } from "./positionReviews.js";

/** The object's op; gateway only (`door.js`, with the other `DECISION_OPS`). */
export const OWED_OP = "ws.decisions.owed";
/** The most rows one answer carries per section, most urgent first; `more` says when there were others, and `next` reads them. */
export const MAX_OWED = 200;
/** How deep a team is followed down the chart. */
const MAX_DEPTH = 16;
const MAX_ACTORS = 16;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const named = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 256;

function seatsOf(sql) {
  try {
    return publishedChart(sql).seats.filter((seat) => seat && typeof seat.id === "string");
  } catch {
    return [];
  }
}

/**
 * The seat a row is owed by: the position it names, else the one its debtor is (a review owes by position id), else
 * the one seat its debtor holds (a tag in a doc to a bot names the bot, not its position).
 */
export function seatOfRow(seats, row) {
  const named = seatOf(seats, row.position ?? "") ?? seatOf(seats, row.owed_by);
  if (named) return named;
  const held = seats.filter((seat) => seat.actor && seat.actor === row.owed_by);
  return held.length === 1 ? held[0] : null;
}

/** The positions `actors` hold, and every position under them (not theirs), from the org chart. */
export function reach(seats, actors) {
  const mine = new Set(seats.filter((seat) => named(seat.actor) && actors.includes(seat.actor)).map((seat) => seat.id));
  const team = new Set();
  let frontier = [...mine];
  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth += 1) {
    const next = [];
    for (const seat of seats) {
      if (seat.parent && frontier.includes(seat.parent) && !mine.has(seat.id) && !team.has(seat.id)) {
        team.add(seat.id);
        next.push(seat.id);
      }
    }
    frontier = next;
  }
  return { mine, team };
}

/**
 * An obligation's handle here: `ob-<rowid>`. Its own id joins the debtor's name (`obligationId`), which for a person is
 * their account id, so it never leaves the object.
 */
export const refOf = (rowid) => `ob-${rowid}`;
const REF = /^ob-([1-9][0-9]{0,15})$/;

const empty = () => ({ open: 0, working: 0, waiting: 0, blocked: 0, overdue: 0 });

/**
 * Where a row lives, if the reader may see it. A position review (SUPA-236) is no note: its obligation's note id is the
 * review's own `rv-` id, which is the row's path, and who sees it is decided by position below, like every row.
 * Anything else is its note's path, at the reader's clearance.
 */
export function placeOf(row, pathOf, sees) {
  if (row.source === "review" && REVIEW_ID.test(row.note_id)) return row.note_id;
  const path = pathOf(row.note_id);
  return typeof path === "string" && sees(path) ? path : null;
}

/**
 * A review's topic, the row's title, only for a reader the review itself lets in (its requester, whoever works a
 * requirement now, or where it escalated: `positionReviews.js` `view`). A manager who only oversees the seat sees that
 * a review is owed, not what it is about.
 */
export function topicOf(reviews, id, actors, at) {
  try {
    const seen = reviews().view({ actors, id, at });
    return seen?.ok === true && typeof seen.topic === "string" && seen.topic !== "" ? seen.topic : null;
  } catch {
    return null;
  }
}

/**
 * @param {any} sql the workspace object's SQL
 * @param {{ actors: string[], sees: (path: string) => boolean, pathOf: (noteId: string) => string | null, now: number, next?: string | null }} deps
 */
export function owedList(sql, { actors, sees, pathOf, now: asked, next = null }) {
  obligations(sql);
  const from = next === null ? null : cursorOf(next);
  // The rows are ranked at the first page's time, so one that falls due between two pages does not change places.
  const now = from?.now ?? asked;
  const seats = seatsOf(sql);
  const { mine, team } = reach(seats, actors);
  const texHas = texInboxIn(sql);
  // A row's position: the one it names, else the position its debtor is (a review owes by position id) or holds.
  const positionOf = (row) => seatOfRow(seats, row);
  const humanIds = new Set(seats.filter((seat) => seat.kind === "human" && named(seat.actor)).map((seat) => seat.actor));
  // Never an account id: the reader's own reads "you", another person's is left out. A person owes a row an assistant
  // handles (`power`) or one handed back to them (`returned`), and a person holds a human seat.
  const personOf = (row) => (who) => humanIds.has(who) || (who === row.owed_by && (row.power !== null || row.via === "returned"));
  // A review owes by position id: yours reads "you", another's is named by its position on the row.
  const nameOf = (row, who) => {
    if (actors.includes(who)) return "you";
    const held = named(who) ? seatOf(seats, who) : null;
    if (held) return mine.has(held.id) ? "you" : null;
    return !named(who) || personOf(row)(who) ? null : who;
  };
  let store = null;
  const reviews = () => (store ??= positionReviews(sql));
  const sections = { yours: [], team: [] };
  const counts = { yours: empty(), team: empty() };
  for (const row of all(sql.exec("SELECT rowid AS ref, * FROM ws_obligations WHERE receipt IS NULL ORDER BY opened_at, id"))) {
    const path = placeOf(row, pathOf, sees);
    if (path === null) continue;
    const seat = positionOf(row);
    const yours = actors.includes(row.owed_by) || actors.includes(row.handled_by) || (seat !== null && mine.has(seat.id));
    // Tex has it, so it is not its person's to look at yet (`texInbox.js`).
    if (yours && texHas && row.handled_by === TEX) continue;
    const section = yours ? "yours" : seat !== null && team.has(seat.id) ? "team" : null;
    if (section === null) continue;
    const blocker = blockerOf(row, now);
    const blocked = blocker !== null && Number(row.blocked_at) >= Number(row.worked_at ?? 0);
    const working = !blocked && isWorking(row, now);
    const overdue = Number.isSafeInteger(row.due_at) && row.due_at < now;
    const tally = counts[section];
    tally.open += 1;
    if (blocked) tally.blocked += 1;
    else if (working) tally.working += 1;
    else tally.waiting += 1;
    if (overdue) tally.overdue += 1;
    sections[section].push({
      id: refOf(row.ref),
      source: row.source,
      path,
      thread: row.thread,
      ...(row.source === "review" && path === row.note_id ? { topic: topicOf(reviews, path, actors, now) } : {}),
      position: seat === null ? null : { id: seat.id, title: typeof seat.title === "string" && seat.title !== "" ? seat.title : null },
      owedBy: nameOf(row, row.owed_by),
      handledBy: row.handled_by === row.owed_by ? null : nameOf(row, row.handled_by),
      via: row.via ?? "holder",
      power: row.power ?? null,
      openedAt: row.opened_at,
      dueAt: Number.isSafeInteger(row.due_at) ? row.due_at : null,
      state: blocked ? "blocked" : working ? "working" : "waiting",
      ...(blocked ? { blockedOn: blocker.owner, blockedUntil: blocker.due } : {}),
      overdue,
      startedAt: working ? row.started_at : null,
      startedBy: working ? nameOf(row, row.started_by) : null,
      mayClaim: yours && !working,
    });
  }
  // Most urgent first: overdue, then waiting, then working, then blocked; oldest first within each.
  const rank = (item) => (item.overdue ? 0 : item.state === "waiting" ? 1 : item.state === "working" ? 2 : 3);
  const keyOf = (item) => [rank(item), item.openedAt, item.id];
  const ordered = (a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);
  let more = false;
  const ends = {};
  const page = (section) => {
    const items = sections[section].sort((a, b) => ordered(keyOf(a), keyOf(b)));
    const after = from?.[section] ?? null;
    const rest = after === null ? items : items.filter((item) => ordered(after, keyOf(item)) < 0);
    const shown = rest.slice(0, MAX_OWED);
    more ||= rest.length > MAX_OWED;
    ends[section] = shown.length === 0 ? after : keyOf(shown[shown.length - 1]);
    return shown;
  };
  const yours = page("yours");
  const under = page("team");
  return { at: now, positions: [...mine], yours, team: under, counts, more, ...(more ? { next: JSON.stringify({ now, ...ends }) } : {}) };
}

/** A `next` read back: the time its rows are ranked at, and where each section stopped; null for one not made here. */
export function cursorOf(next) {
  if (typeof next !== "string" || next.length > 400) return null;
  try {
    const read = JSON.parse(next);
    const key = (value) => value === null || (Array.isArray(value) && value.length === 3 && Number.isSafeInteger(value[0]) && Number.isSafeInteger(value[1]) && typeof value[2] === "string");
    return Number.isSafeInteger(read?.now) && key(read.yours ?? null) && key(read.team ?? null) ? read : null;
  } catch {
    return null;
  }
}

/**
 * Claim one of the reader's own open obligations: it reads as working until two idle hours pass or a receipt ends it.
 *
 * @returns {{ ok: true, claimed: boolean } | { ok: false, error: string }}
 */
export function claimOwed(sql, { id, actors, sees, pathOf, now }) {
  const ref = typeof id === "string" ? REF.exec(id) : null;
  if (ref === null) return { ok: false, error: "bad-call" };
  const store = obligations(sql);
  const row = all(sql.exec("SELECT * FROM ws_obligations WHERE rowid = ?", Number(ref[1])))[0];
  // Missing, cleared and unreadable all answer the same, so a claim never says a hidden obligation exists.
  if (!row || row.receipt !== null || placeOf(row, pathOf, sees) === null) return { ok: false, error: "not-found" };
  const seats = seatsOf(sql);
  const { mine } = reach(seats, actors);
  const seat = seatOfRow(seats, row);
  const by = [row.handled_by, row.owed_by].find((who) => actors.includes(who)) ?? (seat !== null && mine.has(seat.id) ? actors.find((a) => seat.actor === a) : undefined);
  if (by === undefined) return { ok: false, error: "not-yours" };
  if (isWorking(row, now)) return { ok: true, claimed: false };
  return { ok: true, claimed: store.startOne(row.id, { by, at: now }) };
}

/** `ws.decisions.owed`: `{actors, claim?, next?}` from the gateway, which decided who the actors are. */
export function serveOwed(store, fields, sees) {
  const { actors, claim = null, next = null } = fields ?? {};
  if (!Array.isArray(actors) || actors.length === 0 || actors.length > MAX_ACTORS || !actors.every(named)) return { served: true, ok: false, error: "bad-call" };
  if (next !== null && cursorOf(next) === null) return { served: true, ok: false, error: "bad-call" };
  if (!store?.sql || !store.rows?.byNoteId) return { served: false };
  const deps = { actors, sees, pathOf: (noteId) => store.rows.byNoteId(noteId)?.path ?? null, now: Date.now() };
  if (claim !== null) return { served: true, ...claimOwed(store.sql, { ...deps, id: claim }) };
  return { served: true, ok: true, ...owedList(store.sql, { ...deps, next }) };
}
