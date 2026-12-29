/**
 * An ask to an executive assistant position Tex holds wakes that person's Tex (SUPA-254; Seyi, 2026-12-23: "ok, lets
 * have a new ask wake my EA whoever it is, thats important"). Tex holds Sayo's executive assistant seat (pos-12) in
 * @supa, and an ask there from another person's bot (Steve Jobs, under @seyi) woke nobody: mail to a position Tex holds
 * is its person's to answer (`orgChart.js` `withTexSeats`), and `personWake.js` wakes only assistant bots.
 *
 * After each saved mail note, on the object's alarm like `personWake.js`, every line this save brought is read:
 *
 * - **Which lines.** An `[ask]` (or interrupt) whose `to`, or one of its `[also:]` positions, names a position Tex holds
 *   straight under one a person holds, or that person's own position while Tex is their assistant. A position further
 *   down is not their assistant's. Plain notes, replies, acks, closes and topics wake nobody, nor a line signed "tex".
 * - **Who may.** The line's writer must be a member of this workspace (their `@handle` is one it knows) or a bot whose
 *   card belongs to one (`principals.js` `principalOf`). The same person, their own bots, and another member's bots
 *   all count; a name that is neither wakes nobody. The control plane checks that member's membership live, since the
 *   people kept here only gain rows (`noteMail.ts` `seatAsk`). The line stays in the note, where its writer could
 *   already read it.
 * - **Once.** Each note's lines are marked as read (`ws_tex_seat_seen`), so re-saving wakes nobody; only a line from
 *   the last hour counts; several asks to one Tex in one save make one wake.
 * - **A failed handover is tried again.** Each one is queued in `ws_tex_seat_queue` before it is sent, so a control plane
 *   or Tex store that fails, or an object that stops part way, does not lose the wake: `RETRY_MS` apart, `MAX_ATTEMPTS`
 *   in all. A refusal is an answer, not a failure. Every outcome is a `tex_seat_wake` log line of codes and counts.
 * - **How.** The control plane, behind the gateway's secret, gives that person's Tex a seat mailbox on the note and
 *   keeps a seat run naming exactly these asks (`noteMail.ts` `seatAsk`); their Tex store's alarm hands it to the
 *   texting Worker. The run is bounded (Torvalds's review of #1796): its token reads only what the team can open in this
 *   shared workspace and writes only its answers, one reply in each asker's thread (`http/mailRunDoor.js` `seatTurns`,
 *   `tools/seatRun.js`). It never shares a run with a line to Tex by name. A failed wake never fails a save.
 *
 * The privacy rule for a line to "tex" by name is unchanged: only the same person's own account or bots wake their Tex
 * there (`askTexMail`). On by default; `CONTEXT_TEX_SEAT_WAKE=off` (or `0`, `false`, `no`) is the switch.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { deliveredKind } from "../../mail/kinds.js";
import { areaOfMailNote } from "../botMail.js";
import { isArchivedPath } from "../../mail/archive.js";
import { isBotPair } from "../../mail/botPairs.js";
import { isGroupNote } from "../../mail/botGroups.js";
import { handlesKept } from "../mailRows/sameChat.js";
import { orgChart } from "../orgChart.js";
import { chart, deliveryOf } from "../positionMail.js";
import { obligations } from "../obligations.js";
import { TEX, texInboxIn } from "../texInbox.js";
import { isConversation } from "../positionConversations.js";
import { principalOf, texAssists } from "../principals.js";
import { cardsIn } from "./looks.js";
import { seatLineKey, seatLineSaver } from "./seatSavers.js";

const { parseMail, approvalOf } = mail;

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
/** Only a line from the last hour wakes. */
export const FRESH_MS = 60 * 60 * 1000;
/** Lines one save is read for at most, the newest kept. */
const MAX_LINES = 20;
/** Tries one handover gets, and the wait after each that failed. */
export const MAX_ATTEMPTS = 3;
export const RETRY_MS = [60_000, 5 * 60_000];
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_tex_seat_seen (note_id TEXT PRIMARY KEY, last TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ws_tex_seat_queue (note_id TEXT NOT NULL, owner TEXT NOT NULL, since INTEGER NOT NULL, asks TEXT NOT NULL, handover TEXT, attempts INTEGER NOT NULL, due INTEGER NOT NULL, PRIMARY KEY (note_id, owner, asks))",
  "CREATE INDEX IF NOT EXISTS ws_tex_seat_queue_due ON ws_tex_seat_queue (due)",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const markOf = (line) => line.at + "|" + line.from;
const bare = (handle) => String(handle ?? "").replace(/^@+/, "").toLowerCase();

/** Whether the switch is on: everything but an explicit off. */
export function texSeatWakeOn(env) {
  const value = typeof env?.CONTEXT_TEX_SEAT_WAKE === "string" ? env.CONTEXT_TEX_SEAT_WAKE.trim().toLowerCase() : "";
  return !["off", "0", "false", "no"].includes(value);
}

/** Whether the path is a mail note anyone's line can land in: a mail folder, a position conversation, a pair or a group. */
export function isMailNote(path) {
  if (typeof path !== "string" || isArchivedPath(path)) return false;
  return areaOfMailNote(path) !== null || isConversation(path) || isBotPair(path) || isGroupNote(path);
}

/**
 * The people whose executive assistant is Tex, as account → the position ids whose asks are theirs: each position Tex
 * holds straight under one of theirs, and their own positions. Empty when Tex assists nobody here.
 */
export function texSeats(store) {
  const out = new Map();
  let seats;
  try {
    ({ seats } = orgChart(store.sql));
  } catch {
    return out;
  }
  const people = handlesKept(store.sql);
  const accountOf = (seat) => {
    if (people.some((each) => each.account === seat.actor)) return seat.actor;
    const byHandle = people.find((each) => bare(each.handle) === bare(seat.handle));
    return byHandle?.account ?? null;
  };
  const add = (account, ids) => {
    const set = out.get(account) ?? new Set();
    for (const id of ids) set.add(id);
    out.set(account, set);
  };
  const idsOf = (seat) => [seat.id, ...(seat.aliases ?? [])];
  for (const seat of seats) {
    if (seat.tex !== true) continue;
    const above = seats.find((each) => each.id === seat.parent);
    if (above?.kind !== "human" || above.tex === true) continue;
    const account = accountOf(above);
    if (account !== null) add(account, [...idsOf(seat), ...idsOf(above)]);
  }
  // Tex named on the person's card (`delegate: Tex`), with no position of its own: asks to their own positions.
  const where = cardsIn(store);
  if (where !== null) {
    for (const person of people) {
      if (out.has(person.account) || !texAssists(where, person.handle)) continue;
      const own = seats.filter((seat) => seat.kind === "human" && seat.tex !== true && accountOf(seat) === person.account);
      if (own.length > 0) add(person.account, own.flatMap(idsOf));
    }
  }
  return out;
}

/** The account of the member who wrote the line, or of the member whose bot wrote it; null for anyone else. */
export function writerMember(store, from) {
  if (typeof from !== "string" || from.trim() === "" || from.toLowerCase() === "tex") return null;
  const people = handlesKept(store.sql);
  if (from.startsWith("@")) return people.find((each) => bare(each.handle) === bare(from))?.account ?? null;
  const where = cardsIn(store);
  if (where === null) return null;
  const owner = principalOf(where.bots, from, { facts: where.facts, areasRoot: where.areasRoot });
  if (owner === null) return null;
  return people.find((each) => bare(each.handle) === bare(owner))?.account ?? null;
}


/**
 * Whether Tex's own inbox (#1845, `texInbox.js`) takes this ask. Where it does, this seat wake must not also wake Tex,
 * or Tex answers twice. The inbox takes an ask to a position Tex holds while `CONTEXT_TEX_INBOX` is on, unless it is an
 * ask for approval, the person wrote it to their own Tex position, or the thread was already handed back to the person.
 */
function inboxTakes(store, line, owner, noteId) {
  if (!texInboxIn(store.sql)) return false;
  const routing = typeof store.orgRouting === "function" ? store.orgRouting() : null;
  if (!routing) return false;
  if (approvalOf(line.text)) return false;
  const current = chart(store.sql);
  const writer = writerMember(store, line.from);
  const personWrote = typeof line.from === "string" && line.from.startsWith("@");
  for (const id of addressed(line)) {
    const delivery = deliveryOf(current, id, Date.now(), routing);
    if (delivery?.handler !== TEX || delivery.owedBy !== owner) continue;
    if (personWrote && writer === delivery.owedBy) continue;
    if (typeof line.thread === "string" && obligations(store.sql).returned("mail", noteId, line.thread, delivery.owedBy)) continue;
    return true;
  }
  return false;
}

/** The positions a line is addressed to, as ids without "role:". */
function addressed(line) {
  const to = typeof line.to === "string" && line.to.startsWith("role:") ? [line.to.slice(5)] : [];
  const also = Array.isArray(line.also) ? line.also.filter((each) => typeof each === "string" && each.startsWith("role:")).map((each) => each.slice(5)) : [];
  return [...to, ...also];
}

/** The default log line: codes and counts only, never a note, a path, a name or an ask's words. */
function logWake(fields) {
  console.log(JSON.stringify({ event: "tex_seat_wake", ...fields }));
}

const errorName = (error) => String(error?.name ?? "Error").slice(0, 40);

/**
 * {noted, run, pending} over the object's store. ask(workspace-relative) → control plane
 * askTexSeatMail(workspaceId, path, owner, since, asks); wake(owner, mailboxId) schedules the owner's Tex store.
 */
export function texSeatWake(store, { ask, wake, workspaceId, enabled = () => true, arm = () => {}, defer = (work) => queueMicrotask(work), now = Date.now, log = logWake }) {
  const { sql } = store;
  for (const statement of SCHEMA) sql.exec(statement);
  if (!all(sql.exec("SELECT name FROM pragma_table_info('ws_tex_seat_queue')")).some((each) => each.name === "handover")) {
    sql.exec("ALTER TABLE ws_tex_seat_queue ADD COLUMN handover TEXT");
  }
  const pending = new Set();
  let scheduled = false;

  function drain() {
    scheduled = false;
    const ids = [...pending];
    pending.clear();
    const found = [];
    for (const noteId of ids) {
      try {
        found.push(...check(noteId, now()).map((each) => ({ ...each, noteId })));
      } catch (error) {
        // A wake never fails a save.
        log({ outcome: "unread", error: errorName(error) });
      }
    }
    return found;
  }

  /** The asks this save brought to a Tex-held seat, as {owner, path, since, asks}, one per owner. */
  function check(noteId, at) {
    const row = store.rows?.byNoteId?.(noteId);
    if (!isMailNote(row?.path)) return [];
    const object = store.objects.get("notes/" + noteId + ".md");
    if (!object?.body) return [];
    const noteText = new TextDecoder().decode(object.body);
    const lines = parseMail(noteText).events.filter((event) => event.kind === "mail");
    const newest = lines[lines.length - 1];
    if (newest === undefined) return [];
    const seen = all(sql.exec("SELECT last FROM ws_tex_seat_seen WHERE note_id = ?", noteId))[0]?.last ?? null;
    const mark = markOf(newest);
    if (seen === mark) return [];
    sql.exec("INSERT INTO ws_tex_seat_seen (note_id, last) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET last = excluded.last", noteId, mark);
    let fresh;
    if (seen === null) fresh = lines.filter((line) => Date.parse(line.at) >= Date.parse(newest.at) - FRESH_MS);
    else {
      const index = lines.findLastIndex((line) => markOf(line) === seen);
      const seenAt = Date.parse(String(seen).slice(0, String(seen).indexOf("|")));
      fresh = index >= 0 ? lines.slice(index + 1) : Number.isFinite(seenAt) ? lines.filter((line) => Date.parse(line.at) > seenAt) : [];
    }
    fresh = fresh.slice(-MAX_LINES);
    if (fresh.length === 0 || !enabled()) return [];
    let seats = null;
    const byOwner = new Map();
    for (const line of fresh) {
      if (deliveredKind(line.mailKind) !== "ask") continue;
      const lineAt = Date.parse(line.at);
      if (!Number.isFinite(lineAt) || lineAt < at - FRESH_MS) continue;
      const targets = addressed(line);
      if (targets.length === 0) continue;
      if (typeof line.from !== "string" || line.from.toLowerCase() === "tex") continue;
      seats ??= texSeats(store);
      if (seats.size === 0) continue;
      const savedBy = seatLineSaver(store.sql, noteId, seatLineKey(noteText, line));
      if (savedBy === null) {
        log({ outcome: "no_saver" });
        continue;
      }
      const writer = savedBy;
      if (savedBy !== null && !handlesKept(store.sql).some((each) => each.account === savedBy)) continue;
      for (const [owner, ids] of seats) {
        if (!targets.some((id) => ids.has(id))) continue;
        // Tex's inbox already has this ask (#1845): do not wake Tex a second time for it.
        if (inboxTakes(store, line, owner, noteId)) continue;
        const held = byOwner.get(owner) ?? { since: lineAt, asks: [] };
        held.since = Math.min(held.since, lineAt);
        held.asks.push({ at: line.at, from: line.from, writer });
        byOwner.set(owner, held);
      }
    }
    return [...byOwner].map(([owner, { since, asks }]) => ({ owner, path: row.path, since, asks }));
  }

  /**
   * Each handover written down before it is sent, in a row of its own, so a later ask never resets the tries of one
   * that is failing. The control plane joins them into one waiting run (`seatAsk`).
   */
  function enqueue(found) {
    for (const { noteId, owner, since, asks } of found) {
      sql.exec("INSERT OR IGNORE INTO ws_tex_seat_queue (note_id, owner, since, asks, handover, attempts, due) VALUES (?, ?, ?, ?, ?, 0, ?)", noteId, owner, since, JSON.stringify(asks), crypto.randomUUID(), now());
    }
  }

  const drop = (row) => sql.exec("DELETE FROM ws_tex_seat_queue WHERE note_id = ? AND owner = ? AND asks = ?", row.note_id, row.owner, row.asks);

  async function send() {
    const rows = all(sql.exec("SELECT note_id, owner, since, asks, handover, attempts FROM ws_tex_seat_queue WHERE due <= ? ORDER BY due", now()));
    const woke = [];
    for (const row of rows) {
      const { note_id: noteId, owner } = row;
      const asks = JSON.parse(row.asks);
      // The hand-over's own id, kept in the row so every retry carries the same one and the control plane can tell a
      // transport retry of an accepted hand-over from a follow-up for asks a finished run held. A row queued before the
      // column existed gets its id now, before its first send.
      let handover = typeof row.handover === "string" && row.handover !== "" ? row.handover : null;
      if (handover === null) {
        handover = crypto.randomUUID();
        sql.exec("UPDATE ws_tex_seat_queue SET handover = ? WHERE note_id = ? AND owner = ? AND asks = ?", handover, noteId, owner, row.asks);
      }
      const attempt = Number(row.attempts) + 1;
      try {
        // The note's path now: it may have moved since the line was read.
        const path = store.rows?.byNoteId?.(noteId)?.path;
        if (!isMailNote(path)) {
          drop(row);
          log({ outcome: "note_gone", asks: asks.length });
          continue;
        }
        const id = workspaceId();
        if (id === null || id === undefined) throw new Error("no workspace id");
        const answer = await ask(id, path, owner, Number(row.since), asks, handover);
        if (answer === null) {
          drop(row);
          log({ outcome: "refused", asks: asks.length, attempt });
          continue;
        }
        await wake(answer.owner, answer.mailboxId);
        drop(row);
        woke.push(owner);
        log({ outcome: "woken", asks: asks.length, attempt });
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS) drop(row);
        else sql.exec("UPDATE ws_tex_seat_queue SET attempts = ?, due = ? WHERE note_id = ? AND owner = ? AND asks = ?", attempt, now() + RETRY_MS[attempt - 1], noteId, owner, row.asks);
        log({ outcome: attempt >= MAX_ATTEMPTS ? "gave_up" : "failed", asks: asks.length, attempt, error: errorName(error) });
      }
    }
    return woke;
  }

  /** When the earliest queued handover is due, or null. */
  function queuedDue() {
    const due = all(sql.exec("SELECT MIN(due) AS due FROM ws_tex_seat_queue"))[0]?.due;
    return due === null || due === undefined ? null : Number(due);
  }

  return {
    noted(key, change) {
      const match = typeof key === "string" ? NOTE_KEY.exec(key) : null;
      if (match === null || change?.changed !== true || !enabled()) return;
      // Only a mail note is looked at, so any other save leaves the alarm exactly as it was.
      if (!isMailNote(store.rows?.byNoteId?.(match[1])?.path)) return;
      pending.add(match[1]);
      if (!scheduled) {
        scheduled = true;
        defer(() => {
          try {
            arm();
          } catch {
            // The next alarm arms it.
          }
        });
      }
    },
    /** A new mail note's row lands after its bytes: its first line is read then, as botMail.js does. */
    treeChanged(change) {
      if (!Array.isArray(change?.paths) || !enabled()) return;
      let added = false;
      for (const path of change.paths) {
        if (!isMailNote(path)) continue;
        const noteId = store.rows?.byPath?.(path)?.noteId;
        if (typeof noteId !== "string" || noteId === "") continue;
        pending.add(noteId);
        added = true;
      }
      if (added) {
        try {
          arm();
        } catch {
          // The next alarm arms it.
        }
      }
    },
    /** When the alarm should next run for this, or null. */
    wake: () => (pending.size > 0 ? now() : queuedDue()),
    /** The owners' Tex woken, once the asks are handed over. */
    async run() {
      const found = pending.size > 0 ? drain() : [];
      if (!enabled()) {
        // Switched off: nothing waits, so the alarm is not held for it.
        sql.exec("DELETE FROM ws_tex_seat_queue");
        return [];
      }
      enqueue(found);
      return await send();
    },
    /** For tests: what the next run would hand over. */
    drain,
  };
}
