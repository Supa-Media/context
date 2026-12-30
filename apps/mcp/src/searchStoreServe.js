/**
 * Serving searches from `SearchStore` (SUPA-461 PR 3, design.md sections 2.3-2.5).
 *
 * Every served search follows the same safety contract as shadow:
 * 1. take the outbox head when the request starts, catch up to it, refresh copied rules;
 * 2. pre-filter candidates with copied rules BEFORE any cap (never a safety boundary);
 * 3. authorize bounded rounds through `WorkspaceStore`'s `ws.search.authorize` BEFORE a page, cursor or count is cut;
 * 4. build the answer only from authorized rows; fail closed as busy when the store is behind or authorize fails.
 *
 * A busy answer is never an empty result and never "no matches" (design.md 2.5).
 */

import { isNotePath } from "../../../packages/shared/src/fileKinds.cjs";
import { isCodeResult } from "./privacy/strangerNotes.js";
import { compareKeys } from "./tree/served.js";
import { compileGlob, compileGrep, matchingLines, PATTERN_CAP } from "./search/grep.js";
import { isArchived, searchesArchive } from "./search/priors.js";
import { CHUNK_FETCH_CAP, SKIPPED, pageDepth, searchProjectionEach } from "./search/d1/serve.js";
import {
  mergeHits,
  searchParams,
  searchSql,
  toContentMatchExpression,
  toRelaxedMatchExpression,
  toTypingMatchExpression,
} from "./search/d1/query.js";
import { liftNamed, nameMatchExpression } from "./search/named.js";
import { MAX_RESULTS } from "./search/query.js";
import { snippetFromText } from "./search/meaning/snippet.js";
import { fieldWordCounts } from "./search/sharedWords.js";
import { GREP_BYTES_PER_CALL, GREP_OBJECT_LINES_MAX } from "./workspaceStore/grepHere.js";
import { folderPathOf } from "./workspaceStore/listing.js";
import { MAX_AUTHORIZE_CANDIDATES } from "./workspaceStore/searchAuthorize.js";
import { EMBED_GROUP, retierWordPassages, scanMeaningPassages } from "./searchStoreOps.js";
import {
  AUTHORIZE_ROUNDS,
  AUTHORIZE_ROUND_SIZE,
  DEFAULT_PAGE,
  WORD_TABLE,
  WORD_TABLES_FOR_TIER,
  busyAnswer,
  ftsPhrase,
  prefilterForReader,
  trigramsOf,
  wordTierForReader,
} from "./searchStoreParts.js";

export { DEFAULT_PAGE };
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
/** Most notes meaning returns, matching `meaningIndex.js` `QUERY_TOP_K`. */
export const QUERY_TOP_K = 50;
/** Most candidates `ss.grep` scans from its copy in one call (matches the old object's note bound). */
export const GREP_SCAN_LIMIT = 10_000;
/** Most ranked FTS pages one word query reads per table before it stops and marks the answer truncated (bounded CPU). */
export const WORD_SCAN_PAGES = 4;

/** Take the outbox head at request start, catch up, and refresh copied rules (design.md R2). */
export async function prepareSearch(store, workspaceId, fields) {
  const head = await store.workspace(workspaceId, "ws.search.outbox.head", {});
  if (head?.served !== true) return { busy: "outbox_not_served" };
  const synced = await store.sync(workspaceId, { target: Number(head.head), embed: false });
  const now = store.cursor();
  if (synced.served !== true || now.generation !== head.generation || now.seq < Number(head.head)) {
    store.armBackground?.();
    return { busy: synced.reason ?? "behind" };
  }
  if (synced.rulesSynced !== true) return { busy: "rules_unavailable" };
  const rulesSnapshot = store.copiedRules();
  if (rulesSnapshot === null) return { busy: "rules_unavailable" };
  const reader = fields?.reader && typeof fields.reader === "object" ? fields.reader : {};
  const prefilter = prefilterForReader(rulesSnapshot, reader);
  if (!prefilter.ok) return { busy: prefilter.reason };
  return { head: Number(head.head), reader, prefilter, sees: prefilter.sees };
}

