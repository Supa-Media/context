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
  "ss_word_team",
  "ss_word_private",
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

/** Word FTS tables split by effective visibility: corpus statistics (bm25) must never include private or hidden notes. */
export const WORD_TABLE = Object.freeze({ team: "ss_word_team", private: "ss_word_private" });
/** Tables a reader tier scores against, matching `tablesForTier` in the old object path. */
export const WORD_TABLES_FOR_TIER = Object.freeze({ team: [WORD_TABLE.team], private: [WORD_TABLE.private, WORD_TABLE.team] });
/** The word must not decide to choose a table by a caller. */
export const SCHEMA_LAYOUT = "2";
/** What names the word index files a note under (`search/noteName.js` `indexName`); a copy without it is given them (`nameWordPassages`). */
export const WORD_NAMES = "folders";

/** An empty copy is on this layout, and whatever it indexes from here has the folders' names. */
export function stampLayout(sql) {
  sql.exec("INSERT INTO ss_meta (name, value) VALUES ('layout', ?), ('word_names', ?)", SCHEMA_LAYOUT, WORD_NAMES);
}

/** The FTS table a note's effective visibility belongs in, or `null` for an unknown visibility (index nothing). */
export function wordTableForVisibility(visibility) {
  if (visibility === "team") return WORD_TABLE.team;
  if (visibility === "private") return WORD_TABLE.private;
  if (typeof visibility === "string" && visibility.startsWith("@")) return WORD_TABLE.private;
  return null;
}

/** Reader tier for the word corpus: a seat run or setup read never reads the private corpus. */
export function wordTierForReader(reader) {
  return reader && reader.scope === "private" && reader.seatRun !== true && reader.setupRead !== true ? "private" : "team";
}

/** Workers AI refusal of one passage's own text, as `search/meaning/embed.js` throws it. */
export const isRefusedInput = (error) => error?.code === "REFUSED" && error?.operation === "embed" && error?.probeStatus === "accepted";

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ss_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ss_notes (
    row_id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    etag TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    chunked INTEGER NOT NULL DEFAULT 0,
    text TEXT,
    word_tier TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS ss_notes_path ON ss_notes (path)",
  `CREATE TABLE IF NOT EXISTS ss_note_chunks (
    row_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (row_id, ord)
  )`,
  `CREATE TABLE IF NOT EXISTS ss_resync (row_id TEXT PRIMARY KEY)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS ss_word_team USING fts5(path UNINDEXED, ord UNINDEXED, title, headings, tags, body, tokenize='unicode61 remove_diacritics 2')`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS ss_word_private USING fts5(path UNINDEXED, ord UNINDEXED, title, headings, tags, body, tokenize='unicode61 remove_diacritics 2')`,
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
    bits BLOB,
    q BLOB,
    scale REAL,
    refused INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (row_id, ord)
  )`,
  "CREATE INDEX IF NOT EXISTS ss_meaning_pending ON ss_meaning_passages (row_id, ord) WHERE q IS NULL AND refused = 0",
  `CREATE TABLE IF NOT EXISTS ss_parity (
    mode TEXT PRIMARY KEY,
    compared INTEGER NOT NULL DEFAULT 0,
    matched INTEGER NOT NULL DEFAULT 0,
    mismatched INTEGER NOT NULL DEFAULT 0,
    busy INTEGER NOT NULL DEFAULT 0,
    baseline_busy INTEGER NOT NULL DEFAULT 0
  )`,
];

/**
 * Creates the schema, or replaces an older layout (all tables are a disposable copy rebuilt from WorkspaceStore).
 * Returns `"reset"` when an older layout was dropped so the caller knows the cursor was cleared and a resync follows.
 */
export function ensureSearchSchema(sql) {
  const rows = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
  sql.exec("CREATE TABLE IF NOT EXISTS ss_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const held = rows(sql.exec("SELECT value FROM ss_meta WHERE name = 'layout'"))[0]?.value ?? null;
  if (held !== SCHEMA_LAYOUT) {
    for (const table of ["ss_word", "ss_word_team", "ss_word_private", "ss_word_chunks", "ss_grep", "ss_grep_chunks", "ss_meaning_passages", "ss_note_chunks", "ss_notes", "ss_resync", "ss_parity", "ss_meta"]) {
      sql.exec(`DROP TABLE IF EXISTS ${table}`);
    }
    for (const statement of SCHEMA) sql.exec(statement);
    stampLayout(sql);
    return "reset";
  }
  for (const statement of SCHEMA) sql.exec(statement);
  return "kept";
}

export const trigramsOf = (query) => {
  // The whole literal may span two chunks. Require only grams within one overlap,
  // then verify the full pattern against the note in both shadow and routed grep.
  const chars = [...query].slice(0, Math.floor(GREP_CHUNK_OVERLAP / 2));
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
/** Names a row grant is reached by (`workspaceStore/rowNames.js` `ROW_NAME`). */
const ROW_TOKEN = /^@#[a-z0-9_-]{8,64}(!edit)?$/;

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
      // Row-token names are narrowed to the rows that apply to this member, as `judgedReader` does (`members.rowGrants.names`).
      if (Array.isArray(member.rowNames)) {
        const allowed = new Set(member.rowNames);
        effTokens = new Set([...effTokens].filter((token) => !ROW_TOKEN.test(token) || allowed.has(token)));
      }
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
