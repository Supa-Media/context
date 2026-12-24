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

import { effectiveVisibility } from "../privacy/engine.js";
import { isArchived } from "../search/priors.js";
import comments from "../../../../packages/shared/src/comments.cjs";
import { isEncryptedNote } from "../encryption/format.js";
import { MARKER_KEY } from "../encryption/primitives.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { TEX_TABLES } from "../texStore/objects.js";
import { changeLog, PERSON_TEX_KEY } from "./changeLog.js";
import { parsedRules } from "./parsedRules.js";
import { matchingLines, matchingLinesOfBytes } from "../search/grep.js";

const LAYOUT = "1";
/** A part ends at the first line end past `PART_MIN` bytes that its line picks, and past `PART_MAX` at any line end. */
const PART_MIN = 2 * 1024;
const PART_MAX = 8 * 1024;
/** One line in this many ends a part, once it is long enough. */
const CUT_EVERY = 16;
/** Parts one note may have: a part's row number is its note's number and its place here. */
const PARTS_PER_NOTE = 16_384;
/** Notes changed since the last catch-up a grep reads whole; past either, it is not answered from the index. */
export const FRESH_NOTES = 100;
export const FRESH_BYTES = 2 * 1024 * 1024;
/** Notes in a folder small enough to be read whole instead of asking the index. */
const FEW_NOTES = 8;
const FEW_BYTES = 64 * 1024;
/** Notes listed for a folder; for a larger one each match's own path says whether it is inside. */
const FOLDER_NOTES = 2_000;
/** Matches found outside a folder before its notes are listed. */
const OUTSIDE_FIRST = 24;
/** Parts asked for at a time: few first, because most patterns are rare or stop early. */
const PAGE_FIRST = 32;
const PAGE_MAX = 512;

/** What a note's text needs that its bytes alone do not give. */
const PLAIN = 0;
/** Holds a comment marker or a byte order mark: matched whole, as text, with those taken out. */
const WHOLE = 1;
const ENCRYPTED = 2;

