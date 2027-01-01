/** Clear a workspace object's storage binding when the kept one changes (`workspaceObjectBinding.ts`). */

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type DatabaseReader } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";

/** More workspaces than there are. */
const MAX_WORKSPACES = 4000;

async function homeRow(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<Doc<"workspaceObjectHomes"> | null> {
  return await db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

/** When the newest change this workspace's object has not cleared for was written, or `null` when none waits. */
export const pending = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.union(v.null(), v.number()),
  handler: async (ctx, { workspaceId }) => (await homeRow(ctx.db, workspaceId))?.bindingClearDue ?? null,
});

/** The object cleared its copy for the change at `at`. A change made since keeps its own mark. */
export const ack = internalMutation({
  args: { workspaceId: v.id("workspaces"), at: v.number() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, at }) => {
    const home = await homeRow(ctx.db, workspaceId);
    if (home?.bindingClearDue === at) await ctx.db.patch(home._id, { bindingClearDue: undefined });
    return null;
  },
});

/** Workspaces whose object still owes a cleared binding from before `before`: every try of its own failed or was lost. */
export const stale = internalQuery({
  args: { before: v.number() },
  returns: v.array(v.id("workspaces")),
  handler: async (ctx, { before }) =>
    (await ctx.db.query("workspaceObjectHomes").take(MAX_WORKSPACES)).filter((home) => home.bindingClearDue !== undefined && home.bindingClearDue < before).map((home) => home.workspaceId),
});