/**
 * Authorize `candidates` through `WorkspaceStore` in bounded rounds, mapping authorized indices back to the
 * candidate objects. `until: "checked"` walks every candidate (used to count visible encrypted notes);
 * the default stops once `target` rows are authorized. Fails closed on any authorize failure or mark.
 */
export async function authorizeFound(store, workspaceId, reader, candidates, { target = candidates.length, until = "authorized" } = {}) {
  const authorized = [];
  let encryptedCount = 0;
  let at = 0;
  let rounds = 0;
  let exhausted = false;
  while (at < candidates.length) {
    if (until === "authorized" && authorized.length >= target) break;
    if (rounds >= AUTHORIZE_ROUNDS) {
      exhausted = true;
      break;
    }
    const slice = candidates.slice(at, at + Math.min(AUTHORIZE_ROUND_SIZE, MAX_AUTHORIZE_CANDIDATES));
    rounds += 1;
    let answer;
    try {
      answer = await store.workspace(workspaceId, "ws.search.authorize", {
        ...reader,
        candidates: slice.map(({ rowId, path, etag }) => ({ rowId, path, etag })),
      });
    } catch {
      answer = null;
    }
    if (!answer || answer.served !== true || !Array.isArray(answer.authorized)) {
      return { busy: answer?.behind === true ? "behind" : "authorize_failed" };
    }
    const ok = new Set(answer.authorized.map((entry) => Number(entry.index)));
    slice.forEach((candidate, index) => {
      if (ok.has(index)) authorized.push(candidate);
    });
    encryptedCount += Array.isArray(answer.encrypted) ? answer.encrypted.length : 0;
    at += slice.length;
  }
  return { authorized, encryptedCount, rounds, more: at < candidates.length, exhausted };
}

/** Reads a note's text from the SearchStore copy. */
function textOf(store, row) {
  return store.noteText(String(row.row_id), row.text, row.chunked);
}

/** Rows of `ss_notes` in path order (metadata only; text is read one note at a time while scanning). */
function grepRows(store, fields) {
  const sql = store.sql;
  if (typeof fields?.pattern === "string" && fields.regex !== true && fields.caseSensitive === true && [...fields.pattern].length >= 3) {
    const grams = trigramsOf(fields.pattern);
    if (grams.length > 0) {
      return all(
        sql.exec(
          "SELECT n.row_id, n.path, n.etag, n.encrypted FROM ss_grep g JOIN ss_grep_chunks gc ON gc.doc = g.rowid JOIN ss_notes n ON n.row_id = gc.row_id WHERE ss_grep MATCH ? GROUP BY n.row_id ORDER BY n.path",
          grams.map(ftsPhrase).join(" AND "),
        ),
      );
    }
  }
  return all(sql.exec("SELECT row_id, path, etag, encrypted FROM ss_notes ORDER BY path")); // full-scan-ok: grep walks every copied note in path order; pre-filtered and bounded in loop
}

