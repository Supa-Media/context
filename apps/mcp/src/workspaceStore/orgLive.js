/**
 * The live office's read (Supa HQ office, Dev2, 2026-12-16): who holds each position, what each position owes, whether
 * each bot is there, and the mail that moved between positions lately. One call, read from this object's own tables in
 * one turn, for the app's office canvas (`http/orgLiveRoute.js`).
 *
 * - **Positions** come from the published chart (`ws_decisions` row `chart`, `mailSeats`): id, title, areas, parent and
 *   holder. A position's obligations are its open rows in `ws_obligations` (`obligations.js`): `open`, `overdue` (past
 *   `due_at`), and `working` / `waiting` once obligations carry a claim (`isWorking`, when `obligations.js` exports it;
 *   until then every open one is waiting), and `closed7d`, cleared in the last week.
 * - **Bots** are the cards this reader may open. Status is the card and check-in presence (`botPresence.cjs`:
 *   `online`, `paused`, `offline`, `never`), plus `idle`: online, nothing owed, and no read, answer or close of its own
 *   for `IDLE_AFTER_MS`.
 * - **Mail** is each line that reached a bot or a position in the last `MAIL_WINDOW_MS`, as `{from, to, at}` position
 *   ids: the bot mail log (`botEvents.js` `asked`) and role mail (`positionMail.js`).
 *
 * **Replay** (`orgReplay`, Dev2, 2026-12-16: "add a way to replay previous days"): for a window `[from, to]` of at most
 * `MAX_REPLAY_MS` inside the last `CHECKS_KEPT_MS`, the office as it stood at `from` and every event after it, oldest
 * first, for the canvas to fold forward on a scrubber. What it can rebuild: mail lines (`botEvents.js`, role mail's
 * latest line per thread), obligations opened, started and cleared (a cleared one is kept 30 days, and an ask reopened
 * later keeps only its latest opening), check-ins (`botCheckLog.js`, kept from 2026-12-16 on) and each bot's own reads,
 * answers and closes. The chart and the cards are today's: a past holder or a past pause is not kept.
 *
 * Every obligation and mail line counts only when this reader may read its note (`sees`), so a count never says a
 * note they cannot open exists. What it hands back: position ids, handles, counts and times. Never a message's words,
 * never a note's path.
 */

import presence from "../../../../packages/shared/src/botPresence.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import * as obligationRows from "./obligations.js";
import { seatOf } from "./positionMail.js";
import { blockerOf } from "./askBlockers.js";
import { checksBetween, CHECKS_KEPT_MS } from "./botCheckLog.js";
import { HOMES } from "./api.js";
import { OBLIGATION_LOG_OP, serveObligationLog } from "./obligationLog.js";
import { ACTING_POWERS, assistantsWithPower } from "../projects/assistantPowers.js";

const { presenceOf, checkMinutes, offlineAfterMs, managedBatchOf, botRuntime } = presence;
const { cardMailName } = botFolders;

