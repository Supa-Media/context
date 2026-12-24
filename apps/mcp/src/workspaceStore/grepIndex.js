/**
 * A workspace object's trigram index: which parts of which notes hold every three-letter run of a pattern, so `ws.grep`
 * reads the few parts that can match instead of every note (Dev, 2026-12-24: "can we make our grep implementation super
 * cheap?"; `docs/decisions/search/grep-and-glob.md`).
 *
 * The index only offers places to look. Every one is read and matched by ripgrep's engine before it is answered, and
 * judged by the caller's `judge` before it is read, so an answer is the notes' own text and never the index's.
 *
 * - **Parts.** A note is cut at line ends into parts of about `PART_BYTES`, each one row of an FTS5 table that keeps
 *   trigrams alone (`content=''`, `detail='none'`): no text, no positions. Where a cut falls depends on the lines
 *   around it, so an edit moves the cuts near it and no others, and only the parts that changed are written again.
 * - **Four tables**, by who may read (`team`, `private`) and by archive or not. A reader who may see only team notes
 *   is answered from the team tables, so how long a grep takes says nothing about a private note's text.
 * - **Never stale.** Triggers note every changed note (`changeLog.js`). A changed note is read whole by a grep until
 *   `catchUp` has indexed it, so a grep writes nothing and never misses a line just saved.
 *
 * A disposable derivative of the notes: dropping these tables loses nothing.
 */

import { canSee } from "../privacy/engine.js";
import { isArchived } from "../search/priors.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { TEX_TABLES } from "../texStore/objects.js";
import { changeLog, PERSON_TEX_KEY } from "./changeLog.js";
import { parsedRules } from "./parsedRules.js";
import { APART, decoder, encoder, ENCRYPTED, FIELDS, formOf, PARTS_PER_NOTE, partsOf, slotsOf, TABLES, viewOf, WHOLE, withoutMarkers } from "./grepIndexParts.js";
import { grepIndexSearch, rulesStamp } from "./grepIndexSearch.js";

export { partsOf } from "./grepIndexParts.js";
export { FRESH_BYTES, FRESH_NOTES } from "./grepIndexSearch.js";

const LAYOUT = "1";
const NOBODY = new Set();
/** The longest line the index takes: SQLite in the runtime refuses a value of about 4.2 MB. */
const VALUE_MAX = 2 * 1024 * 1024;
/** Notes judged again in one `catchUp` after the access rules change: about 15 ms with 200 folder rules. */
const JUDGED_A_CALL = 500;
/** The table a note is in: `team` for one a member who holds no name sees, so a folder sealed to everyone is not in it. */
const tableOf = (path, rules, overrides) => (canSee(path, "team", rules, overrides, NOBODY) ? 0 : 1) + (isArchived(path) ? 2 : 0);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_grep_notes (
    id INTEGER PRIMARY KEY,
    row_id TEXT NOT NULL UNIQUE,
    path TEXT NOT NULL,
    key TEXT NOT NULL,
    tex INTEGER NOT NULL,
    etag TEXT NOT NULL,
    size INTEGER NOT NULL,
    tbl INTEGER NOT NULL,
    form INTEGER NOT NULL,
    parts BLOB
  )`,
  // Each table's notes in path order, and those that hold no part: encrypted ones, counted, and `APART` ones, read.
  `CREATE INDEX IF NOT EXISTS ws_grep_notes_walk ON ws_grep_notes (tbl, path, id, size)`,
  `CREATE INDEX IF NOT EXISTS ws_grep_notes_partless ON ws_grep_notes (tbl, path, id) WHERE form >= 2`,
  `CREATE TABLE IF NOT EXISTS ws_grep_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  ...TABLES.map((table) => `CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING fts5(text, content='', contentless_delete=1, detail='none', tokenize='trigram case_sensitive 1')`),
];

const all = (cursor) => cursor.toArray();
/** The text as the index holds it: lower case, with the two letters that equal an ASCII one when case is ignored. */
const foldForIndex = (text) => text.toLowerCase().replaceAll("\u017f", "s").replaceAll("\u212a", "k").replaceAll("\0", " ");

/**
 * The index over `sql`, beside `rows` (`rows.js`).
 *
 * @param {{exec: (query: string, ...binds: unknown[]) => {toArray(): object[]}}} sql
 * @param {{rows: ReturnType<typeof import("./rows.js").workspaceRows>}} held
 */
