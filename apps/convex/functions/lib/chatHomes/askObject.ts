/**
 * A group chat's home, asked of the workspace object that holds it (`ws.write.chatHome`,
 * `apps/mcp/src/workspaceStore/chatHomeWrite.js`): the folders, exactly the chat's people on them, and whose the words
 * are. This deployment keeps no folder and no grant of its own for a home, only its words, its people and the token the
 * object answers (`textGroups.homeWords`, `homeUsers`, `homeNote`).
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

/** What a home is asked to be. `people` are account ids; `at` only rises for one chat, and the object refuses an older ask. */
export interface HomeAsk {
  pinned: Id<"workspaces">;
  words: string;
  chat: string;
  people: Id<"users">[];
  at: number;
  folders: string[];
  /** The chat had this home before: words the object knows no chat for are its own to take up. */
  standing: boolean;
  actor: { userId: Id<"users"> };
}

/** The home's token, a refusal by its code, or `null` when the object did not answer. */
export type HomeAnswer = { ok: true; noteId: string | null } | { ok: false; code: string } | null;

/** How long somebody waiting for Tex waits for the object. */
const ANSWER_MS = 4_000;

export async function askHome(ctx: ActionCtx, { pinned, ...ask }: HomeAsk): Promise<HomeAnswer> {
  const client = consoleWorkspaceClient(ctx, pinned, { caller: "chatHome", timeoutMs: ANSWER_MS });
  if (client === null) return null;
  try {
    const answer = (await client.write.chatHome(ask)) as { ok?: unknown; code?: unknown; noteId?: unknown } | null;
    if (answer?.ok === true) return { ok: true, noteId: typeof answer.noteId === "string" ? answer.noteId : null };
    return typeof answer?.code === "string" ? { ok: false, code: answer.code } : null;
  } catch {
    return null;
  }
}
