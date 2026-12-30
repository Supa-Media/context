/**
 * Answering a search out of the projection, instead of walking the R2 index.
 *
 * ## What was missing, and for how long
 *
 * `project.js` and `query.js` were written together and only one of them was
 * ever called. The gateway copied every opted-in context's notes into its own
 * D1 database — provisioning, the switch in settings, the backfill, the
 * progress counters, all of it live — and then answered every search from the
 * R2 shard index anyway, because nothing imported `query.js` outside its own
 * test. Fast search was a write path with no reader. This module is the
 * reader.
 *
 * ## The two rules it inherits, unchanged
 *
 * **Corpus statistics are per tier.** `tablesForTier` decides which FTS tables
 * a caller's query is scored against, so `bm25()`'s `N`, `df` and `avglen` are
 * computed over documents that caller may read. That is the inference channel
 * `search/CONTRACT.md` argues about and no `WHERE` clause closes it.
 *
 * **Access is decided live, above this module.** Every path returned here goes
 * through the caller's own `canSee` before it leaves the gateway, because the
 * visibility stored in the projection is `privacy.md` as it was *at index
 * time*. A note made private a minute ago still has team-tier rows until the
 * next backfill pass moves them, and the filter — not the table split — is
 * what stops it being read. This module deliberately takes no privacy engine:
 * it returns candidates, and the caller owns the boundary.
 *
 * ## Why a miss falls through rather than answering "none"
 *
 * `searchIndexedNotes` already holds the rule this follows — "a miss may pay
 * for a listing, a hit never does". The projection is a derivative and can be
 * stale, incomplete, or newly rebuilt, and an empty answer from it is exactly
 * the case where that matters. So a search that finds nothing here is not an
 * answer, it is a reason to go and ask the R2 index the expensive way; only a
 * *hit* short-circuits. The cost of the fast path is therefore paid on the
 * queries it can actually answer, and its worst case is the search everybody
 * was already getting.
 *
 * That also means this can never *lose* a result the R2 index would have
 * found, which is the property that let it be turned on for every opted-in
 * context at once rather than behind a second switch.
 */

import { MAX_RESULTS } from "../query.js";
import { logsLast, searchesArchive } from "../priors.js";
import { SEARCH_RESULT_LIMIT } from "../visible.js";
import { liftNamed, nameMatchExpression } from "../named.js";
import {
  mergeHits,
  searchParams,
  searchSql,
  tablesForTier,
  toContentMatchExpression,
  toMatchExpression,
  toRelaxedMatchExpression,
  toTypingMatchExpression,
} from "./query.js";

/**
 * Chunk rows one table may return for one query.
 *
 * A note is several chunks and a hit is its best one, so the merge collapses
 * this list hard — 200 rows is on the order of 50 to 200 distinct notes, which
 * comfortably covers the rank cap the answer reports a floor against. The
 * bound exists because the response has a byte cap in `client.js` and a query
 * matching every chunk in a large context would otherwise walk into it, where
 * the failure is a refused search rather than a truncated one.
 */
export const CHUNK_FETCH_CAP = 200;

/**
 * How far down a ranked list one answer may read.
 *
 * Ten is a palette and fifty is the whole list, and the number in between is
 * whichever page a dedicated search page has scrolled to. Both callers share
 * this clamp rather than each writing `Math.min` at its own call site, because
 * the ceiling is not a rendering preference: `MAX_RESULTS` is where the *rank*
 * is cut in `query.js`, so a caller asking for more than that would be handed a
 * shorter list than it asked for and would reasonably read the shortfall as
 * "there were no more matches". Asking for a deeper page than the ranking
 * exists to fill is a bug in the caller, and this is where it stops being one.
 *
 * A page is deliberately a deeper slice of the SAME ranked list rather than a
 * second query with an offset. `searchProjection` already merges every chunk
 * row it fetched into one ordered list of notes, so reading further into it
 * costs nothing — no second round trip, and no chance of the second page being
 * ranked against a different corpus than the first.
 *
 * Anything that is not a positive number is the default rather than an error:
 * every caller of this arrives from a wire, and a page size that failed to
 * parse should draw ten results rather than none.
 */
