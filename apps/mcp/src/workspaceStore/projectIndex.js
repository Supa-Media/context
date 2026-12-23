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
 * The sweep walks the object keys in order, `SWEEP_KEYS` per list read, marking any key whose stored etag differs from
 * the index's (or which the index lacks, or which no longer exists): this is the backfill on a new or rebuilt index, and
 * afterwards the scheduled reconciliation that catches a write no mark saw.
 *
 * A list is served from the index only when it is ready, no dirty key is left after the batch, none is uncertain, and
 * every returned row's etag still matches its object; otherwise `list` answers `null` and the caller uses the old path.
 */

import { propsOf } from "../tree/props.js";
import { isProjectId, PROJECT_ID_KEY } from "../projects/projectPaths.js";
import { isWorkspaceObjectKey } from "./api.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";

/** Dirty keys one list read applies at most. */
export const APPLY_BUDGET = 500;
/** Object keys one list read sweeps. */
export const SWEEP_KEYS = 500;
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
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const finite = (value) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));

/** The rollback switch, read on every list ask: `off` is the old path alone, `serve` answers from the index, anything else is shadow. */
export function projectIndexMode(value) {
  const mode = typeof value === "string" ? value.trim().toLowerCase() : "";
  return mode === "off" || mode === "serve" ? mode : "shadow";
}

/**
 * @param {{sql: object, objects: object, read: (note: {key: string, path: string}) => void, now?: () => number}} options
 *   `objects` is the object's key store (`texStore/objects.js`); `read` is `facts.js`'s own: it reads a live note's text again and keeps its facts, which the index then copies.
 */
