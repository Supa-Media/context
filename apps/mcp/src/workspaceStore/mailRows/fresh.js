/**
 * A bot's new mail in one note (SUPA-292): `fetch <note> { mail: "new" }` answered from the rows, so a check never reads
 * the whole note. The rule is `mail.cjs` `newFor`: lines after `since`, to `name` or to everyone, not `name`'s own.
 *
 * A read by path is answered only from rows made from the note as it is now (`noteAt`). Anything else is
 * `{ served: false }` and the caller reads the note: new mail is never missed because the rows were behind.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { MAIL_ROW_TABLES as T, PAGE, seqOf } from "./schema.js";
import { spoken } from "./words.js";
import { all, pageOf, walk } from "./walk.js";

const { EVERYONE } = mail;
/** The most new lines one answer carries, the newest ones: as `read_note`'s `mail` always has. */
export const NEW_LIMIT = 2 * PAGE;

/** The mail note at `path` as the rows hold it, or null: none there, none this reader may see, or rows behind it. */
export function noteAt(ctx, path) {
  if (path === "" || path.length > 1024) return null;
  const row = ctx.store.rows.byPath?.(path) ?? null;
  if (row === null || typeof row.noteId !== "string" || !ctx.sees({ note_id: row.noteId })) return null;
  const note = all(ctx.sql.exec(`SELECT note_id, chat, last_at, threads, joined, etag FROM ${T.notes} WHERE note_id = ?`, row.noteId))[0];
  return note !== undefined && ctx.store.objects?.head?.(`notes/${note.note_id}.md`)?.etag === note.etag ? note : null;
}

export function readNew(ctx, { name, since }) {
  const { note } = ctx;
  if (note === null || typeof name !== "string" || name === "" || name.length > 64) return { served: true, error: "invalid_request" };
  const from = Date.parse(since ?? "");
  const after = Number.isFinite(from) ? from : -1;
  const lines = walk(
    (cursor, limit) =>
      all(ctx.sql.exec(`SELECT seq AS at, id, thread, at AS sent, sender, recipient, kind, text, app, used, archived FROM ${T.messages} WHERE note_id = ? AND seq > ? AND seq < ? ORDER BY seq DESC LIMIT ?`, note.note_id, seqOf(after), cursor.at, limit)),
    { at: Number.MAX_SAFE_INTEGER },
  );
  // A line moved to an archive copy is no longer in this note to be new in it.
  const { items, more } = pageOf(lines, (line) => (line.sent > after && line.archived === null && line.sender !== name && (line.recipient === EVERYONE || line.recipient === name) ? line : null), NEW_LIMIT);
  ctx.uses(note.note_id);
  const threads = {};
  for (const { thread } of items) threads[thread] ??= all(ctx.sql.exec(`SELECT topic, state, waiting_on, since, closes_at, reason, closed_by FROM ${T.threads} WHERE id = ?`, thread))[0] ?? null;
  return {
    etag: note.etag,
    joined: JSON.parse(note.joined),
    read_through: note.last_at,
    more,
    threads: Object.fromEntries(Object.entries(threads).filter(([, thread]) => thread !== null).map(([id, thread]) => [id, { topic: thread.topic, ...ctx.stands(thread) }])),
    // Oldest first, as the note lists them.
    messages: items.reverse().map((line) => ({ message: line.id, thread: line.thread, at: line.sent, from: line.sender, to: line.recipient, kind: line.kind, text: spoken(line.text), app: line.app, used: line.used })),
  };
}
