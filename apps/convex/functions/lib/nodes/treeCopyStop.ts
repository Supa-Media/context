/**
 * Whether Convex's `nodes` and access rows say nothing about a workspace. They do not once its notes live in its
 * workspace object: the object holds the tree and the access rows, and Convex keeps no copy of them
 * (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Convex keeps no copy"). A reader asks the object,
 * and where it cannot answer the read fails; nothing falls back to the rows left here.
 */

import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";

export async function copyStale(ctx: Pick<QueryCtx, "db">, workspaceId: Id<"workspaces">): Promise<boolean> {
  try {
    if (!workspaceId) return true;
    const held = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    if (held === null) return (await ctx.db.get(workspaceId)) === null;
    return held.home === "object";
  } catch {
    // An ambiguous home cannot authorize a read of the rows left here.
    return true;
  }
}
