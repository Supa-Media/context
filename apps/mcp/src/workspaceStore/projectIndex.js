/**
 * The project index: which of a workspace object's notes hold a project id, kept beside the facts so the Projects List
 * (`live/projectListRoute.js`, ask `projectList`) need not walk every note row on every open (SUPA-310,
 * `projects/project-metadata-index/brief.md` in @supa, approved by Bug Basher, Torvalds, Tex Worker, Forge and Steve Jobs
 * on 2026-12-23).
 *
 * It is derived data, as the facts are: the note text stays the source of truth, and dropping these tables loses nothing
 * (the next list read starts the backfill again and answers the old way until it is done).
 *
 * - `ws_project_index (key, id, etag)`: one row per stored object, the project id its front matter holds (null when none)
 *   and the etag it was read at. Keyed by storage key, never by path: a move is a row change in `ws_rows`, so the path
 *   (and whether the note is live at all) is resolved from the rows when the list is read, and a move, delete or restore
 *   needs no write here.
 *   A project's row also carries its columns (status, owner, next step and the rest, `projectColumns.js`, SUPA-474),
 *   written by the same apply and read by `projectRows.js`; any other note's are null.
 * - `ws_project_dirty (key, tries, next_at)`: a key whose text changed since it was last read here. Marked by `noted`,
 *   which the object's `onPut` / `onDelete` call in the same synchronous run as the write itself (`workspaceStore.js`),
 *   so the mark commits with the note or not at all: no crash window between the two. Applied in bounded batches; a key
 *   whose apply throws is retried with backoff (2^tries seconds, at most an hour) and after `MAX_TRIES` stays as
 *   `uncertain`, which keeps the list on the old path until it is repaired.
 * - `ws_project_index_state (k, v)`: the sweep cursor, whether the first full sweep finished (`ready`), and the shadow
 *   parity counts.
 *
 * An apply always reads the object as it is now and stores the etag it read, in one synchronous run: no older applier
 * can land after a newer one, and a deleted key's row goes with it (a recreated key is a new put, marked dirty again).
 *
 * The sweep walks the note keys (`notes/`) in order, marking any key whose stored etag differs from the index's (or which the
 * index lacks, or which no longer exists): this is the backfill on a new or rebuilt index (up to `BACKFILL_KEYS` per list
 * read), and afterwards the scheduled reconciliation that catches a write no mark saw (`SWEEP_KEYS` per read). It marks
 * no more than the drain after it can apply (`DRAIN_KEYS` less what is already waiting), stopping at the last key it
 * marked, so a list read ends with nothing dirty unless an apply failed or writes outran it. Before this bound the sweep
 * marked a full page while the drain applied a page, so a key a write had marked was carried over on every read and the
 * first build never answered in a workspace larger than a few pages (@seyi, @kingdomcity-nyc, 2026-12-23).
 *
 * A list is served from the index only when it is ready, no dirty key is left after the batch, none is uncertain, and
 * every returned row's etag still matches its object; otherwise `list` answers `null` and the caller uses the old path.
 */

import { PROJECT_PAGE } from "../projects/limits.js";
import { noteMatches } from "./noteMatches.js";
import { ProjectLimit } from "./projectWork.js";
import { propsOf } from "../tree/props.js";
import { isProjectId, PROJECT_ID_KEY } from "../projects/projectPaths.js";
import { isWorkspaceObjectKey } from "./api.js";
import { hasTable } from "./hasTable.js";
import { COLUMN_TYPES, filledAt, projectColumns, stoodAt } from "./projectColumns.js";
import { FRONT_NOTES, LIFECYCLE_FILE, lifecycleCandidatesOf } from "./projectSheets.js";
import { PROJECT_SAVES } from "./projectSteps.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";

/** Dirty keys one list read applies at most whose text it has to read again (their facts were behind). */
export const APPLY_BUDGET = 500;
/** Dirty keys one list read applies at most in all; a key whose facts are current costs no text read. */
export const DRAIN_KEYS = 2_000;
/** Object keys one list read sweeps once the index is built: the reconciliation that catches a write no mark saw. */
export const SWEEP_KEYS = 500;
/**
 * Object keys one list read sweeps at most while the first build is not finished. Comparing a key is two index reads, so
 * this is cheap; what the build costs is reading the marked notes, which `APPLY_BUDGET` bounds on its own.
 */
