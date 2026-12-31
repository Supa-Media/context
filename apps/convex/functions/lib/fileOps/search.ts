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
import { isIndexableNote } from "../../../../mcp/src/search/indexable.js";
import { isSheetPath } from "../../../../mcp/src/sheets/csv.js";
import { followChange } from "../../../../mcp/src/search/d1/follow.js";
import { effectiveVisibility } from "../privacy";
import type { FileStore } from "./store";
import { loadPrivacyState } from "./privacyState";
import { isServedStore, servedKeys } from "../nodes/manifestStore";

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
 * goes through, and **scheduled** rather than called, which propagates no taint (CLAUDE.md, "Scheduling is not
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
