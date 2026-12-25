/**
 * Searching a context, and maintaining the index that search reads.
 *
 * Split out of `lib/fileOps.ts`, which re-exports it; that file's header holds
 * the rules every operation keeps.
 */

import { canSee, isPlumbing } from "../privacy";
import { type Clearance } from "../clearance";
// The gateway's search, imported rather than ported — see `searchNotes` below.
// `apps/mcp` targets the Workers runtime, which is Convex's runtime too, so
// these run here unmodified over the same store `provisioning.ts` already
// builds from a binding.
import { createSearchBudget } from "../../../../mcp/src/search/maintain.js";
import { syncShardedIndex } from "../../../../mcp/src/search/shards.js";
import { searchIndexedNotes } from "../../../../mcp/src/search/visible.js";
import { isIndexableNote } from "../../../../mcp/src/search/indexable.js";
import { isSheetPath } from "../../../../mcp/src/sheets/csv.js";
import { followChange } from "../../../../mcp/src/search/d1/follow.js";
import { effectiveVisibility } from "../privacy";
import { answerFromProjection, pageDepth } from "../../../../mcp/src/search/d1/serve.js";
import { meaningMatches, meaningSearchable, withMeaning } from "../../../../mcp/src/search/meaning/serve.js";
import type { FileStore } from "./store";
import { notFound } from "./errors";
import { requireFolderPath } from "./paths";
import { loadPrivacyState } from "./privacyState";
import { isServedStore, servedKeys } from "../nodes/manifestStore";
import { folderVisibleAtScope } from "./listing";

/**
 * What the imported search needs of a store: reads, listings and the
 * conditional write its index maintenance does. `FileStore` satisfies it —
 * the cast at the call site is because `apps/mcp` is JavaScript with no
 * exported type to line these up structurally, not because anything is
 * missing.
 */
type SearchStore = Parameters<typeof searchIndexedNotes>[0];

/**
 * Store operations one console search may spend.
 *
 * It no longer buys a backfill. A search reads a ready index — the change that
 * took a console search over a real workspace from twenty-odd seconds to a
 * fraction of one — so what this covers is a manifest, the shards the query's
 * terms can be in, ten snippet reads, and the one listing a **miss** over a
 * converged index is allowed to buy before it says "nothing". Generous rather
 * than tight because a Convex action has no subrequest ceiling and the cost of
 * being one op short is an answer that understates itself.
 */
const CONSOLE_SEARCH_BUDGET = 300;

/**
 * Store operations one background maintenance pass may spend.
 *
 * This is where every listing, note read and shard write in the console's half
 * of the system now happens, and nobody is waiting on it: it runs in a
 * scheduled action, after the search that noticed the index was behind has
 * already answered. Cloudflare's per-invocation subrequest cap is what bounds
 * the gateway's equivalent and there is no such cap here, so the number is
 * chosen against the customer's request quota instead — large enough that a
 * cold workspace converges in a handful of passes rather than dozens.
 */
const INDEX_SYNC_BUDGET = 600;

/** A merged hit without the mark an assistant's turn reads (`untrusted`): the console shows a person their own note. */
const shownHit = ({ untrusted: _untrusted, ...hit }: SearchHit & { untrusted?: boolean }): SearchHit => hit;

/** One console search result: a path the caller may see, and lines from it. */
export interface SearchHit {
  path: string;
  title: string;
  snippets: string[];
  /** Found by what the note is about, not by the words typed ("Same topic, different words"). */
  meaningOnly?: boolean;
  /** Has some of the words typed, not all of them (the projection's relaxed any-word pass). */
  loose?: boolean;
  /**
   * How close a meaning half's match is (bge-m3 cosine, 0 to 1). Only a
   * meaning half sets it: the palette ranks those rows across workspaces by
   * it, and hides the ones under `MEANING_EXTRA_FLOOR_WITH_WORDS` when the
   * words found notes with every word.
   */
  closeness?: number;
}

