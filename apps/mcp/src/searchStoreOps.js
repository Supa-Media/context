/**
 * SearchStore text reassembly, oversized piece reads, and candidate collection helpers (SUPA-461 PR 2),
 * kept apart from `searchStore.js` so that file stays under the 700-line review threshold.
 */

import { MEANING_DIMENSIONS, bindingEmbedder } from "./search/meaning/embed.js";
import { effectiveVisibility } from "./privacy/engine.js";
import { parsedRules } from "./workspaceStore/parsedRules.js";
import { isArchived, searchesArchive } from "./search/priors.js";
import { MAX_READ_BACK_PIECE_BYTES, MAX_RESYNC_ROWS } from "./workspaceStore/searchAuthorize.js";
import { bytesOf, popcount, quantized, signBits, unit, WORDS } from "./workspaceStore/meaningNumbers.js";
import { projectNote } from "./search/d1/project.js";
import {
  WORD_NAMES,
  WORD_TABLE,
  WORD_TABLES_FOR_TIER,
  base64ToBytes,
  ftsPhrase,
  isRefusedInput,
  trigramsOf,
  wordTableForVisibility,
  wordTerms,
} from "./searchStoreParts.js";

/** Most `ws.search.rows` listing pages one resync call walks before it leaves the rest for the next call. */
export const RESYNC_LIST_PAGES_PER_CALL = 10;
/** Most notes one resync call reads back before it leaves the rest for the next call. */
export const RESYNC_READ_ROWS_PER_CALL = 500;
const RESYNC_META = ["resync_active", "resync_after", "resync_listed", "resync_read_after", "resync_head", "resync_generation", "resync_listed_count"];

/** Meaning passages embedded in one model call. */
export const EMBED_GROUP = 32;
/**
 * Passages one background pass embeds, its groups side by side. A search waits for the pass in hand (`exclusive`), so a
 * pass is about one model call long: at 256 passages one group after another, every search of a filling workspace
 * waited 11 to 15 seconds (production, 2026-12-30).
 */
export const EMBED_PASS = 4 * EMBED_GROUP;
/** Passages scored by their bytes after the sign-bits scan (matching the old object meaning index). */
export const MEANING_CANDIDATES = 400;
/** Notes one word re-tier step re-indexes before leaving the rest for the next call/alarm. */
export const WORD_RETIER_ROWS = 100;
/** Grep lines kept per candidate note. */
const GREP_LINES_PER_NOTE = 20;
/** Most attempts to re-read an oversized note if it changes mid-copy. */
const MAX_PIECE_RETRIES = 3;

const decoder = new TextDecoder();
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const asBytes = (data) =>
  data instanceof Uint8Array
    ? data
    : data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

/** Reads a note's full text from `ss_notes.text` (inline) or `ss_note_chunks` (chunked). */
export function readNoteText(sql, rowId, inlineText = undefined, chunked = undefined) {
  let text = inlineText;
  let isChunked = chunked;
  if (text === undefined || isChunked === undefined) {
    const held = all(sql.exec("SELECT text, chunked FROM ss_notes WHERE row_id = ?", rowId))[0];
    if (!held) return null;
    text = held.text;
    isChunked = held.chunked;
  }
  if (Number(isChunked) !== 1) return typeof text === "string" ? text : null;
  const chunks = all(sql.exec("SELECT data FROM ss_note_chunks WHERE row_id = ? ORDER BY ord", rowId));
  if (chunks.length === 0) return null;
  const parts = chunks.map((entry) => asBytes(entry.data));
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.byteLength;
  }
  return decoder.decode(whole);
}

