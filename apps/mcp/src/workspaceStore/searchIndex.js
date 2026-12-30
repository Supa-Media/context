/**
 * A workspace object's own word index over the notes it holds: the same tables, rows and queries as the per-context
 * search database (`search/d1/project.js`, `search/d1/query.js`), kept in the object beside the text they are read from,
 * so a search is one call to the object instead of a round trip to D1 over Cloudflare's HTTP API (decided 2026-11-03,
 * Dev's "every read and write under 0.1 s"; `docs/decisions/search/object-word-index.md`).
 *
 * A cache of the text, like the facts beside it (`facts.js`): SQLite triggers on the rows and on the notes' text note
 * every change, whoever wrote it, and before a search answers each changed row is looked at again, so an answer is
 * never older than the notes. A workspace with more to catch up than one search may spend (`QUERY_ROWS`,
 * `QUERY_BYTES`) answers `served: false`, the gateway asks the search database as before, and `ws.search.build` catches
 * up behind the response, a bounded slice a call. Nothing here is the only copy of anything; dropping these tables
 * loses nothing.
 *
 * **The two tables are for corpus statistics, not access** (`docs/decisions/search/backfill-and-switch.md`): a note is
 * indexed in the team table only where the member rules make it `team`, so a team reader's ranking is computed over
 * team notes alone. Which results a reader may keep is the gateway's live `canSee`, after this answers, exactly as for
 * the search database.
 */

import { effectiveVisibility } from "../privacy/engine.js";
import { indexableText } from "../encryption/format.js";
import { isIndexableNote } from "../search/indexable.js";
import { FTS_TABLE, ftsTableFor, projectNote } from "../search/d1/project.js";
import { rankedRows, rankedSearchParams, rankedSearchSql, searchParams, searchSql, withWholeLines } from "../search/d1/query.js";
import { fieldWordCounts } from "../search/sharedWords.js";
import { fileNameOf, indexName, noteName } from "../search/noteName.js";
import { isLog } from "../search/priors.js";
import { searchesArchive } from "../search/priors.js";
import { parsedRules } from "./parsedRules.js";
import { TEX_TABLES, texObjects } from "../texStore/objects.js";
import { changeLog, PERSON_TEX_KEY } from "./changeLog.js";

/** A person's own Tex note key (`store/texRouting.js`): its text is in this object's Tex tables, at the key's rest. */
/**
 * Where a live row's text is in this object: its own notes (`notes/<id>.md`), or the person's Tex tables for a Tex note
 * of theirs; `null` for anything else (a group chat's home note, kept in that chat's own object, is not indexed here).
 */
function textAt(row) {
  const key = row.storage_key ?? (typeof row.note_id === "string" ? `notes/${row.note_id}.md` : null);
  if (typeof key !== "string") return null;
  if (key.startsWith("notes/")) return { key, tex: false };
  const tex = PERSON_TEX_KEY.exec(key);
  return tex ? { key: tex[1], tex: true } : null;
}

/**
 * What one search may spend catching up before it answers: at most this many changed rows, and this much note text
 * read and indexed (about 1.5 ms per 2.4 KB on node:sqlite, several times that in production). With more waiting, the
 * search is not served here. Text, not time, bounds it: a Durable Object's clock does not move while it computes.
 */
export const QUERY_ROWS = 32;
export const QUERY_BYTES = 32 * 1024;
/**
 * What one `ws.search.build` call spends behind a response. Kept short, because the object answers nothing else while
 * it runs; the gateway sends the calls one after another (`search/objectSearch.js`), and other calls are answered
 * between them. A note longer than this is still indexed whole, alone in its call.
 */