export interface SearchResults {
  hits: SearchHit[];
  /** Visible matches found, which may exceed the hits returned. */
  matchCount: number;
  /** `matchCount` is a floor: the ranked list was full, or a walk was cut short. */
  matchCountIsFloor: boolean;
  /** The index has not caught up with the bucket, so results may be short. */
  indexIncomplete: boolean;
  /**
   * There was no index to answer from at all.
   *
   * Never collapsed into "no matches": a bucket nothing has indexed yet would
   * then tell somebody their note does not exist, which is the failure this
   * whole feature exists to remove. The gateway answers this case with a
   * literal scan it can afford inside one Worker invocation; the console says
   * the context is still being indexed and leaves its own filename filter
   * standing.
   */
  indexMissing: boolean;
  /**
   * Some of this caller's own visible notes lost per-message recall to the
   * search index's own capacity, and never resolves by searching again — the
   * opposite claim from `indexIncomplete`, which is why it is a separate
   * field rather than folded into it (`docs/decisions/search.md`, sizing
   * section). `false` for the D1 projection path: a chunk row per message has
   * no shard byte cap for a mailbox to cross, so this is a fact about the R2
   * shard index alone.
   */
  reducedRecall: boolean;
  /**
   * Which of the caller's own visible notes those are — already filtered
   * through this scope's `canSee`, the same as every path in `hits`, and safe
   * to render for that reason. A note's own path names the channel and day
   * (`0-inbox/email/<address>/2026-09-07.md`), which is what makes this
   * actionable rather than a bare count.
   */
  reducedRecallNotes: string[];
  /**
   * Which derivative answered: the D1 projection (`fast`), the shard index in
   * the bucket (`index`), or neither (`none`: an empty query, or no index
   * yet). Recorded with the search's time so the admin console can say which
   * path the slow searches took (`functions/searchTimings.ts`). Never shown to
   * the person searching.
   */
  answeredBy?: "fast" | "index" | "none";
  /**
   * How long each half of the search took, in milliseconds from the start of
   * `searchNotes`: the words (the projection or the bucket index) and the
   * meaning lookup, which run at the same time. `meaning` is absent when
   * meaning search is off for this workspace. Drawn in ⌘K's "where the time
   * went" panel (Dev2, 2026-10-09: "show how long the query took").
   */
  timing?: { words: number; meaning?: number };
}

/**
 * Search the notes this scope can see, from the derived index in the
 * customer's own bucket.
 *
 * **This runs the gateway's search, imported, rather than a port of it.**
 * `searchIndexedNotes` is the same function `search_notes` answers from, so
 * the console and an AI client cannot disagree about what a query matches or
 * about who may see a hit — CLAUDE.md's "one search path" rule, extended to a
 * third caller. What is passed in is this runtime's own `canSee` and
 * `isPlumbing`, which `__tests__/privacyEngine.test.ts` already proves answer
 * identically to the gateway's for every manifest, key and scope it is given.
 *
 * The subrequest budget the gateway sets exists because Cloudflare caps
 * subrequests per invocation; a Convex action has no such cap, so this passes
 * a larger one — a console search on a cold bucket then makes real progress on
 * the backfill instead of nibbling at it, and the same index serves both
 * surfaces afterwards.
 *
 * **A search does not maintain the index**, and that is the change that took a
 * console search over a real workspace from twenty-odd seconds to a fraction of
 * one. It reads a manifest, the shards this query's terms can be in, and the
 * notes it is quoting. `searchContext` schedules `maintainSearchIndex` behind
 * the answer when the answer says the index is behind.
 *
 * ## And the projection first, where this context has a complete one
 *
 * `answerFromProjection` is imported for exactly the reason `searchIndexedNotes`
 * is, and it is the same rule: everything below the D1 query is a privacy
 * boundary — which rows a caller keeps, whether the count is taken before or
 * after that filter, whether an empty result is an answer — and a second copy
 * of those decisions in this file would be a second place for each of them to
 * be wrong. What is injected is this runtime's own `canSee`, bound to the
 * caller's scope, exactly as it is into `searchIndexedNotes` below.
 *
 * A context with a database answers from it alone, ready or still filling,
 * and an answer it could not give says the index is catching up rather than
 * that the context is empty. `projection` is `null` only for a context with no
 * database, or a deployment with no Cloudflare credential; the R2 index below
 * answers those.
 *
 * The one exception is `refreshOnMiss`, and it is the reason a member's search
 * can still cause a write under `.index/` whatever their role — worth saying
 * out loud beside a module whose every other write is gated on `canEdit`. It is
 * not an escalation and it is not new: an AI client on a team-tier grant
 * maintains this index too, the keys are plumbing rather than note content, and
 * the whole thing is a disposable derivative a person's own notes can rebuild.
 * What a member must not be able to do is *read* more than their scope, and
 * that is `isVisible`, below.
 */
