/**
 * What happened to each bot's mail, kept as history (`projects/legible-messaging-state`, approved by Seyi 2026-12-01:
 * "a lot of times seats are silent because they arent getting mail properly ... being able to see in the chart and the
 * bot page how many unread or unreplied things, and then maybe giving agents the ability to mark things as wont
 * reply").
 *
 * The bot inbox (`botInbox.js`) is a live queue: a row goes when it is answered, and old rows are pruned. So a silent
 * bot that never got its mail, one that read it and said nothing, and one that answered elsewhere all leave the same
 * nothing behind. This log keeps one row per event, appended where the inbox adds and clears an item:
 *
 *   - `asked`: a mail line or a routine reached the bot's inbox (`mailKind` `note` | `ask` | `routine`).
 *   - `read`: the bot's own connection read a note holding mail waiting for it, the first read after it arrived.
 *   - `answered`: the bot wrote in that note (or answered the routine), which cleared the item.
 *   - `closed`: the item left the queue with no answer there: the bot closed it as won't-reply, naming where the
 *     answer went if anywhere (`by: "bot"`), or the work an ask linked was saved finished (`by: "work"`, `askUntil.js`).
 *
 * An `asked` event also says whom the line was `addressed` to: `one` (a line to one named reader) or `everyone`.
 * Billy's rule for which lines count as requests (Product, 2026-12-01): a line to one named bot is an ask, a line to
 * everyone is a note, whatever its sender tagged it. Both are kept, the sender's `mailKind` and `addressed`, so the
 * rule is applied where the log is read and can be checked against the tags.
 *
 * Every event also adds one to that bot's day in `ws_bot_days` (`directed` counts the asked lines addressed to one), so a week or a month is read without scanning events.
 * Rows are never changed; events older than `BOT_EVENTS_KEPT_MS` go, and the daily rollups stay.
 *
 * What it keeps: bot names, note ids and paths, senders, times and the kind of line. Never a message's words; a
 * close's `where` is a note path or a link the bot names, and its `reason` a short phrase it chose.
 */
import { hasTable } from "./hasTable.js";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_bot_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, bot TEXT NOT NULL, event TEXT NOT NULL, note_key TEXT NOT NULL, note TEXT NOT NULL, mail_kind TEXT, sender TEXT, by TEXT, where_to TEXT, reason TEXT, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_bot_events_bot_at ON ws_bot_events (bot, at)",
  // The office's recent mail read filters on the kind of line first (`orgLive.js`).
  "CREATE INDEX IF NOT EXISTS ws_bot_events_event_at ON ws_bot_events (event, at)",
  // Each bot's newest line of a kind (`lastActs`), which read every line ever kept: 41,000 rows a minute for each open
  // Organization page (@supa, 2026-12-26).
  "CREATE INDEX IF NOT EXISTS ws_bot_events_event_bot_at ON ws_bot_events (event, bot, at)",
  // The prune of old events and a bot's newest line (`ws.bots.check` `MAX(seq)`) each read every row without these
  // (@supa, 2026-12-16: ~41,000 rows a prune, ~5,500 a check).
  "CREATE INDEX IF NOT EXISTS ws_bot_events_at ON ws_bot_events (at)",
  "CREATE INDEX IF NOT EXISTS ws_bot_events_bot ON ws_bot_events (bot)",
  "CREATE TABLE IF NOT EXISTS ws_bot_days (bot TEXT NOT NULL, day TEXT NOT NULL, asked INTEGER NOT NULL DEFAULT 0, asks INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (bot, day))",
];

export const BOT_EVENTS = Object.freeze(["asked", "read", "answered", "closed"]);
export const MAIL_KINDS = Object.freeze(["note", "ask", "routine"]);
/**
 * Who closed an item: the bot itself (won't reply), finished work an ask linked, a close line in its thread, a doc ask
 * that left its note (ticked, struck, removed, its thread resolved or answered; `docAsks.js`), or the handover of an
 * open ask to another bot (`botHandover.js`, agent mail v2 change 8).
 */
export const CLOSED_BY = Object.freeze(["bot", "work", "thread", "doc", "handover"]);
/** Whom a line was addressed to: one named bot, or everyone. */
export const ADDRESSED = Object.freeze(["one", "everyone"]);
/** Raw events older than this go; the daily counts stay. A year and a month, so a year's trend has its events. */
export const BOT_EVENTS_KEPT_MS = 400 * 24 * 60 * 60 * 1000;
/** The most events one read hands back. */
export const MAX_EVENTS = 500;
export const MAX_WHERE = 512;
export const MAX_REASON = 120;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);
const text = (value, max) => (typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, max) : null);
/** Columns added after the tables first shipped (context#80). */
function addColumns(sql) {
  const has = (table, name) => all(sql.exec(`SELECT name FROM pragma_table_info('${table}')`)).some((column) => column.name === name);
  if (!has("ws_bot_events", "addressed")) sql.exec("ALTER TABLE ws_bot_events ADD COLUMN addressed TEXT");
  if (!has("ws_bot_days", "directed")) sql.exec("ALTER TABLE ws_bot_days ADD COLUMN directed INTEGER NOT NULL DEFAULT 0");
}
const COLUMN = { asked: "asked", read: "read", answered: "answered", closed: "closed" };