export function workspaceGrepIndex(sql, { rows }) {
  const log = changeLog(sql, "ws_grep");
  const meta = (name) => all(sql.exec("SELECT value FROM ws_grep_meta WHERE name = ?", name))[0]?.value ?? null;
  const setMeta = (name, value) => sql.exec("INSERT INTO ws_grep_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, value);

  let ready = false;
  const schema = () => {
    if (!ready) {
      for (const statement of SCHEMA) sql.exec(statement);
      log.ensure();
      if (meta("layout") !== LAYOUT) {
        for (const table of TABLES) sql.exec(`INSERT INTO ${table}(${table}) VALUES ('delete-all')`);
        sql.exec("DELETE FROM ws_grep_notes");
        sql.exec("DELETE FROM ws_grep_meta");
        log.clearKeys();
        log.markAll();
        setMeta("layout", LAYOUT);
      }
      ready = true;
    }
    log.ensure();
  };

  /** A note's text: its own notes, or the person's Tex tables. One value where it is under a chunk, as nearly all are. */
  const bytesAt = (key, tex) => {
    const table = Number(tex) === 1 ? TEX_TABLES.chunks : "chunks";
    const found = all(sql.exec(`SELECT data FROM ${table} WHERE key = ? ORDER BY n`, key));
    if (found.length === 0) return null;
    if (found.length === 1) return new Uint8Array(found[0].data.buffer ?? found[0].data, found[0].data.byteOffset ?? 0, found[0].data.byteLength);
    const whole = new Uint8Array(found.reduce((sum, { data }) => sum + data.byteLength, 0));
    let at = 0;
    for (const { data } of found) {
      whole.set(new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength), at);
      at += data.byteLength;
    }
    return whole;
  };

  /** Where a row's text is and which version, or `null` for a row that is not a live note held in this object. */
  const liveAt = (id) => {
    const row = all(sql.exec("SELECT path, storage_key, note_id, kind, gone FROM ws_rows WHERE id = ?", id))[0];
    if (!row || Number(row.gone) !== 0 || row.kind !== "file" || !isNotePath(row.path)) return null;
    const storageKey = row.storage_key ?? (typeof row.note_id === "string" ? `notes/${row.note_id}.md` : null);
    if (typeof storageKey !== "string") return null;
    const texKey = PERSON_TEX_KEY.exec(storageKey)?.[1] ?? null;
    if (texKey === null && !storageKey.startsWith("notes/")) return null;
    if (texKey !== null && !log.texReady) return null;
    const key = texKey ?? storageKey;
    const text = all(sql.exec(`SELECT etag, size FROM ${texKey === null ? "objects" : TEX_TABLES.objects} WHERE key = ?`, key))[0];
    return text === undefined ? null : { path: row.path, key, tex: texKey === null ? 0 : 1, etag: text.etag, size: Number(text.size) };
  };

  const search = grepIndexSearch({ sql, rows, log, meta, bytesAt, liveAt });

  const dropParts = (note) => {
    const table = TABLES[Number(note.tbl)];
    for (const slot of slotsOf(note.parts)) sql.exec(`DELETE FROM ${table} WHERE rowid = ?`, Number(note.id) * PARTS_PER_NOTE + slot);
  };

  /**
   * `take`, where one note that cannot be indexed never holds back the rest: it is set apart, with no parts, and every
   * grep reads it whole until it changes. An object that can write nothing at all fails here too, and the slice with it.
   */
  const refresh = (rowId, rules, overrides, room) => {
    try {
      return take(rowId, rules, overrides, room);
    } catch (error) {
      const live = liveAt(rowId);
      if (live === null) throw error;
      const was = all(sql.exec("SELECT id FROM ws_grep_notes WHERE row_id = ?", rowId))[0];
      const id = was === undefined ? nextId() : Number(was.id);
      for (const table of TABLES) sql.exec(`DELETE FROM ${table} WHERE rowid >= ? AND rowid < ?`, id * PARTS_PER_NOTE, (id + 1) * PARTS_PER_NOTE);
      keep(id, rowId, live, tableOf(live.path, rules, overrides), APART, new Uint32Array(0));
      console.log(JSON.stringify({ event: "grep_note_apart", kind: String(error?.name ?? "Error"), bytes: live.size }));
      return live.size;
    }
  };

  const nextId = () => Number(all(sql.exec("SELECT coalesce(max(id), 0) + 1 AS id FROM ws_grep_notes"))[0].id);
  const keep = (id, rowId, live, tbl, form, view) => sql.exec(
    `INSERT INTO ws_grep_notes (id, row_id, path, key, tex, etag, size, tbl, form, parts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET path = excluded.path, key = excluded.key, tex = excluded.tex, etag = excluded.etag, size = excluded.size, tbl = excluded.tbl, form = excluded.form, parts = excluded.parts`,
    id, rowId, live.path, live.key, live.tex, live.etag, live.size, tbl, form, new Uint8Array(view.buffer),
  );

  /** One row's entry brought up to it. Answers the bytes of text read, or `null` where that is over `room`. */
  const take = (rowId, rules, overrides, room) => {
    const live = liveAt(rowId);
    const was = all(sql.exec("SELECT id, path, key, tex, etag, tbl, parts FROM ws_grep_notes WHERE row_id = ?", rowId))[0] ?? null;
    if (was !== null) search.changing(rowId, was.path, was.id);
    if (live === null) {
      if (was !== null) {
        dropParts(was);
        sql.exec("DELETE FROM ws_grep_notes WHERE id = ?", was.id);
      }
      return 0;
    }
    const tbl = tableOf(live.path, rules, overrides);
    if (was !== null && was.etag === live.etag && was.key === live.key && Number(was.tbl) === tbl) {
      if (was.path !== live.path) sql.exec("UPDATE ws_grep_notes SET path = ? WHERE id = ?", live.path, was.id);
      return 0;
    }
    if (live.size > room) return null;
    const bytes = bytesAt(live.key, live.tex) ?? new Uint8Array(0);
    const form = formOf(bytes);
    const text = form === WHOLE ? encoder.encode(withoutMarkers(bytes)) : bytes;
    const parts = form === ENCRYPTED ? [] : partsOf(text);
    // Every part but the last is `PART_MIN` or more, so the largest note a store keeps (25 MB) stays under this. One line
    // may be longer than SQLite takes in one value: `refresh` sets such a note apart.
    if (parts.length > PARTS_PER_NOTE || parts.some((part) => part.length > VALUE_MAX)) throw new RangeError("a note the index cannot hold");
    const id = was === null ? nextId() : Number(was.id);
    if (was === null) search.changing(rowId, null, id);
    // The parts it already holds, by what is in them: those stay as they are, wherever in the note they are now.
    const kept = new Map();
    if (was !== null && Number(was.tbl) !== tbl) dropParts(was);
    else if (was !== null) {
      const view = viewOf(was.parts);
      for (let at = 0; at < view.length; at += FIELDS) kept.set(`${view[at + 4]}.${view[at + 5]}.${view[at + 1]}`, view[at + 3]);
    }
    const wanted = new Map();
    const stale = new Map(kept);
    for (const part of parts) {
      const name = `${part.h1}.${part.h2}.${part.length}`;
      if (kept.has(name)) stale.delete(name);
      wanted.set(name, part);
    }
    for (const slot of stale.values()) {
      sql.exec(`DELETE FROM ${TABLES[tbl]} WHERE rowid = ?`, id * PARTS_PER_NOTE + slot);
    }
    // The lowest slots not in use, so none ever reaches the next note's: a note has fewer parts than slots.
    const held = new Set([...kept].filter(([name]) => !stale.has(name)).map(([, slot]) => slot));
    for (const name of stale.keys()) kept.delete(name);
    let free = 0;
    const view = new Uint32Array(parts.length * FIELDS);
    parts.forEach((part, n) => {
      const name = `${part.h1}.${part.h2}.${part.length}`;
      let slot = kept.get(name);
      if (slot === undefined) {
        while (held.has(free)) free += 1;
        slot = free++;
        kept.set(name, slot);
        sql.exec(`INSERT INTO ${TABLES[tbl]} (rowid, text) VALUES (?, ?)`, id * PARTS_PER_NOTE + slot, foldForIndex(decoder.decode(text.subarray(part.offset, part.offset + part.length))));
      }
      view.set([part.offset, part.length, part.line, slot, part.h1, part.h2], n * FIELDS);
    });
    keep(id, rowId, live, tbl, form, view);
    return bytes.byteLength;
  };

  return {
    /** Bring the index up to the notes, spending at most `rows` changed notes and `bytes` of text; answers what still waits, `null` with no member rules held. */
    catchUp({ rows: maxRows = 400, bytes = 256 * 1024 } = {}) {
      schema();
      const held = rows.rules("member");
      if (held === null) return null;
      const { rules, overrides } = parsedRules(held);
      const stamp = rulesStamp(held);
      if (meta("rules") !== stamp) {
        // Changed rules can move any note between tables. Judged a page at a time, one a call, no text read; a grep
        // finds the old stamp and stands aside until the last page is done.
        const reached = JSON.parse(meta("judging") ?? "null");
        const notes = all(sql.exec("SELECT id, row_id, path, tbl FROM ws_grep_notes WHERE id > ? ORDER BY id LIMIT ?", reached?.stamp === stamp ? reached.id : 0, JUDGED_A_CALL));
        for (const note of notes) if (tableOf(note.path, rules, overrides) !== Number(note.tbl)) log.again(note.row_id);
        if (notes.length === JUDGED_A_CALL) {
          setMeta("judging", JSON.stringify({ stamp, id: Number(notes.at(-1).id) }));
          return log.pending() + 1;
        }
        sql.exec("DELETE FROM ws_grep_meta WHERE name = 'judging'");
        setMeta("rules", stamp);
      }
      log.keysToRows();
      let spent = 0;
      let done = 0;
      while (done < maxRows && spent < bytes) {
        const ids = log.take(Math.min(50, maxRows - done));
        if (ids.length === 0) break;
        for (const id of ids) {
          const read = refresh(id, rules, overrides, spent === 0 ? Infinity : bytes - spent);
          if (read === null) return log.pending();
          log.done(id);
          spent += read;
          done += 1;
          if (spent >= bytes || done >= maxRows) break;
        }
      }
      return log.pending();
    },

    /** Every match for one reader, or `null` where the index cannot answer (`grepIndexSearch.js`). */
    grep(ask) {
      // Its first tables are made by `catchUp`, on the alarm: making them marks every note, too much for one search.
      if (!ready && (all(sql.exec("SELECT 1 AS made FROM sqlite_master WHERE type = 'table' AND name = 'ws_grep_meta'")).length === 0 || meta("layout") !== LAYOUT)) return null;
      schema();
      return search.grep(ask);
    },
  };
}