/**
 * Every note path this scope may see, for link resolution in the editor —
 * `docs/decisions/app-and-console.md`, "L1".
 *
 * A bare `[[name]]` and the `[[` completion both need the whole workspace's
 * note paths, and the console's file tree only knows the folders somebody has
 * expanded. This reads the Convex tree's rows, which hold every note's name
 * (decided by the owner, 2026-10-13; it read the search index's docmap from
 * the bucket before).
 *
 * **Filtered through the caller's own `canSee`.** The rows hold every note in
 * the workspace regardless of who asks, so skipping this filter would leak a
 * private note's *existence* — its path — to a team member who could not
 * open it, through a completion list rather than a listing. That is exactly
 * the existence oracle rule #2 at the top of this file exists to prevent,
 * reached through a different door.
 *
 * `withSheets` adds the `.csv` sheets to the list, for the one reader that
 * needs them: a folder's archive (`exportAccess`, and the app's folder
 * download). Links, quick open and the map never ask for it, and
 * `isIndexableNote` is unchanged for all of them.
 *
 * `null` for a store that is not the tree's, and deliberately not a partial
 * or wrong answer instead: a link that stays undrawn is dishonest about
 * *timing*, never about *destination*.
 */
export async function notePathIndex(
  store: FileStore,
  clearance: Clearance,
  withSheets = false,
): Promise<{ paths: string[] } | null> {
  const state = await loadPrivacyState(store);
  const isVisible = (path: string) =>
    canSee(path, clearance.scope, state.rules, state.overrides, clearance.names);
  // The Convex tree's rows are the paths (folded through pending moves),
  // exact now. Any other store answers `null`, "not indexed yet": the search
  // index's docmap is no longer read for this (decided by the owner,
  // 2026-10-13), and the app only ever asks with the tree's store.
  if (!isServedStore(store)) return null;
  const paths = (await servedKeys(store)).filter((path) => isIndexableNote(path) || (withSheets && isSheetPath(path)));
  return { paths: paths.filter((path) => isVisible(path) && !isPlumbing(path)) };
}

/**
 * Convex refuses an array over 8,192 items in a function's return value, so a
 * workspace of eleven thousand notes failed every `notePaths` call outright.
 * Past `NOTE_PATHS_CHUNK` the paths go out in chunks, the way the map's graph
 * already sends them, and `paths` is `null`: a client from before the chunks
 * reads that as "not indexed yet", which leaves its links to the file tree
 * rather than failing.
 */
export const NOTE_PATHS_CHUNK = 8_000;

export function notePathsAnswer(paths: string[] | null): { paths: string[] | null; pathChunks?: string[][] } {
  if (paths === null || paths.length <= NOTE_PATHS_CHUNK) return { paths };
  const pathChunks: string[][] = [];
  for (let start = 0; start < paths.length; start += NOTE_PATHS_CHUNK) {
    pathChunks.push(paths.slice(start, start + NOTE_PATHS_CHUNK));
  }
  return { paths: null, pathChunks };
}

