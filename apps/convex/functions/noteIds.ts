/**
 * What the gateway's note-id routes ask of the Convex tree (`lib/noteIds/http.ts`).
 * Everything here is internal.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { nodePaths } from "./lib/nodes/paths";
import { isPlumbing } from "./lib/privacy";

/**
 * The id layout as `/gateway/binding` carries it: always `"keys"`, the only mode
 * there is (`notes-by-id.md`). INTERNAL.
 */
export const idLayout = internalQuery({
  args: {},
  returns: v.union(v.literal("keys"), v.null()),
  handler: async () => "keys" as const,
});

/**
 * The path each note id's live row sits at now, for `/gateway/note-ids/resolve`.
 *
 * Scoped by `workspaceId` through the index, so an id held by another
 * workspace's row is not found here. A trashed row (`goneAt`) is not live, and
 * neither is one a queued trash parked under a dot folder: the tree never lists
 * those, so a note in the trash has no current path a search may name. An id
 * that matches more than one live row is answered as no row, since no single
 * path is its path. INTERNAL.
 */
export const pathsForNoteIds = internalQuery({
  args: { workspaceId: v.id("workspaces"), noteIds: v.array(v.string()) },
  returns: v.array(v.object({ noteId: v.string(), path: v.string() })),
  handler: async (ctx, { workspaceId, noteIds }) => {
    const found: Array<{ noteId: string; path: string }> = [];
    const paths = await nodePaths(ctx.db, workspaceId);
    for (const noteId of noteIds) {
      const holders = await ctx.db
        .query("nodes")
        .withIndex("by_workspace_noteId", (q) => q.eq("workspaceId", workspaceId).eq("noteId", noteId))
        .collect();
      const live: string[] = [];
      for (const row of holders) {
        if (row.kind !== "file" || row.goneAt !== undefined) continue;
        const path = await paths.pathOf(row);
        if (path !== null && !isPlumbing(path)) live.push(path);
      }
      if (live.length === 1) found.push({ noteId, path: live[0]! });
    }
    return found;
  },
});