export function pageDepth(limit) {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return SEARCH_RESULT_LIMIT;
  const asked = Math.floor(limit);
  if (asked < 1) return SEARCH_RESULT_LIMIT;
  return Math.min(asked, MAX_RESULTS);
}

/**
 * An expression's answer when the client left it unrun (`searchProjectionEach`, an entry's `unless`): never an empty
 * answer, and never "not asked". A caller that needs it asks for it alone.
 */
export const SKIPPED = Object.freeze({ skipped: true });

/**
 * Ask one context's projection.
 *
 * Returns `null` — never an empty result — for every case where the projection
 * has not been *asked*: a query with no usable token, a tier this build does
 * not know, or a budget too small to spend. `null` and "no rows" are different
 * facts and the caller does different things with them (fall through either
 * way, but only one of the two is worth a trace line saying the projection was
 * consulted).
 *
 * @param {{query: (sql: string, params: unknown[]) => Promise<object[]>}} client
 * @param {object} options
 * @param {string} options.query the person's words
 * @param {string} [options.prefix] folder narrowing, already normalized
 * @param {"private"|"team"} options.tier the caller's scope
 * @param {object} [options.budget] the search's shared subrequest budget
 * @param {number} [options.reserve] ops the budget must keep back
 * @returns {Promise<{notes: object[], truncated: boolean}|null>}
 */
export async function searchProjection(
  client,
  {
    query,
    prefix = "",
    tier,
    budget = null,
    reserve = 0,
    chunkCap = CHUNK_FETCH_CAP,
    match: given = undefined,
  } = {}
) {
  const match = given === undefined ? toMatchExpression(query) : given;
  const [result] = await searchProjectionEach(client, { matches: [match], prefix, tier, budget, reserve, chunkCap });
  return result;
}

/**
 * Several MATCH expressions over the same tables, asked in ONE request.
 *
 * A search used to ask the strict expression, wait for the answer, and only
 * on a miss ask the relaxed one: two round trips across the internet for
 * every query that held a word nobody wrote, which is most of what a person
 * types before they finish a word (the search review, 2026-10-27: each trip
 * is 0.14 to 1.1 s from our server). Both now travel together and the caller
 * picks; the database does a little more work and nobody waits for it.
 *
 * One answer per expression, in order: `{notes, truncated}`, or `null` for an
 * expression that has no usable token. `null` for every one when the tier is
 * unknown or the budget cannot pay for the whole request, for the reasons
 * `searchProjection` always gave: half a corpus is a different question.
 */
