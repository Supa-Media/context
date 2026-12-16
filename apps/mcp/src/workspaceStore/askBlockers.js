/**
 * A blocker recorded on an ask itself (Dev2, 2026-12-16: Workhorse "keeps reprocessing already blocked tasks"; the
 * blocker lives on the obligation, not in a bot's own store). When a bot finds an ask it owes can't move until someone
 * else acts, it says so once (`orient { for, check, work, block }`, the runner's `work blocked`), and the ask is kept
 * here as blocked: on its inbox row (`ws_bot_asks`, `botInbox.js`) and on every open obligation of that thread the bot
 * owes or handles (`ws_obligations`, `obligations.js`), so the Owed tab and the office read it too.
 *
 * A blocked ask reads as waiting, with its blocker, in the bot's work list (`orient/workList.js`), so no later run
 * spends a helper on it. It opens again by itself: at `until` (at most a day out, so an outside dependency is looked at
 * again), or when a newer line arrives in its thread (`botInbox.js` `add`, `obligations.js` `open`). A receipt still
 * clears the obligation as before; a blocker never clears anything.
 *
 * What it keeps: who it waits on (a name, at most 80 characters), until when, and when it was said. Never words.
 */

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The longest a blocker holds before the ask is looked at again. */
export const MAX_BLOCK_MS = 24 * 60 * 60 * 1000;
const COLUMNS = [["blocked_on", "TEXT"], ["blocked_until", "INTEGER"], ["blocked_at", "INTEGER"]];

/** Adds the blocker columns to `table` where they are missing. */
export function addBlockerColumns(sql, table) {
  const columns = all(sql.exec(`SELECT name FROM pragma_table_info('${table}')`)).map((column) => column.name);
  for (const [column, type] of COLUMNS) if (!columns.includes(column)) sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

/** The SQL that clears a row's blocker on an upsert whose `excluded.<atColumn>` is newer than the blocker. */
export function reopenSet(table, atColumn) {
  return COLUMNS.map(([column]) => `${column} = CASE WHEN excluded.${atColumn} > COALESCE(${table}.blocked_at, 0) THEN NULL ELSE ${table}.${column} END`).join(", ");
}

/** The blocker a row read at `now` carries, or null: `{owner, doneWhen, due}` as the work list reads one. */
export function blockerOf(row, now) {
  const until = Number(row?.blocked_until);
  if (!Number.isSafeInteger(until) || until <= now) return null;
  return { owner: typeof row.blocked_on === "string" && row.blocked_on !== "" ? row.blocked_on : null, doneWhen: null, due: until };
}

/** A blocker's fields as a caller gives them, checked, or null. */
export function blockFields({ on, until }, now) {
  const owner = typeof on === "string" ? on.trim().slice(0, 80) : "";
  if (owner === "" || !Number.isSafeInteger(until) || until <= now) return null;
  return { owner, until: Math.min(until, now + MAX_BLOCK_MS) };
}

/**
 * Record `bot`'s blocker on one ask of its inbox, named by the work key its check-in gave (`botInbox.js` `check`):
 * `[note_key, thread_key]` for an inbox row, `["position", position, note_id, thread]` for role mail. Only the open
 * obligations of that thread this bot owes or handles are blocked with it, never a person's or another bot's.
 *
 * @returns {boolean} whether anything was blocked
 */
export function blockAsk(sql, { bot, workKey, on, until, at }) {
  const fields = blockFields({ on, until }, at);
  if (fields === null || !Array.isArray(workKey) || !workKey.every((part) => typeof part === "string")) return false;
  let blocked = 0;
  let noteId = null;
  let thread = null;
  let position = null;
  if (workKey.length === 4 && workKey[0] === "position") {
    [, position, noteId, thread] = workKey;
  } else if (workKey.length === 2) {
    const row = all(sql.exec("SELECT rowid AS id, note_id, thread FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ?", bot, workKey[0], workKey[1]))[0];
    if (!row) return false;
    sql.exec("UPDATE ws_bot_asks SET blocked_on = ?, blocked_until = ?, blocked_at = ? WHERE rowid = ?", fields.owner, fields.until, at, row.id);
    blocked++;
    noteId = row.note_id;
    thread = row.thread ?? workKey[1];
  } else {
    return false;
  }
  if (typeof noteId === "string" && noteId !== "" && typeof thread === "string" && thread !== "" && hasObligations(sql)) {
    const where = position === null
      ? ["note_id = ? AND thread = ? AND receipt IS NULL AND (owed_by = ? OR handled_by = ?)", noteId, thread, bot, bot]
      : ["note_id = ? AND thread = ? AND receipt IS NULL AND position = ? AND (owed_by = ? OR handled_by = ?)", noteId, thread, position, bot, bot];
    const [clause, ...args] = where;
    const before = all(sql.exec(`SELECT COUNT(*) AS n FROM ws_obligations WHERE ${clause} AND opened_at <= ?`, ...args, at))[0]?.n ?? 0;
    sql.exec(`UPDATE ws_obligations SET blocked_on = ?, blocked_until = ?, blocked_at = ? WHERE ${clause} AND opened_at <= ?`, fields.owner, fields.until, at, ...args, at);
    blocked += Number(before);
  }
  return blocked > 0;
}

/** The blocker of the open role-mail obligation behind one position ask, or null. */
export function positionBlocker(sql, { noteId, thread, position }, now) {
  if (!hasObligations(sql)) return null;
  const rows = all(sql.exec("SELECT blocked_on, blocked_until FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ? AND position = ? AND receipt IS NULL", noteId, thread, position));
  for (const row of rows) {
    const blocker = blockerOf(row, now);
    if (blocker) return blocker;
  }
  return null;
}

function hasObligations(sql) {
  const columns = all(sql.exec("SELECT name FROM pragma_table_info('ws_obligations')")).map((column) => column.name);
  return columns.includes("blocked_until");
}