export function projectIndex({ sql, objects, read, now = Date.now }) {
  let ready = false;
  function schema() {
    if (ready) return;
    for (const statement of SCHEMA) sql.exec(statement);
    // The same index the change log keeps (`changeLog.js`), so a key finds its row without walking them all.
    sql.exec("CREATE INDEX IF NOT EXISTS ws_search_rows_key ON ws_rows (storage_key)");
    ready = true;
  }

  const state = (k) => all(sql.exec("SELECT v FROM ws_project_index_state WHERE k = ?", k))[0]?.v ?? null;
  const setState = (k, v) => sql.exec("INSERT INTO ws_project_index_state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, String(v));

  /** A key whose text changed (or went): read again at the next list read. Never throws into a write. */
  function noted(key) {
    if (!isWorkspaceObjectKey(key)) return;
    try {
      schema();
      sql.exec("INSERT INTO ws_project_dirty (key, tries, next_at) VALUES (?, 0, 0) ON CONFLICT(key) DO UPDATE SET tries = 0, next_at = 0", key);
    } catch {
      // The sweep finds it.
    }
  }

  /** The live note row stored at `key`, the one that wins its path: `{path, at}`, or null. */
  function liveNote(key) {
    let row = all(sql.exec("SELECT path, at FROM ws_rows WHERE storage_key = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", key))[0];
    const id = NOTE_KEY.exec(key)?.[1];
    if (row === undefined && id !== undefined) {
      row = all(sql.exec("SELECT path, at FROM ws_rows WHERE note_id = ? AND storage_key IS NULL AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", id))[0];
    }
    if (row === undefined || typeof row.path !== "string" || !isNotePath(row.path)) return null;
    // Later rows win a path (`facts.js` `notes`): a note shadowed by a newer row at the same path is not listed.
    const top = all(sql.exec("SELECT storage_key, note_id FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", row.path))[0];
    const topKey = top?.storage_key ?? (top?.note_id == null ? null : `notes/${top.note_id}.md`);
    return topKey === key ? { path: row.path, at: finite(row.at) } : null;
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

  /** Read `key` as it is now and keep its id. Synchronous: nothing else runs between the read and the write. */
  function apply(key) {
    const object = all(sql.exec("SELECT etag FROM objects WHERE key = ?", key))[0];
    if (object === undefined) {
      sql.exec("DELETE FROM ws_project_index WHERE key = ?", key);
      return;
    }
    const note = liveNote(key);
    let id = null;
    if (note !== null) {
      // A live note: its facts read again as every facts ask reads them, and the id copied from them.
      read({ key, path: note.path });
      const facts = all(sql.exec("SELECT etag, props, whole FROM ws_facts WHERE key = ?", key))[0];
      if (facts?.etag === object.etag && Number(facts.whole) === 1) id = idOf(facts.props);
    } else if (NOTE_KEY.test(key)) {
      // Not listed now (trashed, or not a note row yet): kept, so a restore that writes no text finds its id.
      const found = objects.get(key, {});
      if (found === null || found.body === undefined) throw new Error("object unreadable");
      const props = propsOf(new TextDecoder().decode(found.body));
      const json = props === null ? null : JSON.stringify(props);
      if (json !== null && json.length <= PROPS_BYTES) id = idOf(json);
    }
    sql.exec(
      "INSERT INTO ws_project_index (key, id, etag) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET id = excluded.id, etag = excluded.etag",
      key,
      id,
      object.etag,
    );
  }

  /** Apply up to `budget` dirty keys that are due. Whether none is left. */
  function drain(budget = APPLY_BUDGET) {
    const at = now();
    const due = all(sql.exec("SELECT key, tries FROM ws_project_dirty WHERE next_at <= ? ORDER BY next_at LIMIT ?", at, budget));
    for (const { key, tries } of due) {
      if (Number(tries) >= MAX_TRIES) continue;
      try {
        apply(key);
        sql.exec("DELETE FROM ws_project_dirty WHERE key = ?", key);
      } catch (error) {
        const next = Number(tries) + 1;
        const wait = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** next);
        sql.exec("UPDATE ws_project_dirty SET tries = ?, next_at = ? WHERE key = ?", next, at + wait, key);
        console.log(JSON.stringify({ event: "project_index_apply_failed", key, tries: next, error: String(error?.message ?? error).slice(0, 200) }));
      }
    }
    return all(sql.exec("SELECT key FROM ws_project_dirty WHERE next_at >= 0 LIMIT 1")).length === 0;
  }

  /** One step of the sweep: `SWEEP_KEYS` object keys after the cursor, and the index rows between, marked when they differ. */
  function sweep(keys = SWEEP_KEYS) {
    const after = state("sweep") ?? "";
    const stored = all(sql.exec("SELECT key, etag FROM objects WHERE key > ? ORDER BY key LIMIT ?", after, keys));
    const last = stored.length === keys ? stored[stored.length - 1].key : null;
    const indexed = new Map(
      all(
        last === null
          ? sql.exec("SELECT key, etag FROM ws_project_index WHERE key > ? ORDER BY key", after)
          : sql.exec("SELECT key, etag FROM ws_project_index WHERE key > ? AND key <= ? ORDER BY key", after, last),
      ).map((row) => [row.key, row.etag]),
    );
    for (const { key, etag } of stored) {
      if (isWorkspaceObjectKey(key) && indexed.get(key) !== etag) noted(key);
      indexed.delete(key);
    }
    // Index rows of keys no longer stored.
    for (const key of indexed.keys()) noted(key);
    if (last === null) {
      setState("sweep", "");
      if (state("ready") !== "1") setState("ready", "1");
    } else {
      setState("sweep", last);
    }
  }

  /** `{dirty, uncertain, ready, parity}`: the health read, also returned with every list answer. */
  function health() {
    schema();
    const dirty = finite(all(sql.exec("SELECT count(*) AS c FROM ws_project_dirty WHERE next_at >= 0"))[0]?.c) ?? 0;
    const uncertain = finite(all(sql.exec("SELECT count(*) AS c FROM ws_project_dirty WHERE tries >= ?", MAX_TRIES))[0]?.c) ?? 0;
    return {
      ready: state("ready") === "1",
      dirty,
      uncertain,
      parity: { same: finite(state("parity_same")) ?? 0, differ: finite(state("parity_differ")) ?? 0 },
      lifecycleParity: { same: finite(state("lifecycle_parity_same")) ?? 0, differ: finite(state("lifecycle_parity_differ")) ?? 0 },
    };
  }

  /**
   * Every live note holding a project id, `[{path, id, updatedAt}]` by path, or `null` when the index cannot answer
   * for certain (not built yet, keys left dirty or uncertain, a row behind its object): the caller then reads the old way.
   */
  function holders() {
    schema();
    sweep();
    if (!drain()) return null;
    if (state("ready") !== "1") return null;
    if (all(sql.exec("SELECT key FROM ws_project_dirty WHERE tries >= ? LIMIT 1", MAX_TRIES)).length > 0) return null;
    const found = [];
    for (const { key, id, etag } of all(sql.exec("SELECT key, id, etag FROM ws_project_index WHERE id > '' ORDER BY id"))) {
      const object = all(sql.exec("SELECT etag FROM objects WHERE key = ?", key))[0];
      // Behind its object: a write no mark saw. Not served; marked, so the next read applies it.
      if (object === undefined || object.etag !== etag) {
        noted(key);
        return null;
      }
      const note = liveNote(key);
      if (note === null) continue;
      found.push({ path: note.path, id, updatedAt: note.at });
    }
    return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  /**
   * Count one shadow comparison; log what differed, never the notes' text. `kind` is `list` (which notes hold an id) or
   * `lifecycle` (a project's steps, checked by the gateway against the sheet as stored, `live/projectListRoute.js`).
   */
  function parity(same, detail, kind = "list") {
    schema();
    const prefix = kind === "lifecycle" ? "lifecycle_parity" : "parity";
    const k = same ? `${prefix}_same` : `${prefix}_differ`;
    setState(k, (finite(state(k)) ?? 0) + 1);
    if (!same) console.log(JSON.stringify({ event: kind === "lifecycle" ? "project_index_lifecycle_parity" : "project_index_parity", ...detail }));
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
  }

  return { noted, holders, health, parity, turn, forget };
}
