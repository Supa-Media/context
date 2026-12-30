/**
 * Turning one note into the rows that answer a search about it.
 *
 * ## Why this lives in the gateway and not the control plane
 *
 * The gateway already owns search: `visible.js` is the one implementation that
 * `search_notes`, the ChatGPT-dialect `search` and the console all run, because
 * "a second path is a second place for a visibility bug". A D1 projection built
 * in the control plane and queried in the gateway would be exactly that second
 * path — two codebases agreeing about what a chunk is, what a field weight
 * means, and which table a private note belongs in, with nothing running both.
 *
 * So the control plane provisions the database and deletes it, and everything
 * that decides *content* is here. It costs the control plane's backfill the
 * ability to run long — which is fine, because the R2 index already solves that
 * with bounded passes behind the response, and this rides the same mechanism.
 *
 * ## What a note becomes
 *
 * One `notes` row, and one `*_fts` row per chunk. Chunks overlap, and the
 * overlap is not a nicety: a phrase straddling a boundary would be in neither
 * chunk as a phrase, so a two-word search for it would miss — a false negative
 * caused purely by where the arithmetic fell.
 *
 * **The 2,048-character cap does not exist here.** `NOTE_INDEX_CHAR_CAP` is the
 * R2 index's, forced by having to parse a whole shard into a 128MB heap; a row
 * per chunk has no such ceiling. The search-performance note calls that cap the
 * largest remaining source of a search that does not find something that is
 * there, and this is where it goes away.
 *
 * ## Which table
 *
 * A note's effective visibility decides, and the split is for **corpus
 * statistics**, not access — see `docs/decisions/search.md`. The visibility
 * recorded here is `privacy.md` as it was at index time and may be stale, so
 * `canSee` still filters every result before it leaves.
 */

import { CODE_RESULT_TAG, isCodeResult } from "../../privacy/strangerNotes.js";
import { extractFields } from "../indexer.js";
import { fileNameOf, indexName } from "../noteName.js";

/**
 * Characters per chunk, and the overlap between them.
 *
 * D1's row limit is 2MB, so this is far below any hard constraint; the number
 * is chosen for *ranking* rather than for storage. BM25 normalizes by document
 * length, and a "document" here is a chunk — so an enormous chunk buries a term
 * that a small one would rank highly, and a tiny one makes every chunk look
 * dense. Four thousand characters is roughly a long section of a note.
 */
export const CHUNK_CHARS = 4_000;
export const CHUNK_OVERLAP = 200;

/**
 * Split text into overlapping chunks.
 *
 * Always at least one chunk, even for empty text: a note with no body still has
 * a title and a path worth matching, and a note with zero rows would be a note
 * that exists in `notes` and cannot be found.
 */
export function chunkText(text, size = CHUNK_CHARS, overlap = CHUNK_OVERLAP) {
  if (typeof text !== "string" || text.length === 0) return [""];
  if (text.length <= size) return [text];
  // At least one character of stride whatever the arguments, so a mistaken
  // overlap is a slow index rather than a loop that never ends.
  const stride = Math.max(1, size - Math.max(0, overlap));
  const chunks = [];
  for (let start = 0; start < text.length; start += stride) {
    chunks.push(text.slice(start, start + size));
    if (start + size >= text.length) break;
  }
  return chunks;
}

/**
 * The rows one note becomes.
 *
 * @param {string} path bucket-relative, e.g. `1-projects/foo.md`
 * @param {{version: string, uploaded: string|null, visibility: "private"|"team", content: string}} note
 * @returns {{note: object, chunks: object[]}}
 */
export function projectNote(path, note, { folderNames = false } = {}) {
  const { version, uploaded = null, visibility, content } = note;
  const fields = extractFields(path, content);

  // Chunked on the BODY only. Title, headings and tags are small, bounded, and
  // the highest-weighted fields — repeating them on every chunk is what lets a
  // hit deep in a long note still carry the note's title into the ranking, and
  // costs a few hundred bytes per chunk to do it.
  const bodies = chunkText(fields.body);
  // A saved code result is a stranger's words, and a row of the index is all some answers see of it: the tag says so on
  // every chunk, wherever the note is moved and whatever it is called (`privacy/strangerNotes.js`).
  const tags = [...fields.tags, ...(isCodeResult(path, content) ? [CODE_RESULT_TAG] : [])].join(" ");
  // The file's own name is a heading too, so "llc formation" finds `llc-formation.md` whose first heading says
  // something else (the search revamp, 2026-11-04). The title is the first heading where there is one; the name
  // is otherwise nowhere in the index, since `path` is UNINDEXED. With `folderNames`, a note goes by the
  // names of its folders too (`indexName`, `noteName.js`): only for an index that projects a moved note again, as the workspace object's
  // does. The search database rewrites a moved note's path alone (`follow.js`), so it would keep the old folder's name.
  const name = folderNames ? indexName(path) : fileNameOf(path);
  const headings = name && name !== fields.title ? [name, fields.headings].filter(Boolean).join("\n") : fields.headings;

  const chunks = bodies.map((body, ord) => ({
    path,
    ord,
    title: fields.title,
    headings,
    tags,
    body,
  }));

  return {
    note: {
      path,
      version,
      visibility,
      title: fields.title,
      uploaded,
      chunks: chunks.length,
      indexed_at: new Date().toISOString(),
    },
    chunks,
  };
}

