/**
 * SearchStore schema and small helpers (SUPA-461 PR 2), kept apart from `searchStore.js` so that file stays
 * under the review threshold.
 */

import { objectByName } from "./objectPlace.js";
import { canSee } from "./privacy/engine.js";
import { ACCESS_HOMES } from "./workspaceStore/access.js";
import { chatRulesFrom, chatTokens } from "./workspaceStore/chatRules.js";
import { parsedRules } from "./workspaceStore/parsedRules.js";
import { SEARCH_BUSY_MESSAGE } from "./workspaceStore/searchOutbox.js";

/** The one `SearchStore` name per workspace. */
export function searchObjectName(workspaceId) {
  if (typeof workspaceId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(workspaceId)) throw new TypeError("a search object belongs to one workspace");
  return `search:${workspaceId}`;
}

/** The workspace's `SearchStore` stub, `null` without the binding. */
export function searchStoreStub(env, workspaceId) {
  const namespace = env?.SEARCH_STORE;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  return objectByName(namespace, searchObjectName(workspaceId));
}

/** Notes at or below this UTF-8 byte size stay inline in `ss_notes.text`; larger notes are chunked in `ss_note_chunks`. */
export const NOTE_INLINE_BYTES = 1024 * 1024;
/** Most authorize rounds one search spends before it stops (bounded rounds, R1). */
export const AUTHORIZE_ROUNDS = 4;
/** Candidates one authorize round judges. */
export const AUTHORIZE_ROUND_SIZE = 100;
/** Most candidates one search collects before authorizing. */
export const MAX_SHADOW_CANDIDATES = AUTHORIZE_ROUNDS * AUTHORIZE_ROUND_SIZE;
/** Default page size of a search answer. */
export const DEFAULT_PAGE = 20;
/** Largest text chunk indexed as one `ss_grep` FTS5 row (well under DO SQLite's ~4.2 MB value limit). */
export const GREP_CHUNK_CHARS = 512 * 1024;
/** Overlap between adjacent `ss_grep` chunks so no 3-character trigram is lost across a boundary. */
export const GREP_CHUNK_OVERLAP = 8;

