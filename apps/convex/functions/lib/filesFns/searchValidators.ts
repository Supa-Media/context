/**
 * The note-path, forwarding and index-maintenance return validators.
 *
 * Split out of `functions/files.ts`, which registers every function that uses
 * them; that file's header holds the rules they keep.
 */

import { v } from "convex/values";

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
