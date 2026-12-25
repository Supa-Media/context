/**
 * A workspace object's own meaning index: each note's passages (`search/meaning/project.js` `meaningPassages`), their
 * fingerprints from the same model (`@cf/baai/bge-m3`), kept beside the notes, so a search by meaning is the query's
 * embedding and one call to the object instead of a round trip to Vectorize over Cloudflare's HTTP API (decided
 * 2026-11-03: Dev chose that every search waits for its meaning results, so they have to be fast;
 * `docs/decisions/search/object-meaning-index.md`).
 *
 * ## Kept small, scanned whole
 *
 * Each passage is kept twice, both derived from its unit-length fingerprint: one bit a dimension (its sign, 128 bytes)
 * and one byte a dimension (`q`, 1 KB, with its scale). A query reads every passage's bits from memory and keeps the
 * `CANDIDATES` closest by Hamming distance, then scores those by their bytes against the query's own numbers: the
 * cosine the search database's index gives, within the bytes' rounding. A workspace of 40,000 passages is 5 MB of
 * bits held in memory, and its scan is a few milliseconds.
 *
 * ## Caught up behind, never in front
 *
 * The same change log as the word index (`changeLog.js`), under its own name, says which rows changed. Catching up
 * asks the model, so it never runs in front of an answer: `ws.meaning.build` does it behind a response, at most
 * `BUILD_PASSAGES` passages a call, and the object answers other calls while it waits on the model. A query is served
 * once the first build has finished, from what is held: a note saved a moment ago ranks by its last fingerprint until
 * the next build, as it did in Vectorize. What changed and needs no model (a move, a change of tier, a removal) the
 * query applies itself before it answers (`settle`), and it says how many changes still wait, so the gateway sends a
 * build behind its response only then, never ahead of the query (2026-11-28). Who may see a match is the gateway's
 * live `canSee`, after this answers.
 *
 * Nothing here is the only copy of anything; dropping these tables loses nothing.
 */

import { effectiveVisibility } from "../privacy/engine.js";
import { isIndexableNote } from "../search/indexable.js";
import { meaningPassages, meaningTierFor, passageHash } from "../search/meaning/project.js";
import { EMBED_BATCH, MEANING_DIMENSIONS } from "../search/meaning/embed.js";
import { parsedRules } from "./parsedRules.js";
import { TEX_TABLES, texObjects } from "../texStore/objects.js";
import { changeLog, PERSON_TEX_KEY } from "./changeLog.js";
import { snippetFromText } from "../search/meaning/snippet.js";
import { isArchived, searchesArchive } from "../search/priors.js";

/** Passages one build call embeds (16 model calls of 32); the object answers other calls while it waits on them. */
export const BUILD_PASSAGES = 512;
/** Notes one snippet call reads, and the longest snippet it gives (`search/meaning/objectMeaning.js`). */
const SNIPPET_ASKS = 50;
const SNIPPET_CHARS = 2_000;
/** Changed rows one query looks at before it answers (`settle`); any beyond wait for the build behind it. */
export const SETTLE_ROWS = 500;
/** Rows of an index from before the packed copy one build packs (`packOld`). */
export const PACK_ROWS = 500;
/** Model calls one build has out at once. */
export const EMBED_PARALLEL = 4;
/** Matches a query answers with, as the search database's index does (`client.js` `QUERY_TOP_K`). */
export const QUERY_TOP_K = 50;
/** Passages scored by their bytes after the bits' scan. */
export const CANDIDATES = 400;
const WORDS = MEANING_DIMENSIONS / 32;
/**
 * The index's own layout; an index from an earlier one is emptied and built again. A new model
 * (`search/meaning/embed.js`) needs a new layout here: fingerprints of two models must never sit in one index
 * (`meaningKeepsPassages.test.mjs` fails until both change).
 */
export const LAYOUT = "1";
const TIERS = ["private", "team"];
/** Ids per `IN (...)`: a Durable Object binds at most 100 parameters a statement. */
const IN_BATCH = 90;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_meaning_passages (
    id INTEGER PRIMARY KEY,
    row_id TEXT NOT NULL,
    path TEXT NOT NULL,
    chunk INTEGER NOT NULL,
    tier TEXT NOT NULL,
    bits BLOB NOT NULL,
    q BLOB NOT NULL,
    scale REAL NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ws_meaning_passages_row ON ws_meaning_passages (row_id)`,
  // What each row's passages were made from: a row whose text is the same is moved or re-tiered, never embedded again.
  `CREATE TABLE IF NOT EXISTS ws_meaning_held (row_id TEXT PRIMARY KEY, path TEXT NOT NULL, etag TEXT NOT NULL, tier TEXT)`,
  `CREATE TABLE IF NOT EXISTS ws_meaning_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];

