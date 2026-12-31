import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";

/**
 * Whether the workspace's notes live in its object, recorded with its first storage. One with no storage yet has none
 * to ask: it has no folders, and what it is told is that storage is not connected.
 */
export async function onObject(ctx: Pick<ActionCtx, "runQuery">, workspaceId: Id<"workspaces">): Promise<boolean> {
  return (await ctx.runQuery(internal.functions.workspaceObjectsRows.homeOf, { workspaceId })) === "object";
}