export async function searchProjectionEach(
  client,
  { matches, prefix = "", tier, budget = null, reserve = 0, chunkCap = CHUNK_FETCH_CAP } = {}
) {
  // An empty MATCH is a syntax error in FTS5 and the other reading of it —
  // "match everything" — returns the whole context. Neither is an answer.
  // An entry is an expression, or `{ match, firstChunk }` for one asked of each note's first chunk alone (`named.js`),
  // or `{ match, unless }` for one a client that holds the database may leave unrun (`SKIPPED`) when the entries
  // `unless` names found rows.
  const entries = matches.map((entry) => (entry !== null && typeof entry === "object" ? entry : { match: entry, firstChunk: false }));
  const asked = entries.filter((entry) => entry.match !== null);
  if (asked.length === 0) return matches.map(() => null);

  let tables;
  try {
    tables = tablesForTier(tier);
  } catch {
    // `tablesForTier` throws rather than guessing, and guessing here would be
    // the same mistake one level up: the safe table set and the useful one
    // differ, and the useful one is the leak.
    return matches.map(() => null);
  }

  // Regular search leaves the archive out in the query itself, so archived chunks never take the row cap (`priors.js`).
  const options = { limit: chunkCap, prefix, skipArchive: !searchesArchive(prefix) };

  /*
   * **Every op taken before any query starts, and then all of them at once.**
   *
   * The tables are independent — separate tables, separate statements — so
   * awaiting them one at a time bought nothing and cost a round trip, and
   * they travel as one batched request where the client takes one. That
   * matters more here than anywhere else in the search: this client talks to
   * D1 over Cloudflare's HTTP API rather than a native binding, because the
   * databases are created per workspace at runtime and a Worker's D1 bindings
   * are fixed at deploy time. So a request is a full HTTPS round trip.
   *
   * The budget is settled first, for the reason `walkReserve` exists: a
   * reserve taken out of what the previous stage happened to leave is not a
   * reserve. And a table this pass cannot afford means `null` for the whole
   * answer, not the rows gathered so far — a personal caller's corpus is
   * legitimately both tables, and answering out of one of them would rank
   * every hit against a corpus half the notes are missing from. That is a
   * plausible, quietly wrong order instead of a slow correct one; half a
   * corpus is not a smaller answer, it is a different question.
   */
  // Each ask's place among the asks, by its entry: the asks an `unless` entry waits on are those entries' asks.
  const asksOf = (entry) => {
    const at = asked.indexOf(entry);
    return at < 0 ? [] : tables.map((_, table) => at * tables.length + table);
  };
  const asks = asked.flatMap(({ match, firstChunk, unless }) => {
    const unlessRows = Array.isArray(unless) ? unless.flatMap((index) => asksOf(entries[index])) : [];
    return tables.map((table) => ({ table, match, firstChunk: firstChunk === true, unlessRows }));
  });
  const statements = asks.map(({ table, match, firstChunk }) => ({ sql: searchSql(table, { ...options, firstChunk }), params: searchParams(match, options) }));
  if (budget) {
    for (let n = 0; n < statements.length; n += 1) {
      if (!budget.take(reserve)) return matches.map(() => null);
    }
  }
  // Every table and every expression in one request where the client can
  // batch (`client.js`).
  // A workspace object's own index (`workspaceStore/searchIndex.js`) takes the asks and builds the same SQL itself.
  const answers =
    typeof client.search === "function"
      ? await client.search(asks.map(({ table, match, firstChunk, unlessRows }) => ({ table, match, prefix: options.prefix, limit: options.limit, ...(firstChunk ? { firstChunk } : {}), ...(unlessRows.length > 0 ? { unlessRows } : {}) })))
      : typeof client.queryAll === "function"
        ? await client.queryAll(statements)
        : await Promise.all(statements.map(({ sql, params }) => client.query(sql, params)));

  const results = asked.map((_, index) => {
    const rows = [];
    let truncated = false;
    const mine = answers.slice(index * tables.length, (index + 1) * tables.length);
    // Left unrun in any table is left unrun: half a corpus is a different question.
    if (mine.some((answered) => answered === null)) return SKIPPED;
    for (const answered of mine) {
      // A table that filled its cap may have had more to say. Reported rather
      // than hidden, because the count above this becomes "N+" and not "N".
      if (answered.length >= chunkCap || answered.scanCapped === true) truncated = true;
      rows.push(...answered);
    }
    // `mergeHits` is where a note becomes its best chunk and the score flips
    // into "higher is better". Its own limit is applied by the caller, after
    // the privacy filter — slicing before the filter would make the number of
    // results a team caller sees depend on how many private notes outranked
    // them, which is a subtraction attack with extra steps.
    return { notes: mergeHits(rows, Number.POSITIVE_INFINITY), truncated };
  });
  let next = 0;
  return entries.map((entry) => (entry.match === null ? null : results[next++]));
}

