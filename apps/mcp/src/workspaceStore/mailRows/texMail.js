/**
 * What of a Tex-held position's mail its person is shown (`../texInbox.js`): nothing Tex has or finished, only what was
 * handed to them and what waited there from before Tex had an inbox. That is shown in their own chat with that side
 * (`sameChat.js` folds the two), so everyone is listed once. The rest stays in the position's mail note, and in search.
 */

import { obligations } from "../obligations.js";
import { TEX } from "../texInbox.js";
import { pairOf } from "./sameChat.js";
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all } from "./walk.js";

const list = (values) => JSON.stringify([...values]);

/** Whether a chat, as its row is kept, is mail to or from one of the reader's Tex positions. */
const isTexNote = (reader, note) => note.chat !== note.note_id && (pairOf(note.chat)?.some((side) => reader.texSeats.has(side)) ?? false);

/**
 * The threads of a note that are the person's though they went to a position Tex holds: `[{ id, last_at, waits }]`, `waits`
 * where it still stands waiting on that position.
 */
export function passedTo(ctx, noteId) {
  const { sql, reader, now } = ctx;
  if (reader.texSeats.size === 0) return [];
  obligations(sql);
  const kept = all(
    sql.exec(
      `SELECT thread, MAX(via = 'returned' OR (receipt IS NULL AND handled_by <> ?)) AS theirs FROM ws_obligations
        WHERE source = 'mail' AND note_id = ? AND position IN (SELECT value FROM json_each(?)) GROUP BY thread`,
      TEX, noteId, list(reader.texSeats),
    ),
  );
  const theirs = new Map(kept.map((row) => [`${noteId}:${row.thread}`, row.theirs === 1]));
  const waiting = all(
    sql.exec(`SELECT id FROM ${T.threads} WHERE note_id = ? AND state = 'waiting' AND waiting_on IN (SELECT value FROM json_each(?)) AND (closes_at IS NULL OR closes_at > ?)`, noteId, list(reader.texForms), now),
  ).map((row) => row.id);
  // A wait nothing was routed for is from before, or was never Tex's: it is the person's.
  for (const id of waiting) if (!theirs.has(id)) theirs.set(id, true);
  const ids = [...theirs].filter(([, yes]) => yes).map(([id]) => id);
  if (ids.length === 0) return [];
  const waits = new Set(waiting);
  return all(sql.exec(`SELECT id, note_id, archived, last_at FROM ${T.threads} WHERE id IN (SELECT value FROM json_each(?))`, list(ids)))
    .filter((row) => ctx.sees(row))
    .map((row) => ({ id: row.id, last_at: row.last_at, waits: waits.has(row.id) }));
}

/** A chat's notes less what is Tex's: a Tex position's note is as new as the newest thread shown of it, and out with none. */
export function withoutTexMail(ctx, notes) {
  if (ctx.reader.texSeats.size === 0) return notes;
  return notes.flatMap((note) => {
    if (!isTexNote(ctx.reader, note)) return [note];
    const shown = ctx.passedTo(note.note_id);
    if (shown.length === 0) return [];
    return [{ ...note, last_at: Math.max(...shown.map((each) => each.last_at)), only: new Set(shown.map((each) => each.id)) }];
  });
}
