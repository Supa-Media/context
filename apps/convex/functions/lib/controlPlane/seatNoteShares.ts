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
import { forwardedSince, ledgerOf, ledgerRows } from "../smallData/forwarding";
import { isLive } from "../shares/standing";
import { getMembership } from "../workspaceAuth";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

const SHARE_LIMIT = 1000;

/** What a link would name to open the note, each by its id and its path: the note, the folders above it and the notes that link to it. By the object, or `null` when a row there names somebody outside or nothing can say. */
export async function insideByRows(ctx: ActionCtx, workspaceId: string, path: string): Promise<string[] | null> {
  try {
    const object = consoleWorkspaceClient(ctx, workspaceId as Id<"workspaces">, { caller: "seatNoteShares" });
    const answer = (await object?.grantFacts.outside(path)) as { outside?: boolean; ids?: unknown } | undefined;
    return answer?.outside === false && Array.isArray(answer.ids) ? answer.ids.map(String) : null;
  } catch {
    return null;
  }
}

/** Whether a live link, a share by name, or the published website opens the note to somebody outside. `ids` is `insideByRows`'s answer. */
export async function linkedOutside(ctx: QueryCtx, workspaceId: Id<"workspaces">, path: string, ids: readonly string[]): Promise<boolean> {
  // A page of the site, or a note a page's `folder:` published.
  const page = await ctx.db.query("websiteRouteIndex").withIndex("by_workspace_object", (q) => q.eq("workspaceId", workspaceId).eq("objectKey", path)).first();
  if (page !== null) return true;
  const shares = await ctx.db
    .query("noteShares")
    .withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "active"))
    .take(SHARE_LIMIT + 1);
  if (shares.length > SHARE_LIMIT) return true;
  const now = Date.now();
  const named = new Set(ids);
  let ledger: ReturnType<typeof ledgerOf> | undefined;
  /** A share names its entry by the id it was stamped with, by its path, or, until it has an id, by where that path went since. */
  const covers = async (share: Doc<"noteShares">): Promise<boolean> => {
    if (named.has(share.entryPath.replace(/\/+$/, ""))) return true;
    if (share.entryNoteId !== undefined) return named.has(share.entryNoteId);
    ledger ??= ledgerOf(await ledgerRows(ctx.db, workspaceId));
    const moved = forwardedSince(ledger, share.entryPath, share.createdAt);
    return moved !== null && named.has(moved.replace(/\/+$/, ""));
  };
  for (const share of shares) {
    if (!isLive(share, now) || share.recipientKind === "members" || !(await covers(share))) continue;
    if (share.recipientKind !== "name" && share.recipientKind !== "email") return true;
    const userId = await resolveAddressedUser(ctx, { kind: share.recipientKind, value: share.recipient });
    if (userId === null || (await getMembership(ctx, workspaceId, userId)) === null) return true;
  }
  return false;
}