/** `ss.grep`: grep served from the SearchStore copy, authorized before any note, cursor or count leaves. */
export async function serveGrep(store, workspaceId, fields) {
  store.ensure();
  const mode = "grep";
  const prepared = await prepareSearch(store, workspaceId, fields);
  if (prepared.busy) return busyAnswer(mode, prepared.busy);
  const folder = folderPathOf(typeof fields?.folder === "string" ? fields.folder : "");
  if (folder === null) return { served: true, error: "invalid folder" };
  if (typeof fields?.pattern !== "string" || fields.pattern === "" || fields.pattern.length > PATTERN_CAP) return { served: true, error: "invalid pattern" };
  const cursor = typeof fields?.cursor === "string" && fields.cursor !== "" && fields.cursor.length <= 1024 ? fields.cursor : null;
  const limit = Math.max(1, Math.min(GREP_OBJECT_LINES_MAX, Number.isInteger(fields?.limit) ? fields.limit : 100));
  let glob = null;
  let base = "";
  if (typeof fields?.files === "string" && fields.files !== "") {
    const compiled = compileGlob(fields.files);
    if (compiled.error) return { served: true, error: compiled.error };
    glob = compiled.test;
    base = compiled.base;
  }
  const matcher = compileGrep(fields.pattern, { regex: fields.regex === true, caseSensitive: fields.caseSensitive === true });
  if (matcher.error) return { served: true, error: matcher.error };
  try {
    const within = base !== "" && (folder === "" || `${base}/`.startsWith(`${folder}/`)) ? base : folder;
    const prefix = within === "" ? "" : `${within}/`;
    const askedArchive = isArchived(`${folder}/x`);
    const sees = prepared.sees;
    const inScope = (path) => {
      if (!isNotePath(path)) return false;
      if (!path.startsWith(prefix)) return false;
      if (glob !== null && !glob(path)) return false;
      if (!askedArchive && isArchived(path)) return false;
      if (cursor !== null && compareKeys(path, cursor) <= 0) return false;
      if (sees && !sees(path)) return false;
      return true;
    };

    const rows = grepRows(store, fields);
    const candidates = [];
    const encryptedCandidates = [];
    for (const row of rows) {
      const path = String(row.path);
      if (!inScope(path)) continue;
      if (Number(row.encrypted) === 1) {
        encryptedCandidates.push({ rowId: String(row.row_id), path, etag: String(row.etag) });
      } else {
        candidates.push(row);
      }
    }
    const matches = [];
    let lines = 0;
    let bytes = 0;
    let more = false;
    let scanned = 0;
    let lastScanned = null;
    for (let index = 0; index < candidates.length; index += 1) {
      if (lines >= limit || bytes >= GREP_BYTES_PER_CALL || scanned >= GREP_SCAN_LIMIT) {
        more = true;
        break;
      }
      const row = candidates[index];
      scanned += 1;
      lastScanned = row;
      const text = store.noteText(String(row.row_id));
      if (text === null) continue;
      bytes += text.length;
      const found = matchingLines(text, matcher, GREP_OBJECT_LINES_MAX);
      if (found.length === 0) continue;
      matches.push({ rowId: String(row.row_id), path: String(row.path), etag: String(row.etag), lines: found, ...(isCodeResult(String(row.path), text) ? { untrusted: true } : {}) });
      lines += found.length;
    }

    // A truncated scan needs a cursor at the last scanned path (not the last match): authorize that path too so a
    // cursor is always an authorized row. If it is already one of this page's matches, it is authorized with them.
    const boundaryRow = more && lastScanned !== null ? lastScanned : null;
    const boundaryInMatches = boundaryRow !== null && matches.some((entry) => entry.rowId === String(boundaryRow.row_id) && entry.path === String(boundaryRow.path));
    const boundaryCandidate = boundaryRow !== null && !boundaryInMatches
      ? { rowId: String(boundaryRow.row_id), path: String(boundaryRow.path), etag: String(boundaryRow.etag), boundary: true }
      : null;
    const authCandidates = boundaryCandidate === null ? matches : [...matches, boundaryCandidate];
    const auth = authCandidates.length === 0
      ? { authorized: [], encryptedCount: 0, more: false, exhausted: false }
      : await authorizeFound(store, workspaceId, prepared.reader, authCandidates, { target: authCandidates.length });
    if (auth.busy) return busyAnswer(mode, auth.busy);

    const authorizedMatches = auth.authorized.filter((entry) => entry.boundary !== true);
    const boundaryAuthorized = boundaryRow !== null && auth.authorized.some(
      (entry) => String(entry.rowId) === String(boundaryRow.row_id) && String(entry.path) === String(boundaryRow.path),
    );
    const stillMatching = auth.more || auth.exhausted;

    // Encrypted notes the reader may see are counted, never quoted; authorize decides which of them are visible.
    let encrypted = auth.encryptedCount ?? 0;
    if (encryptedCandidates.length > 0) {
      const counted = await authorizeFound(store, workspaceId, prepared.reader, encryptedCandidates, { until: "checked" });
      if (counted.busy) return busyAnswer(mode, counted.busy);
      if (counted.more || counted.exhausted) return busyAnswer(mode, "authorize_budget");
      encrypted += counted.encryptedCount;
    }

    const notes = authorizedMatches.map((match) => ({ path: match.path, found: match.lines, ...(match.untrusted === true ? { untrusted: true } : {}) }));
    if (notes.length === 0) {
      if (stillMatching) return busyAnswer(mode, "authorize_budget");
      if (more) {
        if (boundaryAuthorized) return { served: true, busy: false, mode, indexed: true, notes: [], encrypted, cursor: String(boundaryRow.path) };
        return busyAnswer(mode, "authorize_budget");
      }
      return { served: true, busy: false, mode, indexed: true, notes: [], encrypted, cursor: null };
    }
    let cursorOut = null;
    if (stillMatching) cursorOut = notes.at(-1).path;
    else if (more) cursorOut = boundaryAuthorized ? String(boundaryRow.path) : notes.at(-1).path;
    return { served: true, busy: false, mode, indexed: true, notes, encrypted, cursor: cursorOut };
  } finally {
    matcher.release();
  }
}

