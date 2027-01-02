/**
 * Obligations and receipts: one model for what a position owes, whether it was asked in mail or in a doc comment
 * (SUPA-228 Step 0, "Obligation: one object and receipt for mail and comments", `@supa
 * projects/organization-and-authority/brief.md`; approved by Dev2 2026-12-16).
 *
 * An **obligation** is opened when an ask reaches someone who must answer it: role mail to a position
 * (`positionMail.js`) or a tag in a doc or comment (`docAsks.js`). It names who owes it (`owed_by`, the position's
 * holder or the tagged bot), who handles it (`handled_by`, an executive assistant acting under a named power, or the
 * same name), and when it is due.
 *
 * A **receipt** is the only thing that clears one. It records who answered, how (`reply`, `close`, `resolve`), and,
 * when an assistant answered, for whom and under which power, so every act reads "assistant for person, under power".
 * There is no other path that marks an obligation done: no expiry, no holder change, no edit.
 *
 * A **claim** says someone is working on an open obligation now (Dev2, 2026-12-16, for the office view's working vs
 * waiting): `started_by` and `started_at` are set when the one who owes or handles it picks it up (an `ack` line in its
 * thread, such as "on it" or "PR opened: <link>", or an ack by its reference through `write mail`), and `worked_at` is
 * moved on by each later pickup. A claim untouched for `WORKING_IDLE_MS` lapses on its own, read at query time, so a
 * stalled run drops back to waiting with no alarm. A claim never clears an obligation; only a receipt does.
 *
 * Lives in the workspace's own object, beside the chart (`ws_decisions`), never in the control plane. What it keeps:
 * position ids, names, note ids, thread keys and times. Never a message's words.
 */

import { addBlockerColumns, reopenSet } from "./askBlockers.js";
import { hasTable } from "./hasTable.js";
import { obligationLog } from "./obligationLog.js";
import { TEX, TEX_MAIL_DUE_MS } from "./texInbox.js";

/** The log's kind for an obligation (`obligationLog.js`): role mail names a position, a comment-source one is a position asked in
 * a comment (`commentRoles.js`), or a doc ask. */
export function logKindOf(source, position) {
  if (source === "mail") return position ? "role_mail" : "mail";
  if (source === "comment") return position ? "comment" : "doc";
  return "review";
}

/** How a receipt reads in the log: the debtor's or handler's reply or decision fulfills it, anything else clears it. */
function logReceipt(log, id, { kind, by, at, answered }) {
  const outcome = { reply: "replied", close: "closed", resolve: "resolved", decide: "decided", withdraw: "withdrawn" }[kind];
  if (answered && (kind === "reply" || kind === "decide")) log.fulfilled({ id, at, by, outcome });
  else log.cleared({ id, at, by, outcome });
}

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_obligations (id TEXT PRIMARY KEY, source TEXT NOT NULL, note_id TEXT NOT NULL, thread TEXT NOT NULL, position TEXT, owed_by TEXT NOT NULL, handled_by TEXT NOT NULL, power TEXT, via TEXT, opened_at INTEGER NOT NULL, due_at INTEGER, receipt TEXT)",
  "CREATE INDEX IF NOT EXISTS ws_obligations_thread ON ws_obligations (source, note_id, thread)",
  "CREATE INDEX IF NOT EXISTS ws_obligations_open ON ws_obligations (receipt, handled_by)",
  "CREATE TABLE IF NOT EXISTS ws_obligation_receipts (id TEXT PRIMARY KEY, obligation TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, by TEXT NOT NULL, for_whom TEXT, power TEXT, at INTEGER NOT NULL)",
];

/**
 * `review` (SUPA-236): a review request owed by a position (`owed_by` is the position id, read against the live chart
 * on every call, so a handover moves it with no write). Only a verified decision (`decide`) or the requester's
 * withdrawal (`withdraw`) clears one, and those two kinds clear nothing else: typing "approved" is a reply, never a vote.
 */
export const SOURCES = Object.freeze(["mail", "comment", "review"]);
export const RECEIPT_KINDS = Object.freeze(["reply", "close", "resolve", "decide", "withdraw"]);
const REVIEW_KINDS = new Set(["decide", "withdraw"]);
/**
 * How a handler was reached: the position's own holder, its assistant's power, or its manager while it is vacant; or
 * `returned`, handed back to the person who owes it after the assistant left it past its due time (only `handBack`
 * writes that one).
 */
