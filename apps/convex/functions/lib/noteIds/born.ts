/**
 * What a workspace's first storage binding records about it.
 *
 * Its notes are written at their id keys and live in its workspace object from
 * the start. A bucket the person brings may already hold files, and those are
 * not picked up: nothing written outside the app is.
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { gatewayReachable } from "../workspaceObjects/door";

/** Records a workspace's object as its home at its first storage; whether there is one to open. */
export async function bornOnObject(ctx: MutationCtx, workspaceId: Id<"workspaces">, now: number): Promise<boolean> {
  const workspace = await ctx.db.get(workspaceId);
  // One hosted on somebody's computer has no object of ours, unless its owner asked for one to move into
  // (`lib/workspaces/cloudRoom.ts`), and a deployment with no gateway has none at all.
  const onAMac = workspace?.localServerHash !== undefined && workspace.localCloudAt === undefined;
  if (workspace === null || onAMac || !gatewayReachable()) return false;
  const record = await ctx.db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  // Storage connected again: its notes are where they were.
  if (record?.home === "object") return true;
  if (record === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: now, backfilledAt: now });
  // A record from before there was storage says only how far its access had got.
  else await ctx.db.patch(record._id, { home: "object", since: now, backfilledAt: now });
  return true;
}
