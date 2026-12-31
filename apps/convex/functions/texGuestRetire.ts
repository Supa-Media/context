/**
 * Retiring Tex's guest chats (the owner, 2026-10-31; `docs/decisions/texting-assistant.md`).
 *
 * A guest chat kept its notes in a folder of its own, `tex/chats/<words>/`, in the workspace it was bound to. Guest
 * mode is gone, and a chat with people who aren't all here is answered from its home, `tex/groups/<words>/` in the
 * pinned workspace. So each such chat's whole folder, the notes its members wrote in it included, is moved into its
 * home, and the chat's guest fields, group members and phone numbers are cleared once the move is done.
 *
 * The move is the ordinary cross-context one (`functions/contextMoves.ts`: its batches, its conflict handling, its
 * resumability), started by the system for the chat and marked so (`lib/contextMoveChatHome.ts`). Run from the
 * `Tex guest chats retire` workflow: first with `dryRun` (counts only, nothing written), then for real, paging with the
 * cursor until `finished`. The answer is counts and fixed codes only, never a path, a name or a key: this repository
 * is public, and so is that job's log. Running it again is safe: a chat with a move under way is left to it, a failed
 * move is picked up where it stopped, and a chat that is retired is no longer a guest chat to find.
 * Internal only, so only the workflow's own deploy key can start it.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { chatHomeMoveAccess } from "./lib/contextMoveChatHome";
import { normalizeMovePath } from "./lib/contextMoveAuthorize";
import { clearGuests } from "./lib/textGroupGuests";


const accessValidator = v.object({ scope: v.union(v.literal("private"), v.literal("team")), grantedNames: v.array(v.string()) });

/**
 * What a chat's move may do on this pass, or `null` when its row is not exactly the chat's folder into the chat's
 * home. The engine asks this on every pass in place of a person's roles.
 */
export const chatHomeAccess = internalQuery({
  args: { moveId: v.id("contextMoves") },
  returns: v.union(v.null(), v.object({ source: accessValidator, destination: accessValidator })),
  handler: async (ctx, { moveId }) => {
    const row = await ctx.db.get(moveId);
    if (row === null || row.chatHome === undefined) return null;
    return await chatHomeMoveAccess(ctx, { ...row, chatHome: row.chatHome });
  },
});

/** The chat's folder is in its home: guest mode's fields, people and numbers go. Only for the chat the move is for. */
export const finishChat = internalMutation({
  args: { moveId: v.id("contextMoves") },
  returns: v.null(),
  handler: async (ctx, { moveId }) => {
    const row = await ctx.db.get(moveId);
    if (row === null || row.chatHome === undefined || row.chatHome.oldNote === true) return null;
    const chat = await ctx.db.get(row.chatHome.groupId);
    if (chat === null || chat.guestFolder === undefined) return null;
    if (normalizeMovePath(chat.guestFolder) !== row.from || chat.workspaceId !== row.sourceWorkspaceId) return null;
    await clearGuests(ctx, chat);
    return null;
  },
});

