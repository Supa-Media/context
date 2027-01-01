/**
 * Tex's notes, kept in a Durable Object's own SQLite (decided by the owner,
 * 2026-10-31: "durable object per personal tex and group tex";
 * `docs/decisions/texting-assistant/tex-durable-objects.md`).
 *
 * The objects one Durable Object holds, shaped like an R2 bucket's so the
 * gateway's store adapter (`store/r2.js`) can sit on top unchanged: keys,
 * etags, content type and custom metadata, conditional writes, prefix
 * listings with a delimiter. Bodies are split into chunks, because one SQLite
 * value in a Durable Object is at most 2 MB.
 *
 * Pure over a `sql` with the Durable Object's shape (`exec(query, ...binds)`
 * returning a cursor with `toArray()`), so the Node tests run it against
 * `node:sqlite` and the Durable Object (`texStore.js`) runs it as it is.
 */

import { etagHex } from "./sha256.js";
import { TexObjectRefused } from "../../../../packages/shared/src/texContract/texStoreWire.cjs";

/** One stored value; under the Durable Object's 2 MB per value. */
export const CHUNK_BYTES = 1024 * 1024;
/** The largest object kept: a picture or a long transcript fits; a video does not. */
export const MAX_OBJECT_BYTES = 25 * 1024 * 1024;
/** The most keys one listing page returns, as R2's own cap. */
export const MAX_LIST = 1000;

const schemaFor = ({ objects, chunks }) => [
  `CREATE TABLE IF NOT EXISTS ${objects} (
    key TEXT PRIMARY KEY,
    etag TEXT NOT NULL,
    size INTEGER NOT NULL,
    uploaded INTEGER NOT NULL,
    content_type TEXT,
    custom TEXT,
    chunks INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ${chunks} (
    key TEXT NOT NULL,
    n INTEGER NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (key, n)
  )`,
];

/** The tables a Tex store's own object keeps its notes in. */
export const DEFAULT_TABLES = Object.freeze({ objects: "objects", chunks: "chunks" });
/** The tables a workspace object keeps its person's Tex notes in, apart from its own notes (`objects`, `chunks`). */
export const TEX_TABLES = Object.freeze({ objects: "tex_objects", chunks: "tex_chunks" });
const TABLE = /^[a-z][a-z_]{0,31}$/;

/** A store write the object refuses: too large, or a key it would not keep (one class for both sides of the wire). */
export { TexObjectRefused };

const rows = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** `left` is at or after `right` in UTF-8 byte order, which is SQLite BINARY on `key`. */
function utf8AtLeast(left, right) {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  const end = Math.min(a.length, b.length);
  for (let index = 0; index < end; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index];
  }
  return a.length >= b.length;
}

function checkKey(key) {
  if (typeof key !== "string" || key === "" || key.length > 1024 || key.startsWith("/") || key.includes("\0")) {
    throw new TexObjectRefused("not a key this store keeps");
  }
  return key;
}

function bytesOf(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value === null || value === undefined) return new Uint8Array(0);
  throw new TexObjectRefused("a body this store reads whole: bytes or text");
}

/**
 * The etag, computed here rather than with `crypto.subtle`: that digest is an await, and an await between a save's
 * writes ends each one as its own Durable Object transaction (`collabReplace.js` flushes them as one).
 */
function etagOf(bytes) {
  return etagHex(bytes);
}

function metaOf(row) {
  return {
    key: row.key,
    etag: row.etag,
    size: Number(row.size),
    uploaded: Number(row.uploaded),
    httpMetadata: row.content_type ? { contentType: row.content_type } : {},
    customMetadata: row.custom ? JSON.parse(row.custom) : {},
  };
}

