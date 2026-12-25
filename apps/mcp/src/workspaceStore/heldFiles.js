/**
 * The workspace's live file rows, kept in the object's memory in path order, so a listing copies references instead of
 * reading the whole tree from SQLite each time (`docs/decisions/storage-and-credentials/file-list-in-memory.md`).
 *
 * **SQLite says what changed, not the code that changed it.** Triggers on `ws_rows` note every live file row that is
 * made, changed or removed, whoever wrote it, and every ask reads the notes since the last one first. So a listing is
 * never older than the rows, and a new writer has nothing to call.
 *
 * **A write rolled back leaves no trace here.** Each note carries a random mark. An ask looks for the last note it
 * took, by number and mark; where that is missing or another (its write was rolled back, or it is older than the
 * notes kept), the list is read again from the rows.
 *
 * Only what a listing shows is kept, one copy for every reader and never any reader's own answer: who may see a row is
 * judged on each ask. A tree over `MAX_HELD_FILES` is not kept, and its listings read the rows as before.
 */

import { compareKeys } from "../tree/served.js";

/** The most files kept: about 0.4 KB each, so about 16 MB of an object's 128. */
export const MAX_HELD_FILES = 40_000;
/** The changes noted at a time. An ask further behind than this reads the rows again. */
export const CHANGES_KEPT = 1_000;

/** What a listing shows of a row, in the shape `rows.js` `FILE_SHAPES.LISTED` hands out. */
const COLUMNS = ["path", "note_id", "storage_key", "etag", "size", "uploaded"];
const SELECT = `SELECT id, ${COLUMNS.join(", ")} FROM ws_rows`;

const live = (row) => `(${row}.gone = 0 AND ${row}.kind = 'file')`;
const note = (ids) => `INSERT INTO ws_file_changes (mark, id) SELECT hex(randomblob(8)), id FROM (${ids});
  DELETE FROM ws_file_changes WHERE seq <= (SELECT max(seq) FROM ws_file_changes) - ${CHANGES_KEPT}`;