/**
 * A whole answer out of the projection, filtered for one caller.
 *
 * ## Why this is here and not in a caller
 *
 * Two surfaces search a context: the gateway's `search_notes` and the console's
 * `searchNotes` in `apps/convex/functions/lib/fileOps.ts`. `docs/decisions/search.md`
 * is emphatic that they are the same question and must not become two
 * implementations — which is why the console already imports the gateway's
 * `searchIndexedNotes` rather than porting it.
 *
 * The projection needs the same rule. Everything below the query is a privacy
 * boundary: which rows a caller may keep, whether a count is taken before or
 * after that filter, and whether an empty result is an answer. A second copy
 * of those four lines in the control plane would be a second place for each of
 * them to be wrong, and the one that matters would be silent — a console that
 * counted candidates instead of visible notes tells a team member how many
 * notes they cannot see match their word.
 *
 * So this is the answer, and a caller supplies only what it alone knows: the
 * client, the caller's tier, and the caller's own `isVisible`.
 *
 * ## `isVisible` is injected, never imported
 *
 * The same shape `searchIndexedNotes` uses, for the same reason. The gateway's
 * privacy engine is module-private in `index.js` and the control plane has its
 * own, proven identical by `__tests__/privacyEngine.test.ts`. A third copy
 * living here would be the thing those two exist to avoid.
 *
 * It is evaluated against the **live** manifest by both callers. The tier a row
 * is stored at is `privacy.md` as it was at index time, and a note made private
 * a minute ago still has team-tier rows until the next backfill pass moves
 * them. The table split buys ranking; this buys correctness.
 *
 * @param {object} client a D1 client — `createD1Client`, or the control
 *   plane's `ProjectionClient`, which is the same object.
 * @param {object} options
 * @param {string} options.query the person's words
 * @param {string} [options.prefix] folder narrowing, already normalized
 * @param {"private"|"team"} options.tier the caller's scope
 * @param {(path: string) => boolean} options.isVisible the caller's own
 *   privacy engine, bound to the caller's scope.
 * @param {object} [options.budget] a subrequest budget, where the caller has
 *   one. The gateway does; a Convex action has no per-invocation subrequest
 *   cap, so it passes none.
 * @param {number} [options.reserve] ops the budget must keep back.
 * @param {(candidates: number, visible: number) => void} [options.onCounts]
 *   the two counts, for a caller with somewhere to log them. Their difference
 *   is how many matches this caller may not read — an operator's signal, and
 *   exactly the subtraction that must never be rendered.
 * @param {boolean} [options.missIsAnswer] a ready projection's caller: a
 *   query nothing matched, strictly or relaxed, answers no notes rather than
 *   `null`.
 * @param {boolean} [options.lazyRetry] leave the any-word retry unrun while the strict half finds rows, and ask
 *   for it alone when none of those rows is the caller's to see. **Only for a caller who may see every row**
 *   (`search/objectSearch.js`): the second request is one a caller could time, and for anyone else it would say
 *   that a note they may not read holds every word they typed.
 * @param {number} [options.limit] how far down the caller wants to read, in
 *   notes, clamped by `pageDepth`. Ten by default, which is every caller that
 *   renders a palette. A dedicated search page reading a second page asks for
 *   more of the SAME ranked list rather than a different one — see `pageDepth`.
 * @returns {Promise<{hits: {key: string, title: string, snippets: string[]}[],
 *   matchCount: number, matchCountIsFloor: boolean}|null>}
 *   `null` means **not answered** — a tier this build does not know, a budget
 *   too small, a query with no usable token, or a miss when `missIsAnswer` is
 *   off. A caller must never report `null` as no results.
 */