export const BACKFILL_KEYS = 20_000;
/**
 * What one look for held ids applies: a small share, since it is charged to the number being handed out, and a number
 * refused for its cost leaves a project with none.
 */
const HELD_KEYS = 200;
const HELD_READS = 50;
/** Waiting notes past that share whose kept facts are looked at instead, two rows each. */
const HELD_WAITING = 2_000;
/** Failed applies before a key is uncertain. */
export const MAX_TRIES = 10;
/** Longest wait between retries. */
export const MAX_BACKOFF_MS = 60 * 60_000;
/** Bytes of props a note keeps before it counts as unparsed (`facts.js` `PROPS_BYTES`). */
const PROPS_BYTES = 32_000;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_project_index (key TEXT PRIMARY KEY, id TEXT, etag TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_project_index_id ON ws_project_index (id)",
  "CREATE TABLE IF NOT EXISTS ws_project_dirty (key TEXT PRIMARY KEY, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS ws_project_dirty_next ON ws_project_dirty (next_at)",
  "CREATE INDEX IF NOT EXISTS ws_project_dirty_tries ON ws_project_dirty (tries)",
  "CREATE TABLE IF NOT EXISTS ws_project_index_state (k TEXT PRIMARY KEY, v TEXT)",
];

const NOTE_KEY = /^notes\/(.+)\.md$/;
/**
 * The key range the index covers: a note's text, `notes/<id>.md`, the only key a note row names (`storageKey` is its
 * id key). Shared-editing history (`.context/collaboration/`, a key per saved operation) holds no front matter; walking
 * it made the first build of a busy workspace take hundreds of list reads (@seyi, 2026-12-23).
 */
const FROM = "notes/";
const TO = "notes0";
/** A key the index keeps: a workspace object key in the notes range. */
const indexed = (key) => isWorkspaceObjectKey(key) && key >= FROM && key < TO;
const COLLABORATION_FROM = ".context/collaboration/";
const COLLABORATION_TO = ".context/collaboration0";
/** Index rows left from before the range, dropped per list read. */
const DROP_KEYS = 5_000;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const finite = (value) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));

/**
 * Every held project id with its object's etag, the live note row `liveNote` finds for its key, and the row that wins that
 * note's path, in one statement: a list read asked four times a project, and a bot's check-in reads the list
 * (`asks/finishedWork.js`, SUPA-322). Each lookup is `liveNote`'s own, so both name the same row.
 */
const held = (only, source = "ws_project_index") => `SELECT held.key, held.id, held.etag, held.stored, note.path, note.at, top.storage_key AS top_key, top.note_id AS top_note
  FROM (
    SELECT i.key, i.id, i.etag, o.etag AS stored, COALESCE(
      (SELECT r.rowid FROM ws_rows r WHERE r.storage_key = i.key AND r.gone = 0 AND r.kind = 'file' ORDER BY r.at DESC LIMIT 1),
      (SELECT r.rowid FROM ws_rows r WHERE i.key GLOB 'notes/?*.md' AND r.note_id = substr(i.key, 7, length(i.key) - 9) AND r.storage_key IS NULL AND r.gone = 0 AND r.kind = 'file' ORDER BY r.at DESC LIMIT 1)
    ) AS live
    FROM ${source} i LEFT JOIN objects o ON o.key = i.key WHERE ${only} LIMIT ${PROJECT_PAGE + 1}
  ) held
  LEFT JOIN ws_rows note ON note.rowid = held.live
  LEFT JOIN ws_rows top ON top.rowid = (SELECT r.rowid FROM ws_rows r WHERE r.path = note.path AND r.gone = 0 AND r.kind = 'file' ORDER BY r.at DESC LIMIT 1)
  ORDER BY held.id`;
const HELD = held("i.id > ''");
// Keep obsolete matches in the bounded source. Filtering them before
// checking its size could turn a truncated index into an empty snapshot.
const MATCHED = held("1", `(SELECT m.key, i.id, i.etag FROM ws_note_matches m
  LEFT JOIN ws_project_index i ON i.key = m.key
  WHERE m.selector = ? LIMIT ${PROJECT_PAGE + 1})`);