const TABLES = ["ws_grep_team", "ws_grep_private", "ws_grep_team_old", "ws_grep_private_old"];
const tableOf = (visibility, path) => (visibility === "team" ? 0 : 1) + (isArchived(path) ? 2 : 0);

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
  `CREATE INDEX IF NOT EXISTS ws_grep_notes_path ON ws_grep_notes (path, id, tbl, size)`,
  `CREATE INDEX IF NOT EXISTS ws_grep_notes_tbl ON ws_grep_notes (tbl, id)`,
  `CREATE TABLE IF NOT EXISTS ws_grep_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  ...TABLES.map((table) => `CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING fts5(text, content='', contentless_delete=1, detail='none', tokenize='trigram case_sensitive 1')`),
];

const all = (cursor) => cursor.toArray();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const encoder = new TextEncoder();
const NEWLINE = 10;
const COMMENT_OPEN = encoder.encode("<!--");
const ENCRYPTION_KEY = encoder.encode(MARKER_KEY);

/** The text as the index holds it: lower case, with the two letters that equal an ASCII one when case is ignored. */
const foldForIndex = (text) => text.toLowerCase().replaceAll("\u017f", "s").replaceAll("\u212a", "k").replaceAll("\0", " ");

const FIELDS = 6; // offset, length, first line, slot, two halves of a hash

/** `bytes` cut into parts: `{offset, length, line, h1, h2}`, by lines, at places the lines themselves pick. */
export function partsOf(bytes) {
  const parts = [];
  let start = 0;
  let startLine = 1;
  let line = 1;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let lineHash = 0;
  for (let at = 0; at < bytes.length; at += 1) {
    const byte = bytes[at];
    h1 = Math.imul(h1 ^ byte, 0x01000193);
    h2 = Math.imul(h2 ^ byte, 0x5bd1e995);
    h2 ^= h2 >>> 15;
    if (byte !== NEWLINE) {
      lineHash = Math.imul(lineHash ^ byte, 0x01000193);
      continue;
    }
    line += 1;
    const length = at + 1 - start;
    if (length >= PART_MAX || (length >= PART_MIN && ((lineHash >>> 8) % CUT_EVERY) === 0)) {
      parts.push({ offset: start, length, line: startLine, h1: h1 >>> 0, h2: h2 >>> 0 });
      start = at + 1;
      startLine = line;
      h1 = 0x811c9dc5;
      h2 = 0x9e3779b9;
    }
    lineHash = 0;
  }
  if (start < bytes.length) parts.push({ offset: start, length: bytes.length - start, line: startLine, h1: h1 >>> 0, h2: h2 >>> 0 });
  return parts;
}

/** Whether `needle` is in `bytes`. */
function holds(bytes, needle) {
  for (let at = bytes.indexOf(needle[0]); at !== -1; at = bytes.indexOf(needle[0], at + 1)) {
    let same = 1;
    while (same < needle.length && bytes[at + same] === needle[same]) same += 1;
    if (same === needle.length) return true;
  }
  return false;
}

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

  const formOf = (bytes) => {
    if (holds(bytes, ENCRYPTION_KEY) && isEncryptedNote(asText(bytes))) return ENCRYPTED;
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return WHOLE;
    return holds(bytes, COMMENT_OPEN) && asText(bytes) !== withoutMarkers(bytes) ? WHOLE : PLAIN;
  };

  const dropParts = (note) => {
    const table = TABLES[Number(note.tbl)];
    for (const slot of slotsOf(note.parts)) sql.exec(`DELETE FROM ${table} WHERE rowid = ?`, Number(note.id) * PARTS_PER_NOTE + slot);
  };

  /** One row's entry brought up to it. Answers the bytes of text read, or `null` where that is over `room`. */
  const refresh = (rowId, rules, overrides, room) => {
    const live = liveAt(rowId);
    const was = all(sql.exec("SELECT id, path, key, tex, etag, tbl, parts FROM ws_grep_notes WHERE row_id = ?", rowId))[0] ?? null;
    if (live === null) {
      if (was !== null) {
        dropParts(was);
        sql.exec("DELETE FROM ws_grep_notes WHERE id = ?", was.id);
      }
      return 0;
    }
    const tbl = tableOf(effectiveVisibility(live.path, rules, overrides), live.path);
    if (was !== null && was.etag === live.etag && was.key === live.key && Number(was.tbl) === tbl) {
      if (was.path !== live.path) sql.exec("UPDATE ws_grep_notes SET path = ? WHERE id = ?", live.path, was.id);
      return 0;
    }
    if (live.size > room) return null;
    const bytes = bytesAt(live.key, live.tex) ?? new Uint8Array(0);
    const form = formOf(bytes);
    const text = form === WHOLE ? encoder.encode(withoutMarkers(bytes)) : bytes;
    const parts = form === ENCRYPTED ? [] : partsOf(text);
    // Every part but the last is `PART_MIN` or more, so the largest note a store keeps (25 MB) stays under this.
    if (parts.length > PARTS_PER_NOTE) throw new RangeError("a note of too many parts");
    const id = was === null ? Number(all(sql.exec("SELECT coalesce(max(id), 0) + 1 AS id FROM ws_grep_notes"))[0].id) : Number(was.id);
    // The parts it already holds, by what is in them: those stay as they are, wherever in the note they are now.
    const kept = new Map();
    const free = [];
    let nextSlot = 0;
    if (was !== null && Number(was.tbl) !== tbl) dropParts(was);
    else if (was !== null) {
      const view = viewOf(was.parts);
      for (let at = 0; at < view.length; at += FIELDS) kept.set(`${view[at + 4]}.${view[at + 5]}.${view[at + 1]}`, view[at + 3]);
      nextSlot = Math.max(-1, ...slotsOf(was.parts)) + 1;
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
      free.push(slot);
    }
    const view = new Uint32Array(parts.length * FIELDS);
    parts.forEach((part, n) => {
      const name = `${part.h1}.${part.h2}.${part.length}`;
      let slot = kept.get(name);
      if (slot === undefined) {
        slot = free.length > 0 ? free.pop() : nextSlot++;
        kept.set(name, slot);
        sql.exec(`INSERT INTO ${TABLES[tbl]} (rowid, text) VALUES (?, ?)`, id * PARTS_PER_NOTE + slot, foldForIndex(decoder.decode(text.subarray(part.offset, part.offset + part.length))));
      }
      view.set([part.offset, part.length, part.line, slot, part.h1, part.h2], n * FIELDS);
    });
    sql.exec(
      `INSERT INTO ws_grep_notes (id, row_id, path, key, tex, etag, size, tbl, form, parts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET path = excluded.path, key = excluded.key, tex = excluded.tex, etag = excluded.etag, size = excluded.size, tbl = excluded.tbl, form = excluded.form, parts = excluded.parts`,
      id, rowId, live.path, live.key, live.tex, live.etag, live.size, tbl, form, new Uint8Array(view.buffer),
    );
    return bytes.byteLength;
  };

  return {
    /** Bring the index up to the notes, spending at most `rows` changed notes and `bytes` of text; answers what still waits, `null` with no member rules held. */
    catchUp({ rows: maxRows = 400, bytes = 256 * 1024 } = {}) {
      schema();
      const held = rows.rules("member");
      if (held === null) return null;
      const { rules, overrides } = parsedRules(held);
      const stamp = JSON.stringify([held.accessVersion ?? null, held.etag ?? null]);
      if (meta("rules") !== stamp) {
        // full-scan-ok: only when the access rules change, which can move any note between tables; no text is read
        const notes = all(sql.exec("SELECT row_id, path, tbl FROM ws_grep_notes"));
        for (const note of notes) if (tableOf(effectiveVisibility(note.path, rules, overrides), note.path) !== Number(note.tbl)) log.again(note.row_id);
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

    /**
     * Every match for one reader, or `null` where the index is too far behind to answer from.
     *
     * @param {{plan: {match: string, crosses: boolean}, matcher: object, judge: object, folder: string, exact: string|null, glob: ((path: string) => boolean)|null, cursor: number, limit: number, maxBytes: number, maxLines: number}} ask
     */
    grep({ plan, matcher, judge, folder, exact, glob, cursor, limit, maxBytes, maxLines }) {
      schema();
      const { rules, overrides } = judge.parsed;
      const held = rows.rules("member");
      if (held === null || meta("rules") !== JSON.stringify([held.accessVersion ?? null, held.etag ?? null])) return null;
      if (log.pending() > FRESH_NOTES) return null;
      log.keysToRows();

      const { scope, names } = judge.clearance;
      const old = isArchived(`${folder}/x`);
      const wants = (path) => (exact !== null ? path === exact : folder === "" || path.startsWith(`${folder}/`)) && isArchived(path) === old && (glob === null || glob(path)) && judge.sees({ path });
      const found = [];
      const tally = { lines: 0, bytes: 0, read: 0, encrypted: 0 };
      const take = (id, path, lines) => {
        if (lines.length === 0) return;
        found.push({ id, path, found: lines });
        tally.lines += lines.length;
      };
      const readWhole = (note) => {
        const bytes = bytesAt(note.key, note.tex);
        tally.read += 1;
        if (bytes === null) return [];
        tally.bytes += bytes.byteLength;
        const form = note.form === undefined ? formOf(bytes) : Number(note.form);
        if (form === ENCRYPTED) {
          tally.encrypted += 1;
          return [];
        }
        return form === WHOLE ? matchingLines(asText(bytes), matcher, maxLines) : matchingLinesOfBytes(bytes, matcher, maxLines);
      };

      // Notes changed since the index last caught up: read whole, now, in place of what the index says of them.
      const fresh = new Map();
      let freshBytes = 0;
      for (const rowId of log.take(FRESH_NOTES + 1)) {
        const live = liveAt(rowId);
        const was = all(sql.exec("SELECT id FROM ws_grep_notes WHERE row_id = ?", rowId))[0];
        const id = was === undefined ? Infinity : Number(was.id);
        if (was !== undefined) fresh.set(id, null);
        if (live === null || !wants(live.path)) continue;
        freshBytes += live.size;
        if (freshBytes > FRESH_BYTES) return null;
        fresh.set(was === undefined ? `new:${rowId}` : id, { ...live, id });
      }

      let last = cursor;
      let more = false;
      const full = () => tally.lines >= limit || tally.bytes >= maxBytes;
      const noteById = (id) => all(sql.exec("SELECT id, path, key, tex, form, parts FROM ws_grep_notes WHERE id = ?", id))[0];

      const [from, to] = exact !== null ? [exact, `${exact}\0`] : [`${folder}/`, `${folder}0`];
      /** The notes of the folder asked, `null` past `most`: their ids in order, and their bytes. */
      const listFolder = (most) => {
        const listed = all(sql.exec("SELECT id, size FROM ws_grep_notes WHERE path >= ? AND path < ? LIMIT ?", from, to, most + 1));
        if (listed.length > most) return null;
        return { ids: listed.map((note) => Number(note.id)).sort((a, b) => a - b), bytes: listed.reduce((sum, note) => sum + Number(note.size), 0) };
      };
      const everywhere = exact === null && folder === "";
      const few = everywhere ? null : listFolder(FEW_NOTES);

      if (few !== null && few.bytes <= FEW_BYTES) {
        for (const id of few.ids) {
          if (id <= cursor || fresh.has(id)) continue;
          if (full()) {
            more = true;
            break;
          }
          const note = noteById(id);
          if (wants(note.path)) take(id, note.path, readWhole(note));
          last = id;
        }
      } else {
        // A reader who sees team notes alone is never answered from, or slowed by, the private tables.
        const tables = (scope === "private" || names.size > 0 ? [0, 1] : [0]).map((tbl) => tbl + (old ? 2 : 0));
        // A folder's notes, listed only once many matches have been outside it: most patterns are rarer than that.
        let only = null;
        let outside = everywhere ? -Infinity : 0;
        let high = Number.MAX_SAFE_INTEGER;
        let at = (cursor + 1) * PARTS_PER_NOTE;
        let page = PAGE_FIRST;
        let open = null; // the note being read: { id, note, bytes, view, slots, lines }
        const close = () => {
          if (open === null) return;
          if (open.lines !== null) take(open.id, open.path, open.lines.sort((a, b) => a.line - b.line).slice(0, maxLines));
          last = open.id;
          open = null;
        };
        const union = tables.map((tbl) => plan.match === ""
          ? `SELECT id * ${PARTS_PER_NOTE} AS part FROM (SELECT id FROM ws_grep_notes INDEXED BY ws_grep_notes_tbl WHERE tbl = ${tbl} AND id * ${PARTS_PER_NOTE} >= ?1 AND id >= ?1 / ${PARTS_PER_NOTE} AND id * ${PARTS_PER_NOTE} < ?2 ORDER BY id LIMIT ?3)`
          : `SELECT part FROM (SELECT rowid AS part FROM ${TABLES[tbl]} WHERE ${TABLES[tbl]} MATCH ?4 AND rowid >= ?1 AND rowid < ?2 ORDER BY rowid LIMIT ?3)`);
        scan: while (high > at) {
          const binds = plan.match === "" ? [at, high, page] : [at, high, page, plan.match];
          const offered = union.length === 1 ? all(sql.exec(union[0], ...binds)) : union.map((one) => all(sql.exec(one, ...binds)));
          const list = union.length === 1 ? offered : merged(offered[0], offered[1], page);
          for (const { part } of list) {
            const id = Math.floor(part / PARTS_PER_NOTE);
            if (open === null || open.id !== id) {
              close();
              if (fresh.has(id) || (only !== null && !only.has(id))) continue;
              if (full()) {
                more = true;
                break scan;
              }
              const note = noteById(id);
              if (note.path < from || note.path >= to) outside += 1;
              open = { id, path: note.path, lines: null, whole: true };
              if (wants(note.path)) {
                if (Number(note.form) !== PLAIN || plan.crosses || plan.match === "") open.lines = readWhole(note);
                else {
                  open.whole = false;
                  open.lines = [];
                  open.view = viewOf(note.parts);
                  open.note = note;
                }
              }
            }
            if (open.whole) continue;
            if (open.bytes === undefined) {
              open.bytes = bytesAt(open.note.key, open.note.tex);
              tally.read += 1;
              tally.bytes += open.bytes.byteLength;
            }
            const slot = part % PARTS_PER_NOTE;
            // One slot stands for every part of the note with the same text.
            for (let n = 0; n < open.view.length; n += FIELDS) {
              if (open.view[n + 3] !== slot) continue;
              open.lines.push(...matchingLinesOfBytes(open.bytes.subarray(open.view[n], open.view[n] + open.view[n + 1]), matcher, maxLines, open.view[n + 2]));
            }
          }
          if (list.length < page) break;
          at = list.at(-1).part + 1;
          if (outside > OUTSIDE_FIRST) {
            outside = -Infinity;
            const listed = listFolder(FOLDER_NOTES);
            if (listed !== null) {
              only = new Set(listed.ids);
              at = Math.max(at, (listed.ids[0] ?? 0) * PARTS_PER_NOTE);
              high = ((listed.ids.at(-1) ?? -1) + 1) * PARTS_PER_NOTE;
            }
          }
          page = Math.min(PAGE_MAX, page * 4);
        }
        close();
      }

      for (const note of fresh.values()) {
        if (note === null || note.id <= cursor || (more && note.id > last)) continue;
        take(note.id, note.path, readWhole(note));
      }
      found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      return { notes: found.map(({ path, found: lines }) => ({ path, found: lines })), read: tally.read, encrypted: tally.encrypted, cursor: more ? last : null };
    },
  };
}

/** Two pages of parts in order, as one page of at most `limit`. */
function merged(left, right, limit) {
  if (right.length === 0) return left;
  if (left.length === 0) return right;
  const out = [];
  let l = 0;
  let r = 0;
  while (out.length < limit && (l < left.length || r < right.length)) {
    if (r >= right.length || (l < left.length && left[l].part < right[r].part)) out.push(left[l++]);
    else out.push(right[r++]);
  }
  return out;
}

/** The note as text, a byte order mark left out, and the same with comment markers left out, as grep matches it. */
const asText = (bytes) => new TextDecoder().decode(bytes);
const withoutMarkers = (bytes) => asText(bytes).replace(comments.MARKER_RE, "");
const viewOf = (blob) => {
  // A note with no text has no parts, which some SQLite drivers keep as NULL.
  if (blob === null || blob === undefined) return new Uint32Array(0);
  const bytes = new Uint8Array(blob.buffer ?? blob, blob.byteOffset ?? 0, blob.byteLength);
  return bytes.byteOffset % 4 === 0 ? new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4) : new Uint32Array(bytes.slice().buffer);
};
const slotsOf = (blob) => {
  const view = viewOf(blob);
  const slots = new Set();
  for (let at = 3; at < view.length; at += FIELDS) slots.add(view[at]);
  return [...slots];
};
