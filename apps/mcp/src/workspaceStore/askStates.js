/**
 * Where each ask stands, and the alarm that acts when nobody sees it (`projects/agent-mail-v2`, changes 4 and 5,
 * approved by Seyi 2026-12-05 7:10 PM ET).
 *
 * Every ask kept in a bot's queue (`botInbox.js`, `ws_bot_asks`, one row per bot, note and thread) has a state here,
 * kept past the queue so its sender can learn how it ended:
 *
 *   - **sent**: in the queue, not yet delivered.
 *   - **seen**: delivered and read. A check-in that returned it, a webhook that answered 2xx, or the bot's own read of
 *     the note (the runner's ack lands there too). A webhook that answered anything else, or nothing, did not deliver:
 *     the wake is tried again with backoff (`RETRY_BACKOFF_MS`), and the ask stays queued.
 *   - **accepted**: the bot acked it in its thread (`[ack]`).
 *   - **done**: answered or closed in its thread, closed by finished work, or its thread ended and was archived. Accepted or done by a bot, a backup or a
 *     role holder is never a person's approval: only their own words are.
 *   - A due time, when the ask says one ("by 3 PM", `askDue.js`), Eastern.
 *
 * Unseen past its limit (`LOOP_LIMIT_MS` for a bot, `PERSON_LIMIT_MS` for a person) an ask escalates to its bot's
 * principal's delegate (`principals.js`), never to another person's bot. Still unseen `DEAD_AFTER_MS` later, or dropped
 * from the queue by its size or age limits without an answer, it lands on the dead-letter list of the principal who
 * owns the bot that missed it (`dead_letter:` on their person card, else their delegate). Each list is read through the
 * owner's own check-in, at its own clearance, so it only ever shows notes that owner can already read. Asks tagged
 * legacy at the v2 launch never escalate or dead-letter. Timers ride the workspace object's one alarm.
 *
 * What it keeps: names, note ids, paths, thread ids and times. Never a message's words.
 */

import { docSignals } from "./docSignals.js";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { askDueAt } from "./askDue.js";
import { threadPlace } from "./askThread.js";
import { TO_GROUP } from "./botInbox.js";
import { deadLetterOwnerOf, delegateOfPrincipal, principalOf } from "./principals.js";
import { hasTable } from "./hasTable.js";
import { namesOnce } from "./namesOnce.js";

const { mailJoinName } = areaBots;

/** A loop bot checks four times an hour: 20 minutes leaves one missed check of slack (the doc's open choice). */
export const LOOP_LIMIT_MS = 20 * 60 * 1000;
/** A person, or a name with no bot card. */
export const PERSON_LIMIT_MS = 60 * 60 * 1000;
/** The dead-letter reason for an ask whose bot is not a member of its note's mail (Hermes, t_yrxi, 2026-12-09). */
export const NOT_MEMBER = "not_member";
/** Still unseen this long after it escalated (or would have), it is a dead letter. */
export const DEAD_AFTER_MS = 60 * 60 * 1000;
/** Webhook retries after a non-2xx or no answer: 1, 2, 4, 8, 16, then 32 minutes. Then the bot's checks are the way. */
export const RETRY_BACKOFF_MS = Object.freeze([1, 2, 4, 8, 16, 32].map((minutes) => minutes * 60 * 1000));
/** A finished ask's state is kept this long, so its sender can still see how it ended. */
export const ASK_STATES_KEPT_MS = 14 * 24 * 60 * 60 * 1000;

/** What `sentBy` lists from. */
const SENT_OPEN = "done_at IS NULL AND dead_closed_at IS NULL AND legacy = 0";
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_ask_states (bot TEXT NOT NULL, note_key TEXT NOT NULL, thread_key TEXT NOT NULL DEFAULT '', note_id TEXT, note TEXT NOT NULL, area TEXT, sender TEXT, kind TEXT NOT NULL, sent_at INTEGER NOT NULL, limit_at INTEGER NOT NULL, seen_at INTEGER, seen_by TEXT, accepted_at INTEGER, done_at INTEGER, done_by TEXT, due_at INTEGER, escalated_at INTEGER, escalated_to TEXT, escalation_closed_at INTEGER, dead_at INTEGER, dead_owner TEXT, dead_principal TEXT, dead_reason TEXT, dead_closed_at INTEGER, legacy INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (bot, note_key, thread_key))",
  "CREATE INDEX IF NOT EXISTS ws_ask_states_open ON ws_ask_states (done_at, sent_at)",
  // One bot's own: what it sent (`sentBy`), and what is escalated to it or on its dead-letter list (`heldBy`, `closeFor`).
  `CREATE INDEX IF NOT EXISTS ws_ask_states_sent ON ws_ask_states (sender) WHERE ${SENT_OPEN}`,
  "CREATE INDEX IF NOT EXISTS ws_ask_states_escalated ON ws_ask_states (escalated_to, note_key) WHERE escalated_to IS NOT NULL AND escalation_closed_at IS NULL",
  "CREATE INDEX IF NOT EXISTS ws_ask_states_dead ON ws_ask_states (dead_owner, note_key) WHERE dead_owner IS NOT NULL AND dead_closed_at IS NULL",
  "CREATE TABLE IF NOT EXISTS ws_ask_retry (bot TEXT NOT NULL, note_key TEXT NOT NULL, thread_key TEXT NOT NULL DEFAULT '', message TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, PRIMARY KEY (bot, note_key, thread_key))",
];