/** Word-search client over the reader's tier table that pre-filters matched chunks before the row cap (design.md R1). */
function wordClient(store, sees) {
  const sql = store.sql;
  const tableFor = (name) => (name === WORD_TABLE.team ? WORD_TABLE.team : name === WORD_TABLE.private ? WORD_TABLE.private : name === "notes_team_fts" ? WORD_TABLE.team : name === "notes_private_fts" ? WORD_TABLE.private : null);
  const rowsFor = (ask) => {
    const table = tableFor(ask.table);
    if (table === null) return [];
    const options = {
      limit: ask.limit,
      prefix: ask.prefix && ask.prefix.length > 0 ? ask.prefix : null,
      firstChunk: ask.firstChunk === true,
      skipArchive: !searchesArchive(ask.prefix ?? ""),
    };
    const kept = [];
    let offset = 0;
    for (let page = 0; page < WORD_SCAN_PAGES; page += 1) {
      const sqlText = `${searchSql(table, options)} OFFSET ?`;
      const rows = all(sql.exec(sqlText, ...searchParams(ask.match, options), offset));
      if (rows.length === 0) return kept;
      for (const row of rows) {
        if (sees && !sees(String(row.path))) continue;
        kept.push(row);
        if (kept.length >= CHUNK_FETCH_CAP) return kept;
      }
      if (rows.length < options.limit) return kept;
      offset += rows.length;
      if (page === WORD_SCAN_PAGES - 1) kept.scanCapped = true;
    }
    return kept;
  };
  return {
    search: async (asks) => {
      const answers = [];
      for (const ask of asks) {
        if (typeof ask.match !== "string" || ask.match === "") {
          answers.push(null);
          continue;
        }
        const skip = Array.isArray(ask.unlessRows) && ask.unlessRows.some((index) => Array.isArray(answers[index]) && answers[index].length > 0);
        answers.push(skip ? null : rowsFor(ask));
      }
      return answers;
    },
  };
}

/** Resolves candidate paths to their `(rowId, text etag)` from `ss_notes`, in bounded batches. */
function refsForPaths(sql, paths) {
  const out = new Map();
  const unique = [...new Set(paths)];
  for (let at = 0; at < unique.length; at += 90) {
    const batch = unique.slice(at, at + 90);
    if (batch.length === 0) continue;
    const rows = all(sql.exec(`SELECT row_id, path, etag FROM ss_notes WHERE encrypted = 0 AND path IN (${batch.map(() => "?").join(", ")})`, ...batch));
    for (const row of rows) {
      const path = String(row.path);
      if (!out.has(path)) out.set(path, { rowId: String(row.row_id), etag: String(row.etag) });
    }
  }
  return out;
}