export const VIAS = Object.freeze(["holder", "assistant", "manager", "returned"]);
/** Role mail an assistant handles is due this long after the ask; past it, the alarm hands it back to the person. */
export const ROLE_MAIL_DUE_MS = 24 * 60 * 60 * 1000;
/** At most this many obligations are handed back in one alarm run; the rest wait for the next. */
export const MAX_HANDED_BACK_PER_RUN = 50;
/** A cleared obligation and its receipt are kept this long, so whoever asked can still see how it ended. */
export const OBLIGATIONS_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/** A claim untouched this long lapses: the obligation reads as waiting again until someone picks it up anew. */
export const WORKING_IDLE_MS = 2 * 60 * 60 * 1000;
/**
 * What a close or an answer from the Asks list adds to its receipt (`askCloses.js`): why, the rule that closed it and
 * its name at the time, the time of the mail line it wrote, and who did it by a name that may be shown. Null on a receipt a mail line or a note made.
 */
const RECEIPT_COLUMNS = [["reason", "TEXT"], ["rule", "TEXT"], ["rule_name", "TEXT"], ["line_at", "INTEGER"], ["signed", "TEXT"]];
/** `reopened_at`: when someone last opened a closed ask again (`asks/reopenAsks.js`), keeping the time it was first asked. */
const CLAIM_COLUMNS = [["started_at", "INTEGER"], ["started_by", "TEXT"], ["worked_at", "INTEGER"], ["reopened_at", "INTEGER"]];

/** The late asks of one asker (`asks/answerBy.js` `lateAnswers`): what is owed now, by who asked and when it was due. */
const LATE_INDEX = "CREATE INDEX IF NOT EXISTS ws_obligations_asked ON ws_obligations (asked_by, due_at) WHERE receipt IS NULL AND source = 'mail' AND power IS NULL";