export const ALL_TABLES = Object.freeze([
  "ss_word",
  "ss_word_chunks",
  "ss_grep",
  "ss_grep_chunks",
  "ss_meaning_passages",
  "ss_note_chunks",
  "ss_notes",
  "ss_resync",
  "ss_meta",
  "ss_parity",
]);

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ss_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ss_notes (
    row_id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    etag TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    chunked INTEGER NOT NULL DEFAULT 0,
    text TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS ss_notes_path ON ss_notes (path)",
  `CREATE TABLE IF NOT EXISTS ss_note_chunks (
    row_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (row_id, ord)
  )`,
  `CREATE TABLE IF NOT EXISTS ss_resync (row_id TEXT PRIMARY KEY)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS ss_word USING fts5(path UNINDEXED, ord UNINDEXED, title, headings, tags, body, tokenize='unicode61 remove_diacritics 2')`,
  `CREATE TABLE IF NOT EXISTS ss_word_chunks (row_id TEXT NOT NULL, doc INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS ss_word_chunks_row ON ss_word_chunks (row_id)",
  "CREATE INDEX IF NOT EXISTS ss_notes_encrypted ON ss_notes (row_id) WHERE encrypted = 1",
  `CREATE VIRTUAL TABLE IF NOT EXISTS ss_grep USING fts5(text, tokenize='trigram case_sensitive 1')`,
  `CREATE TABLE IF NOT EXISTS ss_grep_chunks (row_id TEXT NOT NULL, doc INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS ss_grep_chunks_row ON ss_grep_chunks (row_id)",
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

export function base64ToBytes(value) {
  const binary = atob(String(value ?? ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** Splits note text into overlapping chunks for `ss_grep`, without breaking UTF-16 surrogate pairs. */
export function grepChunksOf(text, maxChars = GREP_CHUNK_CHARS, overlap = GREP_CHUNK_OVERLAP) {
  if (text.length <= maxChars) return [text];
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    if (start > 0) {
      const ch = text.charCodeAt(start);
      if (ch >= 0xdc00 && ch <= 0xdfff) start -= 1;
    }
    let end = Math.min(text.length, start + maxChars);
    if (end < text.length) {
      const ch = text.charCodeAt(end - 1);
      if (ch >= 0xd800 && ch <= 0xdbff) end += 1;
    }
    chunks.push(text.slice(start, end));
    if (end >= text.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

const SCOPES = new Set(["private", "team"]);
const READERS = new Set(["member", "guest", "chat"]);

/**
 * Builds the copied-rules candidate pre-filter for `reader` (design.md R1).
 * Mirrors `WorkspaceStore`'s `judgeFor` using copied rules, members and chat names so hidden notes
 * do not consume the candidate cap. Never replaces `ws.search.authorize`, which remains the only judge.
 * Returns `{ ok: true, sees }` (`sees: null` only for setup reads) or `{ ok: false, reason }`.
 */
export function prefilterForReader(rulesSnapshot, reader) {
  if (!reader || typeof reader !== "object") return { ok: false, reason: "authorize_failed" };
  const scope = reader.scope;
  const audience = reader.audience ?? "member";
  const groups = reader.groups;
  if (!SCOPES.has(scope) || !READERS.has(audience)) return { ok: false, reason: "authorize_failed" };
  if (reader.setupRead === true) {
    if (scope !== "team" || audience !== "member" || (Array.isArray(groups) && groups.length > 0)) {
      return { ok: false, reason: "authorize_failed" };
    }
    return { ok: true, sees: null };
  }
  if (!rulesSnapshot || typeof rulesSnapshot !== "object") return { ok: false, reason: "rules_unavailable" };
  const baseTokens = new Set(Array.isArray(groups) ? groups.filter((group) => typeof group === "string") : []);
  if (audience === "member") {
    const held = rulesSnapshot.member;
    if (!held) return { ok: false, reason: "no_rules" };
    const parsed = parsedRules(held);
    let effScope = scope;
    let effTokens = baseTokens;
    if (rulesSnapshot.membersHome === ACCESS_HOMES.OBJECT) {
      if (typeof reader.userId !== "string" || !Array.isArray(rulesSnapshot.members)) {
        return { ok: false, reason: "no_rules" };
      }
      const member = rulesSnapshot.members.find((entry) => entry.userId === reader.userId);
      if (!member) return { ok: false, reason: "no_rules" };
      // A seat run reads as a plain team member with none of the person's groups (`judgedReader`).
      if (reader.seatRun === true) {
        return { ok: true, sees: (path) => canSee(path, "team", parsed.rules, parsed.overrides, new Set()) };
      }
      const own = new Set(Array.isArray(rulesSnapshot.groupNames) ? rulesSnapshot.groupNames : []);
      effTokens = new Set([...baseTokens].filter((token) => !own.has(token)));
      for (const group of Array.isArray(member.groups) ? member.groups : []) effTokens.add(`@${group}`);
      effScope = member.role === "owner" && scope === "private" ? "private" : "team";
    } else if (reader.seatRun === true) {
      return { ok: true, sees: (path) => canSee(path, "team", parsed.rules, parsed.overrides, new Set()) };
    }
    return { ok: true, sees: (path) => canSee(path, effScope, parsed.rules, parsed.overrides, effTokens) };
  }
  if (audience === "guest") {
    const held = rulesSnapshot.guest;
    if (!held) return { ok: false, reason: "no_rules" };
    const parsed = parsedRules(held);
    return { ok: true, sees: (path) => canSee(path, scope, parsed.rules, parsed.overrides, baseTokens) };
  }
  // audience === "chat"
  const guestHeld = rulesSnapshot.guest;
  const tokens = chatTokens(reader.chatNames);
  if (!guestHeld || tokens === null) return { ok: false, reason: "no_rules" };
  const held = chatRulesFrom(guestHeld, tokens);
  const parsed = parsedRules(held);
  const empty = new Set();
  return { ok: true, sees: (path) => canSee(path, scope, parsed.rules, parsed.overrides, empty) };
}

/** A busy answer: never an empty result, never "no matches", never a cursor (design.md 2.5). */
export function busyAnswer(mode, reason) {
  return { served: false, busy: true, mode, reason, error: SEARCH_BUSY_MESSAGE, results: [], cursor: null };
}