export const HELD_FILES_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_file_changes (seq INTEGER PRIMARY KEY, mark TEXT NOT NULL, id TEXT NOT NULL)`,
  `CREATE TRIGGER IF NOT EXISTS ws_file_changes_in AFTER INSERT ON ws_rows WHEN ${live("NEW")} BEGIN ${note("SELECT NEW.id AS id")}; END`,
  // Only a change a listing would show: a role, an order or a row pushed again as it was is not one.
  `CREATE TRIGGER IF NOT EXISTS ws_file_changes_up AFTER UPDATE ON ws_rows
    WHEN ${live("NEW")} <> ${live("OLD")} OR (${live("NEW")} AND (NEW.id IS NOT OLD.id OR ${COLUMNS.map((column) => `NEW.${column} IS NOT OLD.${column}`).join(" OR ")}))
    BEGIN ${note("SELECT NEW.id AS id UNION SELECT OLD.id")}; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_file_changes_out AFTER DELETE ON ws_rows WHEN ${live("OLD")} BEGIN ${note("SELECT OLD.id AS id")}; END`,
];

const all = (cursor) => cursor.toArray();
const numberOf = (value) => (value === null || value === undefined ? null : Number(value));
/** Frozen, because every listing shares it. */
const fileOf = (row) =>
  Object.freeze({ path: row.path, noteId: row.note_id, storageKey: row.storage_key, etag: row.etag, size: numberOf(row.size), uploaded: numberOf(row.uploaded) });

/** The first place in `files` whose path sorts at or after `path`, or past it with `after`. */
function placeOf(files, path, after = false) {
  let low = 0;
  let high = files.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const order = compareKeys(files[middle].path, path);
    if (order < 0 || (after && order === 0)) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The kept list over `sql`, whose `HELD_FILES_SCHEMA` is made. */
export function heldFiles(sql, { max = MAX_HELD_FILES } = {}) {
  /** `{files, byId, last}`: the rows in path order, each by its row id, and the last change taken; null when not kept. */
  let held = null;
  /** Why the next read of the whole list happens where none is held. `first` includes a restart of the object. */
  let without = "first";

  /** A read of the whole list is heavy, so each says why and how many rows. No path or id, and no time: the clock stands still here. */
  const said = (reason, rows, kept) => console.log(JSON.stringify({ event: "held_files_read", reason, rows, kept }));

  /** Lets the list go as over the limit, said once until one is kept again. */
  function tooBig(rows) {
    held = null;
    if (without !== "too_big") said("too_big", rows, false);
    without = "too_big";
  }

  const lastChange = () => all(sql.exec("SELECT seq, mark FROM ws_file_changes WHERE seq = (SELECT max(seq) FROM ws_file_changes)"))[0] ?? null;

  function load(reason = without) {
    held = null;
    const count = Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_rows INDEXED BY ws_rows_live_files WHERE gone = 0 AND kind = 'file'"))[0].n);
    if (count > max) return tooBig(count);
    // There is always a last change to look for, so one rolled back is always missed.
    if (lastChange() === null) sql.exec("INSERT INTO ws_file_changes (mark, id) VALUES (hex(randomblob(8)), '')");
    const files = [];
    const byId = new Map();
    for (const row of all(sql.exec(`${SELECT} INDEXED BY ws_rows_live_files WHERE gone = 0 AND kind = 'file' ORDER BY path`))) {
      const file = fileOf(row);
      files.push(file);
      byId.set(row.id, file);
    }
    held = { files, byId, last: lastChange() };
    without = "first";
    said(reason === "too_big" ? "fits_again" : reason, files.length, true);
  }

  function take(id) {
    const { files, byId } = held;
    const was = byId.get(id) ?? null;
    const row = all(sql.exec(`${SELECT} WHERE id = ? AND gone = 0 AND kind = 'file'`, id))[0] ?? null;
    const now = row === null ? null : fileOf(row);
    if (now === null) byId.delete(id);
    else byId.set(id, now);
    const at = was === null ? -1 : files.indexOf(was, placeOf(files, was.path));
    if (was !== null && now !== null && was.path === now.path) {
      files[at] = now;
      return;
    }
    if (was !== null) files.splice(at, 1);
    if (now !== null) files.splice(placeOf(files, now.path, true), 0, now);
  }

  /** Brings the list up to the rows as they are now, or reads it again where the changes since cannot be told. */
  function catchUp() {
    const [last, ...since] = all(sql.exec("SELECT seq, mark, id FROM ws_file_changes WHERE seq >= ? ORDER BY seq", held.last.seq));
    // Past the last one taken: more changed than the notes keep. Otherwise a call that rolled back had written it.
    if (last?.seq !== held.last.seq || last.mark !== held.last.mark) return load(last?.seq > held.last.seq ? "behind" : "rolled_back");
    if (since.length === 0) return;
    const ids = new Set(since.map((change) => change.id));
    // Many at once (a folder moved): one read of the rows costs less than moving each.
    if (ids.size > CHANGES_KEPT / 2) return load("many_changed");
    for (const id of ids) take(id);
    held.last = since[since.length - 1];
    if (held.files.length > max) tooBig(held.files.length);
  }

  return {
    /**
     * The files under `prefix` (`""`, or a folder with its `/`), from `from` on (past it unless `inclusive`), at most
     * `limit` (null for all): a new list of shared rows, in path order. Null where none is kept: the caller reads the
     * rows. The list is first read by an ask for the whole tree, which would have read every row anyway.
     */
    under(prefix, from, inclusive, limit) {
      try {
        if (held !== null) catchUp();
        else if (prefix === "" && limit === null) load();
      } catch (error) {
        // Half caught up is not a list: the next whole ask reads it again, and this one reads the rows.
        held = null;
        without = "after_failure";
        console.log(JSON.stringify({ event: "held_files_failed", reason: String(error?.name ?? "Error") }));
      }
      if (held === null) return null;
      const { files } = held;
      const start = placeOf(files, from, !inclusive);
      // Every path under `a/` sorts before `a0`, the byte after "/".
      const end = prefix === "" ? files.length : placeOf(files, `${prefix.slice(0, -1)}0`);
      return files.slice(start, limit === null ? end : Math.min(end, start + limit));
    },
  };
}