/**
 * A seen ask still open whose due time can escalate it: never escalated, or escalated before that time for being unseen
 * and closed once it was seen (an escalation for being overdue stays until its delegate or an answer closes it).
 */
const OVERDUE_OPEN =
  "done_at IS NULL AND dead_at IS NULL AND legacy = 0 AND seen_at IS NOT NULL AND due_at IS NOT NULL AND (escalated_at IS NULL OR (escalation_closed_at IS NOT NULL AND escalated_at < due_at))";
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const keyOf = (noteId, note) => (typeof noteId === "string" && noteId !== "" ? noteId : `path:${note}`);
const threadKeyOf = (thread) => (typeof thread === "string" ? thread : "");

/** An ask's state word, from its times. */
export function stateOf(row) {
  if (row.done_at != null) return "done";
  if (row.accepted_at != null) return "accepted";
  if (row.seen_at != null) return "seen";
  return "sent";
}

/**
 * @param {any} sql
 * @param {{bots?: () => any, facts?: any, areasRoot?: () => string|null, tell?: (message: object) => any, managed?: (bot: string) => boolean, signal?: (message: object) => any, rows?: any, arm?: () => void, now?: () => number}} deps
 */
export function askStates(sql, { bots = () => null, facts = null, areasRoot = () => null, tell = () => null, managed = () => false, signal = () => null, waiting = () => [], rows = null, objects = null, arm = () => {}, now = Date.now, isMember = () => true } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);
  // An ask seen or acked after it escalated for being unseen, from before a seen closed that escalation: closed at its
  // seen time, so it leaves the delegate's and the sender's lists (Hermes' t_98e0). Idempotent, and cheap.
  sql.exec("UPDATE ws_ask_states SET escalation_closed_at = seen_at WHERE escalation_closed_at IS NULL AND escalated_at IS NOT NULL AND seen_at IS NOT NULL AND seen_at >= escalated_at");
  // A dead letter for being unseen whose bot has since seen or acked the ask, from before a seen closed it: closed at its
  // seen time, so the principal's check-in stops reporting "never saw an ask" for a step the bot acted on (Antigravity,
  // t_52bp / t_wwg0, 2026-12-16). Idempotent, and cheap.
  sql.exec("UPDATE ws_ask_states SET dead_closed_at = seen_at WHERE dead_closed_at IS NULL AND dead_at IS NOT NULL AND dead_reason = 'unseen' AND seen_at IS NOT NULL");
  const where = () => ({ bots: bots(), facts, areasRoot });
  const memberOf = (row) => {
    try {
      return isMember(row) !== false;
    } catch {
      return true;
    }
  };

  /** Whether `name` is a bot (a card signs it): its limit is a loop's, else a person's. */
  const limitOf = (name) => (bots()?.cardOfMail?.(name) ? LOOP_LIMIT_MS : PERSON_LIMIT_MS);

  /** The item's path now, or null when its note is gone. */
  function pathOf(row) {
    if (rows === null) return row.note;
    if (typeof row.note_id === "string" && row.note_id !== "") {
      return typeof rows.byNoteId === "function" ? rows.byNoteId(row.note_id)?.path ?? null : row.note;
    }
    return typeof rows.byPath === "function" ? rows.byPath(row.note)?.path ?? null : row.note;
  }

  /** The queue's row for this ask (`botInbox.js`), or undefined when it left the queue. */
  const queued = (bot, noteKey, threadKey) => (hasTable(sql, "ws_bot_asks") ? all(sql.exec("SELECT * FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ?", bot, noteKey, threadKey))[0] : undefined);

  /** Whether the bot answered or closed something in this note since `at` (the queue's log, `botEvents.js`). */
  const answeredSince = (bot, noteKey, at) => hasTable(sql, "ws_bot_events") && all(sql.exec("SELECT 1 AS hit FROM ws_bot_events WHERE bot = ? AND note_key = ? AND event IN ('answered', 'closed') AND at >= ? LIMIT 1", bot, noteKey, at)).length > 0;

  /**
   * Whether the ask's thread ended and left its note with nothing owed (`askThread.js`), archived as a rule. A thread
   * that ended by going quiet after an answer has no close line, and nobody writes in the archive, so nothing else would
   * settle the ask (Steve's t_kq3q, 2026-12-24). An ask still queued is read as the queue's own `tidy` reads it, so
   * the two never differ: a handover starts the state's clock anew, and only the queue keeps the line's own time.
   */
  function threadEnded(row, at) {
    const held = queued(row.bot, row.note_key, row.thread_key);
    const line = held === undefined ? { sender: row.sender, at: Number(row.sent_at) } : { sender: held.sender, at: Number(held.at) };
    return threadPlace(sql, objects, { noteId: row.note_id, thread: row.thread_key, ...line, names: [row.bot, held?.handed_from] }, at)?.ended === true;
  }

  function deadLetter(row, at, reason) {
    const principal = principalOf(bots(), row.bot, { facts, areasRoot });
    // A recipient that is not a member of the note never had the ask: a delivery fault, not a dark seat, so it goes back
    // to its sender and never to the principal's delegate (Hermes, t_yrxi, 2026-12-09); an escalation it was under closes.
    const owner = reason === NOT_MEMBER ? mailJoinName(row.sender ?? "") || null : principal === null ? null : deadLetterOwnerOf(where(), principal);
    sql.exec("UPDATE ws_ask_states SET dead_at = ?, dead_owner = ?, dead_principal = ?, dead_reason = ?, escalation_closed_at = CASE WHEN ? THEN COALESCE(escalation_closed_at, ?) ELSE escalation_closed_at END WHERE bot = ? AND note_key = ? AND thread_key = ?", at, owner, principal, reason, reason === NOT_MEMBER ? 1 : 0, at, row.bot, row.note_key, row.thread_key);
    // `self`: signed with its own recipient's name, the class #1117 (SUPA-277) removed; a log read tells it from a dark seat.
    const self = row.sender != null && mailJoinName(row.sender) === row.bot;
    return { bot: row.bot, note: row.note, noteId: row.note_id ?? null, thread: row.thread_key === "" ? null : row.thread_key, owner, reason, self };
  }

  function prune(at) {
    sql.exec("DELETE FROM ws_ask_states WHERE done_at IS NOT NULL AND done_at < ?", at - ASK_STATES_KEPT_MS);
    sql.exec("DELETE FROM ws_ask_states WHERE sent_at < ? AND (dead_at IS NULL OR dead_closed_at IS NOT NULL)", at - 2 * ASK_STATES_KEPT_MS);
  }

  /**
   * Whom an ask escalates to: the target it already escalated to, when it has one, so a second escalation of the same
   * ask never flaps to another delegate (Hermes' t_496z went from grok-bot to billy in a day); else its bot's
   * principal's delegate, never the bot that missed it. Null when there is nobody.
   */
  function escalationTarget(row) {
    if (typeof row.escalated_to === "string" && row.escalated_to !== "") return row.escalated_to;
    const principal = principalOf(bots(), row.bot, { facts, areasRoot });
    const delegate = principal === null ? null : delegateOfPrincipal(where(), principal);
    return delegate !== null && delegate !== row.bot ? delegate : null;
  }

  const docs = docSignals(sql, { managed, signal, waiting, backoff: RETRY_BACKOFF_MS, now });
  const api = {
    queueDoc: docs.queue,
    managed,
    /**
     * An ask entered `bot`'s queue (`botInbox.js` `add` kept it): sent, with its due time. A newer line in a thread
     * already seen is unseen again, its clock started anew; a thread already done is a new ask.
     */
    sent({ bot, noteId = null, note, thread = null, area = null, from = null, kind = "mail", at = now(), text = null, due: given = null, legacy = false }) {
      const name = mailJoinName(bot ?? "");
      if (name === "" || typeof note !== "string" || note === "" || !Number.isFinite(at)) return;
      const due = Number.isFinite(given) ? given : askDueAt(text, at);
      sql.exec(
        "INSERT INTO ws_ask_states (bot, note_key, thread_key, note_id, note, area, sender, kind, sent_at, limit_at, due_at, legacy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(bot, note_key, thread_key) DO UPDATE SET note = excluded.note, area = excluded.area, sender = excluded.sender, kind = excluded.kind, " +
          "due_at = COALESCE(excluded.due_at, CASE WHEN done_at IS NULL THEN due_at ELSE NULL END), " +
          "limit_at = CASE WHEN done_at IS NOT NULL OR dead_at IS NOT NULL OR seen_at IS NOT NULL THEN excluded.limit_at ELSE limit_at END, " +
          "sent_at = CASE WHEN done_at IS NOT NULL OR dead_at IS NOT NULL OR seen_at IS NOT NULL THEN excluded.sent_at ELSE sent_at END, " +
          "seen_at = NULL, seen_by = NULL, " +
          "accepted_at = CASE WHEN done_at IS NULL THEN accepted_at ELSE NULL END, done_at = NULL, done_by = NULL, " +
          // A newer line in a thread still unseen keeps its escalation where it is; one seen again starts its clock anew
          // but keeps the target it escalated to, so a later escalation never flaps to another (Hermes' t_496z).
          "escalated_at = CASE WHEN done_at IS NOT NULL OR dead_at IS NOT NULL OR seen_at IS NOT NULL THEN NULL ELSE escalated_at END, " +
          "escalated_to = CASE WHEN done_at IS NOT NULL OR dead_at IS NOT NULL THEN NULL ELSE escalated_to END, " +
          "escalation_closed_at = CASE WHEN done_at IS NOT NULL OR dead_at IS NOT NULL OR seen_at IS NOT NULL THEN NULL ELSE escalation_closed_at END, " +
          "dead_at = NULL, dead_owner = NULL, dead_principal = NULL, dead_reason = NULL, dead_closed_at = NULL, legacy = excluded.legacy",
        name,
        keyOf(noteId, note),
        threadKeyOf(thread),
        noteId,
        note,
        area,
        from,
        kind,
        at,
        at + limitOf(name),
        due,
        legacy ? 1 : 0,
      );
    },
    /**
     * `bot` was delivered what waits for it in this note (`thread` null: every thread there): by a check-in that
     * returned it, its own read, a runner's ack, or a webhook's 2xx. Only what arrived by `at` is seen.
     */
    seen(bot, { noteId = null, note = "" }, { thread = null, at = now(), by = "check" } = {}) {
      const name = mailJoinName(bot ?? "");
      if (name === "" || !Number.isFinite(at)) return;
      const key = keyOf(noteId, note);
      const threadClause = thread === null ? "" : " AND thread_key = ?";
      // Seen closes an escalation it was under for being unseen, as an ack does, and a dead letter for being unseen.
      sql.exec(
        `UPDATE ws_ask_states SET seen_at = ?, seen_by = ?, escalation_closed_at = CASE WHEN escalated_at IS NOT NULL THEN COALESCE(escalation_closed_at, ?) ELSE escalation_closed_at END, dead_closed_at = CASE WHEN dead_at IS NOT NULL AND dead_reason = 'unseen' THEN COALESCE(dead_closed_at, ?) ELSE dead_closed_at END WHERE bot = ? AND note_key = ? AND done_at IS NULL AND seen_at IS NULL AND sent_at <= ?${threadClause}`,
        at, by, at, at, name, key, at, ...(thread === null ? [] : [threadKeyOf(thread)]),
      );
      if (by === "webhook") sql.exec(`DELETE FROM ws_ask_retry WHERE bot = ? AND note_key = ?${threadClause}`, name, key, ...(thread === null ? [] : [threadKeyOf(thread)]));
    },
    /**
     * `bot` acked the ask in its thread (`[ack]`): accepted, and plainly seen. An escalation it was under for being
     * unseen is closed, so it leaves the delegate's list and the sender's (Hermes' t_98e0 was acked three times and
     * still read "unseen, escalated", 2026-12-08). Seen, it never escalates for being unseen again; past its due time
     * with no answer or close it escalates for being overdue (`run`).
     */
    accepted(bot, { noteId = null, note = "" }, thread, at = now()) {
      const name = mailJoinName(bot ?? "");
      if (name === "" || !Number.isFinite(at)) return;
      sql.exec(
        "UPDATE ws_ask_states SET accepted_at = COALESCE(accepted_at, ?), seen_at = COALESCE(seen_at, ?), seen_by = COALESCE(seen_by, 'ack'), escalation_closed_at = CASE WHEN escalated_at IS NOT NULL THEN COALESCE(escalation_closed_at, ?) ELSE escalation_closed_at END, dead_closed_at = CASE WHEN dead_at IS NOT NULL AND dead_reason = 'unseen' THEN COALESCE(dead_closed_at, ?) ELSE dead_closed_at END WHERE bot = ? AND note_key = ? AND thread_key = ? AND done_at IS NULL AND sent_at <= ?",
        at, at, at, at, name, keyOf(noteId, note), threadKeyOf(thread), at,
      );
    },
    /**
     * The webhook's answer to a mail wake (`controlPlane/botMail.js`): a 2xx delivered it (seen); anything else, or no
     * answer, did not, and the wake is tried again with backoff. A bot with no webhook (`hook: false`) has nothing to
     * retry: its checks find the ask.
     */
    delivered({ bot, noteId = null, note, thread = null }, message, result) {
      const name = mailJoinName(bot ?? "");
      if (name === "" || typeof note !== "string") return;
      const key = keyOf(noteId, note);
      const threadKey = threadKeyOf(thread);
      if (result?.ok === true) {
        api.seen(name, { noteId, note }, { thread: threadKey, at: now(), by: "webhook" });
        return;
      }
      if (result?.hook === false) return;
      const was = all(sql.exec("SELECT attempts FROM ws_ask_retry WHERE bot = ? AND note_key = ? AND thread_key = ?", name, key, threadKey))[0];
      const attempts = Number(was?.attempts ?? 0);
      if (attempts >= RETRY_BACKOFF_MS.length) {
        sql.exec("DELETE FROM ws_ask_retry WHERE bot = ? AND note_key = ? AND thread_key = ?", name, key, threadKey);
        return;
      }
      sql.exec(
        "INSERT INTO ws_ask_retry (bot, note_key, thread_key, message, attempts, next_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(bot, note_key, thread_key) DO UPDATE SET message = excluded.message, attempts = excluded.attempts, next_at = excluded.next_at",
        name,
        key,
        threadKey,
        // Kept as names and paths only: a retry carries no words (GB-276); the bot reads them in the note.
        JSON.stringify(Object.fromEntries(Object.entries(message ?? {}).filter(([field]) => field !== "text"))),
        attempts + 1,
        now() + RETRY_BACKOFF_MS[attempts],
      );
      arm();
    },
    /** A mail wake was sent for this ask: its answer, when it comes, decides delivered or retry. */
    track(target, message, reply) {
      if (typeof reply?.then === "function") reply.then((result) => api.delivered(target, message, result)).catch(() => api.delivered(target, message, null));
    },
    /**
     * Asks that left `bot`'s queue in this note are done when it answered or closed there, else dropped by the
     * queue's limits and dead letters. Called after any clear or close, and on the alarm.
     */
    settle(bot = null, { noteId = null, note = "" } = {}, at = now()) {
      const binds = [];
      let filter = "";
      if (bot !== null) {
        filter += " AND bot = ?";
        binds.push(mailJoinName(bot));
      }
      if (noteId !== null || note !== "") {
        filter += " AND note_key = ?";
        binds.push(keyOf(noteId, note));
      }
      const open = all(sql.exec(`SELECT * FROM ws_ask_states WHERE done_at IS NULL${filter}`, ...binds));
      const dropped = [];
      for (const row of open) {
        // Its note is gone: nothing is left to answer, and nothing to list.
        if (pathOf(row) === null) {
          sql.exec("UPDATE ws_ask_states SET done_at = ?, done_by = 'gone' WHERE bot = ? AND note_key = ? AND thread_key = ?", at, row.bot, row.note_key, row.thread_key);
          continue;
        }
        // Its thread ended and left the note: nobody can answer or close it there. Queued or not, it is done.
        if (threadEnded(row, at)) {
          sql.exec("UPDATE ws_ask_states SET done_at = ?, done_by = 'archived' WHERE bot = ? AND note_key = ? AND thread_key = ?", at, row.bot, row.note_key, row.thread_key);
          continue;
        }
        // A dropped dead letter already left the queue; only a later answer settles it.
        if (row.dead_reason === "dropped") {
          if (answeredSince(row.bot, row.note_key, Number(row.sent_at))) {
            sql.exec("UPDATE ws_ask_states SET done_at = ?, done_by = 'thread' WHERE bot = ? AND note_key = ? AND thread_key = ?", at, row.bot, row.note_key, row.thread_key);
          }
          continue;
        }
        if (queued(row.bot, row.note_key, row.thread_key) !== undefined) continue;
        // Handed to another bot (`botHandover.js`): its state follows, the new holder's clock starting now.
        const moved = hasTable(sql, "ws_bot_asks") ? all(sql.exec("SELECT * FROM ws_bot_asks WHERE note_key = ? AND thread_key = ? AND bot != ?", row.note_key, row.thread_key, row.bot)).find((each) => each.handed_from === row.bot) : undefined;
        if (moved !== undefined) {
          const taken = all(sql.exec("SELECT 1 AS hit FROM ws_ask_states WHERE bot = ? AND note_key = ? AND thread_key = ?", moved.bot, row.note_key, row.thread_key)).length > 0;
          if (taken) sql.exec("UPDATE ws_ask_states SET done_at = ?, done_by = 'handover' WHERE bot = ? AND note_key = ? AND thread_key = ?", at, row.bot, row.note_key, row.thread_key);
          else sql.exec("UPDATE ws_ask_states SET bot = ?, sent_at = ?, limit_at = ?, seen_at = NULL, seen_by = NULL, accepted_at = NULL, escalated_at = NULL, escalated_to = NULL, escalation_closed_at = NULL, dead_at = NULL, dead_owner = NULL, dead_principal = NULL, dead_reason = NULL, dead_closed_at = NULL WHERE bot = ? AND note_key = ? AND thread_key = ?", moved.bot, at, at + limitOf(moved.bot), row.bot, row.note_key, row.thread_key);
          continue;
        }
        if (answeredSince(row.bot, row.note_key, Number(row.sent_at)) || row.dead_at != null) {
          sql.exec("UPDATE ws_ask_states SET done_at = ?, done_by = 'thread' WHERE bot = ? AND note_key = ? AND thread_key = ?", at, row.bot, row.note_key, row.thread_key);
        } else if (Number(row.legacy) === 1) {
          sql.exec("UPDATE ws_ask_states SET done_at = ?, done_by = 'dropped' WHERE bot = ? AND note_key = ? AND thread_key = ?", at, row.bot, row.note_key, row.thread_key);
        } else {
          dropped.push(deadLetter(row, at, "dropped"));
        }
      }
      return dropped;
    },
    /** `bot` answered in this note/thread: settles any dead-lettered ask there even if it already left the queue. */
    answered(bot, { noteId = null, note = "" }, { thread = null, at = now() } = {}) {
      const name = mailJoinName(bot ?? "");
      if (name === "" || !Number.isFinite(at)) return;
      const key = keyOf(noteId, note);
      const threadClause = typeof thread === "string" && thread !== "" ? " AND (thread_key = ? OR thread_key = '')" : "";
      sql.exec(
        `UPDATE ws_ask_states SET done_at = ?, done_by = 'thread' WHERE bot = ? AND note_key = ? AND done_at IS NULL AND dead_at IS NOT NULL AND sent_at <= ?${threadClause}`,
        at, name, key, at, ...(threadClause ? [thread] : []),
      );
    },
    /** A thread was closed: settles any dead-lettered ask in that thread even if it already left the queue. */
    closedThread({ noteId = null, note = "" }, thread, at = now()) {
      if (typeof thread !== "string" || thread === "" || !Number.isFinite(at)) return;
      sql.exec(
        "UPDATE ws_ask_states SET done_at = ?, done_by = 'thread' WHERE note_key = ? AND thread_key = ? AND done_at IS NULL AND dead_at IS NOT NULL",
        at, keyOf(noteId, note), thread,
      );
    },
    /** The dead-letter owner, or the delegate it escalated to, closed it here: it leaves their list. */
    closeFor(owner, { noteId = null, note = "" }, at = now()) {
      const name = mailJoinName(owner ?? "");
      if (name === "") return 0;
      const key = keyOf(noteId, note);
      const dead = all(sql.exec("SELECT COUNT(*) AS n FROM ws_ask_states WHERE dead_owner = ? AND note_key = ? AND dead_at IS NOT NULL AND dead_closed_at IS NULL", name, key))[0]?.n ?? 0;
      const escalated = all(sql.exec("SELECT COUNT(*) AS n FROM ws_ask_states WHERE escalated_to = ? AND note_key = ? AND escalation_closed_at IS NULL", name, key))[0]?.n ?? 0;
      sql.exec("UPDATE ws_ask_states SET dead_closed_at = ? WHERE dead_owner = ? AND note_key = ? AND dead_at IS NOT NULL AND dead_closed_at IS NULL", at, name, key);
      sql.exec("UPDATE ws_ask_states SET escalation_closed_at = ? WHERE escalated_to = ? AND note_key = ? AND escalation_closed_at IS NULL", at, name, key);
      return Number(dead) + Number(escalated);
    },
    /**
     * Bots was off from `offAt` until `at` (`botsSwitch.js`): that time counts against no ask. One not seen yet has what
     * was left of its time to be seen, or of its hour after escalating, and one that fell due meanwhile is due later.
     */
    resume(offAt, at = now()) {
      const open = "done_at IS NULL AND dead_at IS NULL AND legacy = 0";
      sql.exec(`UPDATE ws_ask_states SET limit_at = limit_at + ? - MAX(sent_at, ?), escalated_at = escalated_at + ? - MAX(escalated_at, ?) WHERE ${open} AND seen_at IS NULL`, at, offAt, at, offAt);
      sql.exec(`UPDATE ws_ask_states SET due_at = due_at + ? - MAX(sent_at, ?) WHERE ${open} AND due_at > ? AND due_at <= ?`, at, offAt, offAt, at);
    },
    /** `bot` is about to be called once for all it has, so its own retries would only call it again. Document wakes keep theirs. */
    calledOnce(bot) {
      sql.exec("DELETE FROM ws_ask_retry WHERE bot = ? AND COALESCE(json_extract(message, '$.version'), '') = ''", mailJoinName(bot));
    },
    /** When the alarm should next run for asks, or null when nothing waits. */
    wake() {
      const retry = all(sql.exec("SELECT MIN(next_at) AS at FROM ws_ask_retry"))[0]?.at ?? null;
      const unseen = all(sql.exec("SELECT MIN(CASE WHEN escalated_at IS NULL THEN limit_at ELSE escalated_at + ? END) AS at FROM ws_ask_states WHERE done_at IS NULL AND seen_at IS NULL AND dead_at IS NULL AND legacy = 0", DEAD_AFTER_MS))[0]?.at ?? null;
      const overdue = all(sql.exec(`SELECT MIN(due_at) AS at FROM ws_ask_states WHERE ${OVERDUE_OPEN}`))[0]?.at ?? null;
      const times = [retry, unseen, overdue].filter((value) => typeof value === "number" && Number.isFinite(value));
      return times.length === 0 ? null : Math.min(...times);
    },
    /**
     * The alarm's turn: due webhook retries are sent again, asks that left the queue are settled, and unseen asks past
     * their limits escalate or dead-letter. `{retried, escalated, dead}`, names and paths only.
     */
    run(at = now()) {
      const retried = [];
      for (const row of all(sql.exec("SELECT * FROM ws_ask_retry WHERE next_at <= ? ORDER BY next_at LIMIT 20", at))) {
        let message;
        try {
          message = JSON.parse(row.message);
        } catch {
          sql.exec("DELETE FROM ws_ask_retry WHERE bot = ? AND note_key = ? AND thread_key = ?", row.bot, row.note_key, row.thread_key);
          continue;
        }
        if (message?.type === "wake" && message.version) {
          docs.send(row, message, at);
          continue;
        }
        const state = all(sql.exec("SELECT done_at, seen_at FROM ws_ask_states WHERE bot = ? AND note_key = ? AND thread_key = ?", row.bot, row.note_key, row.thread_key))[0];
        if (state === undefined || state.done_at != null || state.seen_at != null) {
          sql.exec("DELETE FROM ws_ask_retry WHERE bot = ? AND note_key = ? AND thread_key = ?", row.bot, row.note_key, row.thread_key);
          continue;
        }
        // Held until the answer comes: a retry never fires twice while one is out.
        sql.exec("UPDATE ws_ask_retry SET next_at = ? WHERE bot = ? AND note_key = ? AND thread_key = ?", at + RETRY_BACKOFF_MS[RETRY_BACKOFF_MS.length - 1], row.bot, row.note_key, row.thread_key);
        const target = { bot: row.bot, noteId: row.note_key.startsWith("path:") ? null : row.note_key, note: message.note, thread: row.thread_key === "" ? null : row.thread_key };
        try {
          const reply = tell(message);
          if (typeof reply?.then === "function") api.track(target, message, reply);
          else api.delivered(target, message, reply ?? null);
        } catch {
          api.delivered(target, message, null);
        }
        retried.push({ bot: row.bot, note: message.note });
      }
      const dead = api.settle(null, {}, at);
      const escalated = [];
      const open = all(sql.exec("SELECT * FROM ws_ask_states WHERE done_at IS NULL AND seen_at IS NULL AND dead_at IS NULL AND legacy = 0 AND limit_at <= ?", at));
      for (const row of open) {
        // Unseen because its bot is not a member of the note's mail: no escalation, straight back to the sender.
        if (row.kind === "mail" && !memberOf(row)) {
          dead.push(deadLetter(row, at, NOT_MEMBER));
          continue;
        }
        if (row.escalated_at == null) {
          // Nobody to escalate to (or the delegate is the bot that missed it): the hour to dead letter starts anyway.
          const to = escalationTarget(row);
          sql.exec("UPDATE ws_ask_states SET escalated_at = ?, escalated_to = ? WHERE bot = ? AND note_key = ? AND thread_key = ?", at, to, row.bot, row.note_key, row.thread_key);
          if (to !== null) escalated.push({ bot: row.bot, note: row.note, to });
          continue;
        }
        if (at >= Number(row.escalated_at) + DEAD_AFTER_MS) dead.push(deadLetter(row, at, "unseen"));
      }
      // A seen (or acked) ask past its due time with no answer or close escalates the same way, once (Steve, t_yhi3,
      // 2026-12-08: "past due with no answer or close, it escalates as it does today").
      for (const row of all(sql.exec(`SELECT * FROM ws_ask_states WHERE ${OVERDUE_OPEN} AND due_at <= ?`, at))) {
        const to = escalationTarget(row);
        sql.exec("UPDATE ws_ask_states SET escalated_at = ?, escalated_to = ?, escalation_closed_at = NULL WHERE bot = ? AND note_key = ? AND thread_key = ?", at, to, row.bot, row.note_key, row.thread_key);
        if (to !== null) escalated.push({ bot: row.bot, note: row.note, to, overdue: true });
      }
      prune(at);
      return { retried, escalated, dead };
    },
    /**
     * What `name` holds for others, in notes `sees` lets its own connection read: asks escalated to it as a delegate,
     * and dead letters it owns. `[{kind: "escalation"|"dead_letter", bot, note, thread, from, at, reason?}]`.
     */
    heldBy(name, sees = () => false) {
      const who = mailJoinName(name ?? "");
      if (who === "") return [];
      const items = [];
      const rowsHeld = all(
        sql.exec(
          "SELECT * FROM ws_ask_states INDEXED BY ws_ask_states_escalated WHERE done_at IS NULL AND escalated_to = ? AND escalated_at IS NOT NULL AND dead_at IS NULL AND escalation_closed_at IS NULL " +
            "UNION ALL SELECT * FROM ws_ask_states INDEXED BY ws_ask_states_dead WHERE done_at IS NULL AND dead_owner = ? AND dead_at IS NOT NULL AND dead_closed_at IS NULL ORDER BY sent_at",
          who,
          who,
        ),
      );
      for (const row of rowsHeld) {
        const path = pathOf(row);
        if (path === null || !sees(path)) continue;
        const dead = row.dead_at != null;
        items.push({ kind: dead ? "dead_letter" : "escalation", bot: row.bot, note: path, thread: row.thread_key === "" ? null : row.thread_key, from: row.sender ?? null, at: Number(row.sent_at), ...(dead ? { reason: row.dead_reason } : {}), ...(!dead && row.seen_at != null ? { overdue: true } : {}) });
      }
      return items;
    },
    /**
     * Where the asks `sender` sent stand, in notes `sees` lets its connection read: the ones not yet seen past their
     * limit, escalated, dead-lettered or overdue. `[{bot, note, thread, state, escalatedTo?, dead?, dueAt?, overdue?}]`.
     */
    sentBy(sender, sees = () => false, at = now()) {
      const who = mailJoinName(sender ?? "");
      if (who === "") return [];
      const out = [];
      const names = namesOnce(sql, { table: "ws_ask_states", column: "sender", index: "ws_ask_states_sent", where: SENT_OPEN }).filter((name) => mailJoinName(name) === who);
      for (const row of all(sql.exec(`SELECT * FROM ws_ask_states INDEXED BY ws_ask_states_sent WHERE ${SENT_OPEN} AND sender IN (SELECT value FROM json_each(?)) ORDER BY sent_at`, JSON.stringify(names)))) {
        const overdue = row.due_at != null && at > Number(row.due_at);
        // Escalated only while that escalation is open: one its bot has since seen or acked is where that left it.
        const escalated = row.escalated_at != null && row.escalation_closed_at == null;
        if (!escalated && row.dead_at == null && !overdue) continue;
        const path = pathOf(row);
        if (path === null || !sees(path)) continue;
        out.push({ bot: row.bot, note: path, thread: row.thread_key === "" ? null : row.thread_key, state: stateOf(row), ...(escalated && row.escalated_to ? { escalatedTo: row.escalated_to } : {}), ...(row.dead_at != null ? { dead: true, reason: row.dead_reason ?? null } : {}), ...(row.due_at != null ? { dueAt: Number(row.due_at) } : {}), ...(overdue ? { overdue: true } : {}) });
      }
      return out;
    },
    /** One bot's asks in a note: `[{thread, state, dueAt}]`, for its check-in's lines. */
    statesOf(bot, { noteId = null, note = "" }) {
      return all(sql.exec("SELECT * FROM ws_ask_states WHERE bot = ? AND note_key = ? ORDER BY sent_at", mailJoinName(bot ?? ""), keyOf(noteId, note))).map((row) => ({ thread: row.thread_key === "" ? null : row.thread_key, state: stateOf(row), dueAt: row.due_at == null ? null : Number(row.due_at), legacy: Number(row.legacy) === 1 }));
    },
  };
  return api;
}

