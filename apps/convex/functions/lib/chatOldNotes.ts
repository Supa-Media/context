/**
 * A group chat's own old notes, moving into its home (Sayo and Patrick, 2026-11-30, item 5;
 * `docs/decisions/texting-assistant/chat-homes.md`).
 *
 * Before homes, a chat bound to a workspace kept its memory as `tex/groups/chat-<12 hex>.md` and its voice as
 * `tex/groups/voice-<12 hex>.md` there, the hex the first twelve of `sha256(groupKey)`. `tex/groups` is sealed in every
 * workspace now, and an old note names nobody, so it opens to nobody until it is moved into its chat's home, where its
 * people open it, under the name the chat's carry reads (`Supa-Media/tex` `groupMemoryCarry.js`).
 *
 * The move is the ordinary cross-context one, marked `chatHome: {groupId, oldNote: true}`. While it is marked, every
 * pass re-derives that:
 *
 *  - the chat is the one named, and its home stands in the pin;
 *  - the source is not the pin, and `from` is exactly that chat's memory or voice note (its own key's hash);
 *  - the destination is the pin, and `to` is that note's name inside that chat's home, nothing else.
 *
 * The source is read through the note's own row token: the sealed folder opens to nobody by role, so the move first
 * names the chat's sponsor on that one note's row (a chat person, the account the move is recorded under), which the
 * chat homes' own client alone may do beneath the seal. Nothing else is opened, and nothing is deleted but by the move.
 * The workspace's one shared `playbook.md` is never moved: every chat bound there wrote it (Patrick, point 2).
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { CHAT_HOMES_FOLDER } from "@context/shared";
import { normalizeMovePath } from "./contextMoveAuthorize";
import { pinnedContextWorkspace } from "./pinnedContext";
import { chatHomeOf } from "./textGroupHome";
import { liveNodeAt } from "./nodes/paths";
import { setAccessRow } from "./nodes/setAccess";
import { CHAT_HOMES_CLIENT_ID } from "./nodes/sealedChats";

const OLD_NOTE = /^tex\/groups\/((?:chat|voice)-[0-9a-f]{12}\.md)$/;

/** The first twelve hex of `sha256(groupKey)`: how a chat's old notes are named. */
export async function oldNoteHash(groupKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(groupKey));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 12);
}

/** The note's name when `path` is one of this chat's own old notes; null for any other path or chat. */
export async function ownOldNote(chat: Doc<"textGroups">, path: string): Promise<string | null> {
  const match = OLD_NOTE.exec(normalizeMovePath(path));
  if (match === null || typeof chat.groupKey !== "string") return null;
  const name = match[1]!;
  return name.endsWith(`-${await oldNoteHash(chat.groupKey)}.md`) ? name : null;
}

/** Who an old note's move is recorded under, and named on its row to read it: the chat's sponsor, else its binder. */
function moverOf(chat: Doc<"textGroups">): Id<"users"> | null {
  return chat.sponsorId ?? chat.boundBy ?? null;
}

type MoveAccess = { scope: "private" | "team"; grantedNames: string[] };

/** What an old note's move may do on this pass, or null when the row is not exactly this chat's note into its home. */
export async function oldNoteMoveAccess(
  ctx: QueryCtx,
  row: { sourceWorkspaceId: Id<"workspaces">; destinationWorkspaceId: Id<"workspaces">; from: string; to: string; chatHome: { groupId: Id<"textGroups"> } },
): Promise<{ source: MoveAccess; destination: MoveAccess } | null> {
  const chat = await ctx.db.get(row.chatHome.groupId);
  if (chat === null) return null;
  const pinned = await pinnedContextWorkspace(ctx);
  if (pinned === null || row.destinationWorkspaceId !== pinned._id || row.sourceWorkspaceId === pinned._id) return null;
  const name = await ownOldNote(chat, row.from);
  if (name === null) return null;
  const home = await chatHomeOf(ctx, chat._id);
  if (home === null || home.workspaceId !== pinned._id || normalizeMovePath(row.to) !== `${home.folder}/${name}`) return null;
  const source = await liveNodeAt(ctx.db, row.sourceWorkspaceId, normalizeMovePath(row.from));
  // Before the first pass the note is there with its own token; once moved, the source has nothing left to read.
  const noteToken = source?.noteId === undefined ? [] : [`#${source.noteId}`, `#${source.noteId}!edit`];
  const homeToken = `#${home.noteId}`;
  return {
    source: { scope: "private", grantedNames: noteToken },
    destination: { scope: "private", grantedNames: [homeToken, `${homeToken}!edit`] },
  };
}

export type OldNoteRefusal = "NO_CHAT" | "NOT_OWN" | "NO_PIN" | "NO_HOME" | "NO_ACTOR" | "NO_ROW" | "ROW_REFUSED";

/**
 * The move row for one of a chat's old notes in `workspaceId`, its row first naming the mover so the move can read it.
 * Answers the row's id, or the fixed reason it can't be made. The caller looks for one of this note already moving.
 */
export async function openOldNoteMove(
  ctx: MutationCtx,
  chat: Doc<"textGroups">,
  workspaceId: Id<"workspaces">,
  path: string,
): Promise<{ moveId: Id<"contextMoves"> } | { refused: OldNoteRefusal }> {
  const name = await ownOldNote(chat, path);
  if (name === null) return { refused: "NOT_OWN" };
  const pinned = await pinnedContextWorkspace(ctx);
  if (pinned === null || pinned._id === workspaceId) return { refused: "NO_PIN" };
  const home = await chatHomeOf(ctx, chat._id);
  if (home === null) return { refused: "NO_HOME" };
  const mover = moverOf(chat);
  if (mover === null) return { refused: "NO_ACTOR" };
  const from = normalizeMovePath(path);
  const row = await liveNodeAt(ctx.db, workspaceId, from);
  if (row === null || row.kind !== "file") return { refused: "NO_ROW" };
  const named = await setAccessRow(ctx, {
    workspaceId,
    path: from,
    base: "private",
    grantees: [{ kind: "user", userId: mover, role: "edit" }],
    actor: { userId: mover, role: "owner", clientId: CHAT_HOMES_CLIENT_ID },
  });
  if (!named.ok) return { refused: "ROW_REFUSED" };
  const now = Date.now();
  const moveId = await ctx.db.insert("contextMoves", {
    sourceWorkspaceId: workspaceId,
    destinationWorkspaceId: pinned._id,
    actorUserId: mover,
    from,
    to: `${home.folder}/${name}`,
    status: "moving",
    movedObjects: 0,
    movedBytes: 0,
    skipped: [],
    chatHome: { groupId: chat._id, oldNote: true },
    createdAt: now,
    updatedAt: now,
  });
  return { moveId };
}

/** Whether `path` is under the chat homes folder: what `functions/chatNotesMove.ts` lists in each workspace. */
export const OLD_NOTES_ROOT = `${CHAT_HOMES_FOLDER}/`;
