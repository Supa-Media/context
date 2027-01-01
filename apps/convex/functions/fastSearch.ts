/**
 * What is left of fast search: the row that names a workspace's old search database (D1), so the database can be
 * deleted.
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
  releaseEveryOldIndexHandler,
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
 *
 * `every` is the staff job's (`.github/workflows/old-search-copies.yml`): all of them, in every workspace, counted or
 * deleted for good. It has to be said, so a call that lost its workspace id deletes nothing.
 */
export const releaseForStorage = internalMutation({
  // One or the other, checked below: an exported function's args have to be one object (`registeredArgs.test.ts`).
  args: { workspaceId: v.optional(v.id("workspaces")), every: v.optional(v.union(v.literal("count"), v.literal("delete"))) },
  returns: v.union(
    v.object({ releasing: v.boolean() }),
    v.object({
      databases: v.number(),
      meaningIndexes: v.number(),
      rowsOnly: v.number(),
      keptForHistory: v.number(),
      keptNotOurs: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const { workspaceId, every } = args;
    if (every !== undefined && workspaceId === undefined) return await releaseEveryOldIndexHandler(ctx, { remove: every === "delete" });
    if (workspaceId === undefined || every !== undefined) throw new Error("Name one workspace, or say every.");
    // Search by meaning's comes back by itself once storage is connected again, unless the owner had switched it off
    // (`MeaningOffReason`).
    await disableMeaningHandler(ctx, { workspaceId, reason: "storage" });
    return await releaseForStorageHandler(ctx, { workspaceId });
  },
});

/** The row, for the release and for the Messages backup's deletion. */
export const bindingForWorkspace = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  handler: (ctx, args) => bindingForWorkspaceHandler(ctx, args),
});

/** The release finished: the remote database is gone, so the row goes too. */
export const forgetIndex = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  handler: (ctx, args) => forgetIndexHandler(ctx, args),
});
