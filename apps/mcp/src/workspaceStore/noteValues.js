// The notes holding a value, for the columns an app offers as a filter
// (packages/sdk/offers.js), so a short list on another app's page costs the
// rows it finds and not its folder. The note index marks a changed note in the
// save itself and reads it here before the next answer (noteIndex.js), so a
// save writes nothing more. Derived data: dropping it only costs a rebuild.
import { hasTable } from "./hasTable.js";
import { queryProperties } from "../queryExtensions.js";

/** Raise it when what is kept for a note changes. Existing workspaces then fill it again, in steps. */
const SHAPE = 1;
/** Characters of a value kept. The whole value is compared after (noteQuery.js). */
const KEPT = 200;
/** Notes one value finds at most. More, and the folder is read as before. */
const MOST = 500;
/** Notes one ask reads while the list is first filled. */
const PAGE = 64;
const PAGES = 8;
/** A note whose properties didn't fit beside it. It may hold anything, so every answer looks at it. */
const UNKNOWN = "";

const kept = (value) => value.slice(0, KEPT);

export function noteValues(sql, columns) {
  if (!columns.length) {
    // Changes go unheard while no app offers a filter, so the next one starts over.
    return { schema: () => hasTable(sql, "ws_value_build") && sql.exec("UPDATE ws_value_build SET revision = '' WHERE id = 1 AND revision <> ''"),
      update() {}, forget() {}, find: () => null };
  }
  const revision = JSON.stringify([SHAPE, ...[...columns].sort()]);

  function schema() {
    sql.exec("CREATE TABLE IF NOT EXISTS ws_note_values (field TEXT, value TEXT, key TEXT, PRIMARY KEY (field, value, key)) WITHOUT ROWID");
    sql.exec("CREATE INDEX IF NOT EXISTS ws_note_values_key ON ws_note_values (key)");
    sql.exec("CREATE TABLE IF NOT EXISTS ws_value_build (id INTEGER PRIMARY KEY, revision TEXT, cursor TEXT)");
    // Every note is read from its facts, once. No cursor: what was kept in another shape goes first.
    sql.exec(`INSERT INTO ws_value_build (id, revision, cursor) VALUES (1, ?, '')
      ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, cursor = NULL WHERE revision <> excluded.revision`, revision);
  }

  /** Keep what `json`, a note's facts, holds: null for a note whose facts didn't fit, undefined for one that is gone. */
  function update(key, json) {
    const next = new Map();
    if (json === null) next.set(UNKNOWN, "");
    else if (json !== undefined) {
      const properties = queryProperties(JSON.parse(json)?.properties) ?? {};
      for (const field of columns) {
        const value = Object.hasOwn(properties, field) ? properties[field] : undefined;
        if (typeof value === "string") next.set(field, kept(value));
      }
    }
    for (const { field, value } of sql.exec("SELECT field, value FROM ws_note_values INDEXED BY ws_note_values_key WHERE key = ?", key).toArray()) {
      if (next.get(field) === value) next.delete(field);
      else sql.exec("DELETE FROM ws_note_values WHERE field = ? AND value = ? AND key = ?", field, value, key);
    }
    for (const [field, value] of next) sql.exec("INSERT INTO ws_note_values (field, value, key) VALUES (?, ?, ?)", field, value, key);
  }

  /** Whether every note has been read here once. Takes its share of that where it hasn't. */
  function filled(apply) {
    let { cursor } = sql.exec("SELECT cursor FROM ws_value_build WHERE id = 1").toArray()[0];
    if (cursor === "done") return true;
    if (cursor === null) {
      const old = sql.exec("SELECT field, value, key FROM ws_note_values WHERE field >= '' ORDER BY field, value, key LIMIT 512").toArray();
      for (const row of old) sql.exec("DELETE FROM ws_note_values WHERE field = ? AND value = ? AND key = ?", row.field, row.value, row.key);
      if (old.length === 512) return false;
      cursor = "";
    }
    for (let page = 0; page < PAGES && cursor !== "done"; page++) {
      const rows = sql.exec(`SELECT i.key, i.etag, f.etag AS parsed, f.whole, f.props FROM ws_project_index i
        LEFT JOIN ws_facts f ON f.key = i.key WHERE i.key > ? ORDER BY i.key LIMIT ${PAGE}`, cursor).toArray();
      for (const row of rows) {
        if (row.etag === row.parsed) update(row.key, Number(row.whole) === 1 ? row.props : null);
        else apply(row.key);
      }
      cursor = rows.length < PAGE ? "done" : rows.at(-1).key;
    }
    sql.exec("UPDATE ws_value_build SET cursor = ? WHERE id = 1", cursor);
    return cursor === "done";
  }

  /** Where the notes that may hold this value are now, `[{path, noteId}]`, or null where the folder has to be read. Nobody's access is looked at here. */
  function find(field, value, apply) {
    if (!columns.includes(field) || !filled(apply)) return null;
    const keys = sql.exec(`SELECT key FROM (SELECT key FROM ws_note_values WHERE field = ? AND value = ? LIMIT ${MOST + 1})
      UNION SELECT key FROM (SELECT key FROM ws_note_values WHERE field = '' AND value = '' LIMIT ${MOST + 1})`, field, kept(value)).toArray();
    if (keys.length > MOST) return null;
    // A note's row names its key, or only its ID: `notes/<id>.md`.
    return sql.exec(`SELECT r.path, r.note_id AS noteId FROM json_each(?1) k CROSS JOIN ws_rows r INDEXED BY ws_search_rows_key
        ON r.storage_key = k.value WHERE r.gone = 0 AND r.kind = 'file'
      UNION ALL SELECT r.path, r.note_id AS noteId FROM json_each(?1) k CROSS JOIN ws_rows r INDEXED BY ws_rows_note
        ON r.note_id = substr(k.value, 7, length(k.value) - 9) WHERE r.storage_key IS NULL AND r.gone = 0 AND r.kind = 'file'`,
    JSON.stringify(keys.map((row) => row.key))).toArray();
  }

  function forget() {
    sql.exec("DELETE FROM ws_note_values");
    sql.exec("UPDATE ws_value_build SET cursor = '' WHERE id = 1");
  }

  return { schema, update, find, forget };
}
