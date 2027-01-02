/**
 * Whether a note is open only to this workspace's members.
 *
 * A seat run answers in the asking note. When that note is shared with someone outside the workspace, by name or by
 * link, the run does not start and its answer is not written. The workspace object holds who its rows name and its
 * links, and says so (`apps/mcp/src/workspaceStore/namedHere.js` `outsideHere`); the website's pages are rows here. Anything that cannot be
 * confirmed as workspace-only counts as shared outside.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

/** What a link would name to open the note, each by its id and its path: the note, the folders above it and the notes that link to it. By the object, or `null` when a row or a link there reaches somebody outside or nothing can say. */
export async function insideByRows(ctx: ActionCtx, workspaceId: string, path: string): Promise<string[] | null> {
  try {
    const object = consoleWorkspaceClient(ctx, workspaceId as Id<"workspaces">, { caller: "seatNoteShares" });
    const answer = (await object?.grantFacts.outside(path, true)) as { outside?: boolean; ids?: unknown; linked?: boolean | null } | undefined;
    // A link that can't be told of counts as one.
    return answer?.outside === false && answer.linked === false && Array.isArray(answer.ids) ? answer.ids.map(String) : null;
  } catch {
    return null;
  }
}

/** Whether the published website opens the note to somebody outside: a page of it, or a note a page's `folder:` published. */
export async function linkedOutside(ctx: QueryCtx, workspaceId: Id<"workspaces">, path: string): Promise<boolean> {
  return (await ctx.db.query("websiteRouteIndex").withIndex("by_workspace_object", (q) => q.eq("workspaceId", workspaceId).eq("objectKey", path)).first()) !== null;
}
