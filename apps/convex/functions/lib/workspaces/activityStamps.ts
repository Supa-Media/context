/**
 * A workspace's activity stamps, read and written on their own row (`workspaceActivity`).
 *
 * Kept off the `workspaces` row because they change on nearly every write, and every query that read the
 * workspace row re-ran on each change (see the table's comment in `lib/schema/workspaces.ts`). A row written
 * before the move still carries its stamps on the workspace itself, so a reader takes the later of the two.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { DatabaseReader } from "../../../_generated/server";

export interface ActivityStamps {
  activityAt?: number;
  activityTeamAt?: number;
}

/** The workspace's `workspaceActivity` row, or `null` before its first stamp since the move. */
export async function activityRowOf(
  db: DatabaseReader,
  workspaceId: Id<"workspaces">,
): Promise<Doc<"workspaceActivity"> | null> {
  return await db
    .query("workspaceActivity")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

function later(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

/** The stamps as they stand: the later of the side row's and the workspace row's legacy fields. */
export function stampsOf(
  workspace: Pick<Doc<"workspaces">, "activityAt" | "activityTeamAt">,
  row: ActivityStamps | null,
): ActivityStamps {
  return {
    activityAt: later(workspace.activityAt, row?.activityAt),
    activityTeamAt: later(workspace.activityTeamAt, row?.activityTeamAt),
  };
}

/** `stampsOf`, reading the side row. */
export async function activityStampsOf(
  db: DatabaseReader,
  workspace: Pick<Doc<"workspaces">, "_id" | "activityAt" | "activityTeamAt">,
): Promise<ActivityStamps> {
  return stampsOf(workspace, await activityRowOf(db, workspace._id));
}
