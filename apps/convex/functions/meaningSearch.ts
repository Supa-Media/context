/**
 * Search by meaning, per workspace: the row that says whether it is on, and
 * the internal steps that set its index up and tear it down.
 *
 * Decided by the owner on 2026-10-07: build it, for the free plan and Premium.
 * The reasoning and the shape are in `docs/decisions/search/meaning-search.md`;
 * the index's wire is `lib/vectorize.ts`; what goes into it is decided in the
 * gateway (`apps/mcp/src/search/meaning/`).
 *
 * On for everyone (the owner's call, 2026-10-07). The workspace object answers
 * it; what is here is the owner's switch and the teardown of the old
 * per-workspace index. The switch (`status`, `set`) is the only public surface; their off sticks.
 */

import { v } from "convex/values";
import { internalQuery, query } from "../_generated/server";
import { internalMutation, mutation } from "./lib/rowWatch/mutations";
import { meaningStatusHandler, setMeaningSearchHandler } from "./lib/meaningFns/settings";
import { disableMeaningHandler, forgetMeaningIndexHandler, meaningRowFor } from "./lib/meaningFns/rows";

/** The row, for the provisioner. Internal: it names an index. */
export const indexForWorkspace = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    const row = await meaningRowFor(ctx, args.workspaceId);
    if (row === null) return null;
    return { enabled: row.enabled, status: row.status, indexName: row.indexName };
  },
});

/**
 * Whether the owner's switch for search by meaning is on here, whatever the
 * Vectorize index's health: the gateway answers meaning from a workspace
 * object's own index wherever this is true (`apps/mcp/src/search/meaning/serve.js`
 * `meaningSearchable`). On means a row turned on and not opted out or being
 * released; a failed or provisioning row is still on. No row is off: the
 * rollout has not reached it. Carries no name and no credential.
 */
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

/** The owner's switch. Off deletes the index and sticks; on builds it again. */
export const set = mutation({
  args: { workspaceId: v.id("workspaces"), on: v.boolean() },
  returns: meaningStatusValidator,
  handler: (ctx, args) => setMeaningSearchHandler(ctx, args),
});

export const disable = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    // See `MeaningOffReason`. Absent is a workspace being deleted.
    reason: v.optional(v.union(v.literal("owner"), v.literal("storage"), v.literal("workspace"))),
  },
  returns: v.object({ releasing: v.boolean() }),
  handler: (ctx, args) => disableMeaningHandler(ctx, args),
});

export const forgetIndex = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await forgetMeaningIndexHandler(ctx, args);
    return null;
  },
});