/** Copies an oversized note (> 4 MiB) piece by piece so no single DO RPC payload exceeds the limit. */
export async function readOversizedNote(store, workspaceId, rowId) {
  for (let attempt = 0; attempt < MAX_PIECE_RETRIES; attempt += 1) {
    const first = await store.workspace(workspaceId, "ws.search.read.piece", {
      rowId,
      offset: 0,
      length: MAX_READ_BACK_PIECE_BYTES,
    });
    if (first?.served !== true) throw new Error("piece read not served");
    if (first.live !== true) return store.storeItem({ rowId, live: false });
    if (first.encrypted === true) {
      return store.storeItem({ rowId, live: true, encrypted: true, path: first.path, etag: first.etag });
    }
    if (first.changed === true) continue; // a Tex note whose size was not known until now (`workspaceStore/searchAway.js`)
    const expectedEtag = String(first.etag);
    const totalSize = Number(first.size);
    const parts = [base64ToBytes(first.dataBase64)];
    let nextOffset = Number(first.nextOffset);
    let done = first.done === true;
    let changed = false;
    while (!done) {
      const piece = await store.workspace(workspaceId, "ws.search.read.piece", {
        rowId,
        offset: nextOffset,
        length: MAX_READ_BACK_PIECE_BYTES,
        expectedEtag,
      });
      if (piece?.served !== true) throw new Error("piece read not served");
      if (piece.live !== true) return store.storeItem({ rowId, live: false });
      if (piece.changed === true) {
        changed = true;
        break;
      }
      parts.push(base64ToBytes(piece.dataBase64));
      nextOffset = Number(piece.nextOffset);
      done = piece.done === true;
    }
    if (changed) continue;
    const got = parts.reduce((sum, part) => sum + part.byteLength, 0);
    if (got !== totalSize) continue;
    const whole = new Uint8Array(totalSize);
    let at = 0;
    for (const part of parts) {
      whole.set(part, at);
      at += part.byteLength;
    }
    const text = decoder.decode(whole);
    return store.storeItem({ rowId, live: true, unchanged: false, encrypted: false, path: first.path, etag: expectedEtag, text });
  }
  return "retry_exhausted";
}

/** Paragraph helpers for packed meaning vectors and the tiered word index. */
export function packVector(values) {
  const vector = unit(values);
  if (vector === null) return null;
  const bits = signBits(vector);
  const { q, scale } = quantized(vector);
  return { bits: new Uint8Array(bits.buffer), q: new Uint8Array(q.buffer), scale };
}

function blobBytes(blob) {
  if (blob instanceof Uint8Array) return blob;
  if (blob instanceof ArrayBuffer) return new Uint8Array(blob);
  return bytesOf(blob);
}

/** Drops one note's word chunks from whichever tier table holds them (`ss_notes.word_tier`). */
export function dropWordIndex(sql, rowId) {
  const held = all(sql.exec("SELECT word_tier FROM ss_notes WHERE row_id = ?", rowId))[0];
  const table = WORD_TABLE[String(held?.word_tier ?? "")];
  for (const row of all(sql.exec("SELECT doc FROM ss_word_chunks WHERE row_id = ?", rowId))) {
    if (table) sql.exec(`DELETE FROM ${table} WHERE rowid = ?`, row.doc);
  }
  sql.exec("DELETE FROM ss_word_chunks WHERE row_id = ?", rowId);
}

/** Writes one note's word chunks into the table its effective visibility belongs to (or none when unknown). */
export function indexWordChunks(sql, rowId, path, text, tierKey) {
  dropWordIndex(sql, rowId);
  if (tierKey !== "team" && tierKey !== "private") return;
  const table = WORD_TABLE[tierKey];
  // The folders' names too, as `WorkspaceStore`'s index has them: a moved note is indexed again here (`storeItem`), so
  // an old folder's name never stays.
  const projected = projectNote(path, { version: "", visibility: tierKey, content: text }, { folderNames: true });
  for (const chunk of projected.chunks) {
    sql.exec(
      `INSERT INTO ${table} (path, ord, title, headings, tags, body) VALUES (?, ?, ?, ?, ?, ?)`,
      path,
      chunk.ord,
      chunk.title ?? "",
      chunk.headings ?? "",
      chunk.tags ?? "",
      chunk.body ?? "",
    );
    const doc = Number(all(sql.exec("SELECT last_insert_rowid() AS id"))[0].id);
    sql.exec("INSERT INTO ss_word_chunks (row_id, doc) VALUES (?, ?)", rowId, doc);
  }
}

