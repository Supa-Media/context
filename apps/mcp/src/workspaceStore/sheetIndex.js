/**
 * The row index of the CSV files apps declared (`../apps/sheetCatalog.js`,
 * `docs/decisions/app-and-console/app-sheets.md`): each file's rows, kept at the version they were read at, so an app
 * asks across every folder without opening a file. It names no app.
 *
 * It is derived data. The file is the truth and dropping these tables loses nothing: the sweep hands every file over
 * again.
 *
 * - `ws_sheet_files (note_id, sheet, version, etag, state, bad, at)`: one row a file, by its permanent ID, so a move or a
 *   rename changes nothing here. `state` is `ok`, `columns` (a required column is missing), `large` or `locked`; only
 *   `ok` has rows. `bad` names the rows left out and why.
 * - `ws_sheet_rows (note_id, row_id, sheet, line, vals, k1..k4)`: one row a row, in the app's own columns. `k1` to `k4` are the
 *   columns the manifest marks `lookup`, each on an index of its own that holds no empty value.
 *
 * A file's text is in the files bucket, which this object can't read. Each save hands it over with the version it wrote
 * (`saved`), and a sweep names the files whose newest version is not kept here (`stale`). So the index can be a moment
 * behind. Every answer says so (`behind`), and it is never behind on who may see: the reader is judged by the file's
 * place now, when they ask. A row they can't see is neither returned nor counted, and neither is its file. A file in the
 * trash is no app's: it keeps its rows for its way back, answered to nobody, and loses them the moment it is erased.
 *
 * What a save changed is worked out here against the rows kept before, and told to the app that owns the file (`tell`).
 * A file read for the first time, or again after a new version of its declaration, is marked `rebuilt`: the app may
 * catch up on it, and announces nothing.
 */

import { readDeclared, rowChanges } from "../../../../packages/sdk/sheets.js";
import { checkedQuery } from "../../../../packages/sdk/queryNotes.js";
import { isNotePath, isSheetPath } from "../../../../packages/shared/src/fileKinds.cjs";
import { isPlumbing } from "../privacy/engine.js";
import { isEncryptedNote } from "../encryption/format.js";
import { appsOff } from "./appsOff.js";
import { compareSorted, valueMatches, sortRank } from "./noteQuery.js";
import { ReadLimit } from "./readLimit.js";

/** Rows one answer holds at most, and the text in them. */
export const ANSWER_ROWS = 2_000;
export const ANSWER_CHARS = 3 * 1024 * 1024;
/** Rows one question looks at. Past it the question needs a filter on a lookup column. */
export const LOOKED_AT = 20_000;
/** Text in the rows one question finds, before its limit: past it the question is too wide. */
const FOUND_CHARS = 8 * 1024 * 1024;
/** A row's longest kept text. SQLite takes no value of over 2 MB, and a character may be three bytes. */
const ROW_CHARS = 600_000;
/** Files one sweep names at most, and how long before one it named is named again. */
const STALE_PER_SWEEP = 10;
const NAME_AGAIN_MS = 60_000;
/** Waiting files a sweep looks up at a time. */
const PLACES_READ = 100;
/** Files a look reads at a time, and the files that may wait at once: past it the look goes on when some were read. */
const LOOK_PAGE = 500;
const WAITING_KEPT = 10_000;
/** Rows left out that are named with their reason. */
const BAD_KEPT = 20;
const SLOTS = ["k1", "k2", "k3", "k4"];
/** A lookup value's kept length; the whole value is compared after. */
const SLOT_CHARS = 256;

