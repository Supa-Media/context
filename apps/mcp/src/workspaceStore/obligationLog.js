/**
 * Every obligation's lifecycle, per bot and position, kept as history (SUPA-255, `@supa
 * projects/obligation-fulfillment-log/brief.md`; Seyi, 2026-12-18, t125u: "we need to keep a log of obligations being
 * fulfilled, that's pretty crucial, we need to tell who's more overloaded than who, and which bots might need to have
 * their environment fixed, and which bots need their work split up").
 *
 * The bots' queue (`botInbox.js`) deletes a row when it is answered or closed, the obligations (`obligations.js`) forget
 * a cleared one after 30 days and a reopen overwrites its opening, and the mail log (`botEvents.js`) pairs by note. So
 * nothing said, per bot, how many obligations were opened and fulfilled and how long each took. This log does:
 *
 *   - `ws_obligation_events`: append-only, one row per event, never changed. `opened`, `fulfilled` (the one who owes
 *     or handles it answered), `cleared` (closed, resolved, withdrawn or left without that answer), `reassigned` (it
 *     moved to `to_bot`; the new holder gets its own `opened`) and `stale` (the queue dropped it unanswered).
 *   - `ws_obligation_open`: the obligations open now, one row per `obligation_id`, so the same ask reached through two
 *     paths (the queue and `ws_obligations`) is opened and closed once, a prune never writes `stale` for one already
 *     fulfilled, and a read counts the backlog without scanning history.
 *   - `ws_obligation_days`: per bot, position and UTC day, the counts of each event and the largest backlog seen, kept
 *     after the events go (`OBLIGATION_EVENTS_KEPT_MS`), and read for the `split` flag.
 *
 * The id is the one `obligations.js` gives (`obligationId`): source, note, thread and who owes it. A queue row uses the
 * same parts, so an ask held in both is one obligation.
 *
 * Writes never throw into the save they ride on.
 *
 * What it keeps: bot names, position ids, note ids and paths, kinds and times. Never a message's words.
 */

import { recentEvents } from "./recentEvents.js";

/** The `p`th percentile (0 to 1) of sorted `values`, nearest rank; null for none (as `botScorecard.js` reads it). */
export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_obligation_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, obligation_id TEXT NOT NULL, obligation_kind TEXT NOT NULL, bot TEXT NOT NULL, position TEXT, note_id TEXT, source_path TEXT, opened_at INTEGER, at INTEGER NOT NULL, duration_ms INTEGER, by TEXT, outcome TEXT, to_bot TEXT)",
  "CREATE INDEX IF NOT EXISTS ws_obligation_events_at ON ws_obligation_events (at)",
  "CREATE INDEX IF NOT EXISTS ws_obligation_events_bot_at ON ws_obligation_events (bot, at)",
  "CREATE INDEX IF NOT EXISTS ws_obligation_events_id ON ws_obligation_events (obligation_id)",
  "CREATE TABLE IF NOT EXISTS ws_obligation_open (obligation_id TEXT PRIMARY KEY, obligation_kind TEXT NOT NULL, bot TEXT NOT NULL, position TEXT, note_id TEXT, source_path TEXT, opened_at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_obligation_open_bot ON ws_obligation_open (bot)",
  "CREATE TABLE IF NOT EXISTS ws_obligation_days (bot TEXT NOT NULL, position TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, opened INTEGER NOT NULL DEFAULT 0, fulfilled INTEGER NOT NULL DEFAULT 0, cleared INTEGER NOT NULL DEFAULT 0, reassigned INTEGER NOT NULL DEFAULT 0, stale INTEGER NOT NULL DEFAULT 0, backlog_max INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (bot, position, day))",
];

