/**
 * The note-path, forwarding and index-maintenance return validators.
 *
 * Split out of `functions/files.ts`, which registers every function that uses
 * them; that file's header holds the rules they keep.
 */

import { v } from "convex/values";

/**
 * `null` means the search index has nothing to answer link resolution from
 * yet — not "this bucket has no notes". See `notePathIndex` in
 * `lib/fileOps.ts`.
 */
export const notePathsValidator = v.object({
  kind: v.literal("notePaths"),
  paths: v.union(v.array(v.string()), v.null()),
  /** Every path, in chunks, when there are too many for `paths`. See `notePathsAnswer`. */
  pathChunks: v.optional(v.array(v.array(v.string()))),
});

/**
 * The console map's graph for one workspace: every note the caller may see
 * and the links between them, each end already visible. See `workspaceGraph`
 * in `lib/fileOps/graph.ts` and `docs/decisions/search.md`.
 */
export const workspaceGraphValidator = v.object({
  kind: v.literal("workspaceGraph"),
  nodes: v.array(v.object({ path: v.string(), title: v.string() })),
  /** Index pairs into `nodes`, source first. */
  edges: v.array(v.array(v.number())),
  truncated: v.boolean(),
  /** Every note the caller may see, drawn or not. */
  noteCount: v.number(),
  /** The link cap cut links between drawn notes. */
  linksCut: v.boolean(),
  /**
   * The compact answer (`compact: true`): every path, then the links as flat
   * index pairs, each in chunks under Convex's 8,192-item array limit.
   */
  pathChunks: v.optional(v.array(v.array(v.string()))),
  linkChunks: v.optional(v.array(v.array(v.number()))),
  behind: v.boolean(),
  indexMissing: v.boolean(),
});

/** The answer to `visiblePaths`: the asked-for paths this scope may see now. */
export const visiblePathsValidator = v.object({
  kind: v.literal("visiblePaths"),
  paths: v.array(v.string()),
});

/**
 * What one maintenance pass got through. Counts about the index's own
 * progress, and deliberately nothing about the notes it read: an indexing pass
 * is scope-blind, so a field naming a path or a term here would be an
 * existence oracle for the private half of somebody's bucket.
 *
 * `shed` and `oversizedShards` are `pending`'s own opposite in the same
 * shape: a whole-bucket scalar, never a path (`docs/decisions/search.md`,
 * sizing section — `syncShardedIndex`'s `shed`/`oversizedShards`, which no
 * caller of this reply read before). Where they DO name a path is
 * `searchResultsValidator.reducedRecallNotes`, which is safe because it is
 * already filtered through one caller's own `canSee` — this reply, like every
 * other field above, is not.
 */
export const indexMaintainedValidator = v.object({
  kind: v.literal("indexMaintained"),
  pending: v.number(),
  changed: v.boolean(),
  complete: v.boolean(),
  shed: v.number(),
  oversizedShards: v.number(),
});

/**
 * What one projection pass reports back, and nothing else.
 *
 * Counts, a state and a failure code. **No path, no title and no term** — the
 * pass reads every note in the bucket including private ones, and a return
 * that could name which ones it touched would be an existence oracle for the
 * private half of somebody's context, which is the same rule
 * `indexMaintained` follows one field at a time.
 *
 * `failure` is a `D1Error` code from a closed set, never a provider sentence.
 */
export const indexProjectedValidator = v.object({
  kind: v.literal("indexProjected"),
  projected: v.number(),
  deleted: v.number(),
  notesIndexed: v.number(),
  notesPending: v.number(),
  ready: v.boolean(),
  moved: v.boolean(),
  report: v.boolean(),
  failure: v.optional(v.string()),
});