/** A bot that is online, owes nothing and did nothing of its own for this long is idle. */
export const IDLE_AFTER_MS = 30 * 60 * 1000;
/** Mail older than this is not live. */
export const MAIL_WINDOW_MS = 24 * 60 * 60 * 1000;
/** The most mail events one answer carries, newest first. */
export const MAX_MAIL_EVENTS = 200;
/** The longest window one replay covers. */
export const MAX_REPLAY_MS = 48 * 60 * 60 * 1000;
/** The most events one replay carries, oldest first; `truncated` says when more happened. */
export const MAX_REPLAY_EVENTS = 5000;
/** The workspace object's op (`api.js` `orgLive`). */
export const ORG_LIVE_OP = "ws.org.live";
/** The live office counts obligations cleared this far back (`closed7d`). */
export const CLOSED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const empty = () => ({ open: 0, working: 0, waiting: 0, blocked: 0, overdue: 0, closed7d: 0 });
/** A bot's own acts that count as activity (`botEvents.js`); its check-ins do not. */
const ACTIVITY_EVENTS = ["read", "answered", "closed"];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const hasTable = (sql, name) => all(sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", name)).length > 0;
/**
 * A bot Context wakes by webhook keeps no check-in cadence: it is there when mail reaches it (Dev2, 2026-12-16: Grok
 * Bot read offline an hour after its last check-in). Like a bot Context runs (`botPresence.cjs` `presenceOf`), it is
 * offline only when mail waited unread this many minutes plus a run's grace.
 */
export const WEBHOOK_BATCH_MINUTES = 30;
const wokenByWebhook = (props) => botRuntime(props, typeof props?.reach === "string" ? props.reach : "") === "webhook" && managedBatchOf(props) === null;
/** The batch window `presenceOf` judges a card by: its own when Context runs it, the webhook window when woken by one. */
const batchOf = (props) => managedBatchOf(props) ?? (wokenByWebhook(props) ? WEBHOOK_BATCH_MINUTES : null);
/** The card's display name (`holder:`, "Grok Bot"), or null. */
const cardName = (props) => (typeof props?.holder === "string" && props.holder.trim() !== "" ? props.holder.trim() : null);
/**
 * The seat a handle holds: its first in chart order, so mail to a bot holding two seats still lands on its desk; the
 * office draws one figure per holder.
 */
const firstSeat = (seats, handle) => (typeof handle === "string" && handle !== "" ? seats.find((seat) => seat.actor && seat.actor === handle)?.id ?? null : null);
const seatsOf = (seats, handle) => seats.filter((seat) => seat.actor && seat.actor === handle).map((seat) => seat.id);
const finite = (value) => (value === null || value === undefined ? null : Number.isFinite(Number(value)) ? Number(value) : null);

export function publishedChart(sql) {
  if (!hasTable(sql, "ws_decisions")) return { version: null, seats: [], links: [] };
  const row = all(sql.exec("SELECT version, record FROM ws_decisions WHERE id = 'chart'"))[0];
  let record = {};
  try {
    record = JSON.parse(row?.record ?? "{}") ?? {};
  } catch {
    record = {};
  }
  return { version: row?.version ?? null, seats: Array.isArray(record.mailSeats) ? record.mailSeats : [], links: Array.isArray(record.links) ? record.links : [] };
}

/**
 * For each assistant seat, the people's seats it holds an acting power for (Dev2, Dec 16: "humans and their assistants
 * in the executive suite"). Read through `assistantsWithPower`, the same rule mail routing uses, so a lapsed or
 * ungranted link places nobody.
 */
export function assistsOf(seats, links, now) {
  const positions = seats.map((seat) => ({ ...seat, parent: seat.parent ?? null, areas: seat.areas ?? [] }));
  const assists = new Map();
  for (const person of positions) {
    if (person.kind !== "human" || !person.actor) continue;
    for (const power of ACTING_POWERS)
      for (const assistant of assistantsWithPower(positions, links, person.id, power, now)) {
        const list = assists.get(assistant.id) ?? [];
        if (!list.includes(person.id)) list.push(person.id);
        assists.set(assistant.id, list);
      }
  }
  return assists;
}

/** A seat's holder: handle, kind, a bot's status and its card's name when this reader may open the card. */
function holderOf(seat, statusOf, nameOf) {
  if (!seat.actor) return null;
  const bot = seat.kind === "bot";
  return {
    handle: seat.actor,
    kind: bot ? "bot" : "human",
    ...(bot && nameOf.has(seat.actor) ? { name: nameOf.get(seat.actor) } : {}),
    ...(bot && statusOf.has(seat.actor) ? { status: statusOf.get(seat.actor) } : {}),
  };
}

/** `isWorking(row, now)` from `obligations.js` when it has one, else nothing is being worked on. */
const workingOf = typeof obligationRows.isWorking === "function" ? obligationRows.isWorking : () => false;

/**
 * @param {any} sql the workspace object's SQL
 * @param {{
 *   sees: (path: string) => boolean,
 *   pathOf: (noteId: string) => string | null,
 *   cards: () => any[],
 *   inbox: { checks: () => {bot: string, at: number}[], counts: (sees: (path: string) => boolean) => {bot: string, count: number, unreadSince?: number}[] } | null,
 *   now: number,
 * }} deps
 */
export function orgLive(sql, { sees, pathOf, cards, inbox = null, now }) {
  const visibleNote = (noteId) => {
    if (typeof noteId !== "string" || noteId === "") return false;
    const path = pathOf(noteId);
    return typeof path === "string" && sees(path);
  };
  const { version, seats, links } = publishedChart(sql);
  const positionOf = (name) => (typeof name === "string" && name !== "" ? seatOf(seats, name)?.id ?? null : null);
  const heldBy = (handle) => firstSeat(seats, handle);

  // Obligations, per position, in notes this reader may read.
  const owed = new Map();
  const handledOpen = new Map();
  if (hasTable(sql, "ws_obligations")) {
    for (const row of all(sql.exec("SELECT * FROM ws_obligations WHERE receipt IS NULL"))) {
      if (!visibleNote(row.note_id)) continue;
      handledOpen.set(row.handled_by, (handledOpen.get(row.handled_by) ?? 0) + 1);
      const position = positionOf(row.position) ?? positionOf(row.owed_by);
      if (position === null) continue;
      const counts = owed.get(position) ?? empty();
      counts.open += 1;
      // Blocked on someone else (`askBlockers.js`), newer than any claim: neither worked on nor waiting on this seat.
      if (blockerOf(row, now) !== null && Number(row.blocked_at) >= Number(row.worked_at ?? 0)) counts.blocked += 1;
      else if (workingOf(row, now)) counts.working += 1;
      else counts.waiting += 1;
      if (finite(row.due_at) !== null && Number(row.due_at) < now) counts.overdue += 1;
      owed.set(position, counts);
    }
    // Cleared in the last week, for the office's bottleneck card (a done rate).
    for (const row of all(sql.exec("SELECT o.note_id, o.position, o.owed_by FROM ws_obligations o JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE r.at >= ?", now - CLOSED_WINDOW_MS))) {
      if (!visibleNote(row.note_id)) continue;
      const position = positionOf(row.position) ?? positionOf(row.owed_by);
      if (position === null) continue;
      const counts = owed.get(position) ?? empty();
      counts.closed7d += 1;
      owed.set(position, counts);
    }
  }

  // Bots: the cards this reader may open, with their presence.
  const checkedAt = new Map((inbox?.checks?.() ?? []).map((each) => [each.bot, Number(each.at)]));
  const inboxOf = new Map((inbox?.counts?.(sees) ?? []).map((each) => [each.bot, each]));
  const activityAt = new Map();
  if (hasTable(sql, "ws_bot_events")) {
    const rows = all(sql.exec(`SELECT bot, MAX(at) AS at FROM ws_bot_events WHERE event IN (${ACTIVITY_EVENTS.map(() => "?").join(", ")}) GROUP BY bot`, ...ACTIVITY_EVENTS));
    for (const row of rows) activityAt.set(row.bot, Number(row.at));
  }
  const bots = [];
  const seen = new Set();
  for (const card of cards() ?? []) {
    if (typeof card?.path !== "string" || !sees(card.path)) continue;
    const handle = cardMailName(card);
    if (typeof handle !== "string" || handle === "" || seen.has(handle)) continue;
    seen.add(handle);
    const waiting = inboxOf.get(handle);
    const count = Number(waiting?.count ?? 0);
    const found = presenceOf({ props: card.props ?? {}, checkedAt: checkedAt.get(handle) ?? null, now, unreadSince: waiting?.unreadSince ?? null, managedBatch: batchOf(card.props ?? {}) });
    const lastActivityAt = activityAt.get(handle) ?? null;
    const quiet = lastActivityAt === null || now - lastActivityAt >= IDLE_AFTER_MS;
    const status = found.state === "online" && count === 0 && (handledOpen.get(handle) ?? 0) === 0 && quiet ? "idle" : found.state;
    const name = cardName(card.props);
    bots.push({ handle, ...(name ? { name } : {}), position: heldBy(handle), positions: seatsOf(seats, handle), status, lastCheckAt: found.lastAt ?? null, lastActivityAt, owed: count });
  }
  bots.sort((a, b) => (a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0));
  const statusOf = new Map(bots.map((bot) => [bot.handle, bot.status]));
  const nameOf = new Map(bots.filter((bot) => bot.name).map((bot) => [bot.handle, bot.name]));

  const assists = assistsOf(seats, links, now);
  const positions = seats.map((seat) => {
    const holder = holderOf(seat, statusOf, nameOf);
    return {
      id: seat.id,
      title: typeof seat.title === "string" && seat.title !== "" ? seat.title : null,
      areas: Array.isArray(seat.areas) ? seat.areas.filter((area) => typeof area === "string") : [],
      parent: seat.parent ?? null,
      holder,
      obligations: owed.get(seat.id) ?? empty(),
      ...(assists.has(seat.id) ? { assists: assists.get(seat.id) } : {}),
    };
  });

  // Mail between positions in the window, in notes this reader may read.
  const since = now - MAIL_WINDOW_MS;
  const mail = [];
  const kept = new Set();
  const add = (from, to, at) => {
    if (to === null || !Number.isFinite(at)) return;
    const key = `${from}\u0000${to}\u0000${at}`;
    if (kept.has(key)) return;
    kept.add(key);
    mail.push({ from, to, at });
  };
  if (hasTable(sql, "ws_bot_events")) {
    for (const row of all(sql.exec("SELECT bot, note_key, note, sender, at FROM ws_bot_events WHERE event = 'asked' AND (mail_kind IS NULL OR mail_kind != 'routine') AND at >= ? ORDER BY at DESC LIMIT ?", since, MAX_MAIL_EVENTS * 2))) {
      const path = pathOf(row.note_key) ?? row.note;
      if (typeof path !== "string" || !sees(path)) continue;
      add(row.sender ? heldBy(row.sender) : null, heldBy(row.bot), Number(row.at));
    }
  }
  if (hasTable(sql, "ws_position_mail")) {
    for (const row of all(sql.exec("SELECT position, note_id, sender, principal, at FROM ws_position_mail WHERE at >= ? ORDER BY at DESC LIMIT ?", since, MAX_MAIL_EVENTS * 2))) {
      // A position conversation kept for one person stays theirs (`positionMail.js` `visible`): left out here.
      if (row.principal || !visibleNote(row.note_id)) continue;
      add(row.sender ? heldBy(row.sender) : null, positionOf(row.position), Number(row.at));
    }
  }
  mail.sort((a, b) => b.at - a.at);

  return { at: now, chartVersion: version, positions, bots, mail: mail.slice(0, MAX_MAIL_EVENTS) };
}

/** Whether `from` and `to` make a replay window this API answers, at `now`. */
export function replayWindowOk(from, to, now) {
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from < to && to - from <= MAX_REPLAY_MS && from >= now - CHECKS_KEPT_MS && to <= now + 60_000;
}

function hasColumn(sql, table, column) {
  return all(sql.exec(`SELECT name FROM pragma_table_info('${table}')`)).some((each) => each.name === column);
}

/**
 * The office at `from` and what happened until `to`: `{from, to, chartVersion, positions, bots, events, truncated}`.
 * `positions[].obligations` counts what was open at `from`; `bots[]` carries each bot's status at `from` and the rules
 * to move it forward (`offlineAfterMs`, null for a bot Context runs; `idleAfterMs`). Events, oldest first:
 *   `{kind: "mail", at, from, to}` position ids
 *   `{kind: "opened" | "started" | "cleared", at, key, position, handledBy}` one obligation, `key` its id
 *   `{kind: "checkin", at, bot}` and `{kind: "activity", at, bot}` a bot's handle
 */
export function orgReplay(sql, { sees, pathOf, cards, from, to }) {
  const visibleNote = (noteId) => {
    if (typeof noteId !== "string" || noteId === "") return false;
    const path = pathOf(noteId);
    return typeof path === "string" && sees(path);
  };
  const { version, seats } = publishedChart(sql);
  const positionOf = (name) => (typeof name === "string" && name !== "" ? seatOf(seats, name)?.id ?? null : null);
  const heldBy = (handle) => firstSeat(seats, handle);
  const events = [];
  const owed = new Map();
  const handledOpen = new Map();

  if (hasTable(sql, "ws_obligations")) {
    const claims = hasColumn(sql, "ws_obligations", "started_at");
    const rows = all(sql.exec("SELECT o.*, r.at AS cleared_at FROM ws_obligations o LEFT JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE o.opened_at <= ? AND (o.receipt IS NULL OR r.at >= ?)", to, from));
    for (const row of rows) {
      if (!visibleNote(row.note_id)) continue;
      const position = positionOf(row.position) ?? positionOf(row.owed_by);
      const clearedAt = finite(row.cleared_at);
      const base = { key: row.id, position, handledBy: row.handled_by };
      const openAtFrom = Number(row.opened_at) <= from && (clearedAt === null || clearedAt > from);
      if (openAtFrom) {
        handledOpen.set(row.handled_by, (handledOpen.get(row.handled_by) ?? 0) + 1);
        if (position !== null) {
          const counts = owed.get(position) ?? { open: 0, working: 0, waiting: 0, overdue: 0 };
          counts.open += 1;
          const startedAt = claims ? finite(row.started_at) : null;
          // Only the latest touch is kept, so a claim made by `from` counts as working then.
          if (startedAt !== null && startedAt <= from) counts.working += 1;
          else counts.waiting += 1;
          if (finite(row.due_at) !== null && Number(row.due_at) < from) counts.overdue += 1;
          owed.set(position, counts);
        }
      } else if (Number(row.opened_at) > from) events.push({ kind: "opened", at: Number(row.opened_at), ...base });
      const startedAt = claims ? finite(row.started_at) : null;
      if (startedAt !== null && startedAt > from && startedAt <= to) events.push({ kind: "started", at: startedAt, ...base });
      if (clearedAt !== null && clearedAt > from && clearedAt <= to) events.push({ kind: "cleared", at: clearedAt, ...base });
    }
  }

  // Bots: status at `from`, from the last check-in and own act at or before it.
  const lastCheck = new Map();
  const lastAct = new Map();
  if (hasTable(sql, "ws_bot_check_log")) {
    for (const row of all(sql.exec("SELECT bot, MAX(at) AS at FROM ws_bot_check_log WHERE at <= ? GROUP BY bot", from))) lastCheck.set(row.bot, Number(row.at));
  }
  if (hasTable(sql, "ws_bot_events")) {
    for (const row of all(sql.exec(`SELECT bot, MAX(at) AS at FROM ws_bot_events WHERE at <= ? AND event IN (${ACTIVITY_EVENTS.map(() => "?").join(", ")}) GROUP BY bot`, from, ...ACTIVITY_EVENTS))) lastAct.set(row.bot, Number(row.at));
  }
  const bots = [];
  const shown = new Set();
  for (const card of cards() ?? []) {
    if (typeof card?.path !== "string" || !sees(card.path)) continue;
    const handle = cardMailName(card);
    if (typeof handle !== "string" || handle === "" || shown.has(handle)) continue;
    shown.add(handle);
    const props = card.props ?? {};
    const batch = batchOf(props);
    const found = presenceOf({ props, checkedAt: lastCheck.get(handle) ?? null, now: from, managedBatch: batch });
    const lastActivityAt = lastAct.get(handle) ?? null;
    const quiet = lastActivityAt === null || from - lastActivityAt >= IDLE_AFTER_MS;
    const status = found.state === "online" && (handledOpen.get(handle) ?? 0) === 0 && quiet ? "idle" : found.state;
    const managed = batch !== null;
    const name = cardName(props);
    bots.push({ handle, ...(name ? { name } : {}), position: heldBy(handle), positions: seatsOf(seats, handle), status, lastCheckAt: found.lastAt ?? null, lastActivityAt, offlineAfterMs: managed ? null : offlineAfterMs(checkMinutes(props)), idleAfterMs: IDLE_AFTER_MS });
  }
  bots.sort((a, b) => (a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0));
  const statusOf = new Map(bots.map((bot) => [bot.handle, bot.status]));
  const nameOf = new Map(bots.filter((bot) => bot.name).map((bot) => [bot.handle, bot.name]));
  if (hasTable(sql, "ws_bot_check_log")) {
    for (const each of checksBetween(sql, from + 1, to)) if (shown.has(each.bot)) events.push({ kind: "checkin", at: each.at, bot: each.bot });
  }

  if (hasTable(sql, "ws_bot_events")) {
    for (const row of all(sql.exec("SELECT bot, event, note_key, note, mail_kind, sender, at FROM ws_bot_events WHERE at > ? AND at <= ? ORDER BY at LIMIT ?", from, to, MAX_REPLAY_EVENTS + 1))) {
      const path = pathOf(row.note_key) ?? row.note;
      if (typeof path !== "string" || !sees(path)) continue;
      if (row.event === "asked") {
        if (row.mail_kind === "routine") continue;
        const target = heldBy(row.bot);
        if (target !== null) events.push({ kind: "mail", at: Number(row.at), from: row.sender ? heldBy(row.sender) : null, to: target });
      } else if (ACTIVITY_EVENTS.includes(row.event) && shown.has(row.bot)) events.push({ kind: "activity", at: Number(row.at), bot: row.bot });
    }
  }
  if (hasTable(sql, "ws_position_mail")) {
    for (const row of all(sql.exec("SELECT position, note_id, sender, principal, at FROM ws_position_mail WHERE at > ? AND at <= ?", from, to))) {
      if (row.principal || !visibleNote(row.note_id)) continue;
      const target = positionOf(row.position);
      if (target !== null) events.push({ kind: "mail", at: Number(row.at), from: row.sender ? heldBy(row.sender) : null, to: target });
    }
  }
  const seenMail = new Set();
  const unique = events.filter((each) => {
    if (each.kind !== "mail") return true;
    const key = `${each.from}\u0000${each.to}\u0000${each.at}`;
    if (seenMail.has(key)) return false;
    seenMail.add(key);
    return true;
  });
  unique.sort((a, b) => a.at - b.at);

  const positions = seats.map((seat) => ({
    id: seat.id,
    title: typeof seat.title === "string" && seat.title !== "" ? seat.title : null,
    areas: Array.isArray(seat.areas) ? seat.areas.filter((area) => typeof area === "string") : [],
    parent: seat.parent ?? null,
    holder: holderOf(seat, statusOf, nameOf),
    obligations: owed.get(seat.id) ?? { open: 0, working: 0, waiting: 0, overdue: 0 },
  }));
  return { from, to, chartVersion: version, positions, bots, events: unique.slice(0, MAX_REPLAY_EVENTS), truncated: unique.length > MAX_REPLAY_EVENTS };
}

/**
 * `ws.obligations.log`: each bot's obligations over 24h or 7d (`obligationLog.js`, SUPA-255), at the same clearance and
 * against the same published chart as the office, a review's position read as the bot holding it now.
 */
export function serveObligations(store, fields, judge) {
  if (store.rows?.home?.() !== HOMES.OBJECT) return { served: false };
  return serveObligationLog(store, fields, judge, { seats: () => publishedChart(store.sql).seats });
}

export { OBLIGATION_LOG_OP };

/** The object's answer to `ws.org.live`: the live office, or a replay when `from` and `to` are given. */
export function serveOrgLive(store, fields, judge) {
  if (store.areaRoutines === undefined || store.rows?.home?.() !== HOMES.OBJECT) return { served: false };
  const now = Date.now();
  const deps = {
    sees: (path) => judge.sees({ path }),
    pathOf: (noteId) => store.rows.byNoteId(noteId)?.path ?? null,
    cards: () => store.areaRoutines.bots?.cards?.() ?? [],
  };
  if (fields.from !== undefined || fields.to !== undefined) {
    if (!replayWindowOk(fields.from, fields.to, now)) return { served: true, error: "bad_window" };
    return { served: true, replay: orgReplay(store.sql, { ...deps, from: fields.from, to: fields.to }) };
  }
  return { served: true, ...orgLive(store.sql, { ...deps, inbox: store.areaRoutines.inbox ?? null, now }) };
}