/** A bot's own acts, which count as activity (`orgLive.js`); its check-ins do not. */
export const OWN_ACTS = Object.freeze(["read", "answered", "closed"]);

/** When each of `bots` last read, answered or closed something, at or before `until`: `Map<bot, ms>`, a bot with none absent. */
export function lastActs(sql, bots, until = Number.MAX_SAFE_INTEGER) {
  const last = new Map();
  if (bots.length === 0 || !hasTable(sql, "ws_bot_events")) return last;
  // One look at the end of the index for each bot and kind, never a walk of the history.
  const rows = all(sql.exec(
    `SELECT b.value AS bot, k.value AS event, (SELECT MAX(at) FROM ws_bot_events WHERE event = k.value AND bot = b.value AND at <= ?) AS at FROM json_each(?) b, json_each(?) k`,
    until, JSON.stringify([...new Set(bots)]), JSON.stringify(OWN_ACTS),
  ));
  for (const row of rows) if (row.at !== null) last.set(row.bot, Math.max(last.get(row.bot) ?? 0, Number(row.at)));
  return last;
}

/**
 * `{record, of, days}` over the object's SQL. `bot` is a mail name (`mailJoinName`); the inbox passes it already
 * normalised.
 *
 * @param {any} sql
 * @param {{now?: () => number}} deps
 */
export function botEvents(sql, { now = Date.now } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);
  addColumns(sql);
  let pruned = 0;

  return {
    /** One event. Returns false for one it refuses to keep, so a malformed one never fails the save it rides on. */
    record({ bot, event, noteKey, note, mailKind = null, addressed = null, from = null, by = null, where = null, reason = null, at = now() }) {
      if (typeof bot !== "string" || bot === "" || !BOT_EVENTS.includes(event)) return false;
      if (typeof noteKey !== "string" || noteKey === "" || typeof note !== "string" || note === "") return false;
      if (mailKind !== null && !MAIL_KINDS.includes(mailKind)) return false;
      if (by !== null && !CLOSED_BY.includes(by)) return false;
      if (addressed !== null && !ADDRESSED.includes(addressed)) return false;
      const when = Number.isFinite(at) ? Math.min(at, now()) : now();
      sql.exec(
        "INSERT INTO ws_bot_events (bot, event, note_key, note, mail_kind, addressed, sender, by, where_to, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        bot, event, noteKey, note, mailKind, event === "asked" ? addressed : null, text(from, 80), by, text(where, MAX_WHERE), text(reason, MAX_REASON), when,
      );
      const column = COLUMN[event];
      const asks = event === "asked" && mailKind === "ask" ? 1 : 0;
      const directed = event === "asked" && addressed === "one" ? 1 : 0;
      sql.exec(
        `INSERT INTO ws_bot_days (bot, day, ${column}, asks, directed) VALUES (?, ?, 1, ?, ?) ON CONFLICT (bot, day) DO UPDATE SET ${column} = ${column} + 1, asks = asks + excluded.asks, directed = directed + excluded.directed`,
        bot, dayOf(when), asks, directed,
      );
      // Old events go now and then, never on every write.
      if ((pruned += 1) % 100 === 1) sql.exec("DELETE FROM ws_bot_events WHERE at < ?", now() - BOT_EVENTS_KEPT_MS);
      return true;
    },

    /** One bot's events since `since` (ms), oldest first: `[{event, note, mailKind, from, by, where, reason, at}]`. */
    of(bot, { since = 0, sees = () => true, limit = MAX_EVENTS } = {}) {
      const rows = all(sql.exec("SELECT * FROM ws_bot_events WHERE bot = ? AND at >= ? ORDER BY seq LIMIT ?", bot, since, Math.min(limit, MAX_EVENTS)));
      return rows.filter((row) => sees(row.note)).map((row) => ({
        event: row.event,
        note: row.note,
        mailKind: row.mail_kind ?? null,
        addressed: row.addressed ?? null,
        from: row.sender ?? null,
        by: row.by ?? null,
        where: row.where_to ?? null,
        reason: row.reason ?? null,
        at: Number(row.at),
      }));
    },

    /** Daily counts from `sinceDay` (`YYYY-MM-DD`) on, for one bot or every bot: `[{bot, day, asked, asks, directed, read, answered, closed}]`. */
    days({ bot = null, sinceDay = "0000-00-00" } = {}) {
      const rows = bot === null
        ? all(sql.exec("SELECT * FROM ws_bot_days WHERE day >= ? ORDER BY bot, day", sinceDay))
        : all(sql.exec("SELECT * FROM ws_bot_days WHERE bot = ? AND day >= ? ORDER BY day", bot, sinceDay));
      return rows.map((row) => ({ bot: row.bot, day: row.day, asked: Number(row.asked), asks: Number(row.asks), directed: Number(row.directed ?? 0), read: Number(row.read), answered: Number(row.answered), closed: Number(row.closed) }));
    },
  };
}
