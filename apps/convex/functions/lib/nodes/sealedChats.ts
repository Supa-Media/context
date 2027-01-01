/**
 * Group Tex's chat homes in the pinned workspace, sealed from every role there (decided by the owner, 2026-10-31;
 * `docs/decisions/texting-assistant/chat-homes.md`).
 *
 * Each group chat Tex is in keeps its home at `tex/groups/<words>/` in `@context-lc` (`CHAT_HOMES_FOLDER`), named
 * for the people in the chat. The pinned workspace is Context's own, so an ordinary private folder there would be
 * read by the people who run it. The owner asked for the folder to be sealed instead: what is under it is seen only
 * through a row token somebody was named on, and never through a role, an owner's included.
 *
 * Three pieces make that hold:
 *
 *  - **The rule** (`withSealedChats`): the folder renders as `SEALED` for every audience, and `canSee` answers a
 *    sealed path by name alone, before scope (`lib/privacy.ts`, mirrored in the gateway's engine). Every read,
 *    write, move, trash and search that asks `canSee` is closed to a role by that one line.
 *  - **Only people open it**: beneath the folder a grant reaches only a person, by account or by email. `members`,
 *    `accounts` and a group are each a role in the pinned workspace by another name, and are dropped.
 *  - **Only Tex changes it** (the workspace's object, `apps/mcp/src/workspaceStore/accessWrite.js`): setting access at or beneath the folder, or moving, renaming or
 *    trashing it or anything around it, is refused to everyone but the chat homes' own client. Its path never
 *    changes, so the rule is a path and needs no flag on a row.
 */

import { CHAT_HOMES_FOLDER, PINNED_CONTEXT_SLUG } from "@context/shared";
import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { foldPath } from "../privacy";
import type { AccessRow } from "./rowAccess";

/** The client the chat homes are kept under; the only actor let through. */
export const CHAT_HOMES_CLIENT_ID = "context_chat_homes";

/**
 * Whether this workspace holds the chat homes: the pinned workspace, by its name. It decides where a home is made
 * and where a home's routines and keys are looked for. The seal itself is drawn in every workspace (`withSealedChats`).
 */
export async function sealsChatHomes(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  // By the name alone, vouched for or not: a workspace that merely holds the name is sealed too, which only narrows.
  const workspace = await ctx.db.get(workspaceId);
  return workspace !== null && workspace.slug === PINNED_CONTEXT_SLUG;
}

/** Whether a path is the chat homes folder or beneath it, folded, so no spelling slips out from under it. */
export function inChatHomes(path: string): boolean {
  const folded = foldPath(path.replace(/^\/+|\/+$/g, ""));
  const root = foldPath(CHAT_HOMES_FOLDER);
  return folded === root || folded.startsWith(`${root}/`);
}

/**
 * Whether a change at `path` touches the chat homes: the folder, anything beneath it, or a folder it is beneath
 * (`tex`), whose move or trash would carry the homes with it.
 */
export function touchesChatHomes(path: string): boolean {
  const folded = foldPath(path.replace(/^\/+|\/+$/g, ""));
  if (folded === "") return false;
  return inChatHomes(folded) || foldPath(CHAT_HOMES_FOLDER).startsWith(`${folded}/`);
}

/**
 * In every workspace, the chat homes folder (`CHAT_HOMES_FOLDER`) as a sealed row, and every row beneath it
 * holding only the people named on it (decided by the owner, 2026-10-31, for the pinned workspace;
 * `docs/decisions/texting-assistant/chat-homes.md`). Since 2026-11-30 (Sayo) it is drawn in every workspace, not only
 * the pin: before homes, a chat kept its memory, voice and playbook under `tex/groups/` of the workspace it was bound
 * to, an ordinary folder there that every member opened, and any other chat bound there read it.
 *
 * The sealed row replaces any setting somebody gave that folder, so no base and no list on it ever reaches a reader.
 * Beneath it a grant reaches only a person, by account or by email: never `members`, `accounts` or a group, each of
 * which is a role in that workspace by another name, and would hand a chat to the people who run it. A row left with
 * neither is dropped, and what is under it answers to the sealed rule: nobody. Rows outside the folder are judged as
 * before.
 */
export async function withSealedChats(_ctx: QueryCtx, _workspaceId: Id<"workspaces">, rows: AccessRow[]): Promise<AccessRow[]> {
  const root = foldPath(CHAT_HOMES_FOLDER);
  const beneath = (path: string) => foldPath(path).startsWith(`${root}/`);
  const out: AccessRow[] = [];
  for (const row of rows) {
    if (foldPath(row.path) === root) continue;
    if (!beneath(row.path)) {
      out.push(row);
      continue;
    }
    const grantees = row.grantees.filter((grantee) => grantee.kind === "user" || grantee.kind === "email");
    if (grantees.length > 0) out.push({ ...row, base: undefined, grantees });
  }
  out.push({ path: CHAT_HOMES_FOLDER, noteId: "sealed-chats", kind: "folder", grantees: [], sealed: true });
  return out;
}
