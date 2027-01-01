/**
 * What is left of fast search: the row that names a workspace's old search database (D1), so the database can be read
 * once more and deleted.
 *
 * Nothing makes, fills or searches one any more (SUPA-93, 2027-01-01): a workspace's own objects answer its searches.
 * A database still holds a copy of that workspace's notes, so every door that released one still does: storage
 * disconnected or moved here, the workspace deleted in `account.ts`.
 */

import { v } from "convex/values";
import { internalQuery, query } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { requireUserId } from "./lib/fastSearchFns/helpers";
import { disableMeaningHandler } from "./lib/meaningFns/rows";
import {
  bindingForWorkspaceHandler,
  forgetIndexHandler,
  projectionTargetForWorkspaceHandler,
  releaseForStorageHandler,
} from "./lib/fastSearchFns/internal";
import { requireWorkspaceAccess } from "./lib/workspaceAuth";

/** For app builds from before 2027-01-01, which draw a progress bar for anything else. Goes at the next app release. */
export const status = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({ state: v.literal("on"), canChange: v.boolean() }),
  handler: async (ctx, args) => {
    await requireWorkspaceAccess(ctx, args.workspaceId, await requireUserId(ctx));
    return { state: "on" as const, canChange: false };
  },
});

/**
 * Both indexes over a bucket go when the bucket is disconnected or changed: each is a copy of its notes. Callers are
 * owner-gated and audit the event themselves.
 */
export const releaseForStorage = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({ releasing: v.boolean() }),
  handler: async (ctx, args) => {
    // Search by meaning's comes back by itself once storage is connected again, unless the owner had switched it off
    // (`MeaningOffReason`).
    await disableMeaningHandler(ctx, { workspaceId: args.workspaceId, reason: "storage" });
    return await releaseForStorageHandler(ctx, args);
  },
});

/** The row, for the release. */
export const bindingForWorkspace = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  handler: (ctx, args) => bindingForWorkspaceHandler(ctx, args),
});

/**
 * The database the gateway may still read the replay's old lines from (`apps/mcp/src/history/fromOldDatabase.js`), and
 * that the Messages backup's deletion empties. `null` for every other state.
 */
export const projectionTargetForWorkspace = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.union(
    v.null(),
    v.object({
      databaseId: v.string(),
      state: v.union(v.literal("backfilling"), v.literal("ready")),
    }),
  ),
  handler: (ctx, args) => projectionTargetForWorkspaceHandler(ctx, args),
});

/**
 * The release finished: the remote database is gone, so the row goes too. `historyCopied`: nothing is released, the
 * database's old replay lines are all in the workspace's own tables.
 */
export const forgetIndex = internalMutation({
  args: { workspaceId: v.id("workspaces"), historyCopied: v.optional(v.literal(true)) },
  handler: (ctx, args) => forgetIndexHandler(ctx, args),
});
