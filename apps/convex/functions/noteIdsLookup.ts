/**
 * `/gateway/note-ids/lookup`'s two reads in one query (Convex overage cut, the calls PR, 2026-12-03): the copies the
 * reader may see (`noteIds.copiesFor`) and what the tree says about every path asked (`noteIdsKeyed.notesFor`). The
 * gateway asks this on every keyed read; it was two function calls, `notesFor` the cycle's largest at about 2.2M.
 * Same reads, same answers; nothing is cached.
 */
import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { noteEntryValidator } from "./lib/noteIds/keyed";
import { copiesForPaths } from "./noteIds";
import { notesForPaths } from "./noteIdsKeyed";

export const lookup = internalQuery({
  args: { workspaceId: v.id("workspaces"), seen: v.array(v.string()), paths: v.array(v.string()) },
  returns: v.object({
    copies: v.array(
      v.object({ path: v.string(), key: v.string(), etag: v.union(v.string(), v.null()), keyEtag: v.union(v.string(), v.null()), fresh: v.boolean() }),
    ),
    keyed: v.boolean(),
    notes: v.array(noteEntryValidator),
    texHomes: v.array(v.object({ path: v.string(), owner: v.string() })),
  }),
  handler: async (ctx, { workspaceId, seen, paths }) => ({
    copies: seen.length === 0 ? [] : await copiesForPaths(ctx.db, workspaceId, seen),
    ...(await notesForPaths(ctx, workspaceId, paths)),
  }),
});