export async function searchNotes(
  store: FileStore,
  options: {
    query: string;
    prefix?: string;
    clearance: Clearance;
    budget?: number;
    /**
     * How far down the ranked list to read, in notes.
     *
     * Ten by default, which is the palette every caller had before the search
     * page existed. `pageDepth` is the shared clamp and the ceiling is
     * `MAX_RESULTS`, where the *ranking* is cut — see its comment in
     * `search/d1/serve.js` for why a deeper page is a deeper slice of the same
     * list rather than a second query with an offset.
     */
    limit?: number;
    /**
     * Whether an empty answer may buy one bucket listing and ask again.
     *
     * True for a single-context search, which is the case `searchIndexedNotes`
     * wrote the rule for: somebody wrote a note a minute ago and is looking for
     * it, and one listing is worth not telling them it does not exist.
     *
     * **A fan-out across contexts passes false**, and the arithmetic is the
     * reason. The rule costs one listing per *miss*, and a blended search over
     * eight contexts misses in most of them by construction — a word that is in
     * one workspace is absent from the other seven. That is seven full bucket
     * listings, on seven customers' request quotas, for one keystroke's worth
     * of scrolling, and it would make the fan-out's worst case its ordinary
     * case. The honesty the rule buys is not lost: a source whose index is
     * behind still says so, per source, and the page renders that rather than
     * "no matches".
     */
    refreshOnMiss?: boolean;
    /**
     * Half of a search (the search tune-up, Dev2's pick, 2026-10-27). The
     * palette asks the words and the meaning separately so the words, which
     * are the faster half, are drawn without waiting for meaning; absent asks
     * both and merges them, which is what an AI client and the search page's
     * later pages get.
     */
    half?: "words" | "meaning";
  },
  projection: ProjectionClient | null = null,
): Promise<SearchResults> {
  const query = options.query.trim();
  if (query === "") {
    return {
      hits: [],
      matchCount: 0,
      matchCountIsFloor: false,
      indexIncomplete: false,
      indexMissing: false,
      reducedRecall: false,
      reducedRecallNotes: [],
      answeredBy: "none",
    };
  }

  const folder = options.prefix ? requireFolderPath(options.prefix) : "";
  const state = await loadPrivacyState(store);
  // A folder this scope cannot open is not a narrower search, it is a folder
  // that does not exist — the same answer `listFolder` gives, so a prefix
  // cannot become a way to ask whether a hidden folder has anything in it.
  if (folder !== "" && !folderVisibleAtScope(folder, options.clearance, state.rules, state.overrides)) {
    throw notFound();
  }

  const isVisible = (path: string) =>
    canSee(path, options.clearance.scope, state.rules, state.overrides, options.clearance.names);

  // Both indexes compare `path.startsWith(prefix)`, and `folder` has lost its
  // trailing slash to normalization — so without it back, `1-projects` also
  // matches `1-projects-old/` and a root note named `1-projects-notes.md`.
  const underFolder = folder === "" ? "" : `${folder}/`;

  // Clamped once, here, and handed to both index paths — a page depth that the
  // projection honoured and the R2 index did not would make the number of
  // results depend on which derivative answered, which is the one difference
  // between them a caller must never be able to see.
  const limit = pageDepth(options.limit);

  // Search by meaning, asked now so it runs while the words are searched, and
  // merged into whichever index answers (`search/meaning/serve.js`). It never
  // rejects: a failure is `null`, which leaves the word answer as it was.
  const started = Date.now();
  let meaningMs: number | undefined;
  const meaningPending = options.half !== "words" && meaningSearchable(store)
    ? meaningMatches(store, {
        query,
        scope: options.clearance.scope,
        grantedGroups: options.clearance.names.size > 0,
        isVisible,
        prefix: underFolder,
      }).then((matches: unknown) => {
        meaningMs = Date.now() - started;
        return matches;
      })
    : Promise.resolve(null);
  const timed = (wordsMs: number): NonNullable<SearchResults["timing"]> =>
    meaningMs === undefined ? { words: wordsMs } : { words: wordsMs, meaning: meaningMs };
  const merged = async (found: SearchResults): Promise<SearchResults> => {
    const wordsMs = Date.now() - started;
    // `evidence` (the word rank and closeness behind each hit) is for the
    // gateway's search across workspaces; a console answer carries hits only.
    const withMeaningHits = await withMeaning(store, found, await meaningPending, {
      keyField: "path",
      // Snippets for the notes only meaning found, out of the database in one statement rather than a read each.
      ...(projection !== null ? { projection: { client: () => projection, filling: projection.filling === true } } : {}),
    });
    const { meaning: _meaning, evidence, ...results } = withMeaningHits;
    // `withMeaning` moves `loose` off the hits into `evidence`; the console
    // puts it back on, since its rows count the words a loose hit has
    // ("Has 2 of 3 words", board B1 of the leadership weekly, 2026-10-17).
    const looseAt = (evidence ?? {}) as Record<string, { loose?: boolean } | undefined>;
    const hits = (results as SearchResults).hits.map(shownHit).map((hit) => (looseAt[hit.path]?.loose === true ? { ...hit, loose: true } : hit));
    return { ...(results as SearchResults), hits, timing: timed(wordsMs) };
  };

  if (options.half === "meaning") return await meaningHalf(store, await meaningPending, projection, () => timed(0));

  /*
   * A context with a search database answers from it and nothing else, ready
   * or still filling (decided by the owner, 2026-10-13: only opening or
   * editing a note reads storage). A database still filling, or one that
   * cannot answer, says the index is catching up rather than "no notes"; the
   * bucket's index below is for a deployment with no search database.
   */
  if (projection !== null) {
    const filling = projection.filling === true;
    let fast: Awaited<ReturnType<typeof answerFromProjection>> = null;
    try {
      fast = await answerFromProjection(projection, {
        query,
        prefix: underFolder,
        tier: options.clearance.scope,
        isVisible,
        limit,
        missIsAnswer: true,
      });
    } catch {
      // Every D1 failure is one of `d1/client.js`'s closed-set codes; the
      // answer below says it is catching up rather than failing the search.
    }
    return await merged({
      hits: (fast?.hits ?? []).map((hit: { key: string; title: string; snippets: string[]; loose?: boolean }) => ({
        path: hit.key,
        title: hit.title,
        snippets: hit.snippets,
        ...(hit.loose ? { loose: true } : {}),
      })),
      matchCount: fast?.matchCount ?? 0,
      matchCountIsFloor: filling || !fast || Boolean(fast.matchCountIsFloor),
      indexIncomplete: filling || !fast,
      indexMissing: false,
      // `false`, unconditionally: the projection holds one row per message
      // with no shard byte cap for a mailbox to cross. See
      // `SearchResults.reducedRecall`.
      reducedRecall: false,
      reducedRecallNotes: [],
      answeredBy: fast ? "fast" : "none",
    });
  }

  const found = await searchIndexedNotes(store as unknown as SearchStore, {
    isVisible,
    isIndexable: isIndexableNote,
    query,
    prefix: underFolder,
    limit,
    budget: createSearchBudget(options.budget ?? CONSOLE_SEARCH_BUDGET),
    // A person typed this and is watching a spinner, which is exactly who the
    // rule is for: a miss over an index that believes it is converged buys one
    // listing and asks again, and an answer with hits in it buys nothing. The
    // console is where somebody writes a note and then looks for it, so the
    // case this covers — the index is current as of a minute ago and the note
    // is newer than that — is the console's own most likely miss.
    //
    // A fan-out turns it off; see `refreshOnMiss` in the options above.
    refreshOnMiss: options.refreshOnMiss ?? true,
  });

  // A bucket that refused the manifest read is down, not unindexed: throw, so the
  // caller reports a failure instead of "still being indexed" and schedules no index pass.
  if (!found.indexed && (found as { unreachable?: boolean }).unreachable === true) {
    throw new Error("STORAGE_UNREACHABLE: the storage for this context did not answer");
  }
  if (!found.indexed) {
    return {
      hits: [],
      matchCount: 0,
      matchCountIsFloor: false,
      indexIncomplete: false,
      indexMissing: true,
      reducedRecall: false,
      reducedRecallNotes: [],
      answeredBy: "none",
      timing: timed(Date.now() - started),
    };
  }

  return await merged({
    hits: (found.hits ?? []).map((hit) => ({
      path: hit.key,
      title: hit.title,
      snippets: hit.snippets,
    })),
    matchCount: found.matchCount ?? 0,
    matchCountIsFloor: Boolean(found.matchCountIsFloor),
    indexIncomplete: Boolean(found.indexIncomplete),
    indexMissing: false,
    reducedRecall: Boolean(found.reducedRecall),
    reducedRecallNotes: found.reducedRecallNotes ?? [],
    answeredBy: "index",
  });
}