/** The model refused this input itself, every shorter way, while it still takes a plain one (`embed.js`). */
function isRefusedInput(error) {
  return error?.code === "REFUSED" && error?.operation === "embed" && error?.probeStatus === "accepted";
}

export class MeaningAskRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "MeaningAskRefused";
  }
}

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * One passage as the index holds it in memory. Whether its note is archived is worked out here, once, when its path is
 * set: a query that leaves the archive out then reads a flag for every passage instead of splitting every path
 * (2026-11-28: about 30 ms per 100,000 passages on every query, half a warm query's time). Its bits are `WORDS`
 * numbers of `words` from `at`, a buffer it may share with its note's other passages (`fromHeld`).
 */
function passageEntry(path, chunk, tier, words, at = 0, archived = isArchived(path)) {
  return { path, chunk, tier, words, at, archived };
}

/** Where a live row's text is in this object (as the word index reads it, `searchIndex.js`), or `null`. */
function textAt(row) {
  const key = row.storage_key ?? (typeof row.note_id === "string" ? `notes/${row.note_id}.md` : null);
  if (typeof key !== "string") return null;
  if (key.startsWith("notes/")) return { key, tex: false };
  const tex = PERSON_TEX_KEY.exec(key);
  return tex ? { key: tex[1], tex: true } : null;
}

/** `values` at unit length, or `null` where it is not a whole fingerprint. */
function unit(values) {
  if (!Array.isArray(values) && !(values instanceof Float32Array)) return null;
  if (values.length !== MEANING_DIMENSIONS) return null;
  let norm = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    norm += value * value;
  }
  if (norm === 0) return null;
  const scale = 1 / Math.sqrt(norm);
  const out = new Float32Array(MEANING_DIMENSIONS);
  for (let i = 0; i < values.length; i += 1) out[i] = values[i] * scale;
  return out;
}

/** One bit a dimension: set where the number is above zero. */
export function signBits(vector) {
  const bits = new Uint32Array(WORDS);
  for (let i = 0; i < MEANING_DIMENSIONS; i += 1) if (vector[i] > 0) bits[i >>> 5] |= 1 << (i & 31);
  return bits;
}

/** One byte a dimension, and the scale that turns a byte back into the number. */
export function quantized(vector) {
  let max = 0;
  for (let i = 0; i < vector.length; i += 1) max = Math.max(max, Math.abs(vector[i]));
  const scale = max === 0 ? 0 : max / 127;
  const q = new Int8Array(vector.length);
  if (scale > 0) for (let i = 0; i < vector.length; i += 1) q[i] = Math.round(vector[i] / scale);
  return { q, scale };
}

function popcount(x) {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24);
}

const bytesOf = (blob) => (blob instanceof Uint8Array ? blob : blob instanceof ArrayBuffer ? new Uint8Array(blob) : new Uint8Array(blob ?? []));

/**
 * The meaning index over `sql`, beside `rows` (`rows.js`) and `objects` (the notes' text).
 *
 * @param {{exec: (query: string, ...binds: unknown[]) => {toArray(): object[]}}} sql
 * @param {{rows: object, objects: {get(key: string): object|null}, embed: ((texts: string[]) => Promise<number[][]>)|null}} held
 *   `embed` is the model (`search/meaning/embed.js` `bindingEmbedder`); `null` where this Worker has none, and then
 *   nothing is built. `together` runs one note's writes so that all of them land or none does (`texStore/objects.js`
 *   `allOrNone`).
 */