/** Word stats for a multi-workspace search, counted over the reader's tier tables (the same tables bm25 scores against). */
function wordStatsFor(store, tier, terms) {
  const sql = store.sql;
  const clean = Array.isArray(terms) ? terms.filter((term) => typeof term === "string" && term !== "").slice(0, 24) : [];
  let n = 0;
  const df = {};
  for (const term of clean) df[term] = 0;
  for (const table of WORD_TABLES_FOR_TIER[tier] ?? WORD_TABLES_FOR_TIER.team) {
    try {
      n += Number(all(sql.exec(`SELECT COUNT(*) AS n FROM ${table}_docsize`))[0]?.n ?? 0);
    } catch {
      n += Number(all(sql.exec(`SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0); // full-scan-ok: only a database without docsize rows counts its tier table the slow way, as WorkspaceStore does
    }
    for (const term of clean) {
      df[term] += Number(all(sql.exec(`SELECT COUNT(*) AS n FROM ${table} WHERE ${table} MATCH ?`, ftsPhrase(term)))[0]?.n ?? 0);
    }
  }
  return { n, df };
}

/** `ss.word`: the word index's hits, ranked, pre-filtered, authorized before the page and counts are cut. */
export async function serveWord(store, workspaceId, fields) {
  store.ensure();
  const mode = "word";
  const query = typeof fields?.query === "string" ? fields.query : "";
  if (query.trim() === "") return { served: true, busy: false, mode, hits: [], matchCount: 0, matchCountIsFloor: false };
  const prepared = await prepareSearch(store, workspaceId, fields);
  if (prepared.busy) return busyAnswer(mode, prepared.busy);
  const sees = prepared.sees;
  const tier = wordTierForReader(prepared.reader);
  if (store.meta("word_retier") === "1") {
    const step = retierWordPassages(store);
    if (step.pending) {
      store.armBackground?.();
      return busyAnswer(mode, "index_rebuilding");
    }
  }
  const prefix = typeof fields?.prefix === "string" ? fields.prefix : "";
  const client = wordClient(store, sees);
  const strict = toTypingMatchExpression(query);
  const relaxedExpression = toRelaxedMatchExpression(query);
  const relaxed = relaxedExpression === strict ? null : relaxedExpression;
  const nameMatch = nameMatchExpression(query);
  const contentMatch = fields?.contentWords === false ? null : toContentMatchExpression(query);
  const lazyRetry = prepared.reader.scope === "private";
  let [result, second, byName, byContent] = await searchProjectionEach(client, {
    matches: [strict, lazyRetry ? { match: relaxed, unless: [0] } : relaxed, { match: nameMatch, firstChunk: true }, contentMatch],
    prefix,
    tier,
  });
  if (!result) return { served: true, busy: false, mode, hits: [], matchCount: 0, matchCountIsFloor: false };
  const allow = (note) => (!sees || sees(note.path)) && note.path !== fields?.apart;
  let chosen = result;
  let candidates = result.notes.filter(allow);
  if (candidates.length > 0 && byContent && byContent !== SKIPPED) {
    chosen = byContent;
    candidates = byContent.notes.filter(allow);
  }
  if (candidates.length === 0 && second === SKIPPED) [second] = await searchProjectionEach(client, { matches: [relaxed], prefix, tier });
  let loose = false;
  if (candidates.length === 0 && second) {
    chosen = second;
    loose = true;
    candidates = second.notes.filter(allow);
  }
  const named = byName && byName !== SKIPPED && !loose ? byName.notes.filter(allow) : [];
  candidates = loose ? candidates : liftNamed(query, candidates, named).hits;
  const truncated = chosen.truncated === true;
  if (candidates.length === 0) {
    if (truncated) return busyAnswer(mode, "candidate_cap");
    return { served: true, busy: false, mode, hits: [], matchCount: 0, matchCountIsFloor: false };
  }

  const refs = refsForPaths(store.sql, candidates.map((note) => note.path));
  const authorizable = [];
  for (const hit of candidates) {
    const ref = refs.get(hit.path);
    if (ref) authorizable.push({ ...ref, path: hit.path, hit });
  }
  if (authorizable.length === 0) return busyAnswer(mode, "stale_copy");
  const depth = pageDepth(Number.isFinite(fields?.limit) ? fields.limit : undefined);
  const target = Math.min(MAX_RESULTS, authorizable.length);
  const auth = await authorizeFound(store, workspaceId, prepared.reader, authorizable, { target });
  if (auth.busy) return busyAnswer(mode, auth.busy);
  if ((auth.exhausted || auth.more || truncated) && auth.authorized.length < depth) return busyAnswer(mode, "authorize_budget");
  const statsTerms = Array.isArray(fields?.stats) ? fields.stats.filter((term) => typeof term === "string" && term !== "").slice(0, 24) : [];
  const hits = auth.authorized.slice(0, depth).map(({ hit, rowId }) => ({
    key: hit.path,
    title: hit.title ?? "",
    snippets: hit.snippet ? [hit.snippet] : [],
    ...(statsTerms.length > 0 ? { words: fieldWordCounts({ title: hit.title ?? "", path: hit.path, body: store.noteText(String(rowId)) ?? "" }, statsTerms) } : {}),
    ...(hit.untrusted === true ? { untrusted: true } : {}),
    ...(loose ? { loose: true } : {}),
  }));
  const matchCount = Math.min(auth.authorized.length, MAX_RESULTS);
  const matchCountIsFloor = truncated || auth.more || auth.exhausted || auth.authorized.length >= MAX_RESULTS || authorizable.length > auth.authorized.length;
  const countKeys = auth.authorized.slice(0, MAX_RESULTS).map((entry) => String(entry.path));
  const answer = { served: true, busy: false, mode, hits, matchCount, matchCountIsFloor, countKeys };
  if (statsTerms.length > 0 && sees !== null) answer.wordStats = wordStatsFor(store, tier, statsTerms);
  return answer;
}

/** `ss.meaning`: meaning matches from the stored passages, authorized before any match or snippet is released. */
export async function serveMeaning(store, workspaceId, fields) {
  store.ensure();
  const mode = "meaning";
  const prepared = await prepareSearch(store, workspaceId, fields);
  if (prepared.busy) return busyAnswer(mode, prepared.busy);
  const vector = Array.isArray(fields?.vector) ? fields.vector : null;
  if (!vector || vector.length !== 1024 || !vector.every((value) => typeof value === "number" && Number.isFinite(value))) return busyAnswer(mode, "bad_vector");
  const pending = store.pendingEmbeddings();
  if (pending > 0) {
    // Fresh short changes may embed inline (one model call); a backfill runs in the alarm, never inside the request.
    if (pending <= EMBED_GROUP) await store.embedPending(EMBED_GROUP);
    if (store.pendingEmbeddings() > 0) {
      store.armBackground?.();
      return busyAnswer(mode, "meaning_unavailable");
    }
  }
  const sees = prepared.sees;
  const prefix = typeof fields?.prefix === "string" ? fields.prefix : "";
  const scan = scanMeaningPassages(store, vector, { prefix, sees });
  const top = scan.scored.slice(0, QUERY_TOP_K);
  const capped = scan.capped || scan.scored.length > top.length;
  const candidates = [];
  const seen = new Set();
  for (const entry of top) {
    if (seen.has(entry.rowId)) continue;
    seen.add(entry.rowId);
    candidates.push(entry);
  }
  if (candidates.length === 0) return { served: true, busy: false, mode, matches: [] };
  const auth = await authorizeFound(store, workspaceId, prepared.reader, candidates, { target: candidates.length });
  if (auth.busy) return busyAnswer(mode, auth.busy);
  // A capped list where a hidden candidate took one of the top places is incomplete: fail closed busy, never a
  // shortened list presented as complete.
  if (capped && auth.authorized.length < candidates.length) return busyAnswer(mode, "candidate_cap");
  const width = Number.isInteger(fields?.chars) && fields.chars > 0 && fields.chars <= 2000 ? fields.chars : 200;
  const matches = [];
  for (const match of auth.authorized) {
    const text = store.noteText(match.rowId);
    if (typeof text !== "string") continue;
    const snippet = snippetFromText(match.path, text, match.chunk, width);
    matches.push({ path: match.path, score: match.score, chunk: match.chunk, snippet });
  }
  return { served: true, busy: false, mode, matches };
}