/**
 * The bot queue (`botInbox.js`) with each ask's state kept beside it: the same methods, each telling `states` what it
 * did. Mail asks only: a routine has its own missed mark (`routineClock.js`) and a comment its own items
 * (`commentPings.js`).
 *
 * @param {ReturnType<import("./botInbox.js").botInbox>} inbox
 * @param {ReturnType<typeof askStates>} states
 * @param {any} sql
 * @param {{rows?: any, arm?: () => void, now?: () => number}} deps
 */
export function withAskStates(inbox, states, sql, { rows = null, arm = () => {}, now = Date.now } = {}) {
  const keyAt = (note) => {
    const noteId = typeof rows?.byPath === "function" ? rows.byPath(note)?.noteId ?? null : null;
    return { noteId: typeof noteId === "string" && noteId !== "" ? noteId : null, note };
  };
  return {
    ...inbox,
    add(entry) {
      inbox.add(entry);
      // Mail asks, and asks from docs (`kind: "doc"`, change 6), which are never legacy.
      if ((entry?.kind !== "mail" && entry?.kind !== "doc") || typeof entry.bot !== "string" || typeof entry.note !== "string") return;
      const thread = entry.kind === "doc" ? entry.threadKey ?? "" : threadKeyOf(entry.thread);
      const row = all(sql.exec("SELECT * FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ?", mailJoinName(entry.bot), keyOf(entry.noteId ?? null, entry.note), thread))[0];
      // A message to the bot's group is nobody's to answer (`botInbox.js` `TO_GROUP`): no seen limit, no escalation.
      if (row === undefined || entry.addressed === TO_GROUP) return;
      if (entry.kind === "doc") {
        const scheduled = states.queueDoc(row);
        // Document line IDs and visible thread IDs can differ. Do not manufacture mail
        // thread state for a document line. Its queue row controls its lifetime.
        if (thread !== threadKeyOf(entry.thread)) {
          if (scheduled) arm();
          return;
        }
      }
      // The queue's own due time where it keeps one (`ws_bot_asks.due`, set by an ask from a doc), else the caller's,
      // else what the ask's words say (`askDue.js`).
      const kept = Number.isFinite(Number(row.due)) && row.due !== null ? Number(row.due) : Number.isFinite(entry.due) ? entry.due : null;
      states.sent({ bot: entry.bot, noteId: entry.noteId ?? null, note: entry.note, thread: entry.thread ?? null, area: entry.area ?? null, from: entry.from ?? null, kind: entry.kind, at: Number(row.at), text: entry.text ?? null, due: kept, legacy: entry.kind !== "doc" && Number(row.legacy) === 1 });
      // Its seen limit is a timer on the object's one alarm.
      if (Number(row.legacy) !== 1) arm();
    },
    /**
     * `bot` wrote in this note. An `[ack]` in a thread where a v2 ask waits for it accepts that ask and leaves it
     * waiting (accepted is not done); any other line answers as the queue decides.
     */
    clear(bot, note, at, options = {}) {
      if (options?.ack === true && typeof options.thread === "string" && options.thread !== "") {
        const waiting = all(sql.exec("SELECT 1 AS hit FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ? AND kind = 'mail' AND legacy = 0 AND addressed IS NOT ? LIMIT 1", mailJoinName(bot ?? ""), keyOf(note?.noteId ?? null, note?.note ?? ""), options.thread, TO_GROUP));
        if (waiting.length > 0) {
          states.accepted(bot, note, options.thread, at);
          return undefined;
        }
      }
      const out = inbox.clear(bot, note, at, options);
      states.answered(bot, note ?? {}, { thread: options?.thread ?? null, at });
      states.settle(bot, note);
      return out;
    },
    closeAsk(bot, note, at, options) {
      const out = inbox.closeAsk(bot, note, at, options);
      states.settle(bot, note);
      return out;
    },
    closeThread(note, thread, at) {
      const out = inbox.closeThread(note, thread, at);
      states.closedThread(note ?? {}, thread, at);
      states.settle(null, note ?? {});
      return out;
    },
    close(bot, note, options) {
      const out = inbox.close(bot, note, options);
      states.settle(bot, note);
      const held = states.closeFor(bot, note);
      return held > 0 ? { ...out, closed: Number(out?.closed ?? 0) + held } : out;
    },
    read(bot, note, at = now()) {
      const out = inbox.read(bot, note, at);
      states.seen(bot, note, { at, by: "read" });
      return out;
    },
    /** A check-in that returns an ask delivers it: seen. Each mail item carries its state and due time. */
    check(bot, sees, at = now(), work = false) {
      const items = inbox.check(bot, sees, at, work);
      return items.map((item) => {
        if ((item?.kind !== "mail" && item?.kind !== "doc") || typeof item.note !== "string") return item;
        const where = keyAt(item.note);
        const thread = typeof item.thread === "string" ? item.thread : "";
        states.seen(bot, where, { thread, at, by: "check" });
        const state = states.statesOf(bot, where).find((each) => (each.thread ?? "") === thread);
        // A blocker its bot recorded holds until it lapses (`askBlockers.js`): the ask's own state would read as ready.
        // That state goes beside it, for the version the ask keeps (`orient/workList.js` `unblockedMail`).
        return state === undefined ? item : { ...item, ...(item.state === "blocked" ? { askState: state.state } : { state: state.state }), ...(state.dueAt !== null && item.due == null ? { dueAt: state.dueAt } : {}) };
      });
    },
    /** The ask states, for the alarm, the check-in's held lists and the webhook's answers. */
    states,
  };
}
