/**
 * A guest chat's own folder moving into that chat's own home (owner-approved, 2026-10-31; guest mode is retired).
 *
 * The cross-context move engine (`functions/contextMoves.ts`) authorizes a person: owner of the source, editor of the
 * destination, asked again on every pass. A chat is not a person, and the pinned workspace refuses every move into a
 * home (`chatHomesMoveRefused`, and a sealed path is seen by name alone). So this one move has a marker on its row,
 * `chatHome: {groupId}`, and while it is set the roles are replaced by a check of the database, on every pass:
 *
 *  - the source is the workspace the chat is bound to, and `from` is the chat's guest folder;
 *  - the destination is the vouched pinned workspace (`pinnedContextWorkspace`), and `to` is that chat's own home;
 *  - nothing else. Another chat's folder, another path, another home or another workspace is `null`, and the move stops.
 *
 * Nothing but `openChatHomeMove` sets the marker: it is only called from an internal mutation, `openMove` (the
 * console's and the gateway route's) has no such argument, and `reopenMove` refuses a row that carries it.
 *
 * The destination is read at the home's own scope: private, plus the home's row tokens. The path is sealed, so a role
 * opens nothing there and the tokens open exactly this home, which is also why arrivals land sealed.
 */

import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { normalizeMovePath } from "./contextMoveAuthorize";
import { pinnedContextWorkspace } from "./pinnedContext";
import { chatHomeOf } from "./textGroupHome";
import { oldNoteMoveAccess } from "./chatOldNotes";

export type MoveAccess = { scope: "private" | "team"; grantedNames: string[] };

type MoveEnds = {
  sourceWorkspaceId: Id<"workspaces">;
  destinationWorkspaceId: Id<"workspaces">;
  from: string;
  to: string;
};

/**
 * What a chat-home move may do, or `null` when the row is not exactly that chat's folder into that chat's home.
 * Re-derived from the chat's row, the pin and the home's row; nothing the move row says is taken on trust but the
 * chat it names.
 */
export async function chatHomeMoveAccess(
  ctx: QueryCtx,
  row: MoveEnds & { chatHome: { groupId: Id<"textGroups">; oldNote?: boolean } },
): Promise<{ source: MoveAccess; destination: MoveAccess } | null> {
  // One of the chat's own old notes into its home: its own checks (`chatOldNotes.ts`), never a guest folder's.
  if (row.chatHome.oldNote === true) return await oldNoteMoveAccess(ctx, row);
  const chat = await ctx.db.get(row.chatHome.groupId);
  if (chat === null || chat.workspaceId === undefined || chat.guestFolder === undefined) return null;
  if (row.sourceWorkspaceId !== chat.workspaceId) return null;
  if (normalizeMovePath(row.from) !== normalizeMovePath(chat.guestFolder)) return null;
  const pinned = await pinnedContextWorkspace(ctx);
  if (pinned === null || row.destinationWorkspaceId !== pinned._id || row.sourceWorkspaceId === pinned._id) return null;
  const home = await chatHomeOf(ctx, chat._id);
  if (home === null || home.workspaceId !== pinned._id) return null;
  if (normalizeMovePath(row.to) !== home.folder) return null;
  const token = `#${home.noteId}`;
  return {
    source: { scope: "private", grantedNames: [] },
    destination: { scope: "private", grantedNames: [token, `${token}!edit`] },
  };
}