/**
 * The meaning half alone: the notes this question is about, each with the
 * snippet of the passage that matched and how close it was, best first.
 *
 * It is `withMeaning` over no word hits, so the privacy filter, the snippet
 * reads and their cap are the merged search's own, not a second copy. With no
 * word hits it is "the loosest" search and reads `MEANING_SNIPPET_READS_LOOSE`
 * notes, which is what the palette's folded line can hold. Meaning off or
 * failed answers no hits, never an error: the words half is the answer then.
 */
async function meaningHalf(
  store: FileStore,
  matches: unknown,
  projection: ProjectionClient | null,
  timing: () => NonNullable<SearchResults["timing"]>,
): Promise<SearchResults> {
  const empty: SearchResults = {
    hits: [],
    matchCount: 0,
    matchCountIsFloor: false,
    indexIncomplete: false,
    indexMissing: false,
    reducedRecall: false,
    reducedRecallNotes: [],
    answeredBy: "none",
  };
  const merged = await withMeaning(store, empty, matches, {
    keyField: "path",
    ...(projection !== null ? { projection: { client: () => projection, filling: projection.filling === true } } : {}),
  });
  const evidence = (merged.evidence ?? {}) as Record<string, { meaningScore?: number | null } | undefined>;
  const hits = (merged.hits as SearchHit[]).map(shownHit).map((hit) => {
    const score = evidence[hit.path]?.meaningScore;
    return typeof score === "number" ? { ...hit, closeness: score } : hit;
  });
  return { ...empty, hits, matchCount: hits.length, timing: timing() };
}