/** The word tier key a note belongs in under the copied member rules, or `null` when rules are not held. */
export function wordTierKeyForPath(rulesSnapshot, path) {
  const held = rulesSnapshot?.member ?? null;
  if (held === null) return null;
  try {
    const parsed = parsedRules(held);
    const visibility = effectiveVisibility(path, parsed.rules, parsed.overrides);
    const table = wordTableForVisibility(visibility);
    return table === WORD_TABLE.team ? "team" : table === WORD_TABLE.private ? "private" : null;
  } catch {
    return null;
  }
}

/** Bounded re-tier of the word index after the member rules changed; returns `{ done, pending, changed }`. */
export function retierWordPassages(store, limit = WORD_RETIER_ROWS) {
  if (store.meta("word_retier") !== "1") return { done: true, pending: false, changed: 0 };
  let after = store.meta("word_retier_after") ?? "";
  const rows = all(store.sql.exec("SELECT row_id, path, encrypted, chunked, text, word_tier FROM ss_notes WHERE row_id > ? ORDER BY row_id LIMIT ?", after, limit + 1));
  const more = rows.length > limit;
  let changed = 0;
  for (const row of rows.slice(0, limit)) {
    const rowId = String(row.row_id);
    after = rowId;
    const target = Number(row.encrypted) === 1 ? null : wordTierKeyForPath(store.copiedRules(), String(row.path));
    if ((row.word_tier ?? null) === target) continue;
    if (Number(row.encrypted) === 1) {
      store.sql.exec("UPDATE ss_notes SET word_tier = NULL WHERE row_id = ?", rowId);
      continue;
    }
    const text = store.noteText(rowId, row.text, row.chunked);
    if (text === null) continue;
    indexWordChunks(store.sql, rowId, String(row.path), text, target);
    store.sql.exec("UPDATE ss_notes SET word_tier = ? WHERE row_id = ?", target, rowId);
    changed += 1;
  }
  if (more) {
    store.setMeta("word_retier_after", after);
    return { done: false, pending: true, changed };
  }
  store.sql.exec("DELETE FROM ss_meta WHERE name IN ('word_retier', 'word_retier_after')");
  return { done: true, pending: false, changed };
}

/** Most note text one naming slice indexes (always at least one note), so a run of long transcripts never holds the object. */
export const WORD_NAME_BYTES = 512 * 1024;

/**
 * Give a copy made before its word index held the folders' names (`WORD_NAMES`) those names, a bounded slice per call
 * from the alarm, out of the text already here, one note read at a time. Searches are served meanwhile: only a word that
 * is in no more than a folder's name is missing until then.
 */
export function nameWordPassages(store, { limit = WORD_RETIER_ROWS, bytes = WORD_NAME_BYTES } = {}) {
  if (store.meta("word_names") === WORD_NAMES) return { done: true };
  let used = 0;
  for (let read = 0; read < limit && used < bytes; read += 1) {
    const after = store.meta("word_names_after") ?? "";
    const row = all(store.sql.exec("SELECT row_id, path, chunked, text, word_tier FROM ss_notes WHERE row_id > ? ORDER BY row_id LIMIT 1", after))[0];
    if (row === undefined) {
      store.setMeta("word_names", WORD_NAMES);
      store.sql.exec("DELETE FROM ss_meta WHERE name = 'word_names_after'");
      return { done: true };
    }
    const rowId = String(row.row_id);
    // Passed before it is indexed: a note that cannot be indexed keeps its old words until its next edit and never holds up the rest.
    store.setMeta("word_names_after", rowId);
    const text = row.word_tier === null ? null : store.noteText(rowId, row.text, row.chunked);
    if (text === null) continue;
    used += text.length;
    const index = () => indexWordChunks(store.sql, rowId, String(row.path), text, String(row.word_tier));
    try {
      // All or nothing: a note whose index fails keeps the words it had.
      store.state.storage.transactionSync(index);
    } catch {
      continue;
    }
  }
  return { done: false };
}

