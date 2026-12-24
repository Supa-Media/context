/**
 * Two halves of a bot-to-bot conversation adopted by their one pair note (`mail/botPairs.js`, `tools/mailBotPairs.js`;
 * Dev2, 2026-12-16): what the object keeps about the old notes' mail moves to the new note, so nothing owed is lost and
 * nothing already told is told again.
 *
 *   `ws.mail.adopt { path, from: [old paths] }` → `{ served, ok, moved }` or `{ served, ok: false, reason }`
 *
 * Run by the merge after the pair note is made and before its merged mail is written:
 *
 * - **Owed and asked**: every row keyed by an old note's id moves to the pair note's (the bot inbox and its states,
 *   obligations and their receipts, position mail and its references, a linked task's watch, the bots' event log,
 *   urgency by path). Thread ids are the openers' times (`mail.cjs` `threadIdOf`), the same in the merged note, so each
 *   row still names its thread. Two rows that become one (the same bot and thread in both halves) keep the first.
 * - **Already told**: the watcher's marks for the pair note are set to the merged mail's newest line and newest join
 *   (`botMail.js` `ws_bot_mail`, `mailRedeliver.js` `ws_bot_mail_joins`), so writing the merged note wakes nobody.
 *
 * Only at the owner tier (`scope: "private"`), for notes that reader sees, and only from bot-folder mail into a pair
 * note, or an area's old mail note thread by thread into a pair or group note: the gateway's moves are the callers. Keeps ids, paths and times; never a message's words.
 */

import { isWorkspaceObjectKey } from "./api.js";
import { liveRowByPath } from "./rowsByPath.js";
import { botFolderMail, isBotPair, mergeMail } from "../mail/botPairs.js";
import { isGroupNote } from "../mail/botGroups.js";
import { isAreaMailNote } from "../mail/areaMail.js";
import { obligationId } from "./obligations.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const noteIdOf = (key) => /^notes\/([A-Za-z0-9-]{1,128})\.md$/.exec(key)?.[1] ?? null;

/** The tables and columns that name a note by id (`note_id`, or `note_key` for the inbox) and by path (`note`/`path`). */
const BY_ID = [
  { table: "ws_bot_asks", id: ["note_key", "note_id"], path: "note" },
  { table: "ws_ask_states", id: ["note_key", "note_id"], path: "note" },
  { table: "ws_bot_events", id: ["note_key"], path: "note" },
  { table: "ws_ask_until", id: ["note_id"], path: "note" },
  { table: "ws_position_mail", id: ["note_id"] },
  { table: "ws_mail_refs", id: ["note_id"] },
];

