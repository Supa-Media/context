/**
 * What Convex still has to carry to a workspace's object: its old rows, once, as it opens (`workspaceObjectsMove.ts`),
 * and a cleared storage binding, whenever what the kept one is made of changes (`workspaceObjectBinding.ts`). Nothing
 * else goes this way: who may see a note, and every name, is the object's own to change.
 */

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type DatabaseReader } from "../_generated/server";
import { rowsAfter } from "./lib/nodes/paths";
import { internalMutation } from "./lib/rowWatch/mutations";
import { objectRowOf } from "./lib/workspaceObjects/rows";

/** Rows one page carries to an object. */
const PAGE_ROWS = 500;
/** More workspaces than there are. */
const MAX_WORKSPACES = 4000;

/** One page of a workspace's live rows, for an object that is not its notes' home yet (`workspaceObjectsMove.ts` `openNotes`). */
export const page = internalQuery({
  args: { workspaceId: v.id("workspaces"), after: v.optional(v.string()), readAt: v.number() },
  handler: async (ctx, { workspaceId, after, readAt }) => {
    const found = await rowsAfter(ctx.db, workspaceId, "", after, PAGE_ROWS);
    const rows = found.flatMap((doc) => {
      const row = objectRowOf(doc, readAt);
      return row === null ? [] : [row];
    });
    return { rows, after: found.length < PAGE_ROWS ? null : found[found.length - 1].path };
  },
});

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