export function pendingEmbeddingCount(sql) {
  return Number(all(sql.exec("SELECT COUNT(*) AS n FROM ss_meaning_passages WHERE q IS NULL AND refused = 0"))[0]?.n ?? 0);
}

/**
 * Embeds pending passages in bounded groups. A passage the model refuses every way is marked `refused` so it never
 * blocks the rest of the workspace forever; a model outage stops this pass without marking anything and leaves the
 * alarm to back off. Returns `{ embedded, refused, pending, progressed, failure }`.
 */
export async function embedPendingPassages(store, limit = EMBED_PASS) {
  const embed = bindingEmbedder(store.env?.AI);
  if (!embed) return { embedded: 0, refused: 0, pending: pendingEmbeddingCount(store.sql), progressed: false, failure: "no_model" };
  const rows = all(store.sql.exec("SELECT row_id, ord, text FROM ss_meaning_passages WHERE q IS NULL AND refused = 0 ORDER BY row_id, ord LIMIT ?", limit));
  let embedded = 0;
  let refused = 0;
  let progressed = false;
  let failure = null;
  const keep = (row, vector) => {
    const packed = packVector(vector);
    if (packed === null) return false;
    store.sql.exec(
      "UPDATE ss_meaning_passages SET bits = ?, q = ?, scale = ?, refused = 0 WHERE row_id = ? AND ord = ?",
      packed.bits,
      packed.q,
      packed.scale,
      row.row_id,
      row.ord,
    );
    return true;
  };
  for (let at = 0; at < rows.length && failure === null; at += EMBED_PASS) {
    const groups = [];
    for (let from = at; from < Math.min(rows.length, at + EMBED_PASS); from += EMBED_GROUP) groups.push(rows.slice(from, Math.min(at + EMBED_PASS, from + EMBED_GROUP)));
    const answers = await Promise.allSettled(groups.map(async (group) => await embed(group.map((row) => String(row.text)))));
    // What the model answered is kept even where the group beside it failed.
    for (const [index, answer] of answers.entries()) {
      if (answer.status !== "fulfilled") continue;
      groups[index].forEach((row, place) => {
        if (keep(row, answer.value?.[place])) {
          embedded += 1;
          progressed = true;
        }
      });
    }
    if (answers.some((answer) => answer.status === "rejected" && !isRefusedInput(answer.reason))) failure = "model";
    // A refused group is read one by one whatever the group beside it did, or it would be refused again every pass.
    for (const row of groups.filter((_, index) => answers[index].status === "rejected" && isRefusedInput(answers[index].reason)).flat()) {
      try {
        const [vector] = await embed([String(row.text)]);
        if (keep(row, vector)) {
          embedded += 1;
          progressed = true;
        }
      } catch (oneError) {
        if (!isRefusedInput(oneError)) {
          failure = "model";
          break;
        }
        store.sql.exec("UPDATE ss_meaning_passages SET refused = 1 WHERE row_id = ? AND ord = ?", row.row_id, row.ord);
        refused += 1;
        progressed = true;
      }
    }
  }
  return { embedded, refused, pending: pendingEmbeddingCount(store.sql), progressed, failure };
}

/**
 * Scans passage sign bits (128 B each) to pick the `limit` closest candidates by Hamming distance, then scores only
 * those by their quantized bytes. Matches the old object meaning index and never loads every raw raw vector.
 */
