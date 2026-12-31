// The notes holding a value, for the columns an app offers as a filter
// (packages/sdk/offers.js), so a short list on another app's page costs the
// rows it finds and not its folder. The note index marks a changed note in the
// save itself and reads it here before the next answer (noteIndex.js), so a
// save writes nothing more. Derived data: dropping it only costs a rebuild.
import { queryProperties } from "../queryExtensions.js";
import { ELSEWHERE, ELSEWHERE_INDEX } from "./moveLinks.js";
import { ReadLimit } from "./readLimit.js";

/** Raise it when what is kept for a note changes. Existing workspaces then read their notes again, in steps. */
const SHAPE = 2;
/** Characters of a value kept. The whole value is compared after (noteQuery.js). */
const KEPT = 200;
/** Notes one value finds at most. More, and the folder is read as before. Asked of the whole workspace there is no folder to read, so more are looked at. */
const MOST = 500;
const MOST_ANYWHERE = 2_000;
/** Notes one ask reads, and rows it writes, while the values are first kept: the ask shares a budget with every list. */
const STEP_NOTES = 512;
const STEP_WRITES = 600;
/** A note whose properties can't be told. It may hold anything, so every answer looks at it. */
const UNKNOWN = "";
/** What a note's facts are where they can't be told, and where the note is gone. */
export const UNTOLD = Symbol("untold");
export const GONE = Symbol("gone");

/** The note index's own column: the version a note's values were read at. A gateway from before this leaves it behind. */
export const VALUES_AT = "values_at";
const BEHIND = `CREATE INDEX IF NOT EXISTS ws_values_behind ON ws_project_index (key) WHERE ${VALUES_AT} IS NOT etag`;

const kept = (value) => value.slice(0, KEPT);