export const OBLIGATION_EVENTS = Object.freeze(["opened", "fulfilled", "cleared", "reassigned", "stale"]);
export const OBLIGATION_KINDS = Object.freeze(["mail", "role_mail", "comment", "doc", "review", "routine", "lifecycle", "project_assignee"]);
export const OUTCOMES = Object.freeze(["replied", "closed", "resolved", "decided", "withdrawn", "moved", "handed_over"]);
/** Raw events older than this go, as the mail log's do (`botEvents.js` `BOT_EVENTS_KEPT_MS`); the daily rollups stay. */
export const OBLIGATION_EVENTS_KEPT_MS = 400 * 24 * 60 * 60 * 1000;
/** The windows a summary reads. */
export const LOG_WINDOWS = Object.freeze({ "24h": 24 * 60 * 60 * 1000, "7d": 7 * 24 * 60 * 60 * 1000 });
/** The most open rows, or events of one bot, one summary reads (the row-read failsafes, SUPA-245). */
export const MAX_SUMMARY_ROWS = 20000;
/** An open obligation older than this is `stalled`. */
export const STALLED_MS = 24 * 60 * 60 * 1000;
/** A median time to fulfil must also be over this to read as `overloaded`: seconds against seconds is not overload. */
export const OVERLOADED_MIN_MS = 60 * 60 * 1000;
/** Days in a row a bot must read as overloaded, while still fulfilling, to be flagged `split`. */
export const SPLIT_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);
const str = (value, max = 512) => (typeof value === "string" && value !== "" ? value.slice(0, max) : null);
const median = (sorted) => percentile(sorted, 0.5);

const made = new WeakMap();

/** Log the failure of one write by its event only: the save it rides on goes on. */
function guarded(event, work) {
  try {
    return work();
  } catch {
    console.log(JSON.stringify({ event: "obligation_log_failed", kind: event }));
    return false;
  }
}

/**
 * `{opened, fulfilled, cleared, stale, reassigned, isOpen, summary, prune}` over the object's SQL; one per `sql`.
 *
 * @param {any} sql
 * @param {{now?: () => number}} deps
 */