function tableHas(sql, table) {
  return all(sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", table)).length > 0;
}

function columnsOf(sql, table) {
  return all(sql.exec(`SELECT name FROM pragma_table_info('${table}')`)).map((row) => row.name);
}

/** The note at `path` the reader may see, as `{row, noteId, text}`, or null. */
function seenNote(store, judge, path) {
  const row = liveRowByPath(store.sql, path);
  if (row === null || row.kind !== "file" || typeof row.storageKey !== "string" || !isWorkspaceObjectKey(row.storageKey) || !judge.sees(row)) return null;
  const noteId = noteIdOf(row.storageKey);
  if (noteId === null) return null;
  const found = store.objects.get(row.storageKey, {});
  const text = found?.body === undefined ? "" : new TextDecoder().decode(found.body);
  return { row, noteId, text };
}

/** The column a table names a mail thread by, or null. */
const THREAD_COLUMNS = ["thread_key", "thread"];

/**
 * Moves the rows of `oldId` (and its `path:` key) to `newId`; a row that would collide is dropped. Answers the count.
 * With `threads`, only rows of those threads move, and a table that names no thread moves only with `rest` (the note's
 * own pair takes what is not any one thread's).
 */
export function moveRows(sql, oldId, oldPath, newId, newPath, { threads = null, rest = true } = {}) {
  let moved = 0;
  const only = Array.isArray(threads) ? threads : null;
  for (const { table, id, path } of BY_ID) {
    if (!tableHas(sql, table)) continue;
    const columns = columnsOf(sql, table);
    const threadColumn = THREAD_COLUMNS.find((each) => columns.includes(each)) ?? null;
    if (only !== null && threadColumn === null && !rest) continue;
    const pick = only !== null && threadColumn !== null ? ` AND ${threadColumn} IN (${only.map(() => "?").join(", ") || "NULL"})` : "";
    const picked = only !== null && threadColumn !== null ? only : [];
    for (const column of id.filter((each) => columns.includes(each))) {
      const keys = column === "note_key" ? [oldId, `path:${oldPath}`] : [oldId];
      for (const key of keys) {
        const before = all(sql.exec(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?${pick}`, key, ...picked))[0]?.n ?? 0;
        if (!before) continue;
        const setPath = path && columns.includes(path) ? `, ${path} = ?` : "";
        sql.exec(`UPDATE OR IGNORE ${table} SET ${column} = ?${setPath} WHERE ${column} = ?${pick}`, ...(setPath ? [newId, newPath] : [newId]), key, ...picked);
        // What could not move (the same bot and thread already in the pair note) is a duplicate of a row that did.
        sql.exec(`DELETE FROM ${table} WHERE ${column} = ?${pick}`, key, ...picked);
        moved += Number(before);
      }
    }
  }
  if (tableHas(sql, "ws_mail_urgency")) {
    const pick = only !== null ? ` AND thread IN (${only.map(() => "?").join(", ") || "NULL"})` : "";
    const picked = only ?? [];
    const n = all(sql.exec(`SELECT COUNT(*) AS n FROM ws_mail_urgency WHERE path = ?${pick}`, oldPath, ...picked))[0]?.n ?? 0;
    if (n) {
      sql.exec(`UPDATE OR IGNORE ws_mail_urgency SET path = ? WHERE path = ?${pick}`, newPath, oldPath, ...picked);
      sql.exec(`DELETE FROM ws_mail_urgency WHERE path = ?${pick}`, oldPath, ...picked);
      moved += Number(n);
    }
  }
  // An obligation's id names its note (`obligationId`), and its receipt names the obligation: both move together.
  if (tableHas(sql, "ws_obligations")) {
    for (const row of all(sql.exec("SELECT * FROM ws_obligations WHERE note_id = ?", oldId))) {
      if (only !== null && !only.includes(row.thread)) continue;
      const id = obligationId(row.source, newId, row.thread, row.owed_by);
      if (all(sql.exec("SELECT 1 FROM ws_obligations WHERE id = ?", id)).length) {
        sql.exec("DELETE FROM ws_obligations WHERE id = ?", row.id);
        continue;
      }
      sql.exec("UPDATE ws_obligations SET id = ?, note_id = ? WHERE id = ?", id, newId, row.id);
      if (tableHas(sql, "ws_obligation_receipts")) sql.exec("UPDATE ws_obligation_receipts SET obligation = ? WHERE obligation = ?", id, row.id);
      moved += 1;
    }
  }
  return moved;
}

function setMark(sql, table, noteId, mark) {
  if (mark === null) return;
  sql.exec(`CREATE TABLE IF NOT EXISTS ${table} (note_id TEXT PRIMARY KEY, last TEXT NOT NULL)`);
  sql.exec(`INSERT INTO ${table} (note_id, last) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET last = excluded.last`, noteId, mark);
}

/** `ws.mail.adopt`: see the head of this file. */
export function adoptMail(store, judge, fields) {
  if (fields?.scope !== "private") return { served: true, ok: false, reason: "owner" };
  const { path, from } = fields;
  if ((!isBotPair(path) && !isGroupNote(path)) || !Array.isArray(from) || from.length === 0 || from.length > 4) return { served: true, ok: false, reason: "shape" };
  const threads = fields.threads === undefined || fields.threads === null ? null : fields.threads;
  if (threads !== null && (!Array.isArray(threads) || threads.length > 2000 || !threads.every((each) => typeof each === "string" && each.length <= 64))) return { served: true, ok: false, reason: "shape" };
  const rest = fields.rest !== false;
  // From a bot's own folder mail (the pair move), or, thread by thread, from an area's old mail (`tools/mailAreas.js`).
  if (!from.every((old) => typeof old === "string" && (botFolderMail(old) !== null || (isAreaMailNote(old) && threads !== null)))) return { served: true, ok: false, reason: "shape" };
  const pair = seenNote(store, judge, path);
  const olds = from.map((old) => seenNote(store, judge, old));
  if (pair === null || olds.some((old) => old === null)) return { served: true, ok: false, reason: "not_found" };
  let moved = 0;
  for (const old of olds) moved += moveRows(store.sql, old.noteId, old.row.path, pair.noteId, pair.row.path, { threads, rest });
  // The newest line and join of the merged mail, already told where they first landed: told to nobody again.
  const merged = mergeMail([pair.text, ...olds.map((old) => old.text)]);
  setMark(store.sql, "ws_bot_mail", pair.noteId, merged.mailMark);
  setMark(store.sql, "ws_bot_mail_joins", pair.noteId, merged.joinMark);
  return { served: true, ok: true, moved };
}