/**
 * One pass of the R2 shard index, over a budget the caller owns.
 *
 * The one place that knows what an indexing pass *is* — which keys count as
 * notes, and that it is `syncShardedIndex` and not something of ours. Both
 * callers below share it so they cannot come to disagree about either: a
 * background indexer with its own notion of `isIndexable` is a second place
 * for the index to be wrong, in the way a second search path would be a second
 * place for a visibility bug.
 *
 * It takes the budget rather than a number because the projection spends from
 * the same one — the listing, the note reads and the D1 statements are one
 * pass's worth of work, and two allowances would mean neither bounded it.
 */
export async function runIndexPass(
  store: FileStore,
  budget: ReturnType<typeof createSearchBudget>,
  reserve = 0,
  /**
   * Test-only injection, exactly as `syncShardedIndex` itself documents:
   * nothing in production passes this, and `maintainSearchIndex` does not
   * accept it from its own caller. Real shedding needs a shard's serialized
   * body to cross `SHARD_PARSE_BYTE_CAP` (2MB), which a unit test proving the
   * *plumbing* through this file — as opposed to the sizing mechanism itself,
   * already exhaustively covered in `apps/mcp/test/commsSearchIndex.test.mjs`
   * — should not have to build megabytes of Markdown to reach.
   */
  shardByteCap?: number,
) {
  return await syncShardedIndex(store as unknown as Parameters<typeof syncShardedIndex>[0], {
    budget,
    reserve,
    isIndexable: isIndexableNote,
    ...(shardByteCap === undefined ? {} : { shardByteCap }),
  });
}

