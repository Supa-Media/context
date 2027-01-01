import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";

/** Whether the workspace's notes live in a real object. One nobody can say of goes to the real code. */
export async function homeIsObject(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  try {
    return (await ctx.runQuery(internal.functions.workspaceObjectsRows.homeOf, { workspaceId })) === "object";
  } catch {
    return true;
  }
}
