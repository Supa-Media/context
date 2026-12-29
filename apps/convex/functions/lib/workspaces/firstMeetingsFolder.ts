import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { refreshSnapshot } from "../nodes/accessBackfill";
import { insertFolder } from "../nodes/rowMove";

/** Same transaction as the first binding. keyIfBornEmpty proved that there
 * are no rows, tree or prior copy state. Never adopt a folder by its name. */
export async function firstMeetingsFolder(ctx: MutationCtx, workspaceId: Id<"workspaces">, fresh: boolean, now: number) {
  const workspace = await ctx.db.get(workspaceId);
  if (!workspace?.meetingsSetupPending) return;
  await ctx.db.patch(workspaceId, { meetingsSetupPending: undefined });
  if (!fresh || workspace.kind !== "personal" || workspace.meetingsFolder !== undefined) return;
  const grant = await ctx.db.query("nodeAccess").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).first();
  if (grant) return;
  const path = "meetings";
  await ctx.db.patch(workspaceId, { meetingsFolder: path });
  const id = await insertFolder(ctx, workspaceId, path, undefined, now);
  await ctx.db.patch(id, { access: { base: "private" } });
  await refreshSnapshot(ctx, workspaceId);
}
