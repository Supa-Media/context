/**
 * What a note says of itself (its properties, heading and first paragraph),
 * kept one row a note beside the note's own row, so a screen asks for the notes
 * it shows. It was one record for the whole workspace, read and parsed whole to
 * draw a folder of twenty.
 *
 * A fact is read only through its note's row, at the version that row names, and
 * the database takes it away with the words it was read from: in the same
 * statement, whoever wrote it.
 */

const OF = (row) => `fact.scope = ${row}.scope AND fact.ws = ${row}.ws AND fact.path = ${row}.path`;

/** The rows a question picks, as `[row, fact or null]`, with whether the list they come from is whole. */
const answer = (from, where = "1") => `SELECT json_object('listedComplete', json_extract(l.meta, '$.listedComplete'), 'notes', json((
    SELECT json_group_array(json_array(json(r.json), json(f.json))) FROM ${from}
      LEFT JOIN fact f ON f.scope = r.scope AND f.ws = r.ws AND f.path = r.path AND f.etag = json_extract(r.json, '$.etag')
      WHERE r.scope = l.scope AND r.ws = l.ws AND ${where}
  ))) AS found FROM list l WHERE l.scope = ? AND l.ws = ?`;

const SLASHES = "length(r.path) - length(replace(r.path, '/', ''))";

const NEWEST = `(SELECT * FROM row WHERE scope = ? AND ws = ? AND path >= ? AND path < ? AND path LIKE '%.md'
      AND NOT (path >= ? AND path < ?) AND (? OR '/' || path NOT LIKE '%/mail/%')
      ORDER BY json_extract(json, '$.updatedAt') DESC LIMIT ?) r`;

const UNREAD = `(SELECT row.* FROM row LEFT JOIN fact USING (scope, ws, path)
      WHERE row.scope = ? AND row.ws = ? AND fact.path IS NULL AND row.path > ?
      AND json_extract(row.json, '$.body') = 1 AND json_extract(row.json, '$.encrypted') IS NOT 1 LIMIT ?) r`;

export const FACT_STATEMENTS = Object.freeze({
  createFact: `CREATE TABLE IF NOT EXISTS fact (
    scope TEXT NOT NULL, ws TEXT NOT NULL, path TEXT NOT NULL, etag TEXT NOT NULL, json TEXT NOT NULL,
    PRIMARY KEY(scope, ws, path)) WITHOUT ROWID`,
  factRowGone: `CREATE TRIGGER IF NOT EXISTS fact_row_gone AFTER DELETE ON row BEGIN
    DELETE FROM fact WHERE ${OF("old")}; END`,
  factRowChanged: `CREATE TRIGGER IF NOT EXISTS fact_row_changed AFTER UPDATE ON row BEGIN
    DELETE FROM fact WHERE ${OF("new")} AND (etag IS NOT json_extract(new.json, '$.etag')
      OR json_extract(new.json, '$.body') IS NOT 1 OR json_extract(new.json, '$.encrypted') IS 1); END`,
  factBodyGone: `CREATE TRIGGER IF NOT EXISTS fact_body_gone AFTER DELETE ON body WHEN old.slot = 'current' BEGIN
    DELETE FROM fact WHERE ${OF("old")}; END`,

  // The one record an app before this kept, taken apart here rather than read by it.
  adoptFacts: `INSERT OR IGNORE INTO fact(scope, ws, path, etag, json)
    SELECT r.scope, r.ws, r.path, json_extract(e.value, '$.etag'), json_extract(e.value, '$.note')
    FROM list l CROSS JOIN body b ON b.scope = l.scope AND b.ws = l.ws AND b.slot = 'lists' AND b.path = 'notes.json'
    JOIN json_each(CASE WHEN json_valid(b.text) THEN b.text ELSE '{}' END, '$.notes') e
    CROSS JOIN row r ON r.scope = b.scope AND r.ws = b.ws AND r.path = json_extract(e.value, '$.note.path')
    WHERE json_extract(CASE WHEN json_valid(b.text) THEN b.text ELSE '{}' END, '$.v') = 1
      AND json_type(e.value, '$.note') = 'object'
      AND json_extract(r.json, '$.etag') = json_extract(e.value, '$.etag')
      AND json_extract(r.json, '$.body') = 1 AND json_extract(r.json, '$.encrypted') IS NOT 1`,
  dropFact: "DELETE FROM fact WHERE scope = ? AND ws = ? AND path = ? RETURNING 1",
  // By its key: a scan would pass every note's words, at every opening.
  dropLists: "DELETE FROM body WHERE (scope, ws, slot, path) IN (SELECT scope, ws, 'lists', 'notes.json' FROM list)",

  // Only for the version the list still names: a slow reading cannot bring back what has gone.
  putFacts: `INSERT OR REPLACE INTO fact(scope, ws, path, etag, json)
    SELECT r.scope, r.ws, r.path, json_extract(e.value, '$.etag'), json_extract(e.value, '$.note')
    FROM json_each(?) e CROSS JOIN row r ON r.scope = ? AND r.ws = ? AND r.path = json_extract(e.value, '$.path')
    WHERE json_extract(r.json, '$.etag') = json_extract(e.value, '$.etag')
      AND json_extract(r.json, '$.body') = 1 AND json_extract(r.json, '$.encrypted') IS NOT 1`,

  // `[from, to, slashes, names]`: a folder's part of the alphabet, how many slashes deep, and the names
  // ("/about.md/README.md/") that count one deeper.
  notesWithin: answer(
    "json_each(?) asked CROSS JOIN row r",
    `r.path >= json_extract(asked.value, '$[0]') AND r.path < json_extract(asked.value, '$[1]')
      AND (${SLASHES} <= json_extract(asked.value, '$[2]') OR (${SLASHES} = json_extract(asked.value, '$[2]') + 1
        AND instr(json_extract(asked.value, '$[3]'), '/' || replace(r.path, rtrim(r.path, replace(r.path, '/', '')), '') || '/') > 0))`,
  ),
  notesAt: answer("json_each(?) asked CROSS JOIN row r", "r.path = asked.value"),
  notesNewest: answer(NEWEST),
  notesTyped: answer("row r", "lower(trim(json_extract(f.json, '$.properties.type'))) IN (?, ?)"),
  notesTagged: answer(
    "row r",
    "(json_array_length(f.json, '$.inlineTags') > 0 OR json_extract(f.json, '$.properties.tags') IS NOT NULL)",
  ),
  // Words on this device that nothing has been read out of yet.
  notesUnread: answer(UNREAD),
});