/**
 * Bring the search index a pass further. Nobody is waiting on this.
 *
 * A console search reads a ready index and maintains nothing, so this is the
 * whole of the console's half of index maintenance — a full listing of the
 * bucket, an etag diff, the notes that changed re-read, the shards they belong
 * to rewritten. It used to happen in front of the person asking the question,
 * which is what made a search over a real workspace take twenty seconds and
 * sometimes fail on a ten-second fetch deadline partway through.
 *
 * It is reached through the same credential barrier every other file operation
 * goes through, and **scheduled** rather than called: `searchContext` enqueues
 * it after answering, which propagates no taint (CLAUDE.md, "Scheduling is not
 * calling") and hands the caller nothing to wait for.
 *
 * It is the same `syncShardedIndex` the gateway runs, not a second maintenance
 * path. A background indexer with its own diff would be a second place for the
 * index to be wrong, in the way a second search path would be a second place
 * for a visibility bug.
 *
 * **It reads every note in the bucket, private ones included, and answers
 * nothing about them.** The return carries counts of the index's own progress
 * and no path, no title and no term — an indexing pass is scope-blind by
 * construction (`isIndexable`, never `isVisible`), and the moment one could
 * report *which* notes it touched it would be an existence oracle for the
 * private half of somebody's bucket.
 */
export async function maintainSearchIndex(
  store: FileStore,
  /** `shardByteCap` is test-only — see `runIndexPass`. */
  options: { budget?: number; shardByteCap?: number } = {},
): Promise<{ pending: number; changed: boolean; complete: boolean; shed: number; oversizedShards: number }> {
  const pass = await runIndexPass(
    store,
    createSearchBudget(options.budget ?? INDEX_SYNC_BUDGET),
    0,
    options.shardByteCap,
  );
  return {
    pending: pass.pending,
    // `committed`, not `changed`: a pass whose manifest write lost a race to a
    // concurrent one did work the winner is about to re-derive, and the chain
    // below must not treat that as progress. Otherwise every search in a burst
    // schedules twelve more passes over the same notes.
    changed: Boolean(pass.committed),
    // "Nothing left to do", which is what decides whether another pass is
    // scheduled behind this one. A truncated listing counts as incomplete for
    // the same reason it does everywhere else here: a walk that was cut short
    // is not evidence that there was nothing more to find.
    complete: pass.pending === 0 && !pass.listingTruncated && !pass.manifestOverflow,
    // `pending`'s opposite, in the same no-path-no-title-no-term shape every
    // other count on this return already follows: a scalar over the whole
    // bucket, private notes included, for the operator rather than any one
    // caller — `searchNotes`'s own `reducedRecallNotes` is the caller-safe,
    // per-scope answer to the same fact. This pass's own count, not the
    // index's running total: a shard nothing changed this pass is not
    // reopened, so a note shed earlier and untouched since is not recounted
    // here every pass — see `docs/decisions/search.md`, sizing section.
    shed: pass.shed.length,
    oversizedShards: pass.oversizedShards,
  };
}

/**
 * Re-index the notes one file operation changed, without listing the bucket.
 *
 * The console's half of "a note is searchable when it is saved". The gateway
 * does the same from `recordChange`; both hand `syncShardedIndex` the paths
 * through `only`, which re-indexes those notes, removes only the ones named
 * as gone, and records no freshness — see that option's own comment.
 *
 * Returned in `maintainSearchIndex`'s shape so the barrier's result type does
 * not grow a variant for it, and so a reader of one understands the other.
 */
