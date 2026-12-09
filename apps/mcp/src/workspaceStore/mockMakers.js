/**
 * Who made each live mock (projects/mock-comments-in-mail, option A, Steve Jobs 2026-12-06): a comment pinned on a
 * mock, or on an attached `.html` artifact, reaches the bot or person who made it, after the note's owner
 * (`commentRecipients.js`), so a mock made by one bot in a note another owns is not left unheard.
 *
 * The maker is the gateway's word, never the note's text and never a field a caller sends: the gateway records the
 * signer of the save that added the mock (`tools/notes/mockMaker.js`, the same signer a comment is written as), through
 * `ws.comments.maker`. A typed `by=` line in the note (option B) could be changed by anyone who may edit it.
 *
 * Kept per note: `html:<hash>` for an inline `html-preview` mock, by `mockHash` of its HTML, and `file` for a `.html`
 * note itself (an attached artifact, embedded elsewhere as `![[name.html]]`). A pin records the hash of the mock it was
 * made on, so it finds its mock's maker by that hash whatever number the mock has now (a mock added above it renumbers
 * the fences, never the pins; Workhorse's review of context#438). Each version of a mock keeps a row, so a pin made on an
 * older version still finds it; an edited mock takes its earlier version's maker (`mockMaker.js` pairs them), and a
 * replaced one is its new signer's. A mock with none recorded (made before this, or in the app's editor) falls back
 * to the note's owner. The `inline:N` rows kept by number in the first version are no longer read.
 */

const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_mock_makers (note_id TEXT NOT NULL, embed TEXT NOT NULL, author TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (note_id, embed))"];

const NOTE_ID = /^[A-Za-z0-9-]{1,128}$/;
const EMBED = /^(?:html:[0-9a-f]{8,64}|file)$/;
const HASH = /^[0-9a-f]{8,64}$/;
/** Mock versions one note keeps makers for, the newest; more is a note no one pins. */
const MAX_VERSIONS = 200;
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

  /** The signer recorded for `embed` (`html:<hash>` or `file`) of a note, or null. */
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
   * A save gave a note's inline mocks HTML they did not have: `fences`, each `{hash, from}`, is every new version, with
   * `from` the hash of the earlier version it edits (its maker is kept) or null for a mock this save made (`author`'s).
   * A version already recorded keeps its maker.
   */
  function versions(noteId, fences, author) {
    if (!NOTE_ID.test(String(noteId)) || !Array.isArray(fences)) return false;
    const who = cleanAuthor(author);
    const at = now();
    for (const fence of fences.slice(0, MAX_VERSIONS)) {
      if (!HASH.test(String(fence?.hash))) continue;
      const maker = fence.from == null ? who : HASH.test(String(fence.from)) ? of(noteId, `html:${fence.from}`) : null;
      if (maker !== null) sql.exec("INSERT INTO ws_mock_makers (note_id, embed, author, at) VALUES (?, ?, ?, ?) ON CONFLICT(note_id, embed) DO NOTHING", noteId, `html:${fence.hash}`, maker, at);
    }
    sql.exec(
      "DELETE FROM ws_mock_makers WHERE note_id = ? AND embed LIKE 'html:%' AND rowid NOT IN (SELECT rowid FROM ws_mock_makers WHERE note_id = ? AND embed LIKE 'html:%' ORDER BY at DESC, rowid DESC LIMIT ?)",
      noteId,
      noteId,
      MAX_VERSIONS,
    );
    return true;
  }

  return { of, file, versions };
}