export function obligationLog(sql, { now = Date.now } = {}) {
  if (made.has(sql)) return made.get(sql);
  let ready = false;
  let writes = 0;
  const week = recentEvents(sql, { table: "ws_obligation_events", columns: ["event", "obligation_id", "obligation_kind", "bot", "position", "note_id", "source_path", "duration_ms"], span: Math.max(...Object.values(LOG_WINDOWS)) });
  const prepare = () => {
    if (ready) return;
    for (const statement of SCHEMA) sql.exec(statement);
    ready = true;
  };

  function bump(bot, position, at, event) {
    const backlog = Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_obligation_open WHERE bot = ?", bot))[0]?.n ?? 0);
    sql.exec(
      `INSERT INTO ws_obligation_days (bot, position, day, ${event}, backlog_max) VALUES (?, ?, ?, 1, ?) ON CONFLICT (bot, position, day) DO UPDATE SET ${event} = ${event} + 1, backlog_max = MAX(backlog_max, excluded.backlog_max)`,
      bot, position ?? "", dayOf(at), backlog,
    );
  }

  function append(row) {
    sql.exec(
      "INSERT INTO ws_obligation_events (event, obligation_id, obligation_kind, bot, position, note_id, source_path, opened_at, at, duration_ms, by, outcome, to_bot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      row.event, row.id, row.kind, row.bot, row.position ?? null, row.noteId ?? null, row.path ?? null, row.openedAt ?? null, row.at, row.duration ?? null, row.by ?? null, row.outcome ?? null, row.toBot ?? null,
    );
    bump(row.bot, row.position, row.at, row.event);
    // Old events go now and then, never on every write.
    if ((writes += 1) % 100 === 1) sql.exec("DELETE FROM ws_obligation_events WHERE at < ?", now() - OBLIGATION_EVENTS_KEPT_MS);
  }

  const openRow = (id) => all(sql.exec("SELECT * FROM ws_obligation_open WHERE obligation_id = ?", id))[0] ?? null;
  const when = (at) => (Number.isSafeInteger(at) ? Math.min(at, now()) : now());

  /** Close the open obligation `id` with `event`: nothing when it is not open (already closed, or never logged). */
  function close(event, { id, at, by = null, outcome = null, toBot = null }) {
    if (typeof id !== "string" || id === "") return false;
    return guarded(event, () => {
      prepare();
      const held = openRow(id);
      if (held === null) return false;
      const time = Math.max(when(at), Number(held.opened_at));
      sql.exec("DELETE FROM ws_obligation_open WHERE obligation_id = ?", id);
      append({ event, id, kind: held.obligation_kind, bot: held.bot, position: held.position, noteId: held.note_id, path: held.source_path, openedAt: Number(held.opened_at), at: time, duration: time - Number(held.opened_at), by: str(by, 128), outcome: OUTCOMES.includes(outcome) ? outcome : null, toBot: str(toBot, 128) });
      return true;
    });
  }

  const store = {
    /**
     * `bot` now owes the obligation `id`. One already open stays as it is (the same ask reached through the queue and
     * `ws_obligations`, or saved twice); one closed before opens again as a new row, the earlier ones kept.
     */
    opened({ id, kind, bot, position = null, noteId = null, path = null, at, by = null }) {
      if (typeof id !== "string" || id === "" || !OBLIGATION_KINDS.includes(kind) || typeof bot !== "string" || bot === "") return false;
      return guarded("opened", () => {
        prepare();
        if (openRow(id) !== null) return false;
        const time = when(at);
        sql.exec("INSERT INTO ws_obligation_open (obligation_id, obligation_kind, bot, position, note_id, source_path, opened_at) VALUES (?, ?, ?, ?, ?, ?, ?)", id, kind, bot.slice(0, 128), str(position, 128), str(noteId, 128), str(path), time);
        append({ event: "opened", id, kind, bot: bot.slice(0, 128), position: str(position, 128), noteId: str(noteId, 128), path: str(path), openedAt: time, at: time, by: str(by, 128) });
        return true;
      });
    },
    /** The one who owes or handles `id` answered it. */
    fulfilled: (args) => close("fulfilled", { outcome: "replied", ...args }),
    /** `id` left without that answer: closed, resolved, withdrawn, its note gone, or its project parked. */
    cleared: (args) => close("cleared", { outcome: "closed", ...args }),
    /** The queue dropped `id` unanswered (its age or size limit). Never for one already fulfilled: it is not open. */
    stale: (args) => close("stale", { outcome: null, ...args }),
    /**
     * `id` moved from its holder to `toBot`: `reassigned` for the one who had it, and `opened` under `toId` for the
     * new one (its clock starts at the hand-over). Nothing when `id` is not open.
     */
    reassigned({ id, toId = id, toBot, toPosition, at, by = null, outcome = "handed_over" }) {
      if (typeof toBot !== "string" || toBot === "") return false;
      const held = guarded("reassigned", () => (prepare(), openRow(id)));
      if (!held || held.bot === toBot) return false;
      if (!close("reassigned", { id, at, by, outcome, toBot })) return false;
      store.opened({ id: toId, kind: held.obligation_kind, bot: toBot, position: toPosition === undefined ? held.position : toPosition, noteId: held.note_id, path: held.source_path, at, by });
      return true;
    },
    /** Whether `id` is open in the log. */
    isOpen(id) {
      prepare();
      return openRow(id) !== null;
    },

    /**
     * Per bot over the last `window` ("24h" or "7d"): `opened`, `fulfilled`, `cleared`, `reassigned`, `stale`,
     * `open_backlog`, `oldest_open_ms`, `median_ms` and `p95_ms` (time to fulfill), the `positions` it was owed under,
     * and `flags`. Only obligations whose note `sees` lets this reader open are counted; `pathOf(noteId)` gives a
     * note's path now (falling back to the path kept), and `holderOf(position)` the bot holding a position a review
     * named. Without `holderOf` a row is only ever its own `bot`'s, so one bot's summary reads that bot's rows alone: a
     * check-in asks for it every time (`serveBotCheck.js`, SUPA-322).
     */
    summary({ window = "24h", bot = null, position = null, at = now(), sees = () => true, pathOf = () => null, holderOf = null } = {}) {
      const span = LOG_WINDOWS[window];
      if (span === undefined) return { served: false, reason: "window" };
      prepare();
      const since = at - span;
      // Many rows are of one note: where it is now is looked up once.
      const paths = new Map();
      const pathNow = (noteId) => {
        if (!paths.has(noteId)) paths.set(noteId, pathOf(noteId));
        return paths.get(noteId);
      };
      const visible = (row) => {
        const path = (row.note_id ? pathNow(row.note_id) : null) ?? row.source_path ?? null;
        return typeof path === "string" && path !== "" && sees(path) === true;
      };
      const who = (row) => {
        const name = row.bot;
        if (["review", "comment"].includes(row.obligation_kind) && row.position && name === row.position) return holderOf?.(row.position) ?? name;
        return name;
      };
      const own = bot !== null && holderOf === null;
      // One bot's own rows are few and indexed. Everyone's are held between asks (`recentEvents.js`).
      const recent = own ? null : week.read(at);
      const events = own
        ? all(sql.exec("SELECT * FROM ws_obligation_events WHERE bot = ? AND at >= ? AND at <= ? ORDER BY at DESC LIMIT ?", bot, since, at, MAX_SUMMARY_ROWS))
        : recent.events.filter((row) => row.at >= since && row.at <= at);
      const open = own
        ? all(sql.exec("SELECT * FROM ws_obligation_open WHERE bot = ? ORDER BY opened_at LIMIT ?", bot, MAX_SUMMARY_ROWS))
        : all(sql.exec("SELECT * FROM ws_obligation_open ORDER BY opened_at LIMIT ?", MAX_SUMMARY_ROWS));
      const per = new Map();
      const of = (name) => {
        if (!per.has(name)) per.set(name, { bot: name, positions: new Set(), opened: 0, fulfilled: 0, cleared: 0, reassigned: 0, stale: 0, open_backlog: 0, oldest_open_ms: null, durations: [], kinds: {} });
        return per.get(name);
      };
      const wanted = (row) => (bot === null || who(row) === bot) && (position === null || row.position === position);
      for (const row of events) {
        if (!wanted(row) || !visible(row)) continue;
        const each = of(who(row));
        if (row.position) each.positions.add(row.position);
        each[row.event] += 1;
        if (row.event === "opened") each.kinds[row.obligation_kind] = (each.kinds[row.obligation_kind] ?? 0) + 1;
        if (row.event === "fulfilled" && Number.isFinite(Number(row.duration_ms))) each.durations.push(Number(row.duration_ms));
      }
      for (const row of open) {
        if (!wanted(row) || !visible(row) || Number(row.opened_at) > at) continue;
        const each = of(who(row));
        if (row.position) each.positions.add(row.position);
        each.open_backlog += 1;
        const age = at - Number(row.opened_at);
        if (each.oldest_open_ms === null || age > each.oldest_open_ms) each.oldest_open_ms = age;
      }
      const bots = [...per.values()].map((each) => {
        const sorted = each.durations.sort((a, b) => a - b);
        return { bot: each.bot, positions: [...each.positions].sort(), opened: each.opened, fulfilled: each.fulfilled, cleared: each.cleared, reassigned: each.reassigned, stale: each.stale, open_backlog: each.open_backlog, oldest_open_ms: each.oldest_open_ms, median_ms: median(sorted), p95_ms: percentile(sorted, 0.95), kinds: each.kinds };
      });
      // The baselines `overloaded` compares against: the median backlog and median time across the bots read here.
      const backlogBase = Math.max(1, median(bots.map((each) => each.open_backlog).sort((a, b) => a - b)) ?? 0);
      const timeBase = median(bots.map((each) => each.median_ms).filter((ms) => ms !== null).sort((a, b) => a - b));
      const splitters = splitCandidates(sql, at);
      for (const each of bots) {
        const flags = [];
        if (each.oldest_open_ms !== null && each.oldest_open_ms > STALLED_MS) flags.push("stalled");
        if (each.fulfilled === 0 && each.open_backlog > 0) flags.push("silent");
        const overloaded = (bots.length > 1 && each.open_backlog > 2 * backlogBase) || (timeBase !== null && timeBase > 0 && each.median_ms !== null && each.median_ms > OVERLOADED_MIN_MS && each.median_ms > 2 * timeBase);
        if (overloaded) flags.push("overloaded");
        if (overloaded && splitters.has(each.bot) && each.fulfilled > 0) flags.push("split");
        each.flags = flags;
      }
      bots.sort((a, b) => b.open_backlog - a.open_backlog || b.opened - a.opened || (a.bot < b.bot ? -1 : a.bot > b.bot ? 1 : 0));
      return { served: true, window, since, at, bots, truncated: (own ? events.length >= MAX_SUMMARY_ROWS : recent.dropped) || open.length >= MAX_SUMMARY_ROWS };
    },

    /** What was fulfilled or cleared in the week up to `at`, newest first, held between asks (`recentEvents.js`). */
    closedInWeek(at = now()) {
      prepare();
      const { events, since } = week.read(at);
      return events.filter((row) => row.at >= since && (row.event === "fulfilled" || row.event === "cleared")).reverse().sort((a, b) => b.at - a.at);
    },

    /** Forget events older than the keep window; the open rows and daily rollups stay. */
    prune(at = now()) {
      prepare();
      sql.exec("DELETE FROM ws_obligation_events WHERE at < ?", at - OBLIGATION_EVENTS_KEPT_MS);
    },
  };
  made.set(sql, store);
  return store;
}