/** The FTS table a visibility's rows live in. */
export const FTS_TABLE = {
  private: "notes_private_fts",
  team: "notes_team_fts",
};

/**
 * The FTS table one visibility's chunks belong in, or `undefined`.
 *
 * A named function rather than `FTS_TABLE[visibility]`, and the two tiers
 * compared rather than looked up, because **a JavaScript object literal
 * answers for names nobody put in it**. `FTS_TABLE["constructor"]` is
 * `Object`, `FTS_TABLE["__proto__"]` is `Object.prototype`, and both are
 * truthy — so a `??` fallback never ran for them and `INSERT INTO ${table}`
 * interpolated `function Object() { [native code] }` into the statement. The
 * fail-closed rule `upsertStatements` states below was true of every
 * unknown name except the handful JavaScript supplies for free.
 *
 * Nothing could send one: `backfill.js` guards on these same three shapes,
 * and the write path's visibility comes from `effectiveVisibility`, which the
 * manifest parser holds to `team`, `private` or `@name` and throws on
 * anything else. Fixed anyway, because this is the function that decides
 * which tier's table a body lands in, and a decision point whose stated safe
 * failure is false for a class of inputs is one caller away from mattering.
 *
 * A group rule (`@supa-leads`) is narrower than `team` and wider than
 * `private`, and there are two tables, so it goes in the PRIVATE one — see
 * `upsertStatements` for why that is the safe side.
 */
export function ftsTableFor(visibility) {
  if (visibility === "private") return FTS_TABLE.private;
  if (visibility === "team") return FTS_TABLE.team;
  if (typeof visibility === "string" && visibility.startsWith("@")) return FTS_TABLE.private;
  return undefined;
}

/**
 * The statements that replace one note's rows, in order.
 *
 * **Delete from both tables, always.** A note whose visibility changed from
 * private to team has rows in the other table, and deleting only from the one
 * it now belongs to would leave the old rows behind — a private-tier copy of a
 * note that is now team, or worse, a team-tier copy of a note that has just
 * been made private, which the live `canSee` would filter but whose *terms*
 * would still shift a team caller's ranking. Two cheap deletes close that.
 *
 * Returned as `{sql, params}` pairs rather than executed, so the caller owns
 * batching and the budget — and so this is testable without a database.
 */
export function upsertStatements(path, projected) {
  const statements = [
    { sql: `DELETE FROM notes WHERE path = ?`, params: [path] },
    { sql: `DELETE FROM ${FTS_TABLE.private} WHERE path = ?`, params: [path] },
    { sql: `DELETE FROM ${FTS_TABLE.team} WHERE path = ?`, params: [path] },
    {
      sql: `INSERT INTO notes (path, version, visibility, title, uploaded, chunks, indexed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [
        projected.note.path,
        projected.note.version,
        projected.note.visibility,
        projected.note.title,
        projected.note.uploaded,
        projected.note.chunks,
        projected.note.indexed_at,
      ],
    },
  ];

  // A group rule is narrower than `team` and wider than `private`, and there
  // are two tables. It goes in the PRIVATE one: `tablesForTier` gives a
  // private-tier caller both tables and a team-tier caller only the team one,
  // so this keeps a group note out of every team caller's corpus statistics —
  // which is the whole reason the split exists — while leaving the owner the
  // fast path over their own notes. The alternative, indexing it nowhere, is
  // what the caller used to do by skipping it entirely, and that left the
  // note's old team-tier rows standing forever.
  const table = ftsTableFor(projected.note.visibility);
  // An unknown visibility is still a programming error, and the safe failure is
  // to index nothing rather than to guess a table — guessing `team` publishes a
  // private note's vocabulary to every member of the context. The two DELETEs
  // above have already run, so such a note is removed rather than stranded.
  if (table === undefined) return statements;

  for (const chunk of projected.chunks) {
    statements.push({
      sql: `INSERT INTO ${table} (path, ord, title, headings, tags, body)
            VALUES (?, ?, ?, ?, ?, ?)`,
      params: [chunk.path, chunk.ord, chunk.title, chunk.headings, chunk.tags, chunk.body],
    });
  }
  return statements;
}

/** Remove a note entirely — a delete, or the old half of a move. */
export function deleteStatements(path) {
  return [
    { sql: `DELETE FROM notes WHERE path = ?`, params: [path] },
    { sql: `DELETE FROM ${FTS_TABLE.private} WHERE path = ?`, params: [path] },
    { sql: `DELETE FROM ${FTS_TABLE.team} WHERE path = ?`, params: [path] },
  ];
}
