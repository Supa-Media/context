/**
 * SearchStore text reassembly, oversized piece reads, and candidate collection helpers (SUPA-461 PR 2),
 * kept apart from `searchStore.js` so that file stays under the 700-line review threshold.
 */

import { bindingEmbedder } from "./search/meaning/embed.js";
import { MAX_READ_BACK_PIECE_BYTES, MAX_RESYNC_ROWS } from "./workspaceStore/searchAuthorize.js";
import { base64ToBytes, cosine, ftsPhrase, trigramsOf, vectorOf, wordTerms } from "./searchStoreParts.js";

/** Most `ws.search.rows` listing pages one resync call walks before it leaves the rest for the next call. */
export const RESYNC_LIST_PAGES_PER_CALL = 10;
/** Most notes one resync call reads back before it leaves the rest for the next call. */
export const RESYNC_READ_ROWS_PER_CALL = 500;
const RESYNC_META = ["resync_active", "resync_after", "resync_listed", "resync_read_after", "resync_head", "resync_generation", "resync_listed_count"];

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

/** Collects up to `limit` pre-filtered grep/word candidates; returns `{ candidates, capped }`. */
export function collectCandidates(sql, mode, query, limit, prefilter = null) {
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
    const rows = all(
      sql.exec(
        "SELECT c.row_id AS row_id, n.path AS path, n.etag AS etag, MIN(rank) AS score FROM ss_word JOIN ss_word_chunks c ON c.doc = ss_word.rowid JOIN ss_notes n ON n.row_id = c.row_id WHERE ss_word MATCH ? AND n.encrypted = 0 GROUP BY c.row_id ORDER BY score ASC, n.path ASC",
        match,
      ),
    );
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
  if (store.pendingEmbeddings() > 0) await store.embedPending();
  if (store.pendingEmbeddings() > 0) return { unavailable: true, candidates: [], capped: false };
  let vector;
  try {
    vector = (await embed([String(query ?? "")]))?.[0];
  } catch {
    return { unavailable: true, candidates: [], capped: false };
  }
  if (!vector) return { unavailable: true, candidates: [], capped: false };
  const best = new Map();
  for (const row of all(store.sql.exec("SELECT p.row_id, p.vector, n.path, n.etag FROM ss_meaning_passages p JOIN ss_notes n ON n.row_id = p.row_id WHERE p.vector IS NOT NULL AND n.encrypted = 0"))) { // full-scan-ok: meaning search scores every pre-filtered passage, as WorkspaceStore meaning search does
    const path = String(row.path);
    if (prefilter && !prefilter(path)) continue;
    const score = cosine(vector, vectorOf(row.vector));
    const held = best.get(String(row.row_id));
    if (!held || score > held.score) best.set(String(row.row_id), { rowId: String(row.row_id), path, etag: String(row.etag), score });
  }
  const ordered = [...best.values()].sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1));
  return { unavailable: false, candidates: ordered.slice(0, limit), capped: ordered.length >= limit };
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
  await store.syncRules(workspaceId);
  return { ...counts, resynced: true, listed: listedCount, removed };
}
