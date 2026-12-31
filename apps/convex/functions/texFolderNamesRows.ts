/**
 * Which workspaces are personal, a page at a time, for the Tex history shape report (`texHistoryShape.ts`). Reads no
 * credential, so it stays out of the decrypt-capable list.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";

const DEFAULT_PAGE = 25;

/** One page of personal workspaces, and where the next page starts. */
export const personalPage = internalQuery({
  args: { cursor: v.optional(v.string()), limit: v.optional(v.number()) },
  returns: v.object({ workspaceIds: v.array(v.id("workspaces")), seen: v.number(), cursor: v.string(), done: v.boolean() }),
  handler: async (ctx, { cursor, limit }) => {
    const page = await ctx.db.query("workspaces").paginate({ cursor: cursor ?? null, numItems: limit ?? DEFAULT_PAGE });
    const workspaceIds = page.page.filter((row) => row.kind === "personal").map((row) => row._id);
    return { workspaceIds, seen: page.page.length, cursor: page.continueCursor, done: page.isDone };
  },
});