const IS_CSV = "gone = 0 AND kind = 'file' AND lower(substr(path, -4)) = '.csv'";
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_sheet_files (note_id TEXT PRIMARY KEY, sheet TEXT NOT NULL, version INTEGER NOT NULL, etag TEXT NOT NULL, state TEXT NOT NULL, bad TEXT, at INTEGER NOT NULL) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS ws_sheet_rows (note_id TEXT NOT NULL, row_id TEXT NOT NULL, sheet TEXT NOT NULL, line INTEGER NOT NULL, vals TEXT NOT NULL, k1 TEXT, k2 TEXT, k3 TEXT, k4 TEXT, PRIMARY KEY (note_id, row_id)) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS ws_sheet_files_sheet ON ws_sheet_files (sheet)",
  ...SLOTS.map((slot) => `CREATE INDEX IF NOT EXISTS ws_sheet_rows_${slot} ON ws_sheet_rows (sheet, ${slot}, note_id) WHERE ${slot} IS NOT NULL`),
  `CREATE INDEX IF NOT EXISTS ws_rows_csv ON ws_rows (path) WHERE ${IS_CSV}`,
  // An erased file's row is only marked gone, and nothing says which file it was: its text goes with it here,
  // whatever it was called by then.
  `CREATE TRIGGER IF NOT EXISTS ws_sheet_erased AFTER UPDATE OF gone ON ws_rows
     WHEN NEW.gone = 1 AND OLD.gone = 0 AND OLD.note_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM ws_rows r WHERE r.note_id = OLD.note_id AND r.gone = 0)
   BEGIN
     DELETE FROM ws_sheet_rows WHERE note_id = OLD.note_id;
     DELETE FROM ws_sheet_files WHERE note_id = OLD.note_id;
   END`,
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
/** The columns an app marked for fast lookup, each with its slot. */
const slotsOf = (sheet) => sheet.columns.filter((column) => column.lookup).map((column, at) => [column.name, SLOTS[at]]);

/** The index as the workspace object keeps it: over its own switches, telling each app through `store.apps`. */
export function sheetsHere(store, { catalog, together }) {
  let switches;
  return sheetIndex(store.sql, {
    catalog,
    together,
    isOn: (app) => (switches ??= appsOff(store.sql)).isOn(app),
    tell: (app, change) => store.apps.rowsChanged(app, change),
  });
}

/**
 * @param {any} sql
 * @param {{catalog: {all: readonly any[], of: (path: string) => any}, isOn?: (app: string) => boolean,
 *   together?: <T>(work: () => T) => T, tell?: (app: string, change: object) => void, now?: () => number}} options
 */
