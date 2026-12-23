/**
 * Which mail notes are next to be tidied (SUPA-292, `docs/decisions/note-mail-rows.md`, "Old threads leave by
 * themselves"): the notes whose live thread rows say a thread closed a week ago or more. Asked by the gateway behind an
 * owner's Agent Mail (`live/mailTidy.js`), which does the moving; this only picks, so nothing lists every mail note or
 * reads one to find out.
 *
 * One ask in `TIDY_GAP_MS` gets an answer, for the whole workspace, so two open pages never tidy at once. A note that
 * was handed out and has not changed since could not be tidied (a thread kept for its short id, a refused save): it
 * waits a day, and the others go first.
 */

import { CLOSED_FOR_MS, isAgentMailNote } from "../../mail/archive.js";

/** The least time between two batches in one workspace. */
export const TIDY_GAP_MS = 60_000;
/** Notes in a batch: what production has always carried (`tools/mailArchive.js` `DEFAULT_LIMIT`). */
export const TIDY_NOTES = 2;
/** How long a note that did not change when tidied is left alone. */
export const TIDY_RETRY_MS = 24 * 60 * 60 * 1000;
/** Old threads one ask looks through, longest closed first. */
const LOOK = 5_000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const LAST = "tidied";
const TRIED = "tidy:";

/** `{ served: true, ok: true, paths }` for an owner, `paths` empty when nothing is due or the last batch is too recent. */
export function nextToTidy(sql, { rows, objects, ready, now }, fields, judge) {
  if (fields?.scope !== "private") return { served: true, ok: false, reason: "owner" };
  const none = { served: true, ok: true, paths: [] };
  const at = now();
  const last = Number(all(sql.exec("SELECT value FROM ws_mail_fill WHERE name = ?", LAST))[0]?.value ?? 0);
  // Until every note has been read, the rows do not say what is old. A clock that went back is not waited on.
  if (!ready() || (last <= at && at - last < TIDY_GAP_MS)) return none;
  const keep = (name, value) => sql.exec("INSERT INTO ws_mail_fill (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, value);
  keep(LAST, String(at));

  const tried = new Map();
  for (const { name, value } of all(sql.exec("SELECT name, value FROM ws_mail_fill WHERE name > 'tidy:' AND name < 'tidy;'"))) {
    const [when, etag] = value.split(" ");
    if (at - Number(when) < TIDY_RETRY_MS) tried.set(name.slice(TRIED.length), etag);
    else sql.exec("DELETE FROM ws_mail_fill WHERE name = ?", name);
  }
  const paths = [];
  const old = sql.exec(
    "SELECT note_id FROM ws_mail_threads WHERE archived IS NULL AND (CASE WHEN state = 'closed' THEN since ELSE closes_at END) <= ? ORDER BY CASE WHEN state = 'closed' THEN since ELSE closes_at END LIMIT ?",
    at - CLOSED_FOR_MS, LOOK,
  );
  for (const noteId of new Set(all(old).map((row) => row.note_id))) {
    if (paths.length >= TIDY_NOTES) break;
    const row = rows.byNoteId(noteId);
    if (!row || !isAgentMailNote(row.path) || row.path.startsWith("tex/") || !judge.sees(row)) continue;
    const etag = objects.head(`notes/${noteId}.md`)?.etag;
    if (etag === undefined || tried.get(noteId) === etag) continue;
    keep(`${TRIED}${noteId}`, `${at} ${etag}`);
    paths.push(row.path);
  }
  return { ...none, paths };
}
