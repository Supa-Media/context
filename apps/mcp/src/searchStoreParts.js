/**
 * SearchStore schema and small helpers (SUPA-461 PR 2), kept apart from `searchStore.js` so that file stays
 * under the review threshold.
 */

import { SEARCH_BUSY_MESSAGE } from "./workspaceStore/searchOutbox.js";

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ss_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ss_notes (
    row_id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    etag TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    text TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS ss_notes_path ON ss_notes (path)",
  `CREATE TABLE IF NOT EXISTS ss_resync (row_id TEXT PRIMARY KEY)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS ss_word USING fts5(path UNINDEXED, ord UNINDEXED, title, headings, tags, body, tokenize='unicode61 remove_diacritics 2')`,
  `CREATE TABLE IF NOT EXISTS ss_word_chunks (row_id TEXT NOT NULL, doc INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS ss_word_chunks_row ON ss_word_chunks (row_id)",
  "CREATE INDEX IF NOT EXISTS ss_notes_encrypted ON ss_notes (row_id) WHERE encrypted = 1",
  `CREATE VIRTUAL TABLE IF NOT EXISTS ss_grep USING fts5(text, tokenize='trigram case_sensitive 1')`,
  `CREATE TABLE IF NOT EXISTS ss_meaning_passages (
    row_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    hash TEXT NOT NULL,
    text TEXT NOT NULL,
    vector BLOB,
    PRIMARY KEY (row_id, ord)
  )`,
  "CREATE INDEX IF NOT EXISTS ss_meaning_pending ON ss_meaning_passages (row_id, ord) WHERE vector IS NULL",
  `CREATE TABLE IF NOT EXISTS ss_parity (
    mode TEXT PRIMARY KEY,
    compared INTEGER NOT NULL DEFAULT 0,
    matched INTEGER NOT NULL DEFAULT 0,
    mismatched INTEGER NOT NULL DEFAULT 0,
    busy INTEGER NOT NULL DEFAULT 0,
    baseline_busy INTEGER NOT NULL DEFAULT 0
  )`,
];

export const trigramsOf = (query) => {
  const chars = [...query];
  const grams = new Set();
  for (let i = 0; i + 3 <= chars.length; i += 1) grams.add(chars.slice(i, i + 3).join(""));
  return [...grams];
};

export const ftsPhrase = (text) => `"${text.replace(/"/g, '""')}"`;

export const wordTerms = (query) =>
  String(query ?? "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((term) => term.length > 0)
    .slice(0, 16);

export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length && i < b.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

export const blobOf = (vector) => new Uint8Array(Float32Array.from(vector).buffer);
export const vectorOf = (blob) => {
  const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

/** A busy answer: never an empty result, never "no matches", never a cursor (design.md 2.5). */
export function busyAnswer(mode, reason) {
  return { served: false, busy: true, mode, reason, error: SEARCH_BUSY_MESSAGE, results: [], cursor: null };
}
