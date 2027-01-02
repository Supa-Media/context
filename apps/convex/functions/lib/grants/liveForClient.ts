/**
 * One client's live grants for a person in a workspace, oldest first.
 *
 * Every mint asks this before it reuses a row. Read through `by_workspace_user` it took every grant the person ever
 * held there, revoked ones included, which nothing sweeps: the texting mint alone was a third of a day's database
 * reads on the Convex bill (usage export, 2027-01-01).
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";

/** Each mint reuses a row whose token ran out, so a client holds a handful; this only keeps the read bounded. */
const MAX_LIVE = 1_000;

export async function liveGrantsForClient(
  ctx: QueryCtx,
  held: { workspaceId: Id<"workspaces">; userId: Id<"users">; clientId: string },
): Promise<Doc<"oauthGrants">[]> {
  return await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user_client_status", (q) =>
      q.eq("workspaceId", held.workspaceId).eq("userId", held.userId).eq("clientId", held.clientId).eq("status", "active"),
    )
    .take(MAX_LIVE);
}