/** Where an ask's sender is kept: with a position's mail, or with the bot's own queue. */
const ASKERS = [
  ["ws_position_mail", "position IS NOT NULL", "a.note_id = ws_obligations.note_id AND a.thread = ws_obligations.thread AND a.position = ws_obligations.position"],
  ["ws_bot_asks", "position IS NULL", "a.bot = ws_obligations.owed_by AND a.note_key = ws_obligations.note_id AND a.thread_key = ws_obligations.thread"],
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const name = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 256;

/** The obligation's id: one per source, note, thread and debtor, so the same ask saved twice is one obligation. */
export function obligationId(source, noteId, thread, owedBy) {
  return [source, noteId, thread, owedBy].map((part) => encodeURIComponent(part)).join(":");
}

/** Whether a row read from `ws_obligations` is being worked on at `now`. */
export function isWorking(row, now) {
  return row?.receipt === null && row.started_at != null && Number.isSafeInteger(row.worked_at) && row.worked_at >= now - WORKING_IDLE_MS;
}

const made = new WeakMap();

/** @param {any} sql the workspace object's SQL (or `node:sqlite` in tests); one store per `sql`, its tables made once. */
export function obligations(sql) {
  if (made.has(sql)) return made.get(sql);
  for (const statement of SCHEMA) sql.exec(statement);
  const columns = all(sql.exec("SELECT name FROM pragma_table_info('ws_obligations')")).map((c) => c.name);
  for (const [column, type] of CLAIM_COLUMNS) if (!columns.includes(column)) sql.exec(`ALTER TABLE ws_obligations ADD COLUMN ${column} ${type}`);
  // `asked_by`: who sent the ask, beside `ws_position_mail` and `ws_bot_asks`, which say it for certain. Null
  // where neither did when the column arrived: such a row is looked up there each time.
  if (!columns.includes("asked_by")) {
    sql.exec("ALTER TABLE ws_obligations ADD COLUMN asked_by TEXT");
    // Once, for what is owed as the column arrives. It runs as the object starts, so it never stops one: a row left empty is looked up.
    try {
      for (const [table, only, at] of ASKERS) if (hasTable(sql, table)) sql.exec(`UPDATE ws_obligations SET asked_by = (SELECT sender FROM ${table} a WHERE ${at}) WHERE receipt IS NULL AND source = 'mail' AND ${only}`);
    } catch (error) {
      console.log(JSON.stringify({ event: "obligations_askers_unfilled", reason: String(error?.name ?? "Error") }));
    }
  }
  sql.exec(LATE_INDEX);
  const kept = all(sql.exec("SELECT name FROM pragma_table_info('ws_obligation_receipts')")).map((c) => c.name);
  for (const [column, type] of RECEIPT_COLUMNS) if (!kept.includes(column)) sql.exec(`ALTER TABLE ws_obligation_receipts ADD COLUMN ${column} ${type}`);
  // A blocker its debtor recorded (`askBlockers.js`): a newer ask reopens it, as it does a cleared obligation.
  addBlockerColumns(sql, "ws_obligations");
  /** Set or refresh the claim on one open row: a lapsed claim starts again, a live one keeps its start. */
  const claim = (id, by, at) =>
    sql.exec(
      "UPDATE ws_obligations SET started_at = CASE WHEN started_at IS NULL OR started_by IS NOT ? OR worked_at IS NULL OR worked_at < ? THEN ? ELSE started_at END, started_by = ?, worked_at = MAX(COALESCE(worked_at, 0), ?) WHERE id = ? AND receipt IS NULL AND opened_at <= ?",
      by, at - WORKING_IDLE_MS, at, by, at, id, at,
    );
  const log = obligationLog(sql);
  // What Tex had is new to its person, never late the moment they first see it (`texInbox.js`).
  const giveBack = (row, now, by) => {
    sql.exec("UPDATE ws_obligations SET handled_by = owed_by, power = NULL, via = 'returned', due_at = CASE WHEN handled_by = ? THEN NULL ELSE due_at END, started_at = NULL, started_by = NULL, worked_at = NULL WHERE id = ? AND receipt IS NULL", TEX, row.id);
    log.reassigned({ id: row.id, toBot: row.owed_by, at: now, by, outcome: "handed_over" });
  };
  const store = {
    /**
     * Open (or reopen with a newer ask) the obligation for one ask. An obligation already cleared by a receipt is
     * opened again only by an ask newer than its receipt: a repeated save cannot undo an answer.
     *
     * @returns {string | null} its id, or null when the fields are not a valid obligation
     */
    open({ source, noteId, thread, position = null, owedBy, handledBy = owedBy, power = null, via = "holder", at, due = null, askedBy = null }) {
      if (!SOURCES.includes(source) || !name(noteId) || !name(thread) || !name(owedBy) || !name(handledBy)) return null;
      if (!VIAS.includes(via) || via === "returned" || !Number.isSafeInteger(at) || (due !== null && !Number.isSafeInteger(due))) return null;
      // An assistant always acts under a power; a holder never does; a manager may (its assistant's `mail`).
      if ((via === "assistant" && power === null) || (via === "holder" && power !== null)) return null;
      const id = obligationId(source, noteId, thread, owedBy);
      const held = all(sql.exec("SELECT o.opened_at, o.reopened_at, o.receipt, r.at AS cleared_at FROM ws_obligations o LEFT JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE o.id = ?", id))[0];
      // The line that opened it again is not a newer ask.
      if (held && (held.opened_at >= at || held.reopened_at >= at || (held.receipt !== null && held.cleared_at >= at))) return id;
      if (held?.receipt) sql.exec("DELETE FROM ws_obligation_receipts WHERE id = ?", held.receipt);
      sql.exec(
        `INSERT INTO ws_obligations (id, source, note_id, thread, position, owed_by, handled_by, power, via, opened_at, due_at, asked_by, receipt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO UPDATE SET position = excluded.position, handled_by = excluded.handled_by, power = excluded.power, via = excluded.via, opened_at = excluded.opened_at, due_at = excluded.due_at, asked_by = COALESCE(excluded.asked_by, ws_obligations.asked_by), reopened_at = NULL, started_at = CASE WHEN ws_obligations.receipt IS NULL THEN ws_obligations.started_at ELSE NULL END, started_by = CASE WHEN ws_obligations.receipt IS NULL THEN ws_obligations.started_by ELSE NULL END, worked_at = CASE WHEN ws_obligations.receipt IS NULL THEN ws_obligations.worked_at ELSE NULL END, receipt = NULL, ${reopenSet("ws_obligations", "opened_at")}`,
        id, source, noteId, thread, position, owedBy, handledBy, power, via, at, due, askedBy,
      );
      // A reopen is a new `opened` in the log; the earlier events stay (SUPA-255).
      log.opened({ id, kind: logKindOf(source, position), bot: handledBy, position, noteId, at });
      return id;
    },

    /** The newest line of a mail ask still owed is `by`'s: on the `position` it is to, or the bot that owes it. */
    asked({ noteId, thread, position = null, owedBy = null }, by) {
      if (!name(noteId) || !name(thread) || !name(by)) return;
      if (position !== null) sql.exec("UPDATE ws_obligations SET asked_by = ? WHERE source = 'mail' AND note_id = ? AND thread = ? AND position = ? AND receipt IS NULL AND asked_by IS NOT ?", by, noteId, thread, position, by);
      else sql.exec("UPDATE ws_obligations SET asked_by = ? WHERE id = ? AND position IS NULL AND receipt IS NULL AND asked_by IS NOT ?", by, obligationId("mail", noteId, thread, owedBy), by);
    },

    /**
     * Write a receipt: the one way an obligation clears. `by` must be the one who owes it or the one handling it; any
     * other writer clears nothing, except a `close` or a `resolve`, which anyone in the thread may write (as a mail
     * close or a resolved comment thread does today; a doc ask that left its note is a `resolve` by `note`).
     * An answer older than the ask is no answer to it.
     *
     * `account`: `by` is a person's account id, which only the gateway vouches for (`personLines.js`). An obligation a
     * person owes (an assistant's, or one handed back) names that person by account id, so it takes a person's reply
     * only by account, never by a mail name a line merely says; its assistant answers by its mail name as before.
     *
     * @returns {string[]} the ids cleared
     */
    receipt({ source, noteId, thread, by, kind, at, account = false }) {
      if (!SOURCES.includes(source) || !RECEIPT_KINDS.includes(kind) || !name(by) || !Number.isSafeInteger(at)) return [];
      if ((source === "review") !== REVIEW_KINDS.has(kind)) return [];
      const open = all(sql.exec("SELECT * FROM ws_obligations WHERE source = ? AND note_id = ? AND thread = ? AND receipt IS NULL", source, noteId, thread));
      const cleared = [];
      for (const row of open) {
        if (row.opened_at > at) continue;
        const personOwes = row.power !== null || row.via === "returned";
        const debtor = by === row.owed_by && account === personOwes;
        const handler = !account && row.via !== "returned" && by === row.handled_by;
        if (!debtor && !handler && (kind === "reply" || source === "review")) continue;
        // "assistant for person, under power": only when the handler, not the person, answered.
        const acting = handler && !debtor && row.via !== "holder";
        const receiptId = `${row.id}@${at}`;
        sql.exec(
          "INSERT INTO ws_obligation_receipts (id, obligation, kind, by, for_whom, power, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(obligation) DO NOTHING",
          receiptId, row.id, kind, by, acting ? row.owed_by : null, acting ? row.power : null, at,
        );
        sql.exec("UPDATE ws_obligations SET receipt = ? WHERE id = ? AND receipt IS NULL", receiptId, row.id);
        logReceipt(log, row.id, { kind, by, at, answered: debtor || handler });
        cleared.push(row.id);
      }
      return cleared;
    },

    /**
     * Write the receipt for exactly one obligation, whoever owes it on its row: the caller has already checked, against
     * the live chart, that `by` works its position now (a reply by reference, `positionConversations.js`, SUPA-234), so a
     * new holder can answer what the former one left open. `forWhom` and `power` say "assistant for person, under power".
     * An obligation already cleared keeps its first receipt.
     *
     * @returns {string | null} the receipt's id (the first one, when it was already cleared), or null for no such row
     */
    settle(id, { by, kind = "reply", forWhom = null, power = null, at }) {
      if (!RECEIPT_KINDS.includes(kind) || !name(by) || !Number.isSafeInteger(at)) return null;
      const row = all(sql.exec("SELECT receipt, source FROM ws_obligations WHERE id = ?", id))[0];
      if (!row) return null;
      // A review clears only by a decision or a withdrawal, and those kinds clear nothing else (SUPA-236).
      if ((row.source === "review") !== REVIEW_KINDS.has(kind)) return null;
      if (row.receipt !== null) return row.receipt;
      const receiptId = `${id}@${at}`;
      sql.exec(
        "INSERT INTO ws_obligation_receipts (id, obligation, kind, by, for_whom, power, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(obligation) DO NOTHING",
        receiptId, id, kind, by, forWhom, power, at,
      );
      sql.exec("UPDATE ws_obligations SET receipt = ? WHERE id = ? AND receipt IS NULL", receiptId, id);
      // The caller checked `by` works its position now: its reply or decision fulfills it.
      logReceipt(log, id, { kind, by, at, answered: true });
      return all(sql.exec("SELECT receipt FROM ws_obligations WHERE id = ?", id))[0]?.receipt ?? null;
    },

    /**
     * Pick up the open obligations of one thread: `by` claims each one it owes or handles, by the same rules as a
     * reply's receipt (a person by account where a person owes it). Nobody else can claim one, and nothing is cleared.
     *
     * @returns {string[]} the ids claimed
     */
    start({ source, noteId, thread, by, at, account = false }) {
      if (!SOURCES.includes(source) || !name(noteId) || !name(thread) || !name(by) || !Number.isSafeInteger(at)) return [];
      const open = all(sql.exec("SELECT * FROM ws_obligations WHERE source = ? AND note_id = ? AND thread = ? AND receipt IS NULL", source, noteId, thread));
      const claimed = [];
      for (const row of open) {
        if (row.opened_at > at) continue;
        const personOwes = row.power !== null || row.via === "returned";
        const debtor = by === row.owed_by && account === personOwes;
        const handler = !account && row.via !== "returned" && by === row.handled_by;
        if (!debtor && !handler) continue;
        claim(row.id, by, at);
        claimed.push(row.id);
      }
      return claimed;
    },

    /**
     * Claim exactly one open obligation for `by`: the caller has already checked, against the live chart, that `by`
     * works its position now (an ack by reference, `positionConversations.js`).
     *
     * @returns {boolean} whether an open obligation was claimed
     */
    startOne(id, { by, at }) {
      if (!name(by) || !Number.isSafeInteger(at)) return false;
      const row = all(sql.exec("SELECT receipt, opened_at FROM ws_obligations WHERE id = ?", id))[0];
      if (!row || row.receipt !== null || row.opened_at > at) return false;
      claim(id, by, at);
      return true;
    },

    /**
     * Open obligations per position, split into working (a live claim) and waiting (none, or a lapsed one). Those with
     * no position (a doc ask to a bot) are counted per name that owes them. Counts and ids only, never a line's words.
     */
    workload(now) {
      if (!Number.isSafeInteger(now)) return { positions: [], names: [] };
      const live = now - WORKING_IDLE_MS;
      const tally = (rows) => rows.map((r) => ({ ...r, open: Number(r.open), working: Number(r.working), waiting: Number(r.open) - Number(r.working) }));
      const working = "SUM(CASE WHEN started_at IS NOT NULL AND worked_at IS NOT NULL AND worked_at >= ? THEN 1 ELSE 0 END)";
      return {
        positions: tally(all(sql.exec(`SELECT position, COUNT(*) AS open, ${working} AS working FROM ws_obligations WHERE receipt IS NULL AND position IS NOT NULL GROUP BY position ORDER BY position`, live))),
        names: tally(all(sql.exec(`SELECT owed_by AS owedBy, COUNT(*) AS open, ${working} AS working FROM ws_obligations WHERE receipt IS NULL AND position IS NULL GROUP BY owed_by ORDER BY owed_by`, live))),
      };
    },

    /** The obligations (open or cleared) one ask opened for a position in a thread, newest first. */
    forPosition({ source, noteId, thread, position }) {
      return all(sql.exec("SELECT * FROM ws_obligations WHERE source = ? AND note_id = ? AND thread = ? AND position = ? ORDER BY opened_at DESC, id", source, noteId, thread, position));
    },

    /** The open obligations a name handles or owes, oldest first. */
    openFor(who) {
      if (!name(who)) return [];
      return all(sql.exec("SELECT * FROM ws_obligations WHERE receipt IS NULL AND (handled_by = ? OR owed_by = ?) ORDER BY opened_at, id", who, who));
    },

    /** One obligation with its receipt, or null. */
    get(id) {
      const row = all(sql.exec("SELECT * FROM ws_obligations WHERE id = ?", id))[0];
      if (!row) return null;
      const receipt = row.receipt === null ? null : all(sql.exec("SELECT * FROM ws_obligation_receipts WHERE id = ?", row.receipt))[0] ?? null;
      return { ...row, receipt };
    },

    /**
     * Open obligations an assistant left past their due time. They go back to the person who owes them, never to
     * another bot (brief: the `dead_letter:` fallback becomes the manager route).
     */
    overdue(now) {
      if (!Number.isSafeInteger(now)) return [];
      return all(sql.exec("SELECT * FROM ws_obligations WHERE receipt IS NULL AND power IS NOT NULL AND due_at IS NOT NULL AND due_at < ? ORDER BY due_at, id", now))
        .map((row) => ({ ...row, returnTo: row.owed_by }));
    },

    /** When the next open obligation an assistant handles falls due, or null: when the alarm should run `handBack`. */
    nextDue() {
      const row = all(sql.exec("SELECT MIN(due_at) AS due FROM ws_obligations WHERE receipt IS NULL AND power IS NOT NULL AND due_at IS NOT NULL"))[0];
      return Number.isSafeInteger(row?.due) ? row.due : null;
    },

    /**
     * Hand every obligation an assistant left past its due time back to the person who owes it (brief: "an obligation
     * the assistant leaves past its due time goes to the person, never to another bot"). It stays open and owed; only
     * who handles it changes, so the assistant's queue stops listing it and the person's reply is still its receipt.
     *
     * @returns {any[]} the obligations handed back, as they were before
     */
    handBack(now) {
      const due = store.overdue(now).slice(0, MAX_HANDED_BACK_PER_RUN);
      for (const row of due) giveBack(row, now, "due");
      return due;
    },

    /**
     * While Organization is off nobody is shown these, so none is late: each one due by `until` is given its whole time
     * again. While Bots is off only Tex is (`tex: false` leaves out what Tex handles).
     */
    wait(now, until = now, { tex = true } = {}) {
      const whole = [TEX, now + TEX_MAIL_DUE_MS, now + ROLE_MAIL_DUE_MS];
      sql.exec("UPDATE ws_obligations SET due_at = CASE WHEN handled_by = ? THEN ? ELSE ? END WHERE receipt IS NULL AND power IS NOT NULL AND due_at <= ? AND (? = 1 OR handled_by IS NOT ?)", ...whole, until, tex ? 1 : 0, TEX);
    },

    /** Hand one open ask an assistant has to the person who owes it now, before it is due; true when it did. */
    passOn(id, now) {
      const row = all(sql.exec("SELECT * FROM ws_obligations WHERE id = ? AND receipt IS NULL AND power IS NOT NULL", id))[0];
      if (!row || !Number.isSafeInteger(now)) return false;
      giveBack(row, now, row.handled_by);
      return true;
    },

    /** Whether the open obligation for this ask was handed back to its person. */
    returned(source, noteId, thread, owedBy) {
      const row = all(sql.exec("SELECT via FROM ws_obligations WHERE id = ? AND receipt IS NULL", obligationId(source, noteId, thread, owedBy)))[0];
      return row?.via === "returned";
    },

    /** Forget cleared obligations (and their receipts) older than the keep window. Open ones stay. */
    prune(now) {
      if (!Number.isSafeInteger(now)) return;
      const before = now - OBLIGATIONS_KEPT_MS;
      sql.exec("DELETE FROM ws_obligation_receipts WHERE at < ?", before);
      sql.exec("DELETE FROM ws_obligations WHERE receipt IS NOT NULL AND receipt NOT IN (SELECT id FROM ws_obligation_receipts)");
    },
  };
  made.set(sql, store);
  return store;
}

/**
 * The alarm's half of the hand-back: `wake()` says when the next assistant obligation falls due, `run()` hands back
 * every one past due and logs each by its ids only (never a line's words). `paused` says whether the chart is off here.
 */
export function obligationsDue(sql, { now = Date.now, handedBack = () => {}, paused = () => false, botsOff = () => false } = {}) {
  const owed = obligations(sql);
  return {
    wake: () => owed.nextDue(),
    /** Bots is on again (`botsSwitch.js`): a bot could not see its own meanwhile, so their time starts now. */
    botsOn: (at = now()) => owed.wait(at, Number.MAX_SAFE_INTEGER, { tex: false }),
    /** The chart was switched. On again: whoever handles these could not see them while it was off, so their time starts now. */
    switched(at = now()) {
      if (!paused()) owed.wait(at, Number.MAX_SAFE_INTEGER);
    },
    run(at = now()) {
      if (paused()) {
        owed.wait(at);
        return [];
      }
      if (botsOff()) owed.wait(at, at, { tex: false });
      const handed = owed.handBack(at);
      for (const row of handed)
        console.log(JSON.stringify({ event: "obligation_handed_back", position: row.position, via: row.via, due: row.due_at }));
      handedBack(handed);
      return handed;
    },
  };
}