export async function answerFromProjection(
  client,
  {
    query,
    prefix = "",
    tier,
    isVisible,
    budget = null,
    reserve = 0,
    onCounts = null,
    limit = SEARCH_RESULT_LIMIT,
    missIsAnswer = false,
    lazyRetry = false,
    countWords = false,
    contentWords = true,
  } = {}
) {
  const depth = pageDepth(limit);
  // Every word, the last one also as the start of a longer word, and beside
  // it the any-word retry, asked in the same request (`searchProjectionEach`):
  // the retry is only read when the strict half found nothing.
  const strict = toTypingMatchExpression(query);
  const relaxedExpression = toRelaxedMatchExpression(query);
  const relaxed = relaxedExpression === strict ? null : relaxedExpression;
  // And the query's content words against each note's name (`named.js`), in the same request.
  const nameMatch = nameMatchExpression(query);
  // With `lazyRetry`, the retry waits on the strict half: a client that holds the database (a workspace object)
  // leaves it unrun when the strict half found rows, since it is the dearest of the three (any word matches a large
  // share of a context) and is read only below, when no strict row is one this caller may see.
  // And the query's own words without its filler (`toContentMatchExpression`), read only where the strict half found
  // rows: then a note holding every word that matters, not "what did we" too, is one of the hits.
  // Off (`contentWords: false`, the "Words" step's setting in a Lab draft): the strict half stands as it is.
  const contentMatch = contentWords === false ? null : toContentMatchExpression(query);
  let [result, second, byName, byContent] = await searchProjectionEach(client, {
    matches: [strict, lazyRetry === true ? { match: relaxed, unless: [0] } : relaxed, { match: nameMatch, firstChunk: true }, contentMatch],
    prefix,
    tier,
    budget,
    reserve,
  });
  if (!result) return null;

  // The boundary. Nothing below this line has seen a path the caller may not
  // read, and the count is taken after the filter rather than before it —
  // slicing or counting first would make the number a caller sees depend on
  // how many notes they cannot see.
  let visible = result.notes.filter((note) => isVisible(note.path));
  if (visible.length > 0 && byContent && byContent !== SKIPPED) {
    result = byContent;
    visible = result.notes.filter((note) => isVisible(note.path));
  }
  if (typeof onCounts === "function") onCounts(result.notes.length, visible.length);

  // Nothing had every word: the retry's rows, any of the words with prefixes
  // included, before calling it a miss (`toRelaxedMatchExpression`).
  let loose = false;
  // The strict half found rows and none of them is this caller's to see: the retry that was left unrun, asked now.
  if (visible.length === 0 && second === SKIPPED) [second] = await searchProjectionEach(client, { matches: [relaxed], prefix, tier, budget, reserve });
  if (visible.length === 0 && second) {
    result = second;
    loose = true;
    visible = second.notes.filter((note) => isVisible(note.path));
    if (typeof onCounts === "function") onCounts(second.notes.length, visible.length);
  }

  // A note whose name holds most of the question's words leads the word hits, and is one of them though it lacks a
  // word the others hold (`named.js`). Only where some note held every word: with none, every hit is loose, the
  // any-word retry's order stands, and a name holding the workspace's own words ("book club") is no evidence.
  const named = byName && !loose ? byName.notes.filter((note) => isVisible(note.path)) : [];
  const lift = loose ? { hits: visible, lifted: 0 } : liftNamed(query, visible, named);
  // Then the logs and the archive after every other note, each part in its order: a search's list is cut to a depth
  // and ranked by place, so a hundred run notes quoting a project's name pushed the project off it (`priors.js`).
  // Not where every hit is loose: there a hit's place is all that says how many of the words it holds.
  visible = loose ? lift.hits : logsLast(lift.hits);

  if (visible.length === 0) {
    // A ready projection's miss is the answer: the bucket index it used to
    // fall through to is the slow path (Dev2, 2026-10-08), and search by
    // meaning, merged by every caller, is what covers a projection that is
    // behind. A caller that has not opted in still gets "not answered".
    return missIsAnswer ? { hits: [], matchCount: 0, matchCountIsFloor: false } : null;
  }

  return {
    hits: visible.slice(0, depth).map((note) => ({
      key: note.path,
      title: note.title,
      // One window rather than up to three whole lines: the projection stores
      // the chunk, so this is the note's own text as it was copied, and the
      // array shape is what both surfaces already render.
      snippets: note.snippet ? [note.snippet] : [],
      // With `countWords`, how often each query word is in the hit's title and best chunk, as the object counted
      // them, for one word scale across workspaces (`../sharedWords.js`).
      ...(countWords && note.words ? { words: note.words } : {}),
      // Out of a saved code result: a stranger's words (`privacy/strangerNotes.js`).
      ...(note.untrusted === true ? { untrusted: true } : {}),
      // No note held every word, so these hold some of them: "who left the
      // team" matching anything that says "team". Search by meaning ranks its
      // matches above hits this weak (`meaning/serve.js`, `mergeHits`).
      ...(loose ? { loose: true } : {}),
    })),
    matchCount: Math.min(visible.length, MAX_RESULTS),
    // Two ways this is a floor and both are real: a table that filled its row
    // cap had more to say, and a count at the reporting cap is the same
    // "understating is the acceptable direction" rule the R2 answer applies.
    matchCountIsFloor: result.truncated || visible.length >= MAX_RESULTS,
  };
}
