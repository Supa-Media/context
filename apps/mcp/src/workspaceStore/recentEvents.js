/**
 * The last days of an append-only event log, held in memory so an open page doesn't read them again every minute.
 *
 * The bots page asks once a minute while it is open. Each ask read a week of `ws_obligation_events` and a month of
 * `ws_bot_events`, about 44,000 rows (@supa, 2026-12-26), and the scorecards stopped at 20,000, keeping the oldest
 * 20,000 and so left out the newest. Here the first ask after a start reads the window once, and each later one reads
 * only the rows written since, by `seq`.
 *
 * Only for a log whose rows are added and pruned, never changed. The rows are held as they were written; who may see
 * one is judged by the caller on every ask, never kept here. Names and paths repeat, so each is held once.
 */

/**
 * The most events held for one log, the newest kept. Measured at up to 260 bytes each with every value its own, so 20 MB
 * of the object's 128 at most. @supa wrote 17,500 obligation events in a week (2026-12-26).
 */
export const MAX_RECENT_EVENTS = 75_000;
/** How many rows one statement hands over, so a fill never holds a second whole copy. */
const PAGE = 5000;
/** Events that left the window are dropped this often, not on every ask. */
const TRIM_MS = 60 * 60 * 1000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * A reader over one log: `read(at)` answers `{events, since, dropped}`, every event of the last `span` ms in the order
 * it was written, each an object of `columns` with `at` a number. `dropped` says some of the window did not fit.
 *
 * @param {any} sql
 * @param {{table: string, columns: readonly string[], span: number, keep?: (row: any) => boolean, max?: number}} log
 */
export function recentEvents(sql, { table, columns, span, keep = () => true, max = MAX_RECENT_EVENTS }) {
  const names = [...new Set(["seq", "at", ...columns])].join(", ");
  let held = null;

  /** Whether the last row read is still there as it was: not after a restored copy, or a write that was undone. */
  const holds = () => held.last === 0 || Number(all(sql.exec(`SELECT at FROM ${table} WHERE seq = ?`, held.last))[0]?.at) === held.lastAt;

  function start(since) {
    // The first row of the window by `seq`. A row can be dated before the one written ahead of it, so not by `at`.
    const first = all(sql.exec(`SELECT MIN(seq) AS seq FROM ${table} WHERE at >= ?`, since))[0]?.seq;
    const before = all(sql.exec(`SELECT seq, at FROM ${table} WHERE seq < ? ORDER BY seq DESC LIMIT 1`, first ?? Number.MAX_SAFE_INTEGER))[0];
    held = { since, trimmed: since, last: Number(before?.seq ?? 0), lastAt: Number(before?.at ?? 0), events: [], words: new Map(), newestDropped: null };
  }

  function catchUp() {
    const word = (value) => {
      if (typeof value !== "string") return value ?? null;
      if (!held.words.has(value)) held.words.set(value, value);
      return held.words.get(value);
    };
    for (;;) {
      const rows = all(sql.exec(`SELECT ${names} FROM ${table} WHERE seq > ? ORDER BY seq LIMIT ?`, held.last, PAGE));
      for (const row of rows) {
        held.last = Number(row.seq);
        held.lastAt = Number(row.at);
        if (held.lastAt < held.since || !keep(row)) continue;
        const event = { at: held.lastAt };
        for (const column of columns) if (column !== "at") event[column] = word(row[column]);
        held.events.push(event);
      }
      if (held.events.length > max) {
        // Rows can be out of time order, so the flag lasts until the newest one let go has left the window.
        const over = held.events.length - max;
        for (const event of held.events.slice(0, over)) held.newestDropped = Math.max(held.newestDropped ?? event.at, event.at);
        held.events = held.events.slice(over);
      }
      if (rows.length < PAGE) return;
    }
  }

  /** Let go of what left the window, and of the words only it used. */
  function trim(since) {
    held.events = held.events.filter((event) => event.at >= since);
    held.since = held.trimmed = since;
    held.words = new Map();
    for (const event of held.events) for (const value of Object.values(event)) if (typeof value === "string") held.words.set(value, value);
  }

  return {
    read(at) {
      const since = at - span;
      if (held === null || since < held.since || !holds()) start(since);
      catchUp();
      if (since - held.trimmed >= TRIM_MS) trim(since);
      return { events: held.events, since, dropped: held.newestDropped !== null && held.newestDropped >= since };
    },
  };
}