/** Whether `meta` (or no object, `null`) passes R2's `onlyIf` as given. */
function passes(meta, onlyIf) {
  if (!onlyIf || typeof onlyIf !== "object") return true;
  const { etagMatches, etagDoesNotMatch } = onlyIf;
  if (typeof etagMatches === "string") {
    if (meta === null) return false;
    if (etagMatches !== "*" && etagMatches.replace(/"/g, "") !== meta.etag) return false;
  }
  if (typeof etagDoesNotMatch === "string") {
    if (etagDoesNotMatch === "*") return meta === null;
    if (meta !== null && etagDoesNotMatch.replace(/"/g, "") === meta.etag) return false;
  }
  return true;
}

/**
 * `texObjects`'s `together` over a Durable Object's `storage`: a savepoint, so a save whose second chunk fails leaves the
 * note it had, inside another transaction or alone. An error a request catches rolls nothing back by itself.
 */
export const allOrNone = (storage) => (work) => storage.transactionSync(work);

/**
 * The objects over one Durable Object's `sql`.
 *
 * @param {{exec: (query: string, ...binds: unknown[]) => {toArray(): object[]}}} sql
 * @param {{now?: () => number, guard?: () => void, tables?: {objects: string, chunks: string}, project?: (key: string, saved: {body: Uint8Array, etag: string} | null) => void, onPut?: (key: string, change: {created: boolean, changed: boolean}) => void}} [options] `guard` runs
 *   synchronously right before every write, and throws to stop it: an object
 *   that has moved (`move.js`) keeps no write. `tables` names the two tables,
 *   so a workspace object can keep its person's Tex notes (`TEX_TABLES`) apart
 *   from its own notes in the same SQLite (`workspaceStore/texHost.js`).
 *   `onPut` is told of every put that landed: whether the key is new, and whether its bytes changed (a workspace
 *   object counts its notes created and edited with it, `observability/callCounts.js`), with the etag and the bytes
 *   that landed, in the same synchronous step as the write, so what a listener writes commits with the note. It never
 *   stops a write. `onDelete` is told of every key a `delete` removed, the same way. `beforePut` is told of new bytes
 *   about to replace the old, which it may still read, whole or a stored piece at a time (`linkNumbers.js`).
 *   `together` runs one save's row changes, `beforePut`'s too, so that all of them land or none does (`allOrNone`).
 */
export function texObjects(sql, { now = Date.now, guard = () => {}, tables = DEFAULT_TABLES, project = null, onPut = null, onDelete = null, beforePut = null, together = (work) => work() } = {}) {
  if (!TABLE.test(tables?.objects ?? "") || !TABLE.test(tables?.chunks ?? "") || tables.objects === tables.chunks) throw new TypeError("not a pair of table names");
  for (const statement of schemaFor(tables)) sql.exec(statement);
  const O = tables.objects;
  const C = tables.chunks;

  const metaRow = (key) => rows(sql.exec(`SELECT * FROM ${O} WHERE key = ?`, key))[0] ?? null;

  function bodyOf(row, range) {
    const parts = rows(sql.exec(`SELECT data FROM ${C} WHERE key = ? ORDER BY n`, row.key)).map((part) => bytesOf(part.data));
    const whole = new Uint8Array(Number(row.size));
    let at = 0;
    for (const part of parts) {
      whole.set(part, at);
      at += part.byteLength;
    }
    if (!range) return whole;
    const size = whole.byteLength;
    if (Number.isFinite(range.suffix)) return whole.slice(Math.max(0, size - range.suffix));
    const offset = Number.isFinite(range.offset) ? range.offset : 0;
    const end = Number.isFinite(range.length) ? offset + range.length : size;
    return whole.slice(offset, end);
  }

  /** One stored piece of a body, so a long note is read without holding all of it. */
  const pieceOf = (key, n) => bytesOf(rows(sql.exec(`SELECT data FROM ${C} WHERE key = ? AND n = ?`, key, n))[0].data);

  function remove(key) {
    sql.exec(`DELETE FROM ${C} WHERE key = ?`, key);
    sql.exec(`DELETE FROM ${O} WHERE key = ?`, key);
  }

  /**
   * `bytes` and their row at `key`, over whatever was there: the row is updated where it stands, a chunk is written
   * only where its bytes differ, and the chunks a shorter body no longer has are deleted. Deleting both rows and adding
   * them again wrote 7 rows a save (SUPA-399). The row always takes its new time, which a note's version is read from
   * (`organization/object/actorLinks.js` `TEXT_VERSION`).
   */
  function store(key, bytes, { etag, uploaded, contentType, custom }) {
    // An empty body keeps no chunk: SQLite stores an empty blob as NULL.
    const count = Math.ceil(bytes.byteLength / CHUNK_BYTES);
    for (let n = 0; n < count; n += 1) {
      sql.exec(
        `INSERT INTO ${C} (key, n, data) VALUES (?, ?, ?) ON CONFLICT(key, n) DO UPDATE SET data = excluded.data WHERE data IS NOT excluded.data`,
        key,
        n,
        bytes.subarray(n * CHUNK_BYTES, (n + 1) * CHUNK_BYTES),
      );
    }
    sql.exec(`DELETE FROM ${C} WHERE key = ? AND n >= ?`, key, count);
    sql.exec(
      `INSERT INTO ${O} (key, etag, size, uploaded, content_type, custom, chunks) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET etag = excluded.etag, size = excluded.size, uploaded = excluded.uploaded, content_type = excluded.content_type, custom = excluded.custom, chunks = excluded.chunks`,
      key,
      etag,
      bytes.byteLength,
      uploaded,
      contentType,
      custom,
      count,
    );
  }

  /**
   * `bytes` at `key` under `etag`, after `onlyIf` has passed. `existing` is the row that was there, or null. For a plain
   * `put` (`mayReplace`), a `beforePut` listener may return replacement bytes (a link rewritten as a note is
   * decrypted); those are stored and returned with their own etag. A prepared body keeps its caller's bytes and etag.
   */
  function writeBody(key, bytes, etag, options, existing, mayReplace = false) {
    const contentType = options.httpMetadata?.contentType ?? null;
    const custom = options.customMetadata && Object.keys(options.customMetadata).length > 0 ? JSON.stringify(options.customMetadata) : null;
    // One Durable Object runs one request's synchronous code at a time, so
    // the check above and these writes cannot interleave with another put.
    guard();
    const uploaded = now();
    let body = bytes;
    let tag = etag;
    let replaced = false;
    together(() => {
      if (typeof beforePut === "function" && existing?.etag !== etag) {
        try {
          const next = beforePut(key, bytes, existing === null ? null : { size: Number(existing.size), pieces: Number(existing.chunks), piece: (n) => pieceOf(key, n), whole: () => bodyOf(existing) });
          if (mayReplace && next instanceof Uint8Array && next.byteLength <= MAX_OBJECT_BYTES && next !== bytes) {
            body = next;
            tag = etagOf(next);
            replaced = true;
          }
        } catch {
          // What a listener keeps never fails a write.
        }
      }
      store(key, body, { etag: tag, uploaded, contentType, custom });
      // Unlike best-effort listeners, projection errors must roll back the object as well.
      if (project && existing?.etag !== etag) project(key, { body, etag: tag });
    });
    if (typeof onPut === "function") {
      try {
        onPut(key, { created: existing === null, changed: existing === null || existing.etag !== tag, etag: tag, bytes: body, ...(typeof options.saver === "string" ? { saver: options.saver, ...(options.own === true ? { own: true } : {}) } : {}) });
      } catch {
        // Counting never fails a write.
      }
    }
    // `replaced` lets the layer above copy the bytes actually stored to the backup (`workspaceRouting`, `collabReplace`).
    return { ...metaOf({ key, etag: tag, size: body.byteLength, uploaded, content_type: contentType, custom }), ...(replaced ? { replaced: true } : {}) };
  }

  return {
    /** Metadata only, or `null`. */
    head(key) {
      const row = metaRow(checkKey(key));
      return row ? metaOf(row) : null;
    },

    /**
     * `{...meta, body}`; `{...meta}` with no body when `onlyIf` fails (as R2
     * answers); `null` when there is none.
     */
    get(key, options = {}) {
      const row = metaRow(checkKey(key));
      if (!row) return null;
      const meta = metaOf(row);
      if (!passes(meta, options.onlyIf)) return meta;
      return { ...meta, body: bodyOf(row, options.range) };
    },

    /**
     * Store `bytes` under `etag` (already computed). Synchronous, so a caller inside `transactionSync` can land
     * several keys in one commit. `null` when `onlyIf` fails and nothing is written.
     */
    putPrepared(key, bytes, etag, options = {}) {
      checkKey(key);
      if (!(bytes instanceof Uint8Array)) throw new TexObjectRefused("prepared body is bytes");
      if (bytes.byteLength > MAX_OBJECT_BYTES) throw new TexObjectRefused(`larger than ${MAX_OBJECT_BYTES} bytes`);
      if (typeof etag !== "string" || etag === "") throw new TexObjectRefused("prepared body needs its etag");
      const existing = metaRow(key);
      if (!passes(existing ? metaOf(existing) : null, options.onlyIf)) return null;
      return writeBody(key, bytes, etag, options, existing);
    },

    /** The new object's metadata, or `null` when `onlyIf` failed and nothing was written. */
    async put(key, value, options = {}) {
      checkKey(key);
      const bytes = bytesOf(value);
      if (bytes.byteLength > MAX_OBJECT_BYTES) throw new TexObjectRefused(`larger than ${MAX_OBJECT_BYTES} bytes`);
      const existing = metaRow(key);
      if (!passes(existing ? metaOf(existing) : null, options.onlyIf)) return null;
      return writeBody(key, bytes, etagOf(bytes), options, existing, true);
    },

    /** Removes each key given; a missing one is not an error, as in R2. */
    delete(keys) {
      guard();
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        checkKey(key);
        if (project) together(() => { remove(key); project(key, null); });
        else remove(key);
        if (typeof onDelete === "function") {
          try {
            onDelete(key);
          } catch {
            // Telling a listener never fails a delete.
          }
        }
      }
    },

    /**
     * One page of keys in order, as R2 lists: `{objects, truncated, cursor?,
     * delimitedPrefixes}`. The cursor is the last key returned.
     */
    list({ prefix = "", delimiter, cursor, startAfter, limit } = {}) {
      const size = Math.min(MAX_LIST, Number.isInteger(limit) && limit > 0 ? limit : MAX_LIST);
      const after = typeof cursor === "string" && cursor !== "" ? cursor : typeof startAfter === "string" ? startAfter : "";
      const objects = [];
      const prefixes = [];
      let last = after;
      let truncated = false;
      // A range on `key`, so the primary-key index bounds the read. Matching
      // `substr(key, 1, n) = prefix` cannot: the walk starts at the cursor and
      // runs to the end of the table, and a list of `.context/…` then reads
      // every row (2026-11-17, one Tex store read 327M rows in a day). The
      // exclusive end is the prefix followed by U+10FFFF. An empty prefix has
      // no upper bound. SQLite seeks on one lower bound, and `key > cursor AND
      // key >= prefix` seeks at the cursor: an empty cursor is the start of
      // the table, so every key before the prefix is still read. Start at the
      // prefix until the cursor has passed it. Read in batches, so a delimiter
      // folding many keys into one prefix never stops a page early.
      const upper = `${prefix}\u{10FFFF}`;
      const columns = "key, etag, size, uploaded, content_type, custom, chunks";
      for (;;) {
        // JavaScript `>=` orders UTF-16 code units; SQLite BINARY orders `key` by UTF-8 bytes.
        const batch = rows(
          prefix === ""
            ? sql.exec(
                `SELECT ${columns} FROM ${O} WHERE key > ? AND key >= ? ORDER BY key LIMIT ?`,
                last,
                prefix,
                size + 1,
              )
            : utf8AtLeast(last, prefix)
              ? sql.exec(
                  `SELECT ${columns} FROM ${O} WHERE key > ? AND key < ? ORDER BY key LIMIT ?`,
                  last,
                  upper,
                  size + 1,
                )
              : sql.exec(
                  `SELECT ${columns} FROM ${O} WHERE key >= ? AND key < ? ORDER BY key LIMIT ?`,
                  prefix,
                  upper,
                  size + 1,
                ),
        );
        for (const row of batch) {
          if (objects.length + prefixes.length >= size) {
            truncated = true;
            break;
          }
          last = row.key;
          const rest = row.key.slice(prefix.length);
          const cut = typeof delimiter === "string" && delimiter !== "" ? rest.indexOf(delimiter) : -1;
          if (cut >= 0) {
            const folded = prefix + rest.slice(0, cut + delimiter.length);
            if (prefixes[prefixes.length - 1] !== folded) prefixes.push(folded);
            // Skip every key under this prefix in one step.
            last = `${folded}\u{10ffff}`;
            continue;
          }
          objects.push(metaOf(row));
        }
        if (truncated || batch.length <= size) break;
      }
      return { objects, delimitedPrefixes: prefixes, truncated, ...(truncated ? { cursor: last } : {}) };
    },

    /** Everything this object keeps, removed. */
    wipe() {
      guard();
      sql.exec(`DELETE FROM ${C}`);
      sql.exec(`DELETE FROM ${O}`);
    },

    /**
     * One object copied in as another Tex store kept it (`move.js`): the same
     * bytes, etag, time and metadata. Refused when the bytes are not the ones
     * the etag names, so a copy cut short or garbled is never kept.
     */
    async restore(meta, value) {
      const key = checkKey(meta?.key);
      const bytes = bytesOf(value);
      if (bytes.byteLength !== Number(meta.size) || (await etagOf(bytes)) !== meta.etag) throw new TexObjectRefused("a copied object whose bytes are not its etag's");
      guard();
      const contentType = meta.httpMetadata?.contentType ?? null;
      const custom = meta.customMetadata && Object.keys(meta.customMetadata).length > 0 ? JSON.stringify(meta.customMetadata) : null;
      together(() => store(key, bytes, { etag: meta.etag, uploaded: Number(meta.uploaded), contentType, custom }));
    },
  };
}
