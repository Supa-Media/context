/**
 * Whether a note is open only to this workspace's members.
 *
 * A seat run answers in the asking note. When that note is shared with someone outside the workspace, by name or by
 * link, the run does not start and its answer is not written. The workspace object holds who its rows name, and says
 * so (`apps/mcp/src/workspaceStore/namedHere.js` `outsideHere`); the links are rows here. Anything that cannot be
 * confirmed as workspace-only counts as shared outside.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { resolveAddressedUser } from "../identities";
import { isLive } from "../shares/standing";
import { getMembership } from "../workspaceAuth";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

const SHARE_LIMIT = 1000;

/** The ids of the note and the folders above it, by the object, or `null` when a row there names somebody outside or nothing can say. */
export async function insideByRows(ctx: ActionCtx, workspaceId: string, path: string): Promise<string[] | null> {
  try {
    const object = consoleWorkspaceClient(ctx, workspaceId as Id<"workspaces">, { caller: "seatNoteShares" });
    const answer = (await object?.grantFacts.outside(path)) as { outside?: boolean; ids?: unknown } | undefined;
    return answer?.outside === false && Array.isArray(answer.ids) ? answer.ids.map(String) : null;
  } catch {
    return null;
  }
}

/** Whether `share` is for the note: by the id it was stamped with, and by its path until it has one. */
function covers(share: Doc<"noteShares">, path: string, ids: readonly string[]): boolean {
  if (share.entryNoteId !== undefined) return ids.includes(share.entryNoteId);
  return share.entryPath === path || (share.entryKind === "folder" && path.startsWith(`${share.entryPath.replace(/\/+$/, "")}/`));
}

/** Whether a live link, or a share by name, opens the note to somebody outside. `ids` is `insideByRows`'s answer. */
export async function linkedOutside(ctx: QueryCtx, workspaceId: Id<"workspaces">, path: string, ids: readonly string[]): Promise<boolean> {
  const shares = await ctx.db
    .query("noteShares")
    .withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "active"))
    .take(SHARE_LIMIT + 1);
  if (shares.length > SHARE_LIMIT) return true;
  const now = Date.now();
  for (const share of shares) {
    if (!isLive(share, now) || share.recipientKind === "members" || !covers(share, path, ids)) continue;
    if (share.recipientKind !== "name" && share.recipientKind !== "email") return true;
    const userId = await resolveAddressedUser(ctx, { kind: share.recipientKind, value: share.recipient });
    if (userId === null || (await getMembership(ctx, workspaceId, userId)) === null) return true;
  }
  return false;
}