export async function indexChangedNotes(
  store: FileStore,
  change: { written: string[]; gone: string[]; moved?: string[][]; queued?: boolean; retiered?: string[]; shardIndex?: false },
  projection: ProjectionClient | null = null,
): Promise<{ pending: number; changed: boolean; complete: boolean; shed: number; oversizedShards: number }> {
  if (projection !== null && change.queued !== true) await followInProjection(store, change, projection);
  // A context with a search database keeps no index in its bucket (the
  // barrier sets this; decided by the owner, 2026-10-17). An access change
  // alone has nothing for the bucket's index: it filters every hit through
  // `canSee` and holds no tier, and an empty `only` must not start a pass.
  if (change.shardIndex === false || (change.written.length === 0 && change.gone.length === 0)) {
    return { pending: 0, changed: false, complete: true, shed: 0, oversizedShards: 0 };
  }
  const only = new Map<string, { version: string; uploaded: string } | null>();
  const uploaded = new Date().toISOString();
  for (const path of change.gone) only.set(path, null);
  // A version the writer cannot vouch for: the pass reads the note and records
  // the version it finds, which is what makes a stale hint harmless.
  for (const path of change.written) only.set(path, { version: "", uploaded });
  const pass = await syncShardedIndex(store as unknown as Parameters<typeof syncShardedIndex>[0], {
    budget: createSearchBudget(INDEX_NOTES_BUDGET),
    isIndexable: isIndexableNote,
    only,
  });
  return {
    pending: pass.pending,
    changed: Boolean(pass.committed),
    complete: pass.pending === 0,
    shed: pass.shed.length,
    oversizedShards: pass.oversizedShards,
  };
}

/**
 * The same change, followed into a `ready` fast search database: a moved
 * note's old rows out and its new path projected, a moved folder renamed in
 * place, a gone note removed (`search/d1/follow.js`, shared with the gateway).
 * A row move is followed by the caller (`rowMoveChunks.ts`), once its rows land.
 * Never throws: the database is a derivative, and the sweep repairs it.
 */
export async function followInProjection(
  store: FileStore,
  change: { written: string[]; gone: string[]; moved?: string[][]; retiered?: string[] },
  projection: ProjectionClient,
): Promise<void> {
  try {
    const moved = (change.moved ?? []).filter(
      (pair): pair is [string, string] => pair.length === 2 && pair.every((path) => typeof path === "string"),
    );
    const sources = new Set(moved.map(([from]) => from));
    const destinations = new Set(moved.map(([, to]) => to));
    const state = await loadPrivacyState(store);
    await followChange(store as unknown as Parameters<typeof followChange>[0], projection, {
      moved,
      written: change.written.filter((path) => !destinations.has(path)),
      gone: change.gone.filter((path) => !sources.has(path)),
      retiered: change.retiered ?? [],
      visibilityOf: (path: string) => effectiveVisibility(path, state.rules, state.overrides),
    });
  } catch {
    console.error("search.projection_follow_failed");
  }
}

/** Enough for a move's two paths in two shards, with room to spare. */
const INDEX_NOTES_BUDGET = 40;

/**
 * The part of the gateway's D1 client this needs, and nothing more.
 *
 * Structural rather than an import of `createD1Client`'s return, because the
 * client is welded to `fetch` and this function has no business constructing
 * one: `runFileOperation` builds it from a credential that must not reach this
 * module, exactly as it builds the store.
 */
export interface ProjectionClient {
  query(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
  runAll(
    statements: readonly { sql: string; params?: unknown[] }[],
    options?: { budget?: unknown; reserve?: number },
  ): Promise<{ applied: number; skipped: boolean }>;
  /** Set on a search's client while the database is still being filled. */
  filling?: boolean;
}