/** The same for the notes holding one of these ids, by the index on the id. */
const HELD_BY_ID = held("i.id > '' AND i.id IN (SELECT value FROM json_each(?))");

/** The rollback switch, read on every list ask: `off` is the old path alone, `serve` answers from the index, anything else is shadow. */
export function projectIndexMode(value) {
  const mode = typeof value === "string" ? value.trim().toLowerCase() : "";
  return mode === "off" || mode === "serve" ? mode : "shadow";
}

/**
 * @param {{sql: object, objects: object, read: (note: {key: string, path: string}) => void, sheets?: any, isProject?: (path: string) => boolean, now?: () => number}} options
 *   `sheets` (`projectSheets.js`) and `isProject(path)` (a note that is a project with no id) fill the project columns.
 *   `unread` (`moveLinks.js`) keeps the notes looked at while no live row named them, whose facts are not read here.
 *   `objects` is the object's key store (`texStore/objects.js`); `read` is `facts.js`'s own: it reads a live note's text again and keeps its facts, which the index then copies.
 */
export function projectIndex({ sql, objects, read, filters = [], unread = null, sheets = null, isProject = () => false, work, now = Date.now }) {
  const postings = noteMatches(sql, filters);
  // The warm ID-only path keeps its existing allowance. Additional
  // selectors divide that allowance across the possible posting updates.
  const drainKeys = Math.floor(DRAIN_KEYS / (1 + filters.length));
  const names = COLUMN_TYPES.map(([name]) => name);
  /** A row's upsert: its id and etag, then every project column, null in a note that is no project. */
  const KEEP = `INSERT INTO ws_project_index (key, id, etag, ${names.join(", ")}) VALUES (?, ?, ?, ${names.map(() => "?").join(", ")})
    ON CONFLICT(key) DO UPDATE SET id = excluded.id, etag = excluded.etag, ${names.map((name) => `${name} = excluded.${name}`).join(", ")}`;
  let ready = false;
  function schema() {
    if (ready) return;
    for (const statement of SCHEMA) sql.exec(statement);
    if (postings) postings.schema();
    else if (hasTable(sql, "ws_note_build")) {
      // The last property selector was removed. Reinstalling it must
      // rebuild any memberships changed while it was absent.
      sql.exec("UPDATE ws_note_build SET revision = '' WHERE id = 1 AND revision <> ''");
    }
    // Each workspace adds the project columns itself; adding one writes no row, and `projectRows.js` fills them.
    const have = new Set(all(sql.exec("SELECT name FROM pragma_table_info('ws_project_index')")).map((column) => column.name));
    for (const [name, type] of COLUMN_TYPES) if (!have.has(name)) sql.exec(`ALTER TABLE ws_project_index ADD COLUMN ${name} ${type}`);
    // The last update a row's Timeline was read against counts the saves the stall watch saw.
    sql.exec(PROJECT_SAVES);
    // The same index the change log keeps (`changeLog.js`), so a key finds its row without walking them all.
    sql.exec("CREATE INDEX IF NOT EXISTS ws_search_rows_key ON ws_rows (storage_key)");
    ready = true;
  }

  const state = (k) => all(sql.exec("SELECT v FROM ws_project_index_state WHERE k = ?", k))[0]?.v ?? null;
  const setState = (k, v) => sql.exec("INSERT INTO ws_project_index_state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, String(v));

  /** A key whose text changed (or went): read again at the next list read. Never throws into a write. */
  function noted(key) {
    if (!indexed(key)) return;
    try {
      schema();
      sql.exec("INSERT INTO ws_project_dirty (key, tries, next_at) VALUES (?, 0, 0) ON CONFLICT(key) DO UPDATE SET tries = 0, next_at = 0", key);
    } catch {
      // The sweep finds it.
    }
  }

  /** The key a row's text is stored at, or null. */
  const keyOfRow = (row) => row?.storage_key ?? (row?.note_id == null ? null : `notes/${row.note_id}.md`);

  /** The live note row stored at `key`, the one that wins its path: `{path, at, uploaded}`, or null. */
  function liveNote(key) {
    let row = all(sql.exec("SELECT path, at, uploaded FROM ws_rows WHERE storage_key = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", key))[0];
    const id = NOTE_KEY.exec(key)?.[1];
    if (row === undefined && id !== undefined) {
      row = all(sql.exec("SELECT path, at, uploaded FROM ws_rows WHERE note_id = ? AND storage_key IS NULL AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", id))[0];
    }
    if (row === undefined || typeof row.path !== "string" || !isNotePath(row.path)) return null;
    // Later rows win a path (`facts.js` `notes`): a note shadowed by a newer row at the same path is not listed.
    const top = all(sql.exec("SELECT storage_key, note_id FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", row.path))[0];
    return keyOfRow(top) === key ? { path: row.path, at: finite(row.at), uploaded: finite(row.uploaded) } : null;
  }

  /** The soonest due open step the lifecycle watch keeps for the sheet at `path`, as a check-in reads it (`projectStalls.js`). */
  function openStep(path) {
    if (!hasTable(sql, "ws_lifecycle_asks")) return null;
    const row = all(sql.exec("SELECT due, step_name FROM ws_lifecycle_asks WHERE path = ? AND due IS NOT NULL ORDER BY due LIMIT 1", path))[0];
    return row === undefined ? null : { due: Number(row.due), step: typeof row.step_name === "string" ? row.step_name : null };
  }

  /** The project columns of the live note at `key`, from its facts and the text they were read from. */
  function columnsOf(key, note, facts) {
    const said = typeof facts?.props === "string" ? JSON.parse(facts.props) : null;
    // Sealed, or past what one note keeps: no reader is told its front matter (`facts.js` `props`), so none is kept.
    if (said === null) return { filled: filledAt(facts.etag, false) };
    const properties = said.properties ?? {};
    work?.body(key);
    const body = objects.get(key, {})?.body;
    if (body === undefined) throw new Error("object unreadable");
    const saved = all(sql.exec("SELECT at FROM ws_project_saves WHERE note_id = ?", NOTE_KEY.exec(key)?.[1] ?? ""))[0]?.at;
    const beside = lifecycleCandidatesOf(note.path)?.paths[0] ?? null;
    return {
      ...projectColumns({
        properties,
        heading: said.heading ?? null,
        text: new TextDecoder().decode(body),
        stood: stoodAt({ ...note, saved }, properties),
        sheet: beside === null || sheets === null ? { etag: "", text: null } : sheets.own(beside),
        open: beside === null ? null : openStep(beside),
      }),
      filled: filledAt(facts.etag),
    };
  }

  const idOf = (json) => {
    if (typeof json !== "string") return null;
    try {
      const value = JSON.parse(json)?.properties?.[PROJECT_ID_KEY];
      return isProjectId(value) ? String(value).trim() : null;
    } catch {
      return null;
    }
  };

  /**
   * Read `key` as it is now and keep its id. Synchronous: nothing else runs between the read and the write. Whether its
   * text was read: a live note whose facts are already at its etag (the old list path keeps them so) is copied from them.
   */
  function apply(key) {
    const object = indexed(key) ? all(sql.exec("SELECT etag FROM objects WHERE key = ?", key))[0] : undefined;
    if (object === undefined) {
      postings?.update(key, null);
      sql.exec("DELETE FROM ws_project_index WHERE key = ?", key);
      unread?.drop(key);
      return false;
    }
    const note = liveNote(key);
    let id = null;
    let json = null;
    let columns = {};
    let readText = false;
    if (note !== null) {
      // A live note: its facts, read again as every facts ask reads them when they are behind, and the id copied from them.
      const current = (row) => row?.etag === object.etag;
      let facts = all(sql.exec("SELECT etag, props, whole FROM ws_facts WHERE key = ?", key))[0];
      if (!current(facts)) {
        read({ key, path: note.path });
        readText = true;
        facts = all(sql.exec("SELECT etag, props, whole FROM ws_facts WHERE key = ?", key))[0];
      }
      if (current(facts) && Number(facts.whole) === 1) json = facts.props;
      id = idOf(json);
      if (current(facts) && (id !== null || isProject(note.path))) {
        // Opens its text once more, for the Timeline: not counted, since only a project's is.
        columns = columnsOf(key, note, facts);
      }
    } else if (NOTE_KEY.test(key)) {
      readText = true;
      // Not listed now (trashed, or not a note row yet): kept, so a restore that writes no text finds its id.
      work?.body(key);
      const found = objects.get(key, {});
      if (found === null || found.body === undefined) throw new Error("object unreadable");
      const props = propsOf(new TextDecoder().decode(found.body));
      json = props === null ? null : JSON.stringify(props);
      if (json !== null && json.length > PROPS_BYTES) json = null;
      id = idOf(json);
    }
    postings?.update(key, json);
    sql.exec(KEEP, key, id, object.etag, ...names.map((name) => columns[name] ?? null));
    if (note === null) unread?.add(key);
    else unread?.drop(key);
    return readText;
  }

  /** Apply up to `keys` dirty keys that are due, `budget` of them read from their text at most. Whether none is left. */
  function drain(budget = APPLY_BUDGET, keys = drainKeys) {
    const at = now();
    const due = all(sql.exec("SELECT key, tries FROM ws_project_dirty WHERE next_at <= ? AND tries < ? ORDER BY next_at LIMIT ?", at, MAX_TRIES, keys));
    let reads = 0;
    for (const { key, tries } of due) {
      if (reads >= budget) break;
      try {
        if (apply(key)) reads += 1;
        sql.exec("DELETE FROM ws_project_dirty WHERE key = ?", key);
      } catch (error) {
        if (error instanceof ProjectLimit) throw error;
        const next = Number(tries) + 1;
        const wait = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** next);
        sql.exec("UPDATE ws_project_dirty SET tries = ?, next_at = ? WHERE key = ?", next, at + wait, key);
        console.log(JSON.stringify({ event: "project_index_apply_failed", key, tries: next, error: String(error?.message ?? error).slice(0, 200) }));
      }
    }
    return all(sql.exec("SELECT key FROM ws_project_dirty WHERE next_at >= 0 LIMIT 1")).length === 0;
  }

  /**
   * One page of the sweep: up to `keys` object keys after `after`, and the index rows between, the ones that differ
   * marked in key order until `budget` are. `{cursor, marked}`: `cursor` is the last key looked at (every key up to it
   * compared), or null when the page reached the end of the keys.
   */
  function sweepPage(after, keys, budget) {
    const from = after < FROM ? FROM : after;
    const stored = all(sql.exec("SELECT key, etag FROM objects WHERE key >= ? AND key > ? AND key < ? ORDER BY key LIMIT ?", from, after, TO, keys));
    // A range with many deletions may contain far more index rows than
    // stored keys. Merge only the common prefix the two bounded reads cover.
    const indexedRows = all(sql.exec(
      "SELECT key, etag FROM ws_project_index WHERE key >= ? AND key > ? AND key < ? ORDER BY key LIMIT ?",
      from, after, TO, keys,
    ));
    let last = stored.length === keys ? stored.at(-1).key : null;
    if (indexedRows.length === keys && (last === null || indexedRows.at(-1).key < last)) last = indexedRows.at(-1).key;
    const kept = new Map();
    for (const row of indexedRows) {
      if (last !== null && row.key > last) break;
      kept.set(row.key, row.etag);
    }
    const differ = [];
    for (const { key, etag } of stored) {
      if (last !== null && key > last) break;
      if (indexed(key) && kept.get(key) !== etag) differ.push(key);
      kept.delete(key);
    }
    // Index rows of keys no longer stored.
    for (const key of kept.keys()) if (indexed(key)) differ.push(key);
    if (differ.length > budget) {
      differ.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const marked = differ.slice(0, budget);
      for (const key of marked) noted(key);
      // Every key up to the last one marked is compared; the rest of the page is looked at again next read.
      return { cursor: budget === 0 ? after : marked[marked.length - 1], marked: marked.length };
    }
    for (const key of differ) noted(key);
    return { cursor: last, marked: differ.length };
  }

  /**
   * One step of the sweep from the cursor: up to `keys` object keys, a page at a time, marking at most `budget`.
   * Reaching the end of the keys finishes a full sweep: the first one makes the index `ready`.
   */
  function sweep(keys = SWEEP_KEYS, budget = DRAIN_KEYS) {
    let after = state("sweep") ?? "";
    let left = Math.max(0, budget);
    for (let looked = 0; looked < keys && left > 0; looked += SWEEP_KEYS) {
      const { cursor, marked } = sweepPage(after, Math.min(SWEEP_KEYS, keys - looked), left);
      left -= marked;
      if (cursor === null) {
        setState("sweep", "");
        if (state("ready") !== "1") setState("ready", "1");
        return;
      }
      after = cursor;
    }
    setState("sweep", after);
  }

  /** Index rows and marks outside the notes range (kept before it was one), `DROP_KEYS` of each per call. */
  function dropOutside() {
    for (const table of ["ws_project_index", "ws_project_dirty"]) {
      sql.exec(`DELETE FROM ${table} WHERE key IN (SELECT key FROM ${table} WHERE key < ? LIMIT ?)`, FROM, DROP_KEYS);
      sql.exec(`DELETE FROM ${table} WHERE key IN (SELECT key FROM ${table} WHERE key >= ? LIMIT ?)`, TO, DROP_KEYS);
    }
  }

  /**
   * Whether a live note row names a shared-editing key, which the old way reads (`facts.js` `local`) and the index does
   * not: the list then reads the old way. No writer names one today (a row's `storageKey` is its id key).
   */
  const outsideNote = () =>
    all(sql.exec("SELECT 1 FROM ws_rows WHERE storage_key >= ? AND storage_key < ? AND gone = 0 AND kind = 'file' LIMIT 1", COLLABORATION_FROM, COLLABORATION_TO)).length > 0;

  /** Dirty keys still waiting (due or backing off), uncertain ones too. */
  const waiting = () => finite(all(sql.exec("SELECT count(*) AS c FROM (SELECT 1 FROM ws_project_dirty WHERE next_at >= 0 LIMIT 20001)"))[0]?.c) ?? 0;

  /** `{dirty, uncertain, ready, parity}`: the health read, also returned with every list answer. */
  function health() {
    schema();
    const dirty = waiting();
    const uncertain = finite(all(sql.exec("SELECT count(*) AS c FROM (SELECT 1 FROM ws_project_dirty WHERE tries >= ? LIMIT 20001)", MAX_TRIES))[0]?.c) ?? 0;
    return {
      ready: state("ready") === "1",
      dirty,
      uncertain,
      parity: { same: finite(state("parity_same")) ?? 0, differ: finite(state("parity_differ")) ?? 0 },
      lifecycleParity: { same: finite(state("lifecycle_parity_same")) ?? 0, differ: finite(state("lifecycle_parity_differ")) ?? 0 },
      tableParity: { same: finite(state("table_parity_same")) ?? 0, differ: finite(state("table_parity_differ")) ?? 0 },
    };
  }

  /**
   * Which of `ids` (in capitals) a note holds, by the index on the id, once the notes saved since its last read are
   * applied (a small share, no sweep) and, for those still waiting, by their kept facts. A note in the trash counts:
   * restoring it brings its id back. An index still being built knows only the notes it has reached. The index keeps an
   * id as written, so it is asked for the ways people type one: ORBIT-2, orbit-2 and Orbit-2.
   */
  function heldIds(ids) {
    schema();
    const waiting = drain(HELD_READS, HELD_KEYS) ? [] : all(sql.exec(
      `SELECT json_extract(f.props, '$.properties.id') AS id FROM (SELECT key FROM ws_project_dirty WHERE next_at >= 0 LIMIT ?) d
      JOIN ws_facts f ON f.key = d.key WHERE f.props IS NOT NULL`, HELD_WAITING));
    const spelled = ids.flatMap((id) => [id, id.toLowerCase(), id[0] + id.slice(1).toLowerCase()]);
    const rows = all(sql.exec("SELECT id FROM ws_project_index WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(spelled)));
    return new Set([...rows, ...waiting].map((row) => String(row.id).trim().toUpperCase()));
  }

  /** Whether the index holds every note as it is now, once this call's share of the sweep (`keys`) and the marks are applied. */
  function settled(keys) {
    schema();
    dropOutside();
    // No more marked than this read's drain can apply, so what a write marked is not carried over read after read.
    const share = state("ready") === "1" ? keys : BACKFILL_KEYS;
    if (share > 0) sweep(share, drainKeys - waiting());
    if (!drain()) return false;
    if (state("ready") !== "1" || outsideNote()) return false;
    return all(sql.exec("SELECT key FROM ws_project_dirty WHERE tries >= ? LIMIT 1", MAX_TRIES)).length === 0;
  }

  /** The lifecycle sheet at `path` was read, or its open steps changed: the project beside it is read again. Never throws into the write. */
  function sheetNoted(path) {
    try {
      const folder = path === LIFECYCLE_FILE ? "" : path.endsWith(`/${LIFECYCLE_FILE}`) ? path.slice(0, -LIFECYCLE_FILE.length) : null;
      const beside = folder === null ? [`${path.slice(0, -(LIFECYCLE_FILE.length + 1))}.md`] : FRONT_NOTES.map((name) => `${folder}${name}`);
      for (const note of beside) {
        const row = all(sql.exec("SELECT storage_key, note_id FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", note))[0];
        if (row !== undefined) noted(keyOfRow(row));
      }
    } catch {
      // The row's `sheet_etag` tells a reader the sheet has moved on.
    }
  }

  /**
   * Every live note holding a project id, `[{path, id, updatedAt}]` by path, or `null` when the index cannot answer
   * for certain (not built yet, keys left dirty or uncertain, a row behind its object): the caller then reads the old way.
   * With `ids`, only the notes holding one of those: no other project's row is read, and no share of the sweep is taken,
   * since one caller asks for many ids in turn. Every other reader takes its share.
   */
  function holders(ids = null, withKeys = false) {
    if (!settled(ids === null ? SWEEP_KEYS : 0)) return null;
    return liveRows(all(ids === null ? sql.exec(HELD) : sql.exec(HELD_BY_ID, JSON.stringify(ids))), withKeys);
  }

  function selected(selector) {
    if (!postings || !settled(SWEEP_KEYS)) return null;
    postings.build(apply);
    return liveRows(all(sql.exec(MATCHED, selector)), true);
  }

  function liveRows(rows, withKeys) {
    const found = [];
    if (rows.length > PROJECT_PAGE) throw new ProjectLimit();
    for (const { key, id, etag, stored, path, at, top_key: storageKey, top_note: noteId } of rows) {
      // Behind its object: a write no mark saw. Not served; marked, so the next read applies it.
      if (etag == null || stored !== etag) {
        noted(key);
        return null;
      }
      // Not live, not a note, or shadowed by a newer row at its path (`liveNote`).
      if (typeof path !== "string" || !isNotePath(path) || keyOfRow({ storage_key: storageKey, note_id: noteId }) !== key) continue;
      found.push({ path, id, updatedAt: finite(at), ...(withKeys ? { key, noteId } : {}) });
    }
    return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  /**
   * Count one shadow comparison; log what differed, never the notes' text. `kind` is `list` (which notes hold an id),
   * `lifecycle` (a project's steps, checked by the gateway against the sheet as stored, `live/projectListRoute.js`) or
   * `table` (the project columns, checked against the notes, `projectRowsCheck.js`).
   */
  function parity(same, detail, kind = "list") {
    schema();
    const prefix = kind === "list" ? "parity" : `${kind}_parity`;
    const k = same ? `${prefix}_same` : `${prefix}_differ`;
    setState(k, (finite(state(k)) ?? 0) + 1);
    if (!same) console.log(JSON.stringify({ event: kind === "list" ? "project_index_parity" : `project_index_${kind}_parity`, ...detail }));
  }

  /** A number kept with the index's state (the lifecycle check's turn), raised by one. */
  function turn(k) {
    schema();
    const next = (finite(state(k)) ?? 0) + 1;
    setState(k, next);
    return next;
  }

  /** Drop the index: the next list read starts the backfill again. */
  function forget() {
    schema();
    sql.exec("DELETE FROM ws_project_index");
    sql.exec("DELETE FROM ws_project_dirty");
    sql.exec("DELETE FROM ws_project_index_state");
    if (postings) sql.exec("UPDATE ws_note_build SET cursor = NULL WHERE id = 1");
  }

  return { noted, sheetNoted, holders, heldIds, selected, settled, liveNote, apply, health, parity, turn, forget };
}