export function sheetIndex(sql, { catalog, isOn = () => true, together = (work) => work(), tell = () => {}, now = Date.now }) {
  let made = false;
  /** Whether every declared file has still to be looked at: as this object starts, and after a change that named no path. */
  let lookDue = true;
  let lookedTo = "";
  /** Files whose newest version isn't kept, by ID, each with when a sweep may name it. In memory: a restart looks again. */
  const waiting = new Map();

  // Made only where an app declares a file, so no other workspace carries them.
  function schema() {
    if (made) return;
    for (const statement of SCHEMA) sql.exec(statement);
    made = true;
  }
  const declared = (path) => (typeof path === "string" && !isPlumbing(path) ? catalog.of(path) : null);

  /** The live files of `range`, a condition on the path, that are declared and not kept as they are now, set waiting. */
  function wait(range, ...bounds) {
    const files = all(sql.exec(
      `SELECT r.path, r.note_id, r.etag, f.etag AS kept, f.sheet, f.version FROM (
         SELECT path, note_id, etag, MAX(at) FROM ws_rows INDEXED BY ws_rows_csv WHERE ${IS_CSV} AND ${range} GROUP BY path ORDER BY path LIMIT ${LOOK_PAGE}
       ) r LEFT JOIN ws_sheet_files f ON f.note_id = r.note_id ORDER BY r.path`,
      ...bounds,
    ));
    for (const { path, note_id: noteId, etag, kept, sheet, version } of files) {
      const found = declared(path);
      if (found === null || typeof noteId !== "string" || etag === null || !isOn(found.app.id)) continue;
      if (kept === etag && sheet === found.key && Number(version) === found.sheet.version) waiting.delete(noteId);
      else if (!waiting.has(noteId)) waiting.set(noteId, 0);
    }
    return files;
  }

  /** Every declared file looked at once, for all readers alike, so what it finds says nothing of any one of them. */
  function look() {
    schema();
    while (lookDue && waiting.size < WAITING_KEPT) {
      const files = wait("path > ?", lookedTo);
      lookedTo = files.at(-1)?.path ?? "";
      if (files.length === LOOK_PAGE) continue;
      lookDue = false;
      lookedTo = "";
      forgetErased();
    }
  }

  function lookAgain() {
    lookDue = true;
    lookedTo = "";
  }

  /** Of files by ID, the newest live row of each: `{path, etag}`. */
  function placesOf(noteIds) {
    const found = new Map();
    for (const row of all(sql.exec("SELECT note_id, path, etag FROM ws_rows WHERE note_id IN (SELECT value FROM json_each(?)) AND gone = 0 AND kind = 'file' ORDER BY at", JSON.stringify(noteIds)))) {
      found.set(row.note_id, { path: row.path, etag: row.etag });
    }
    return found;
  }

  const rowOf = ({ row_id: id, line, vals }) => ({ id, line: Number(line), values: JSON.parse(vals) });
  const rowsOf = (noteId) => all(sql.exec("SELECT row_id, line, vals FROM ws_sheet_rows WHERE note_id = ? ORDER BY line", noteId)).map(rowOf);

  /** The file's rows made those of `next`, writing only what differs. */
  function keep(noteId, { key, sheet }, before, next) {
    const slots = slotsOf(sheet);
    const was = new Map(before.map((row) => [row.id, row]));
    for (const row of next) {
      const vals = JSON.stringify(row.values);
      const old = was.get(row.id);
      was.delete(row.id);
      if (old !== undefined && old.line === row.line && JSON.stringify(old.values) === vals) continue;
      const kept = SLOTS.map((slot) => {
        const name = slots.find(([, each]) => each === slot)?.[0];
        return (name && row.values[name]?.slice(0, SLOT_CHARS)) || null;
      });
      sql.exec("INSERT OR REPLACE INTO ws_sheet_rows (note_id, row_id, sheet, line, vals, k1, k2, k3, k4) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", noteId, row.id, key, row.line, vals, ...kept);
    }
    for (const id of was.keys()) sql.exec("DELETE FROM ws_sheet_rows WHERE note_id = ? AND row_id = ?", noteId, id);
  }

  /**
   * A declared file's text, handed over after its save with the etag the save wrote. `{kept}`, with `why` when not: an
   * older save arriving after a newer one is not kept, so the rows never go back. Never throws into the hand-over.
   */
  function saved({ path, text = "", etag = null, sealed = false } = {}) {
    if (catalog.all.length === 0 || typeof path !== "string" || typeof text !== "string") return { kept: false, why: "not_declared" };
    const found = declared(path);
    const locked = sealed === true || isEncryptedNote(text);
    const why = found === null ? "not_declared" : isOn(found.app.id) ? null : "off";
    if (why !== null && !locked) return { kept: false, why };
    try {
      schema();
      const row = all(sql.exec("SELECT note_id, etag FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", path))[0];
      if (typeof row?.note_id !== "string" || typeof row.etag !== "string") return { kept: false, why: "gone" };
      if (etag !== row.etag) return { kept: false, why: "behind" };
      const noteId = row.note_id;
      // Locked, so what was kept of it while it was the app's goes, whatever it is called now and with the app off too.
      if (why !== null) {
        together(() => forget([noteId]));
        return { kept: false, why };
      }
      const file = all(sql.exec("SELECT sheet, version, etag, state FROM ws_sheet_files WHERE note_id = ?", noteId))[0];
      const same = file?.sheet === found.key && Number(file.version) === found.sheet.version;
      if (same && file.etag === etag) {
        waiting.delete(noteId);
        return { kept: true };
      }
      const read = locked ? null : readDeclared(found.sheet, text);
      const large = !locked && (!read.whole || read.rows.some((row) => JSON.stringify(row.values).length > ROW_CHARS));
      const state = locked ? "locked" : large ? "large" : read.missing.length ? "columns" : "ok";
      const next = state === "ok" ? read.rows : [];
      // Kept under another name or an older declaration: every row is written again, lookups included.
      const before = same ? rowsOf(noteId) : [];
      const bad = read === null ? [] : state === "columns" ? [{ why: `no ${read.missing.join(", ")} column` }] : read.bad.slice(0, BAD_KEPT);
      together(() => {
        if (!same) sql.exec("DELETE FROM ws_sheet_rows WHERE note_id = ?", noteId);
        keep(noteId, found, before, next);
        sql.exec(
          "INSERT OR REPLACE INTO ws_sheet_files (note_id, sheet, version, etag, state, bad, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          noteId, found.key, found.sheet.version, etag, state, bad.length ? JSON.stringify(bad) : null, now(),
        );
      });
      waiting.delete(noteId);
      // Rows that stopped or started being readable were not added or removed by anybody.
      const rebuilt = !same || file.state !== "ok" || state !== "ok";
      const changes = rowChanges(rebuilt ? [] : before, next);
      if (rebuilt || changes.added.length || changes.changed.length || changes.removed.length) {
        tell(found.app.id, { sheet: found.sheet.id, noteId, path, rebuilt, ...changes });
      }
      return { kept: true };
    } catch (error) {
      console.log(JSON.stringify({ event: "sheet_index_failed", error: String(error?.name ?? "Error") }));
      return { kept: false, why: "failed" };
    }
  }

  /**
   * An app's rows across every folder, or of `files` alone: `{rows, more, behind}`. `where` and `sort` are the folder
   * query's (`packages/sdk/queryNotes.js`), over the app's columns. Each row is `{id, noteId, path, line, values}`, in
   * the file's order where nothing sorts them. `more` says a limit cut the list short; `behind` that some file the
   * reader may see has a newer version than the one answered from, or may have.
   *
   * @param {string} app
   * @param {string} id the sheet's, in the app's manifest
   * @param {{where?: object, sort?: object, limit?: number, files?: string[]}} asked `files` are note IDs
   * @param {(path: string) => boolean} sees
   */
  function rows(app, id, { where, sort, limit = ANSWER_ROWS, files } = {}, sees) {
    const found = catalog.all.find((each) => each.key === `${app}/${id}`);
    if (found === undefined) throw new TypeError("No such sheet");
    const asked = checkedQuery({ where, sort });
    const names = new Set(found.sheet.columns.map((column) => column.name));
    if (![...Object.keys(asked.where), ...Object.keys(asked.sort)].every((name) => names.has(name))) throw new TypeError("No such column");
    if (!Number.isInteger(limit) || limit < 1 || limit > ANSWER_ROWS) throw new TypeError("Invalid limit");
    if (!isOn(app)) return { rows: [], more: false, behind: false };
    look();
    const terms = Object.entries(asked.where).flatMap(([name, conditions]) => Object.entries(conditions).map(([op, value]) => [name, op, value]));
    const slot = slotsOf(found.sheet).map(([name, at]) => [at, terms.find(([each, op, value]) => each === name && op === "eq" && typeof value === "string" && value !== "")?.[2]]).find(([, value]) => value !== undefined);
    // The files first, and of them only those this reader may see: no other file's rows are read, counted or refused for.
    const key = slot?.[1].slice(0, SLOT_CHARS);
    const holding = files ?? all(slot
      ? sql.exec(`SELECT DISTINCT note_id FROM ws_sheet_rows INDEXED BY ws_sheet_rows_${slot[0]} WHERE sheet = ? AND ${slot[0]} = ?`, found.key, key)
      : sql.exec("SELECT note_id FROM ws_sheet_files WHERE sheet = ?", found.key)).map((row) => row.note_id);
    const [column] = Object.keys(asked.sort);
    const kept = [];
    let looked = 0;
    let held = 0;
    // A file at a time, so what is held at once is one file and the rows that answer.
    for (const [noteId, { path }] of seenPlaces(found, holding, sees)) {
      const read = all(slot
        ? sql.exec(`SELECT row_id, line, vals FROM ws_sheet_rows INDEXED BY ws_sheet_rows_${slot[0]} WHERE sheet = ? AND ${slot[0]} = ? AND note_id = ?`, found.key, key, noteId)
        : sql.exec("SELECT row_id, line, vals FROM ws_sheet_rows WHERE note_id = ? AND sheet = ?", noteId, found.key));
      looked += read.length;
      if (looked > LOOKED_AT) throw new ReadLimit("too_many_rows");
      for (const row of read) {
        const values = JSON.parse(row.vals);
        const cell = (name) => (values[name] === "" ? undefined : values[name]);
        if (!terms.every(([name, op, value]) => valueMatches(cell(name), op, value))) continue;
        held += row.vals.length;
        if (held > FOUND_CHARS) throw new ReadLimit("too_many_rows");
        kept.push({ row: { id: row.row_id, noteId, path, line: Number(row.line), values }, rank: sortRank(column === undefined ? undefined : cell(column)) });
      }
    }
    const direction = asked.sort[column] === "desc" ? -1 : 1;
    kept.sort((a, b) => a.rank[0] - b.rank[0] || direction * compareSorted(a.rank[1], b.rank[1]) || compareSorted(a.row.path, b.row.path) || a.row.line - b.row.line);
    const out = [];
    let chars = 0;
    for (const { row } of kept) {
      chars += JSON.stringify(row).length;
      if (out.length >= limit || chars > ANSWER_CHARS) break;
      out.push(row);
    }
    return { rows: out, more: out.length < kept.length, behind: lookDue || behind(found, files, sees) };
  }

  /** Of files by ID, those still at a name the app declared and that the reader may see. */
  function seenPlaces({ key }, noteIds, sees) {
    const places = placesOf(noteIds);
    for (const [noteId, { path }] of places) if (declared(path)?.key !== key || !sees(path)) places.delete(noteId);
    return places;
  }

  /**
   * Of an app's files by ID, those kept whole, no row left out, each with its version: a Map of `{etag}`, and with
   * `withRows` its rows in the file's order. For an app that found the files and judged who may see them itself, and
   * holds the version against the file's own: nothing here says a file is where it was, or that it is up to date.
   */
  function whole(app, id, noteIds, withRows = false) {
    const found = catalog.all.find((each) => each.key === `${app}/${id}`);
    if (found === undefined) throw new TypeError("No such sheet");
    const kept = new Map();
    if (noteIds.length === 0 || !isOn(app)) return kept;
    schema();
    for (const file of all(sql.exec("SELECT note_id, etag FROM ws_sheet_files WHERE note_id IN (SELECT value FROM json_each(?)) AND sheet = ? AND version = ? AND state = 'ok' AND bad IS NULL", JSON.stringify(noteIds), found.key, found.sheet.version))) {
      kept.set(file.note_id, { etag: file.etag, ...(withRows ? { rows: [] } : {}) });
    }
    if (withRows && kept.size > 0) {
      for (const row of all(sql.exec("SELECT r.note_id, r.row_id, r.line, r.vals FROM json_each(?) f CROSS JOIN ws_sheet_rows r ON r.note_id = f.value ORDER BY f.key, r.line", JSON.stringify([...kept.keys()])))) kept.get(row.note_id).rows.push(rowOf(row));
    }
    return kept;
  }

  /** Whether a file the reader may see waits to be read. */
  function behind(found, files, sees) {
    const late = files === undefined ? [...waiting.keys()] : files.filter((noteId) => waiting.has(noteId));
    return late.length > 0 && seenPlaces(found, late, sees).size > 0;
  }

  /**
   * The files whose rows are left out, whole or in part, that the reader may see: `[{noteId, path, state, bad}]`, `bad` the
   * first of them. A reason quotes the file, so one kept from an older version is not told: its words may be gone since.
   */
  function flagged(app, id, sees) {
    const found = catalog.all.find((each) => each.key === `${app}/${id}`);
    if (found === undefined) throw new TypeError("No such sheet");
    if (!isOn(app)) return [];
    schema();
    const files = all(sql.exec("SELECT note_id, etag, state, bad FROM ws_sheet_files WHERE sheet = ? AND (state <> 'ok' OR bad IS NOT NULL)", found.key));
    const places = seenPlaces(found, files.map((file) => file.note_id), sees);
    return files.filter((file) => places.get(file.note_id)?.etag === file.etag).map((file) => ({ noteId: file.note_id, path: places.get(file.note_id).path, state: file.state, bad: file.bad === null ? [] : JSON.parse(file.bad) }));
  }

  /** `flagged` of every app's files, by path. */
  const allFlagged = (sees) => catalog.all.flatMap(({ app, sheet }) => flagged(app.id, sheet.id, sees)).sort((a, b) => (a.path < b.path ? -1 : 1));

  /**
   * Declared files whose newest version is not kept, of those the reader may see, a few at a time. One named is not named
   * again for a minute, so a file that can't be read never holds up the rest. Reads nothing unless something may be
   * waiting. Never throws into the caller.
   */
  function stale(sees = () => true, limit = STALE_PER_SWEEP) {
    if (catalog.all.length === 0) return [];
    try {
      if (lookDue) look();
      const at = now();
      const due = [...waiting].filter(([, when]) => when <= at).map(([noteId]) => noteId);
      const out = [];
      let places = new Map();
      for (const [n, noteId] of due.entries()) {
        if (out.length >= limit) break;
        if (n % PLACES_READ === 0) places = placesOf(due.slice(n, n + PLACES_READ));
        const path = places.get(noteId)?.path;
        const found = declared(path);
        // Erased, or its app is off, and turning that on looks at every file. One in the trash, or under a name no app
        // declared, waits for its way back.
        if (path === undefined || (found !== null && !isOn(found.app.id))) waiting.delete(noteId);
        else if (found !== null && sees(path)) {
          out.push(path);
          // Behind every other file, so those that can't be read take turns with the rest.
          waiting.delete(noteId);
          waiting.set(noteId, at + NAME_AGAIN_MS);
        }
      }
      return out;
    } catch (error) {
      console.log(JSON.stringify({ event: "sheet_index_stale_failed", error: String(error?.name ?? "Error") }));
      return [];
    }
  }

  /** Files erased while no trigger stood take their rows with them; one in the trash is live, and keeps them. */
  function forgetErased() {
    // full-scan-ok: one row a declared file, and only as a whole look ends.
    forget(all(sql.exec("SELECT f.note_id FROM ws_sheet_files f WHERE NOT EXISTS (SELECT 1 FROM ws_rows r WHERE r.note_id = f.note_id AND r.gone = 0)")).map((row) => row.note_id));
  }

  function forget(noteIds) {
    if (noteIds.length === 0) return;
    sql.exec("DELETE FROM ws_sheet_rows WHERE note_id IN (SELECT value FROM json_each(?))", JSON.stringify(noteIds));
    sql.exec("DELETE FROM ws_sheet_files WHERE note_id IN (SELECT value FROM json_each(?))", JSON.stringify(noteIds));
  }

  /**
   * Rows changed at `paths`, or anywhere (null): a declared file among them, or under a folder
   * among them, waits to be read unless it is kept as it is now. A moved or restored folder is named alone. Never throws
   * into the change.
   */
  function treeChanged({ paths } = {}) {
    if (catalog.all.length === 0) return;
    if (!Array.isArray(paths)) {
      lookAgain();
      return;
    }
    try {
      for (const path of paths) {
        if (typeof path !== "string" || isNotePath(path) || isPlumbing(path)) continue;
        schema();
        if (isSheetPath(path)) {
          if (declared(path) !== null) wait("path = ?", path);
        } else if (wait("path > ? AND path < ?", `${path}/`, `${path}0`).length === LOOK_PAGE) lookAgain();
      }
    } catch (error) {
      lookAgain();
      console.log(JSON.stringify({ event: "sheet_index_change_failed", error: String(error?.name ?? "Error") }));
    }
  }

  /** `apps` were turned off or on: their files that changed since they were read are read as if new, so nothing old is announced. */
  function switched(apps) {
    if (catalog.all.length === 0) return;
    lookAgain();
    schema();
    // full-scan-ok: one row a declared file, and only as somebody turns an app off or on.
    sql.exec("UPDATE ws_sheet_files SET version = 0 WHERE sheet IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM ws_rows r WHERE r.note_id = ws_sheet_files.note_id AND r.gone = 0 AND r.kind = 'file' AND r.etag = ws_sheet_files.etag)", JSON.stringify(catalog.all.filter(({ app }) => apps.includes(app.id)).map(({ key }) => key)));
  }

  return { saved, rows, whole, flagged, allFlagged, stale, treeChanged, switched };
}


