/**
 * Who made each live mock (projects/mock-comments-in-mail, option A, Steve Jobs 2026-12-06): a comment pinned on a
 * mock, or on an attached `.html` artifact, reaches the bot or person who made it, after the note's owner
 * (`commentRecipients.js`), so a mock made by one bot in a note another owns is not left unheard.
 *
 * The maker is the gateway's word, never the note's text and never a field a caller sends: the gateway records the
 * signer of the save that added the mock (`tools/notes/mockMaker.js`, the same signer a comment is written as), through
 * `ws.comments.maker`. A typed `by=` line in the note (option B) could be changed by anyone who may edit it.
 *
 * Kept per note: `inline:N` for the note's Nth closed `html-preview` fence, and `file` for a `.html` note itself (an
 * attached artifact, embedded elsewhere as `![[name.html]]`). The fences are renumbered whole when a save adds or
 * removes one, each keeping its maker by its HTML (`remap`), so a mock added above another does not take its maker.
 * A mock with none recorded (made before this, or in the app's editor) falls back to the note's owner.
 */

const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_mock_makers (note_id TEXT NOT NULL, embed TEXT NOT NULL, author TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (note_id, embed))"];

const NOTE_ID = /^[A-Za-z0-9-]{1,128}$/;
const EMBED = /^(?:inline:[1-9][0-9]{0,3}|file)$/;
/** Inline mocks one note keeps makers for; more is a note no one pins. */
const MAX_INLINE = 200;
const AUTHOR_MAX = 80;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** A signer as a comment's author line holds it ("Urkel", "@ada"), or null for anything else. */
function cleanAuthor(raw) {
  if (typeof raw !== "string") return null;
  const author = raw.trim();
  if (author === "" || author.length > AUTHOR_MAX || /[\u0000-\u001f\u007f\u2028\u2029:]/.test(author)) return null;
  return author;
}

/** @param {any} sql @param {{now?: () => number}} [deps] */
export function mockMakers(sql, { now = Date.now } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);

  /** The signer recorded for `embed` (`inline:N` or `file`) of a note, or null. */
  function of(noteId, embed) {
    if (!NOTE_ID.test(String(noteId)) || !EMBED.test(String(embed))) return null;
    const row = all(sql.exec("SELECT author FROM ws_mock_makers WHERE note_id = ? AND embed = ?", noteId, embed))[0];
    return typeof row?.author === "string" ? row.author : null;
  }

  /** A `.html` note was created by `author`. */
  function file(noteId, author) {
    const who = cleanAuthor(author);
    if (who === null || !NOTE_ID.test(String(noteId))) return false;
    sql.exec("INSERT INTO ws_mock_makers (note_id, embed, author, at) VALUES (?, 'file', ?, ?) ON CONFLICT(note_id, embed) DO NOTHING", noteId, who, now());
    return true;
  }

  /**
   * A save changed how many inline mocks a note has. `fences` is the new list in order, each `{from}`: the 1-based index
   * the same HTML had before the save, or null for a mock this save added. Each keeps the maker it had; an added one
   * is `author`'s. Makers of fences that are gone are dropped.
   */
  function remap(noteId, fences, author) {
    if (!NOTE_ID.test(String(noteId)) || !Array.isArray(fences)) return false;
    const who = cleanAuthor(author);
    const before = new Map(all(sql.exec("SELECT embed, author FROM ws_mock_makers WHERE note_id = ? AND embed LIKE 'inline:%'", noteId)).map((row) => [row.embed, row.author]));
    const next = fences.slice(0, MAX_INLINE).map((fence, at) => {
      const from = Number.isInteger(fence?.from) && fence.from > 0 ? before.get(`inline:${fence.from}`) ?? null : null;
      return [`inline:${at + 1}`, fence?.from == null ? who : from];
    });
    sql.exec("DELETE FROM ws_mock_makers WHERE note_id = ? AND embed LIKE 'inline:%'", noteId);
    const at = now();
    for (const [embed, maker] of next) {
      if (maker !== null) sql.exec("INSERT INTO ws_mock_makers (note_id, embed, author, at) VALUES (?, ?, ?, ?)", noteId, embed, maker, at);
    }
    return true;
  }

  return { of, file, remap };
}