export const BUILD_ROWS = 400;
export const BUILD_BYTES = 64 * 1024;
/** The index's own layout; an index from an earlier one is emptied and built again. */
// 4: file names in the headings column and word forms asked at query time (2026-11-04).
const LAYOUT = "4";
/** Queries one search sends (a strict, a relaxed and a name expression, over at most both tables). */
const MAX_ASKS = 8;
/** Most words one stats ask counts (`search/sharedWords.js` `MAX_TERMS`). */
const MAX_STAT_TERMS = 24;
/** Rows one query may ask for (the gateway's `CHUNK_FETCH_CAP` is well under it). */
const MAX_LIMIT = 500;
/** Held paths looked at, and notes renamed, by one call of `nameByFolder`. */
const NAME_LOOKS = 500;
const NAME_WRITES = 8;
/** Longest match expression or prefix taken. */
const MAX_TEXT = 4096;

/** The search database's own schema (`apps/convex/functions/lib/d1.ts` `SCHEMA_STATEMENTS`), less its `index_state`. */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS notes (
    path TEXT PRIMARY KEY,
    version TEXT NOT NULL,
    visibility TEXT NOT NULL,
    title TEXT,
    uploaded TEXT,
    chunks INTEGER NOT NULL,
    indexed_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS notes_by_visibility ON notes(visibility)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS ${FTS_TABLE.private} USING fts5(path UNINDEXED, ord UNINDEXED, title, headings, tags, body, tokenize='unicode61 remove_diacritics 2')`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS ${FTS_TABLE.team} USING fts5(path UNINDEXED, ord UNINDEXED, title, headings, tags, body, tokenize='unicode61 remove_diacritics 2')`,
  `CREATE TABLE IF NOT EXISTS ws_search_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // Which row each indexed path came from, so a moved or removed row's old path is dropped.
  `CREATE TABLE IF NOT EXISTS ws_search_held (path TEXT PRIMARY KEY, row_id TEXT NOT NULL)`,
  // Each indexed chunk's rowid in its full-text table, so a note's chunks are removed by rowid: the tables' `path` is
  // UNINDEXED, and removing by it reads every chunk of every note.
  `CREATE TABLE IF NOT EXISTS ws_search_chunks (path TEXT NOT NULL, tbl TEXT NOT NULL, id INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ws_search_chunks_path ON ws_search_chunks (path)`,
  `CREATE INDEX IF NOT EXISTS ws_search_held_row ON ws_search_held (row_id)`,
];

const FTS_TABLES = Object.values(FTS_TABLE);
const TABLES = new Set(FTS_TABLES);
/** What a chunk is searched by: a chunk is written again only when one of these changed. */
const CHUNK_FIELDS = ["title", "headings", "tags", "body"];

export class SearchAskRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "SearchAskRefused";
  }
}

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * The word index over `sql`, beside `rows` (`rows.js`) and `objects` (`texStore/objects.js`, the notes' text).
 *
 * @param {{exec: (query: string, ...binds: unknown[]) => {toArray(): object[]}}} sql
 * @param {{rows: ReturnType<typeof import("./rows.js").workspaceRows>, objects: {get(key: string): object|null}, together?: (work: () => unknown) => unknown}} held
 *   `together` runs one note's writes so that all of them land or none does (`texStore/objects.js` `allOrNone`).
 */
export function workspaceSearch(sql, { rows, objects, together = (work) => work() }) {
  const log = changeLog(sql, "ws_search");
  const meta = (name) => all(sql.exec("SELECT value FROM ws_search_meta WHERE name = ?", name))[0]?.value ?? null;
  const setMeta = (name, value) => sql.exec("INSERT INTO ws_search_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, value);
  /** Every note row to look at again: on a new layout, and when the member rules change every note's tier. */
  const allRowsDirty = () => log.markAll("SELECT row_id FROM ws_search_held");

  let ready = false;
  const schema = () => {
    if (!ready) {
      for (const statement of SCHEMA) sql.exec(statement);
      log.ensure();
      if (meta("layout") !== LAYOUT) {
        // An index from an earlier layout has no held paths to drop by: empty it and look at every row again.
        for (const table of ["notes", FTS_TABLE.private, FTS_TABLE.team, "ws_search_held", "ws_search_chunks"]) sql.exec(`DELETE FROM ${table}`);
        log.clearKeys();
        sql.exec("DELETE FROM ws_search_meta");
        allRowsDirty();
        setMeta("layout", LAYOUT);
      }
      ready = true;
    }
    log.ensure();
  };
  let texHeld = null;
  const texNotes = () => (texHeld ??= texObjects(sql, { tables: TEX_TABLES }));
  const etagOf = (where) => {
    const table = where.tex ? TEX_TABLES.objects : "objects";
    if (where.tex && !log.texReady) return undefined;
    const held = all(sql.exec(`SELECT etag, size FROM ${table} WHERE key = ?`, where.key))[0];
    return held === undefined ? undefined : { etag: held.etag, size: Number(held.size ?? 0) };
  };
  /** The chunks held for `path`: `at` is the entry's own rowid in `ws_search_chunks`, `id` the chunk's in `tbl`. */
  const heldChunks = (path) => all(sql.exec("SELECT rowid AS at, tbl, id FROM ws_search_chunks WHERE path = ?", path));
  const dropChunk = ({ at, tbl, id }) => {
    sql.exec(`DELETE FROM ${tbl} WHERE rowid = ?`, id);
    sql.exec("DELETE FROM ws_search_chunks WHERE rowid = ?", at);
  };
  /**
   * Make `path`'s entry what `projected` (`projectNote`) says, writing only what differs: a chunk with the same words
   * is left alone, a changed one is updated where it is, and one the note no longer has is removed. A chunk in the other
   * tier's table is always removed. A visibility with no table (`ftsTableFor`) keeps no chunk at all.
   */
  const keep = (path, { note, chunks }) => {
    const table = ftsTableFor(note.visibility);
    const held = new Map();
    for (const entry of heldChunks(path)) {
      const chunk = entry.tbl === table ? all(sql.exec(`SELECT ord, title, headings, tags, body FROM ${table} WHERE rowid = ?`, entry.id))[0] : undefined;
      if (chunk === undefined || held.has(Number(chunk.ord))) dropChunk(entry);
      else held.set(Number(chunk.ord), { ...entry, chunk });
    }
    for (const chunk of table === undefined ? [] : chunks) {
      const was = held.get(chunk.ord);
      held.delete(chunk.ord);
      if (was === undefined) {
        sql.exec(`INSERT INTO ${table} (path, ord, title, headings, tags, body) VALUES (?, ?, ?, ?, ?, ?)`, path, chunk.ord, chunk.title, chunk.headings, chunk.tags, chunk.body);
        sql.exec("INSERT INTO ws_search_chunks (path, tbl, id) VALUES (?, ?, last_insert_rowid())", path, table);
      } else if (CHUNK_FIELDS.some((field) => was.chunk[field] !== chunk[field])) {
        sql.exec(`UPDATE ${table} SET title = ?, headings = ?, tags = ?, body = ? WHERE rowid = ?`, chunk.title, chunk.headings, chunk.tags, chunk.body, was.id);
      }
    }
    for (const entry of held.values()) dropChunk(entry);
    sql.exec(
      `INSERT INTO notes (path, version, visibility, title, uploaded, chunks, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET version = excluded.version, visibility = excluded.visibility, title = excluded.title,
         uploaded = excluded.uploaded, chunks = excluded.chunks, indexed_at = excluded.indexed_at`,
      path, note.version, note.visibility, note.title, note.uploaded, note.chunks, note.indexed_at,
    );
  };
  const drop = (path) => {
    for (const entry of heldChunks(path)) dropChunk(entry);
    sql.exec("DELETE FROM notes WHERE path = ?", path);
    sql.exec("DELETE FROM ws_search_held WHERE path = ?", path);
  };

  /**
   * Bring one row's entry up to it: the note text read, in bytes, or `null` where its text is longer than `room` and
   * it was left waiting.
   */
  const refresh = (id, rules, overrides, room) => {
    const live = all(sql.exec("SELECT path, storage_key, note_id, kind, gone FROM ws_rows WHERE id = ?", id))[0] ?? null;
    let want = null;
    if (live && Number(live.gone) === 0 && live.kind === "file" && isIndexableNote(live.path)) {
      const where = textAt(live);
      const text = where === null ? undefined : etagOf(where);
      if (text !== undefined) want = { path: live.path, ...where, etag: text.etag, size: text.size, visibility: effectiveVisibility(live.path, rules, overrides) };
    }
    for (const held of all(sql.exec("SELECT path FROM ws_search_held WHERE row_id = ?", id))) if (want === null || held.path !== want.path) drop(held.path);
    if (want === null) return 0;
    const was = all(sql.exec("SELECT version, visibility FROM notes WHERE path = ?", want.path))[0] ?? null;
    let read = 0;
    if (!was || was.version !== want.etag || was.visibility !== want.visibility) {
      if (want.size > room) return null;
      const found = (want.tex ? texNotes() : objects).get(want.key);
      if (found === null || found.body === undefined) {
        drop(want.path);
        return 0;
      }
      read = found.body.byteLength ?? 0;
      const content = indexableText(new TextDecoder().decode(found.body));
      keep(want.path, projectNote(want.path, { version: want.etag, uploaded: null, visibility: want.visibility, content }, { folderNames: true }));
    }
    sql.exec("INSERT INTO ws_search_held (path, row_id) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET row_id = excluded.row_id WHERE row_id IS NOT excluded.row_id", want.path, id);
    return read;
  };

  const waiting = () => log.pending();

  /** Log once for each index how many entries no row holds, so nothing would ever drop them: a number, never a path. */
  const logUnheld = () => {
    if (meta("unheld_logged") !== null) return;
    // full-scan-ok: read once in an index's life, behind a build, then never again (`unheld_logged`)
    const [{ n }] = all(sql.exec("SELECT count(*) AS n FROM notes WHERE path NOT IN (SELECT path FROM ws_search_held)"));
    setMeta("unheld_logged", String(n));
    console.log(JSON.stringify({ event: "word_index_unheld", entries: Number(n) }));
  };

  /** The held rows whose tier `rules` would change, back on the log; a row with the tier it had is left alone. */
  const retier = (rules, overrides) => {
    for (const row of all(sql.exec("SELECT h.row_id AS id, h.path AS path, n.visibility AS visibility FROM ws_search_held h JOIN notes n ON n.path = h.path"))) {
      if (effectiveVisibility(row.path, rules, overrides) !== row.visibility) log.again(row.id);
    }
  };

  /**
   * Give the notes indexed before 2026-12-30 the names of their folders (`indexName`, `search/noteName.js`), a few on
   * every call and in place, so no note is read again and no search waits for a rebuild. Only a note's first chunk is written: it is
   * the one the name search reads, and one chunk a note bounds what a search spends here however long the note is. The
   * rest follow when the note is next edited. A log or an archived note is left for its next edit too: they outnumber
   * the rest and rank after it. Its place is kept in `names_by_path`; "done" once every held path has been looked at.
   * Of the notes the pass before it reached (`names_by_folder`, the nearest folder alone), only the deeper ones are
   * written: the others already have the name they get here.
   */
  const nameByFolder = () => {
    const from = meta("names_by_path") ?? "";
    if (from === "done") return;
    const before = meta("names_by_folder") ?? "";
    const had = (path) => (before === "done" || path <= before ? noteName(path) : fileNameOf(path));
    const paths = all(sql.exec("SELECT path FROM ws_search_held WHERE path > ? ORDER BY path LIMIT ?", from, NAME_LOOKS)).map((row) => row.path);
    const unnamed = paths.filter((path) => indexName(path) !== had(path) && !isLog(path));
    for (const path of unnamed.slice(0, NAME_WRITES)) nameFirstChunk(path);
    if (unnamed.length > NAME_WRITES) setMeta("names_by_path", unnamed[NAME_WRITES - 1]);
    else setMeta("names_by_path", paths.length < NAME_LOOKS ? "done" : paths.at(-1));
  };
  const nameFirstChunk = (path) => {
    for (const { tbl, id } of heldChunks(path)) {
      const chunk = all(sql.exec(`SELECT ord, headings FROM ${tbl} WHERE rowid = ?`, id))[0];
      if (chunk === undefined || Number(chunk.ord) !== 0) continue;
      const lines = (chunk.headings ?? "").split("\n");
      if (lines[0] === indexName(path)) return;
      const rest = [fileNameOf(path), noteName(path)].includes(lines[0]) ? lines.slice(1) : lines;
      sql.exec(`UPDATE ${tbl} SET headings = ? WHERE rowid = ?`, [indexName(path), ...rest].filter(Boolean).join("\n"), id);
      return;
    }
  };

  /**
   * Bring the index up to the notes, spending at most `rows` changed rows and `bytes` of note text, and say how many
   * changes are still waiting (`null`: no member rules held, so no note's tier can be told).
   */
  const catchUp = ({ rows: maxRows, bytes, whole = false }) => {
    schema();
    nameByFolder();
    const held = rows.rules("member");
    if (held === null) return null;
    const stamp = JSON.stringify([held.accessVersion ?? null, held.etag ?? null]);
    const { rules, overrides } = parsedRules(held);
    if (meta("rules") !== stamp) {
      // First rules: every row. A change of rules: only the rows whose tier it moved, so sharing one folder does not
      // send every note of a large workspace back through the index (and its searches to the search database while
      // that runs: Cloudflare logs, 2026-11-21, 10,146 rows waiting after one change).
      if (meta("rules") === null) allRowsDirty();
      else retier(rules, overrides);
      setMeta("rules", stamp);
    }
    log.keysToRows();
    let spent = 0;
    let done = 0;
    while (done < maxRows && spent < bytes) {
      const ids = log.take(Math.min(50, maxRows - done));
      if (ids.length === 0) break;
      let full = false;
      for (const id of ids) {
        // A note longer than a build's whole budget is indexed alone in its call; a search never takes one inline.
        const room = whole && spent === 0 ? Infinity : bytes - spent;
        // A note's rows and its place on the log change together, so a build that stops leaves each note as it was,
        // still on the log, or whole.
        const read = together(() => {
          const took = refresh(id, rules, overrides, room);
          if (took !== null) log.done(id);
          return took;
        });
        if (read === null) {
          full = true;
          break;
        }
        spent += read;
        done += 1;
        if (spent >= bytes) break;
      }
      if (full) break;
    }
    return waiting();
  };

  /**
   * One query's rows, as `searchSql` gives them. With no folder prefix they are asked in FTS5's own rank order
   * (`rankedSearchSql`), which cuts a snippet for the rows kept and not for every row that matched; `searchSql` itself
   * answers a prefixed query (most of its matches are outside the folder, so reading them in rank order costs more),
   * and any query whose cut falls between rows of one score.
   */
  const rowsFor = (table, match, options) => {
    if (options.prefix === "") {
      let ranked = null;
      try {
        ranked = rankedRows(all(sql.exec(rankedSearchSql(table, options), ...rankedSearchParams(match, options))), options.limit);
      } catch {
        // A database that will not rank this way still answers the way it always has.
        ranked = null;
      }
      if (ranked !== null) return ranked;
    }
    return all(sql.exec(searchSql(table, options), ...searchParams(match, options)));
  };

  /**
   * How many chunks a full-text table holds, from its docsize rows: FTS5 keeps one per chunk, so the number is the
   * table's own count. A count with no MATCH on the table itself walks every chunk's text, and a search across
   * workspaces asks for this in every object it searches (2026-11-28: a Claude search's `ws.search` p95 13.3 s).
   * A database that keeps no docsize rows is counted the slow way, never guessed.
   */
  const chunkCount = (table) => {
    try {
      return Number(all(sql.exec(`SELECT count(*) AS n FROM ${table}_docsize`))[0]?.n ?? 0);
    } catch {
      return Number(all(sql.exec(`SELECT count(*) AS n FROM ${table}`))[0]?.n ?? 0);
    }
  };

  /** A table's chunk count and, per word, the chunks holding it: `{ n, df: { word: count } }`. */
  const statsOf = (table, terms) => {
    const n = chunkCount(table);
    const df = {};
    for (const term of terms) df[term] = Number(all(sql.exec(`SELECT count(*) AS n FROM ${table} WHERE ${table} MATCH ?`, `"${term.replaceAll('"', '""')}"`))[0]?.n ?? 0);
    return { n, df };
  };

  return {
    /** Catch up behind a response: `BUILD_ROWS` rows and `BUILD_BYTES` of text at most. */
    catchUp(budget = { rows: BUILD_ROWS, bytes: BUILD_BYTES, whole: true }) {
      const left = catchUp(budget);
      if (left === 0) logUnheld();
      return left;
    },

    /**
     * Run a search's queries, once the index is current: `{served: true, answers}`, one array of rows per ask, in
     * order, as the search database answers them; or `{served: false, waiting}` with more to catch up than one search
     * may spend. Each ask names one of the two tables, its match expression, a folder prefix and a row cap; the SQL is
     * built here (`searchSql`), never taken from the caller.
     */
    search(asks) {
      if (!Array.isArray(asks) || asks.length === 0 || asks.length > MAX_ASKS) throw new SearchAskRefused(`a search sends 1 to ${MAX_ASKS} queries`);
      const checked = asks.map((ask, at) => {
        if (!ask || typeof ask !== "object" || !TABLES.has(ask.table)) throw new SearchAskRefused("a query names one of the search tables");
        // A stats ask (`search/sharedWords.js`): how many chunks the table has, and how many hold each word. Words are
        // asked as quoted FTS5 strings, never as expressions, so a word cannot be an operator.
        if (Array.isArray(ask.stats)) {
          if (ask.stats.length === 0 || ask.stats.length > MAX_STAT_TERMS || ask.stats.some((term) => typeof term !== "string" || term === "" || term.length > 64)) throw new SearchAskRefused(`a stats ask counts 1 to ${MAX_STAT_TERMS} words`);
          return { table: ask.table, stats: ask.stats, unless: [] };
        }
        if (typeof ask.match !== "string" || ask.match === "" || ask.match.length > MAX_TEXT) throw new SearchAskRefused("a query needs its match expression");
        const prefix = ask.prefix ?? "";
        if (typeof prefix !== "string" || prefix.length > MAX_TEXT) throw new SearchAskRefused("not a prefix");
        const limit = Number(ask.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new SearchAskRefused(`a query asks for 1 to ${MAX_LIMIT} rows`);
        // An ask may name asks before it in the same search: it is run only when every one of them found no row.
        const unless = ask.unlessRows ?? [];
        if (!Array.isArray(unless) || unless.some((earlier) => !Number.isInteger(earlier) || earlier < 0 || earlier >= at)) throw new SearchAskRefused("an ask waits only on asks before it");
        return { table: ask.table, match: ask.match, unless, options: { limit, prefix, firstChunk: ask.firstChunk === true, skipArchive: !searchesArchive(prefix) } };
      });
      schema();
      // Far behind (a first build, a change of rules): not served, and nothing spent here; the build catches up.
      const before = waiting();
      if (before > 2 * QUERY_ROWS) return { served: false, waiting: before };
      const left = catchUp({ rows: QUERY_ROWS, bytes: QUERY_BYTES });
      if (left === null || left > 0) return { served: false, waiting: left };
      const answers = [];
      // With a stats ask, every row also carries how often each of its words is in the row's title and chunk, counted
      // here where the chunk is, so the chunk itself never travels (`search/sharedWords.js`).
      const counted = checked.find((ask) => ask.stats)?.stats ?? null;
      const shaped = counted ? (row) => ({ ...withWholeLines(row), words: fieldWordCounts({ title: row.title ?? "", path: row.path ?? "", body: row.chunk ?? "" }, counted) }) : withWholeLines;
      for (const { table, match, unless, options, stats } of checked) {
        if (stats) {
          answers.push(statsOf(table, stats));
          continue;
        }
        // `null`: not run, because an ask it waits on found rows. The gateway asks for it alone if it needs it after all.
        answers.push(unless.some((earlier) => (answers[earlier]?.length ?? 0) > 0) ? null : rowsFor(table, match, options).map(shaped));
      }
      return { served: true, answers };
    },
  };
}