export function scanMeaningPassages(store, vector, { prefix = "", sees = null, limit = MEANING_CANDIDATES } = {}) {
  const asked = unit(vector);
  if (asked === null) return { scored: [], capped: false, invalid: true };
  const want = signBits(asked);
  const skipArchive = !searchesArchive(prefix);
  const rows = all(
    store.sql.exec("SELECT p.rowid AS pid, p.row_id, p.ord, p.bits, n.path, n.etag FROM ss_meaning_passages p JOIN ss_notes n ON n.row_id = p.row_id WHERE p.q IS NOT NULL AND p.refused = 0 AND n.encrypted = 0"), // full-scan-ok: meaning search scans passage sign bits, as WorkspaceStore meaning search does
  );
  const eligible = [];
  for (const row of rows) {
    const path = String(row.path);
    if (prefix !== "" && !path.startsWith(prefix)) continue;
    if (skipArchive && isArchived(path)) continue;
    if (sees && !sees(path)) continue;
    const bits = blobBytes(row.bits);
    const words = new Uint32Array(bits.buffer.slice(bits.byteOffset, bits.byteOffset + bits.byteLength));
    let distance = 0;
    for (let w = 0; w < WORDS; w += 1) distance += popcount(words[w] ^ want[w]);
    eligible.push({ row, distance });
  }
  const capped = eligible.length > limit;
  eligible.sort(
    (a, b) =>
      a.distance - b.distance ||
      (String(a.row.path) < String(b.row.path) ? -1 : String(a.row.path) > String(b.row.path) ? 1 : Number(a.row.ord) - Number(b.row.ord)),
  );
  const picked = eligible.slice(0, limit);
  const scored = [];
  for (let at = 0; at < picked.length; at += 90) {
    const batch = picked.slice(at, at + 90);
    const ids = batch.map((entry) => Number(entry.row.pid));
    const held = new Map(all(store.sql.exec(`SELECT rowid AS pid, q, scale FROM ss_meaning_passages WHERE rowid IN (${ids.map(() => "?").join(", ")})`, ...ids)).map((row) => [Number(row.pid), row]));
    for (const entry of batch) {
      const row = held.get(Number(entry.row.pid));
      if (!row || row.q === undefined || row.q === null) continue;
      const bytes = blobBytes(row.q);
      const q = new Int8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      let dot = 0;
      for (let d = 0; d < MEANING_DIMENSIONS; d += 1) dot += asked[d] * q[d];
      scored.push({
        rowId: String(entry.row.row_id),
        path: String(entry.row.path),
        etag: String(entry.row.etag),
        score: dot * Number(row.scale ?? 0),
        chunk: Number(entry.row.ord),
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.chunk - b.chunk));
  return { scored, capped };
}

/** Collects up to `limit` pre-filtered grep/word candidates; returns `{ candidates, capped }`. */
export function collectCandidates(sql, mode, query, limit, prefilter = null, tier = "team") {
  if (mode === "grep") {
    const pattern = String(query ?? "");
    if (pattern === "") return { candidates: [], capped: false };
    const grams = trigramsOf(pattern);
    // Query without a SQL LIMIT so hidden notes cannot push visible notes past the pre-filter.
    const rows =
      grams.length === 0
        ? all(sql.exec("SELECT row_id, path, etag, text, chunked FROM ss_notes WHERE encrypted = 0 AND (text IS NOT NULL OR chunked = 1) ORDER BY path")) // full-scan-ok: short grep patterns (under 3 characters) cannot use trigrams; pre-filtered and bounded in loop
        : all(
            sql.exec(
              "SELECT n.row_id, n.path, n.etag, n.text, n.chunked FROM ss_grep g JOIN ss_grep_chunks gc ON gc.doc = g.rowid JOIN ss_notes n ON n.row_id = gc.row_id WHERE ss_grep MATCH ? AND n.encrypted = 0 GROUP BY n.row_id ORDER BY n.path",
              grams.map(ftsPhrase).join(" AND "),
            ),
          );
    const found = [];
    for (const row of rows) {
      const path = String(row.path);
      if (prefilter && !prefilter(path)) continue;
      const text = readNoteText(sql, String(row.row_id), row.text, row.chunked);
      if (text === null) continue;
      const lines = [];
      text.split("\n").forEach((line, index) => {
        if (lines.length < GREP_LINES_PER_NOTE && line.includes(pattern)) lines.push({ line: index + 1, text: line });
      });
      if (lines.length > 0) found.push({ rowId: String(row.row_id), path, etag: String(row.etag), lines });
      if (found.length > limit) break;
    }
    return { candidates: found.slice(0, limit), capped: found.length >= limit };
  }
  if (mode === "word") {
    const terms = wordTerms(query);
    if (terms.length === 0) return { candidates: [], capped: false };
    const match = terms.map(ftsPhrase).join(" OR ");
    const rows = [];
    for (const table of WORD_TABLES_FOR_TIER[tier] ?? WORD_TABLES_FOR_TIER.team) {
      const tierKey = table === WORD_TABLE.team ? "team" : "private";
      rows.push(
        ...all(
          sql.exec(
            `SELECT c.row_id AS row_id, n.path AS path, n.etag AS etag, MIN(rank) AS score FROM ${table} JOIN ss_word_chunks c ON c.doc = ${table}.rowid JOIN ss_notes n ON n.row_id = c.row_id WHERE ${table} MATCH ? AND n.encrypted = 0 AND n.word_tier = ? GROUP BY c.row_id ORDER BY score ASC, n.path ASC`,
            match,
            tierKey,
          ),
        ),
      );
    }
    rows.sort((a, b) => Number(a.score) - Number(b.score) || (String(a.path) < String(b.path) ? -1 : String(a.path) > String(b.path) ? 1 : 0));
    const found = [];
    for (const row of rows) {
      const path = String(row.path);
      if (prefilter && !prefilter(path)) continue;
      found.push({ rowId: String(row.row_id), path, etag: String(row.etag) });
      if (found.length > limit) break;
    }
    return { candidates: found.slice(0, limit), capped: found.length >= limit };
  }
  return { candidates: [], capped: false };
}

/** Collects up to `limit` pre-filtered meaning candidates; returns `{ unavailable, candidates, capped }`. */
export async function collectMeaningCandidates(store, query, limit, prefilter = null) {
  const embed = bindingEmbedder(store.env.AI);
  if (!embed) return { unavailable: true, candidates: [], capped: false };
  if (store.pendingEmbeddings() > 0) {
    if (store.pendingEmbeddings() <= EMBED_GROUP) await embedPendingPassages(store, EMBED_GROUP);
    if (store.pendingEmbeddings() > 0) {
      store.armBackground?.();
      return { unavailable: true, candidates: [], capped: false };
    }
  }
  let vector;
  try {
    vector = (await embed([String(query ?? "")]))?.[0];
  } catch {
    return { unavailable: true, candidates: [], capped: false };
  }
  if (!vector) return { unavailable: true, candidates: [], capped: false };
  const scan = scanMeaningPassages(store, vector, { prefix: "", sees: prefilter });
  const best = new Map();
  for (const row of scan.scored) {
    const held = best.get(row.rowId);
    if (!held || row.score > held.score) best.set(row.rowId, { rowId: row.rowId, path: row.path, etag: row.etag, score: row.score });
  }
  const ordered = [...best.values()].sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1));
  return { unavailable: false, candidates: ordered.slice(0, limit), capped: ordered.length >= limit || scan.capped };
}