export function noteValues(sql, columns) {
  if (!columns.length) return { schema() {}, update() {}, forget() {}, stamp: () => null, find: () => null };
  const revision = JSON.stringify([SHAPE, ...[...columns].sort()]);
  let complete = false;

  function schema() {
    sql.exec("CREATE TABLE IF NOT EXISTS ws_note_values (field TEXT, value TEXT, key TEXT, PRIMARY KEY (field, value, key)) WITHOUT ROWID");
    sql.exec("CREATE INDEX IF NOT EXISTS ws_note_values_key ON ws_note_values (key)");
    sql.exec("CREATE TABLE IF NOT EXISTS ws_value_build (id INTEGER PRIMARY KEY, revision TEXT, cursor TEXT)");
    sql.exec(ELSEWHERE_INDEX);
  }

  /** Keep what a note's facts hold: their JSON, null for one that holds none (it is encrypted), `UNTOLD` or `GONE`. Rows written. */
  function update(key, json) {
    const next = new Map();
    if (json === UNTOLD) next.set(UNKNOWN, "");
    else if (typeof json === "string") {
      const properties = queryProperties(JSON.parse(json)?.properties) ?? {};
      for (const field of columns) {
        const value = Object.hasOwn(properties, field) ? properties[field] : undefined;
        if (typeof value === "string") next.set(field, kept(value));
      }
    }
    let written = 0;
    for (const { field, value } of sql.exec("SELECT field, value FROM ws_note_values INDEXED BY ws_note_values_key WHERE key = ?", key).toArray()) {
      if (next.get(field) === value) next.delete(field);
      else {
        sql.exec("DELETE FROM ws_note_values WHERE field = ? AND value = ? AND key = ?", field, value, key);
        written += 2;
      }
    }
    for (const [field, value] of next) sql.exec("INSERT INTO ws_note_values (field, value, key) VALUES (?, ?, ?)", field, value, key);
    return written + 2 * next.size;
  }

  /** Read one note of the index again. A note that can't be read stays findable, by every question. Rows written. */
  function reread(row, apply) {
    let json = Number(row.whole) === 1 ? row.props : UNTOLD;
    // Facts that didn't fit name no properties, so the note is read for them, once for each version.
    if (row.etag !== row.parsed || json === UNTOLD) {
      try {
        apply(row.key);
        return 4;
      } catch (error) {
        if (error instanceof ReadLimit) throw error;
        json = UNTOLD;
      }
    }
    const written = update(row.key, json);
    if (row.at === row.etag) return written;
    sql.exec(`UPDATE ws_project_index SET ${VALUES_AT} = etag WHERE key = ?`, row.key);
    return written + 1;
  }

  const rowsOf = (from, ...binds) => sql.exec(`SELECT i.key, i.etag, i.${VALUES_AT} AS at, f.etag AS parsed, f.whole, f.props
    FROM (${from}) i LEFT JOIN ws_facts f ON f.key = i.key ORDER BY i.key`, ...binds).toArray();

  const build = () => sql.exec("SELECT revision, cursor FROM ws_value_build WHERE id = 1").toArray()[0];
  const reached = (cursor) => sql.exec(`INSERT INTO ws_value_build (id, revision, cursor) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, cursor = excluded.cursor`, revision, cursor);

  /** What the index notes beside a note it reads. Nothing while the values kept are another list of columns', which may come back. */
  const stamp = (etag) => (build()?.revision === revision ? etag : null);

  /** Whether every note's values are kept as the note index has it. Takes its share of the reading where they aren't. */
  function filled(apply) {
    const held = build();
    let cursor = held?.revision === revision ? held.cursor : "";
    if (cursor !== "done") {
      // Before any note is read, so each is stamped as read for these columns.
      if (held?.revision !== revision) reached("");
      let notes = 0;
      let written = 0;
      while (cursor !== "done" && notes < STEP_NOTES && written < STEP_WRITES) {
        const rows = rowsOf(`SELECT key, etag, ${VALUES_AT} FROM ws_project_index WHERE key > ? ORDER BY key LIMIT 32`, cursor);
        for (const row of rows) written += reread(row, apply);
        notes += rows.length;
        cursor = rows.length < 32 ? "done" : rows.at(-1).key;
      }
      reached(cursor);
      if (cursor !== "done") return false;
    }
    // Made once every note is read, when it holds none of them.
    if (!complete) sql.exec(BEHIND);
    complete = true;
    // Notes the index took up without their values: an older gateway did, or one with no filter offered.
    const behind = rowsOf(`SELECT key, etag, ${VALUES_AT} FROM ws_project_index INDEXED BY ws_values_behind WHERE ${VALUES_AT} IS NOT etag LIMIT 64`);
    for (const row of behind) reread(row, apply);
    return behind.length < 64;
  }

  /** Where the notes that may hold this value are now, `[{path, noteId}]`, or null where the folder has to be read. Nobody's access is looked at here. */
  function find(folder, field, value, apply) {
    if (!columns.includes(field) || !filled(apply)) return null;
    // Asked of the whole workspace, a note kept elsewhere is in no index either, as in every workspace index.
    // A note here whose text is kept elsewhere is in no index, and a read of the folder says so.
    if (folder !== null && sql.exec(`SELECT 1 FROM ws_rows INDEXED BY ws_rows_elsewhere WHERE ${ELSEWHERE} AND path >= ? AND path < ? LIMIT 1`, folder + "/", folder + "0").toArray().length) return null;
    const most = folder === null ? MOST_ANYWHERE : MOST;
    const keys = sql.exec(`SELECT key FROM (SELECT key FROM ws_note_values WHERE field = ? AND value = ? LIMIT ${most + 1})
      UNION SELECT key FROM (SELECT key FROM ws_note_values WHERE field = '' AND value = '' LIMIT ${most + 1})`, field, kept(value)).toArray();
    if (keys.length > most) {
      if (folder === null) throw new ReadLimit("folder_too_large");
      return null;
    }
    // A note's row names its key, or only its ID: `notes/<id>.md`.
    return sql.exec(`SELECT r.path, r.note_id AS noteId FROM json_each(?1) k CROSS JOIN ws_rows r INDEXED BY ws_search_rows_key
        ON r.storage_key = k.value WHERE r.gone = 0 AND r.kind = 'file'
      UNION ALL SELECT r.path, r.note_id AS noteId FROM json_each(?1) k CROSS JOIN ws_rows r INDEXED BY ws_rows_note
        ON r.note_id = substr(k.value, 7, length(k.value) - 9) WHERE r.storage_key IS NULL AND r.gone = 0 AND r.kind = 'file'`,
    JSON.stringify(keys.map((row) => row.key))).toArray();
  }

  return { schema, update, stamp, find, forget: () => sql.exec("DELETE FROM ws_note_values") };
}
