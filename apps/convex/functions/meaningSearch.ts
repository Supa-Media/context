/** The owner's search by meaning switch. The workspace object holds the index. */

import { v } from "convex/values";
import { internalQuery, query } from "../_generated/server";
import { mutation } from "./lib/rowWatch/mutations";
import { meaningStatusHandler, setMeaningSearchHandler } from "./lib/meaningFns/settings";
import { meaningRowFor } from "./lib/meaningFns/rows";

/** The gateway checks the switch before serving a search. An absent or disabled row means off. */
export const meaningOnForWorkspace = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const row = await meaningRowFor(ctx, args.workspaceId);
    if (row === null || !row.enabled || row.optedOut === true) return false;
    return row.status !== "releasing" && row.status !== "off";
  },
});

const meaningStatusValidator = v.object({
  state: v.union(
    v.literal("on"),
    v.literal("preparing"),
    v.literal("waiting"),
    v.literal("failed"),
    v.literal("off"),
  ),
  canChange: v.boolean(),
  // Owner only: a census of notes, private ones included.
  notesIndexed: v.optional(v.number()),
  notesPending: v.optional(v.number()),
});

/** What the Settings card shows. Any member may read it; the counts are the owner's. */
export const status = query({
  args: { workspaceId: v.id("workspaces") },
  returns: meaningStatusValidator,
  handler: (ctx, args) => meaningStatusHandler(ctx, args),
});

/** The owner's switch. An explicit off survives a storage change. */
export const set = mutation({
  args: { workspaceId: v.id("workspaces"), on: v.boolean() },
  returns: meaningStatusValidator,
  handler: (ctx, args) => setMeaningSearchHandler(ctx, args),
});