function clearResyncMeta(store) {
  store.sql.exec("DELETE FROM ss_resync");
  for (const name of RESYNC_META) store.sql.exec("DELETE FROM ss_meta WHERE name = ?", name);
}

/**
 * Full resync from the current rows (`ws.search.rows`), for a first sync, a seq gap, a trimmed cursor or a
 * generation change. The head and generation are taken BEFORE listing, so a change that lands during the listing
 * is pulled afterwards rather than skipped. Rows not seen in the listing are gone and are removed.
 *
 * Bounded per call: listing and read-back each make progress stored in `ss_meta`/`ss_resync`, returning
 * `{ partial: true }` when there is more for the next call or alarm. A big workspace is never resynced in one
 * serving request.
 */
export async function resyncFromRows(store, workspaceId, { listPages = RESYNC_LIST_PAGES_PER_CALL, readRows = RESYNC_READ_ROWS_PER_CALL } = {}) {
  store.ensure();
  await store.syncRules(workspaceId);
  if (store.meta("resync_active") !== "1") {
    const head = await store.workspace(workspaceId, "ws.search.outbox.head", {});
    if (head?.served !== true) throw new Error("outbox not served");
    store.sql.exec("DELETE FROM ss_resync");
    store.setMeta("resync_active", "1");
    store.setMeta("resync_after", "");
    store.setMeta("resync_listed", "0");
    store.setMeta("resync_read_after", "");
    store.setMeta("resync_head", String(Number(head.head)));
    store.setMeta("resync_generation", String(head.generation));
    store.setMeta("resync_listed_count", "0");
  }
  const head = { head: Number(store.meta("resync_head")), generation: String(store.meta("resync_generation")) };
  let listedCount = Number(store.meta("resync_listed_count") ?? 0);

  if (store.meta("resync_listed") !== "1") {
    let after = store.meta("resync_after") || null;
    let done = false;
    for (let pageIndex = 0; pageIndex < listPages; pageIndex += 1) {
      const page = await store.workspace(workspaceId, "ws.search.rows", { after, limit: MAX_RESYNC_ROWS });
      if (page?.served !== true || !Array.isArray(page.rows)) throw new Error("resync listing not served");
      for (const row of page.rows) {
        store.sql.exec("INSERT OR REPLACE INTO ss_resync (row_id) VALUES (?)", String(row.rowId));
        listedCount += 1;
      }
      if (!page.more || page.nextAfter === null || page.nextAfter === undefined) {
        done = true;
        break;
      }
      after = page.nextAfter;
    }
    store.setMeta("resync_listed_count", String(listedCount));
    if (!done) {
      store.setMeta("resync_after", after ?? "");
      return { resynced: false, partial: true, listed: listedCount, removed: 0, stored: 0, unchanged: 0, moved: 0, encrypted: 0, skipped: 0, retryExhausted: [] };
    }
    store.setMeta("resync_listed", "1");
    store.setMeta("resync_after", after ?? "");
  }

  const readAfter = store.meta("resync_read_after") ?? "";
  const pendingRows = all(store.sql.exec("SELECT row_id FROM ss_resync WHERE row_id > ? ORDER BY row_id LIMIT ?", readAfter, readRows + 1)).map((row) => String(row.row_id));
  const moreRows = pendingRows.length > readRows;
  const batch = pendingRows.slice(0, readRows);
  let counts = { stored: 0, unchanged: 0, moved: 0, encrypted: 0, removed: 0, skipped: 0, retryExhausted: [] };
  if (batch.length > 0) {
    counts = await store.readBack(workspaceId, batch);
    if (counts.retryExhausted.length > 0) {
      // Keep previous seq and generation so the next sync retries the full resync.
      clearResyncMeta(store);
      return { resynced: false, listed: listedCount, removed: 0, ...counts };
    }
    store.setMeta("resync_read_after", batch[batch.length - 1]);
  }
  if (moreRows) return { ...counts, resynced: false, partial: true, listed: listedCount };

  let removed = 0;
  for (const { row_id: rowId } of all(store.sql.exec("SELECT row_id FROM ss_notes WHERE row_id NOT IN (SELECT row_id FROM ss_resync)"))) { // full-scan-ok: compares the copy with the resync listing once per full resync
    store.removeNote(String(rowId));
    removed += 1;
  }
  clearResyncMeta(store);
  store.setMeta("seq", Number(head.head));
  store.setMeta("generation", String(head.generation));
  return { ...counts, resynced: true, listed: listedCount, removed };
}