/**
 * Bots whose largest backlog was more than twice that day's median across bots on each of the last `SPLIT_DAYS` UTC
 * days, while fulfilling something on at least one of them: work that keeps coming faster than one bot clears it.
 */
function splitCandidates(sql, at) {
  const first = dayOf(at - (SPLIT_DAYS - 1) * DAY_MS);
  const rows = all(sql.exec("SELECT bot, day, SUM(fulfilled) AS fulfilled, MAX(backlog_max) AS backlog FROM ws_obligation_days WHERE day >= ? AND day <= ? GROUP BY bot, day", first, dayOf(at)));
  const byDay = new Map();
  for (const row of rows) {
    if (!byDay.has(row.day)) byDay.set(row.day, []);
    byDay.get(row.day).push(row);
  }
  if (byDay.size < SPLIT_DAYS) return new Set();
  const heavy = new Map();
  const fulfilled = new Map();
  for (const day of byDay.values()) {
    const base = Math.max(1, median(day.map((row) => Number(row.backlog)).sort((a, b) => a - b)) ?? 0);
    for (const row of day) {
      if (day.length > 1 && Number(row.backlog) > 2 * base) heavy.set(row.bot, (heavy.get(row.bot) ?? 0) + 1);
      fulfilled.set(row.bot, (fulfilled.get(row.bot) ?? 0) + Number(row.fulfilled));
    }
  }
  return new Set([...heavy].filter(([name, days]) => days >= SPLIT_DAYS && (fulfilled.get(name) ?? 0) > 0).map(([name]) => name));
}

