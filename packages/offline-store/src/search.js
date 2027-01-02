/**
 * Notes that carry every word of a search, found in the database: the phone read
 * every note's words into memory to answer one.
 *
 * Each word comes as `[like, glob]`. LIKE ignores the case of unaccented letters and
 * is quick; GLOB names every accented form of each letter and is slow, so it is asked
 * only of a note with more than plain letters in it. A body is kept as JSON, and its
 * own path must not answer for its words, so a likely one is looked at again inside.
 */
const WORDS = "substr(json_extract(b.text, '$.text'), 1, 200000)";

export const SEARCH_STATEMENTS = Object.freeze({
  searchNotes: `WITH word AS MATERIALIZED (
      SELECT json_extract(value, '$[0]') AS likely, json_extract(value, '$[1]') AS exact FROM json_each(?)
    ), note AS MATERIALIZED (
      SELECT r.path, json_extract(r.json, '$.etag') AS etag, json_extract(r.json, '$.updatedAt') AS at, json_extract(r.json, '$.encrypted') IS 1 AS sealed
      FROM row r WHERE r.scope = ? AND r.ws = ? AND json_extract(r.json, '$.body') = 1 AND r.path LIKE '%.md'
    )
    SELECT json_object('searched', (SELECT count(*) FROM note WHERE NOT sealed), 'encrypted', (SELECT count(*) FROM note WHERE sealed), 'found', json((
      SELECT json_group_array(json_array(path, etag, heading)) FROM (
        SELECT n.path, n.etag, json_extract(f.json, '$.heading') AS heading FROM note n
          CROSS JOIN body b ON b.scope = l.scope AND b.ws = l.ws AND b.slot = 'current' AND b.path = n.path
          LEFT JOIN fact f ON f.scope = l.scope AND f.ws = l.ws AND f.path = n.path AND f.etag = n.etag
          WHERE NOT n.sealed AND NOT EXISTS (SELECT 1 FROM word WHERE NOT (
            n.path LIKE likely OR n.path GLOB exact
            OR (b.text LIKE likely AND ${WORDS} LIKE likely)
            OR (length(CAST(b.text AS BLOB)) > length(b.text) AND ${WORDS} GLOB exact)))
          ORDER BY n.at DESC)
    ))) AS answer FROM list l WHERE l.scope = ? AND l.ws = ?`,
});