export function workspaceMeaning(sql, { rows, objects, embed, together = (work) => work() }) {
  const log = changeLog(sql, "ws_meaning");
  const meta = (name) => all(sql.exec("SELECT value FROM ws_meaning_meta WHERE name = ?", name))[0]?.value ?? null;
  const setMeta = (name, value) => sql.exec("INSERT INTO ws_meaning_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, value);

  let ready = false;
  const schema = () => {
    if (!ready) {
      for (const statement of SCHEMA) sql.exec(statement);
      // Each row's passages packed beside it (`fromHeld`): added to an index from before 2026-11-28, filled by builds.
      const columns = new Set(all(sql.exec("SELECT name FROM pragma_table_info('ws_meaning_held')")).map((column) => column.name));
      if (!columns.has("ids")) sql.exec("ALTER TABLE ws_meaning_held ADD COLUMN ids BLOB");
      if (!columns.has("bits")) sql.exec("ALTER TABLE ws_meaning_held ADD COLUMN bits BLOB");
      // What each passage's fingerprint was made from (`passageHash`), so an edit keeps the ones it did not change. Empty
      // on a passage from before 2026-12-24, which is made again the next time its note's text changes.
      const has = all(sql.exec("SELECT 1 AS hit FROM pragma_table_info('ws_meaning_passages') WHERE name = 'hash'")).length > 0;
      if (!has) sql.exec("ALTER TABLE ws_meaning_passages ADD COLUMN hash TEXT");
      log.ensure();
      if (meta("layout") !== LAYOUT) {
        sql.exec("DELETE FROM ws_meaning_passages");
        sql.exec("DELETE FROM ws_meaning_held");
        sql.exec("DELETE FROM ws_meaning_meta");
        log.clearKeys();
        log.markAll("SELECT row_id FROM ws_meaning_held");
        setMeta("layout", LAYOUT);
      }
      ready = true;
    }
    log.ensure();
  };

  let texHeld = null;
  const texNotes = () => (texHeld ??= texObjects(sql, { tables: TEX_TABLES }));

  /**
   * Every passage's bits from the copy packed beside each row in `ws_meaning_held` (its passages' ids and chunks, and
   * their bits end to end): one row read a note instead of one a passage, and one buffer a note instead of one a
   * passage, for the read an object just woken does before its first query (2026-11-28: a fifth of production's
   * meaning queries in an hour were cold). In passage id order, the order the passages' own table reads in. `null`
   * where any row has no packed copy, or one that does not add up: the index was written by code from before it, and
   * is read passage by passage until a build has packed every row (`packOld`).
   */
  const fromHeld = () => {
    const entries = [];
    for (const row of all(sql.exec("SELECT path, tier, ids, bits FROM ws_meaning_held"))) {
      if (row.ids === null || row.ids === undefined) return null;
      const idBytes = bytesOf(row.ids);
      if (idBytes.length < 8 || idBytes.length % 8 !== 0) return null;
      const numbers = new Float64Array(idBytes.slice().buffer);
      const count = numbers[0];
      if (numbers.length !== 1 + 2 * count) return null;
      if (count === 0) continue;
      const bitBytes = row.bits === null || row.bits === undefined ? null : bytesOf(row.bits);
      if (bitBytes === null || bitBytes.length !== count * WORDS * 4) return null;
      // One buffer for the note's passages, each entry an offset into it: no array of its own a passage.
      const words = new Uint32Array(bitBytes.slice().buffer);
      const archived = isArchived(row.path);
      for (let at = 0; at < count; at += 1) entries.push([numbers[1 + 2 * at], passageEntry(row.path, numbers[2 + 2 * at], row.tier, words, at * WORDS, archived)]);
    }
    entries.sort((a, b) => a[0] - b[0]);
    return new Map(entries);
  };

  // The bits of every passage, in memory: loaded on the first query, kept level by every write here after it.
  let held = null;
  let packed = null;
  // Whether this instance read its index passage by passage, because some row has no packed copy yet (`fromHeld`).
  let readByPassage = false;
  const load = () => {
    if (held !== null) return held;
    held = fromHeld();
    if (held === null) {
      readByPassage = true;
      held = new Map();
      for (const row of all(sql.exec("SELECT id, path, chunk, tier, bits FROM ws_meaning_passages"))) {
        const bytes = bytesOf(row.bits);
        held.set(Number(row.id), passageEntry(row.path, Number(row.chunk), row.tier, new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + WORDS * 4))));
      }
    }
    packed = null;
    return held;
  };
  const pack = () => {
    if (packed !== null) return packed;
    const entries = [...load()];
    const ids = new Float64Array(entries.length);
    const bits = new Uint32Array(entries.length * WORDS);
    const tiers = new Uint8Array(entries.length);
    entries.forEach(([id, entry], index) => {
      ids[index] = id;
      for (let w = 0; w < WORDS; w += 1) bits[index * WORDS + w] = entry.words[entry.at + w];
      tiers[index] = TIERS.indexOf(entry.tier);
    });
    packed = { ids, bits, tiers, entries: entries.map(([, entry]) => entry) };
    return packed;
  };
  /** One note's writes, all or none; what is in memory is read again after a failure, since it may be ahead of the tables. */
  const whole = (work) => {
    try {
      return together(work);
    } catch (error) {
      held = null;
      packed = null;
      throw error;
    }
  };
  const forgetRow = (rowId) => {
    if (held !== null) for (const row of all(sql.exec("SELECT id FROM ws_meaning_passages WHERE row_id = ?", rowId))) held.delete(Number(row.id));
    packed = null;
    sql.exec("DELETE FROM ws_meaning_passages WHERE row_id = ?", rowId);
    sql.exec("DELETE FROM ws_meaning_held WHERE row_id = ?", rowId);
  };

  /** What a row should be indexed as now: its path, text, tier; `null` where it has no passages to keep. */
  const wantFor = (rowId, rules, overrides) => {
    const live = all(sql.exec("SELECT path, storage_key, note_id, kind, gone FROM ws_rows WHERE id = ?", rowId))[0] ?? null;
    if (!live || Number(live.gone) !== 0 || live.kind !== "file" || !isIndexableNote(live.path)) return null;
    const where = textAt(live);
    if (where === null || (where.tex && !log.texReady)) return null;
    const text = all(sql.exec(`SELECT etag FROM ${where.tex ? TEX_TABLES.objects : "objects"} WHERE key = ?`, where.key))[0];
    if (text === undefined) return null;
    const tier = meaningTierFor(effectiveVisibility(live.path, rules, overrides)) ?? null;
    return { path: live.path, ...where, etag: text.etag, tier };
  };

  /**
   * The rows whose tier `rules` would change, back on the log: a held row whose tier moves, and a live note held with
   * no tier (left out) that the rules now give one. A row with the tier it had is left alone.
   */
  const retier = (rules, overrides) => {
    const tiers = new Map(all(sql.exec("SELECT row_id, tier FROM ws_meaning_held")).map((row) => [row.row_id, row.tier ?? null]));
    for (const live of all(sql.exec("SELECT id, path FROM ws_rows WHERE kind = 'file' AND gone = 0"))) {
      if (!isIndexableNote(live.path)) continue;
      const tier = meaningTierFor(effectiveVisibility(live.path, rules, overrides)) ?? null;
      if ((tiers.has(live.id) ? tiers.get(live.id) : null) !== tier) log.again(live.id);
    }
  };

  /**
   * A row's passages packed as `ws_meaning_held` keeps them (`fromHeld`): `ids` is their count, then an `[id, chunk]`
   * pair each, as 64-bit numbers (never empty, so a row with no passages is told from one never packed); `bits` is
   * their bits end to end.
   */
  const packedCopy = (passages) => {
    const numbers = new Float64Array(1 + passages.length * 2);
    const bits = new Uint8Array(passages.length * WORDS * 4);
    numbers[0] = passages.length;
    passages.forEach((passage, at) => {
      numbers[1 + 2 * at] = passage.id;
      numbers[2 + 2 * at] = passage.chunk;
      bits.set(passage.bits, at * WORDS * 4);
    });
    return { ids: new Uint8Array(numbers.buffer), bits };
  };

  /** The passages held for a row, with what each was made from: `[{id, path, chunk, tier, hash}]`. */
  const passagesOf = (rowId) => all(sql.exec("SELECT id, path, chunk, tier, hash FROM ws_meaning_passages WHERE row_id = ? ORDER BY id", rowId))
    .map((row) => ({ id: Number(row.id), path: row.path, chunk: Number(row.chunk), tier: row.tier, hash: row.hash ?? null }));

  /**
   * Pairs each of a note's passages with one held for its row that was made from the same words, wherever in the note it
   * was: one held passage or `null` for each of `hashes`, no passage given twice.
   */
  const matched = (rowId, hashes) => {
    const free = new Map();
    for (const passage of passagesOf(rowId)) if (passage.hash !== null) free.set(passage.hash, [...(free.get(passage.hash) ?? []), passage]);
    return hashes.map((hash) => free.get(hash)?.shift() ?? null);
  };

  /**
   * Make a row's passages these, in one step with no wait in it. `passages` is one `{hash, values}` for each passage in
   * order: `values` its fingerprint, or `null` where the one held for the same words stands. A passage that stands
   * still takes the note's path, tier and its place now, in the table, in memory and in the packed copy. A new one is
   * written over one no longer wanted where there is one. Answers whether it could: `false`, with nothing written,
   * where a passage meant to stand is not held.
   */
  const keep = (rowId, want, passages) => {
    const standing = matched(rowId, passages.map(({ hash, values }) => (values === null ? hash : undefined)));
    if (passages.some(({ values }, chunk) => values === null && standing[chunk] === null)) return false;
    const stay = new Set(standing.filter((passage) => passage !== null).map((passage) => passage.id));
    const spare = passagesOf(rowId).filter((passage) => !stay.has(passage.id)).map((passage) => passage.id);
    passages.forEach(({ hash, values }, chunk) => {
      const was = standing[chunk];
      if (was !== null) {
        if (was.path !== want.path || was.chunk !== chunk || was.tier !== want.tier) sql.exec("UPDATE ws_meaning_passages SET path = ?, chunk = ?, tier = ? WHERE id = ?", want.path, chunk, want.tier, was.id);
        if (held?.has(was.id)) {
          const entry = held.get(was.id);
          held.set(was.id, passageEntry(want.path, chunk, want.tier, entry.words, entry.at));
        }
        return;
      }
      const vector = unit(values);
      if (vector === null) return;
      const bits = signBits(vector);
      const { q, scale } = quantized(vector);
      const made = [want.path, chunk, want.tier, new Uint8Array(bits.buffer), new Uint8Array(q.buffer), scale, hash];
      let id = spare.shift();
      if (id === undefined) {
        sql.exec("INSERT INTO ws_meaning_passages (row_id, path, chunk, tier, bits, q, scale, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rowId, ...made);
        id = Number(all(sql.exec("SELECT last_insert_rowid() AS id"))[0]?.id);
      } else sql.exec("UPDATE ws_meaning_passages SET path = ?, chunk = ?, tier = ?, bits = ?, q = ?, scale = ?, hash = ? WHERE id = ?", ...made, id);
      if (held !== null) held.set(id, passageEntry(want.path, chunk, want.tier, bits));
    });
    for (const id of spare) {
      sql.exec("DELETE FROM ws_meaning_passages WHERE id = ?", id);
      held?.delete(id);
    }
    const copy = packedCopy(heldBits(rowId));
    sql.exec(
      `INSERT INTO ws_meaning_held (row_id, path, etag, tier, ids, bits) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(row_id) DO UPDATE SET path = excluded.path, etag = excluded.etag, tier = excluded.tier, ids = excluded.ids, bits = excluded.bits`,
      rowId, want.path, want.etag, want.tier, copy.ids, copy.bits,
    );
    packed = null;
    return true;
  };

  /** A row's passages as `packedCopy` takes them, in passage id order. */
  const heldBits = (rowId) => all(sql.exec("SELECT id, chunk, bits FROM ws_meaning_passages WHERE row_id = ? ORDER BY id", rowId))
    .map((row) => ({ id: Number(row.id), chunk: Number(row.chunk), bits: bytesOf(row.bits) }));

  /**
   * Pack up to `limit` rows an index from before the packed copy holds without one, from their passages: what a
   * build does before its own work until every row has one. Answers whether any are still left.
   */
  let allPacked = false;
  const packOld = (limit = PACK_ROWS) => {
    // Once every row has a copy it stays so: every write here packs its row. Code rolled back writes none, and a
    // deploy starts this object again, so the next build looks again.
    if (allPacked) return false;
    const unpacked = all(sql.exec("SELECT row_id FROM ws_meaning_held WHERE ids IS NULL LIMIT ?", limit + 1));
    for (const { row_id: rowId } of unpacked.slice(0, limit)) {
      const copy = packedCopy(heldBits(rowId));
      sql.exec("UPDATE ws_meaning_held SET ids = ?, bits = ? WHERE row_id = ?", copy.ids, copy.bits, rowId);
    }
    allPacked = unpacked.length <= limit;
    return !allPacked;
  };

  let running = false;
  // The rows a running build has asked the model about. They stay on the log until they are written, so a build that
  // stops, or an object that restarts, forgets none of them.
  const inHand = new Set();
  /** Changes still waiting for a build: what one has in hand is not waiting for another. */
  const waitingNow = () => log.pending() - inHand.size;

  /** Which member rules the index was last brought up to. */
  const stampOf = (rules) => JSON.stringify([rules.accessVersion ?? null, rules.etag ?? null]);

  /**
   * The member rules as the index reads them, `{parsed, overrides}`; a change of them since the last look puts the
   * rows it concerns back on the log first.
   */
  const rulesNow = (rules) => {
    const stamp = stampOf(rules);
    const { rules: parsed, overrides } = parsedRules(rules);
    if (meta("rules") !== stamp) {
      // First rules: every row. A change of rules: only the rows whose tier it moves (`searchIndex.js` does the same).
      if (meta("rules") === null) log.markAll("SELECT row_id FROM ws_meaning_held");
      else retier(parsed, overrides);
      setMeta("rules", stamp);
    }
    log.keysToRows();
    return { parsed, overrides };
  };

  /**
   * One changed row, as far as it goes without the model: a row with no passages to keep is forgotten, and one moved or
   * re-tiered has its passages' path and tier changed in place. Both are off the log, unless the row's text changed too:
   * then it is left on it and answered with what it should be indexed as, for the model.
   */
  const settleRow = (rowId, parsed, overrides) => whole(() => {
    const want = wantFor(rowId, parsed, overrides);
    const was = all(sql.exec("SELECT path, etag, tier FROM ws_meaning_held WHERE row_id = ?", rowId))[0] ?? null;
    if (want === null || want.tier === null) {
      if (was !== null) forgetRow(rowId);
      log.done(rowId);
      return null;
    }
    // Moved or re-tiered, never embedded again. Its text may have changed too: until the build has the new one, a query
    // answers with the passages held, and a note just made private must not stay in the team tier till then.
    if (was !== null && (was.path !== want.path || was.tier !== want.tier)) {
      sql.exec("UPDATE ws_meaning_passages SET path = ?, tier = ? WHERE row_id = ?", want.path, want.tier, rowId);
      sql.exec("UPDATE ws_meaning_held SET path = ?, tier = ? WHERE row_id = ?", want.path, want.tier, rowId);
      if (held !== null) {
        for (const row of all(sql.exec("SELECT id FROM ws_meaning_passages WHERE row_id = ?", rowId))) Object.assign(held.get(Number(row.id)) ?? {}, { path: want.path, tier: want.tier, archived: isArchived(want.path) });
      }
      packed = null;
    }
    if (was === null || was.etag !== want.etag) return want;
    log.done(rowId);
    return null;
  });

  /**
   * Before a query: what changed and needs no model (a move, a change of tier, a removal), applied now, so the query
   * answers it, as a build sent ahead of the query used to; the rows whose text changed stay on the log for the build
   * the gateway sends behind the response. Nothing is read from the notes' text and the model is not asked. While a
   * build runs here nothing is touched: it has worked out what each of its rows needs from the passages held.
   */
  const settle = () => {
    if (typeof embed !== "function" || running) return;
    const rules = rows.rules("member");
    if (rules === null) return;
    if (log.pending() === 0 && meta("rules") === stampOf(rules)) return;
    const { parsed, overrides } = rulesNow(rules);
    for (const rowId of log.take(SETTLE_ROWS)) settleRow(rowId, parsed, overrides);
  };

  /**
   * A round's passages a note at a time, for when the whole round was refused: `{vectors, refused}`, the vectors of
   * every note the model took in the round's order, and the rows it refused. A failure that is not a refusal of the
   * note's own text is thrown, as a whole-round failure is.
   */
  const embedEach = async (round) => {
    const vectors = [];
    const refused = new Set();
    for (const entry of round) {
      try {
        vectors.push(...(await embedAll(entry.fresh)));
      } catch (error) {
        if (!isRefusedInput(error)) throw error;
        refused.add(entry.rowId);
      }
    }
    return { vectors, refused };
  };

  /** `texts`' fingerprints in order, `EMBED_BATCH` a model call and `EMBED_PARALLEL` calls at once. */
  const embedAll = async (texts) => {
    const groups = [];
    for (let start = 0; start < texts.length; start += EMBED_BATCH) groups.push(texts.slice(start, start + EMBED_BATCH));
    const out = new Array(groups.length);
    let next = 0;
    const worker = async () => {
      while (next < groups.length) {
        const index = next++;
        out[index] = await embed(groups[index]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(EMBED_PARALLEL, groups.length) }, worker));
    return out.flat();
  };

  /**
   * Bring the index up to the notes, embedding at most `passages` passages, and say how many changes are still
   * waiting: `{waiting}`, `{busy: true}` while another build runs here, `null` with no member rules or no model.
   */
  const catchUp = async ({ passages: budget = BUILD_PASSAGES } = {}) => {
    schema();
    if (typeof embed !== "function") return null;
    const rules = rows.rules("member");
    if (rules === null) return null;
    if (running) return { busy: true, waiting: waitingNow() };
    running = true;
    try {
      const { parsed, overrides } = rulesNow(rules);
      const unpacked = packOld();
      let spent = 0;
      const round = [];
      while (spent < budget) {
        const ids = log.take(50 + inHand.size).filter((id) => !inHand.has(id));
        if (ids.length === 0) break;
        let full = false;
        for (const rowId of ids) {
          const want = settleRow(rowId, parsed, overrides);
          if (want === null) continue;
          const found = (want.tex ? texNotes() : objects).get(want.key);
          const texts = found && found.body !== undefined ? meaningPassages(want.path, new TextDecoder().decode(found.body)) : [];
          if (spent > 0 && spent + texts.length > budget) {
            full = true;
            break;
          }
          if (texts.length === 0) {
            // Nothing for the model: kept as a note with no passages, now.
            whole(() => (keep(rowId, want, []), log.done(rowId)));
            continue;
          }
          inHand.add(rowId);
          round.push({ rowId, want, texts });
          spent += texts.length;
        }
        if (full) break;
      }
      // What each passage is made from, worked out before anything is written: a passage already held for the same words
      // stands, and only the others go to the model. No other call changes these rows' passages while this one waits
      // (`running`), and `keep` looks again.
      for (const entry of round) {
        entry.hashes = await Promise.all(entry.texts.map(passageHash));
        entry.stands = matched(entry.rowId, entry.hashes).map((passage) => passage !== null);
        entry.fresh = entry.texts.filter((_, chunk) => !entry.stands[chunk]);
      }
      // Every row of the round in one go: its passages asked of the model `EMBED_PARALLEL` calls at a time, not a
      // note at a time one after another (2026-11-03: about 130 ms a call made a 512-passage build take a minute).
      let vectors;
      let refused = null;
      try {
        vectors = await embedAll(round.flatMap((entry) => entry.fresh));
      } catch (error) {
        // The model failed: the round is still on the log, for the next build.
        if (!isRefusedInput(error)) throw error;
        // One passage the model refuses every way (`embed.js` `withInputFallback`) must not hold every other note
        // back (2026-11-04: @seyi's index never finished its first build, and its Vectorize catch-up failed on the
        // same refusal). The round is embedded a note at a time; a note refused even so is kept with no passages,
        // under its etag, so it is not asked again until its text changes.
        ({ vectors, refused } = await embedEach(round));
      }
      let at = 0;
      let failure = null;
      for (const { rowId, want, hashes, stands, fresh } of round) {
        const left = refused?.has(rowId) === true;
        const mine = left ? [] : vectors.slice(at, (at += fresh.length));
        const passages = left ? [] : hashes.map((hash, chunk) => ({ hash, values: stands[chunk] ? null : mine.shift() }));
        try {
          whole(() => {
            // Written, and off the log, only if the row is still what was embedded; otherwise it waits for the next build.
            const now = wantFor(rowId, parsed, overrides);
            if (now === null || now.etag !== want.etag || now.path !== want.path) return;
            if (keep(rowId, want, passages)) log.done(rowId);
          });
        } catch (error) {
          // This note waits for the next build; the others of the round are still written.
          failure ??= error;
        }
      }
      if (failure !== null) throw failure;
      const waiting = log.pending();
      if (waiting === 0 && meta("complete") === null) setMeta("complete", String(Date.now()));
      // Rows still to pack count as one change waiting, so the build goes on (the gateway's loop, then the alarm).
      return { waiting: waiting + (unpacked ? 1 : 0) };
    } finally {
      inHand.clear();
      running = false;
    }
  };

  return {
    /** Catch up behind a response (see `catchUp`). */
    catchUp,

    /**
     * The passages closest to `vector`: `{served: true, matches: [{id, score, path, chunk, tier}]}` best first, as the
     * search database's index answers (`client.js` `query`); `{served: false, waiting}` until the first build has
     * finished. `tiers` narrows to passages written at those tiers, a ranking aid and never the access check.
     * `prefix` narrows to passages under that folder, and the archive is left out unless `prefix` is inside it: both
     * before the closest are picked, so a passage the search would drop never takes one of their places
     * (`docs/decisions/search/archive-apart.md`).
     */
    query(vector, { tiers = null, topK = QUERY_TOP_K, prefix = "" } = {}) {
      const asked = unit(vector);
      if (asked === null) throw new MeaningAskRefused("a query is one whole fingerprint");
      if (tiers !== null && (!Array.isArray(tiers) || tiers.some((tier) => !TIERS.includes(tier)))) throw new MeaningAskRefused("tiers are private or team");
      if (typeof prefix !== "string") throw new MeaningAskRefused("a prefix is a folder path");
      const limit = Number(topK);
      if (!Number.isInteger(limit) || limit < 1 || limit > QUERY_TOP_K) throw new MeaningAskRefused(`a query asks for 1 to ${QUERY_TOP_K} matches`);
      schema();
      if (meta("complete") === null) return { served: false, waiting: waitingNow() };
      settle();
      // Whether this call read every passage's bits back into memory (an object just woken): told to the gateway,
      // which times the call, so the two kinds of query can be read apart (`search/meaning/objectMeaning.js`).
      const cold = held === null;
      const index = pack();
      const allowed = tiers === null ? null : new Set(tiers.map((tier) => TIERS.indexOf(tier)));
      const skipArchive = !searchesArchive(prefix);
      const nominated = (i) => {
        if (allowed !== null && !allowed.has(index.tiers[i])) return false;
        const path = index.entries[i].path;
        return (prefix === "" || path.startsWith(prefix)) && !(skipArchive && index.entries[i].archived);
      };
      const want = signBits(asked);
      const count = index.ids.length;
      // Hamming distance of each passage's bits from the query's, and the distance the closest `CANDIDATES` are within.
      const distance = new Uint16Array(count);
      const histogram = new Uint32Array(MEANING_DIMENSIONS + 2);
      for (let i = 0; i < count; i += 1) {
        if (!nominated(i)) {
          distance[i] = MEANING_DIMENSIONS + 1;
          continue;
        }
        let d = 0;
        const base = i * WORDS;
        for (let w = 0; w < WORDS; w += 1) d += popcount(index.bits[base + w] ^ want[w]);
        distance[i] = d;
        histogram[d] += 1;
      }
      let cutoff = 0;
      for (let seen = 0; cutoff <= MEANING_DIMENSIONS && seen + histogram[cutoff] < CANDIDATES; cutoff += 1) seen += histogram[cutoff];
      const picked = [];
      for (let i = 0; i < count && picked.length < CANDIDATES; i += 1) if (distance[i] <= cutoff && distance[i] <= MEANING_DIMENSIONS) picked.push(i);
      // Scored by their bytes: the cosine within rounding.
      const scored = [];
      for (let start = 0; start < picked.length; start += IN_BATCH) {
        const group = picked.slice(start, start + IN_BATCH);
        const ids = group.map((i) => index.ids[i]);
        const bytes = new Map(all(sql.exec(`SELECT id, q, scale FROM ws_meaning_passages WHERE id IN (${ids.map(() => "?").join(", ")})`, ...ids)).map((row) => [Number(row.id), row]));
        for (const i of group) {
          const row = bytes.get(index.ids[i]);
          if (!row) continue;
          const q = new Int8Array(bytesOf(row.q).slice().buffer);
          let dot = 0;
          for (let d = 0; d < MEANING_DIMENSIONS; d += 1) dot += asked[d] * q[d];
          const entry = index.entries[i];
          scored.push({ id: String(index.ids[i]), score: dot * Number(row.scale), path: entry.path, chunk: entry.chunk, tier: entry.tier });
        }
      }
      scored.sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.chunk - b.chunk));
      // What still waits for the model: the gateway sends a build behind its response only then. Rows still to pack
      // count as one change waiting, as a build counts them (`catchUp`): only a build packs them (`packOld`), and a
      // workspace whose notes do not change would otherwise never be sent one, and every wake would read its index
      // passage by passage (2026-11-29: cold meaning queries p95 3.2 s after the packed copy shipped).
      return { served: true, matches: scored.slice(0, limit), cold, waiting: waitingNow() + (readByPassage && !allPacked ? 1 : 0) };
    },

    /**
     * Read every passage's bits into memory now, where a query would on its first call: `{served: true, loaded}`,
     * `loaded` when this call did the reading; `{served: false}` until the first build has finished. A search sends it
     * as it starts, so the reading is done while the gateway waits on the model for the query's fingerprint and the
     * query that follows only scans. It changes nothing kept and no answer.
     */
    warm() {
      schema();
      if (meta("complete") === null) return { served: false };
      const loaded = held === null;
      pack();
      return { served: true, loaded };
    },

    /**
     * The passage each of `asks` (`[{path, chunk}]`) matched, read from the note's text here: `{[path]: {title,
     * snippets}}`, `null` for a path that names no live note. Bounded, and only text: the gateway's `canSee` chose
     * which paths to ask for.
     */
    snippets(asks, chars = 200) {
      schema();
      if (!Array.isArray(asks) || asks.length === 0 || asks.length > SNIPPET_ASKS) throw new MeaningAskRefused(`a snippet call names 1 to ${SNIPPET_ASKS} notes`);
      const width = Number.isInteger(chars) && chars > 0 && chars <= SNIPPET_CHARS ? chars : 200;
      const out = {};
      for (const ask of asks) {
        if (!ask || typeof ask.path !== "string" || !Number.isInteger(ask.chunk) || ask.chunk < 0) throw new MeaningAskRefused("a snippet ask names a path and a passage");
        const live = all(sql.exec("SELECT path, storage_key, note_id, kind FROM ws_rows WHERE path = ? AND gone = 0 ORDER BY at DESC LIMIT 1", ask.path))[0] ?? null;
        const where = live && live.kind === "file" && isIndexableNote(live.path) ? textAt(live) : null;
        const found = where === null || (where.tex && !log.texReady) ? null : (where.tex ? texNotes() : objects).get(where.key);
        out[ask.path] = found && found.body !== undefined ? snippetFromText(ask.path, new TextDecoder().decode(found.body), ask.chunk, width) : null;
      }
      return out;
    },

    /** Changes waiting, and whether the first build has finished. */
    state() {
      schema();
      return { waiting: waitingNow(), complete: meta("complete") !== null, passages: Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_meaning_passages"))[0]?.n ?? 0) };
    },
  };
}