/** The object op: one reader's per-bot summary (`serve.js`). */
export const OBLIGATION_LOG_OP = "ws.obligations.log";

/**
 * Serve `ws.obligations.log` `{window, bot?, position?}` at this reader's clearance: only obligations in notes the
 * reader may open are counted, as the office and the owed list count (`orgLive.js`, `owedList.js`). A position a review
 * or a comment named is read as the bot holding it on the org chart now. `{served: false}` where the notes are not yet in
 * this object.
 *
 * @param {{sql: any, rows: any}} store
 * @param {{window?: string, bot?: string, position?: string}} fields
 * @param {{sees: (args: {path: string}) => boolean}} judge
 * @param {{seats?: () => Array<{id: string, kind?: string, actor?: string | null}>, now?: number}} deps
 */
export function serveObligationLog(store, fields, judge, { seats = () => [], now = Date.now() } = {}) {
  const window = typeof fields?.window === "string" ? fields.window : "24h";
  if (LOG_WINDOWS[window] === undefined) return { served: true, error: "bad_window" };
  const pick = (value) => (typeof value === "string" && value !== "" && value.length <= 128 ? value : null);
  let chart = null;
  // A person holds a position by account id, which no answer says: theirs reads as the position.
  const holderOf = (position) => {
    chart ??= new Map(seats().filter((seat) => seat?.id && seat.actor && seat.kind !== "human").map((seat) => [seat.id, seat.actor]));
    return chart.get(position) ?? null;
  };
  return obligationLog(store.sql).summary({
    window,
    bot: pick(fields?.bot),
    position: pick(fields?.position),
    at: now,
    sees: (path) => judge.sees({ path }) === true,
    pathOf: (noteId) => store.rows?.byNoteId?.(noteId)?.path ?? null,
    holderOf,
  });
}
