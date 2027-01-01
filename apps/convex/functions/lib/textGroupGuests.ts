/**
 * People in a group chat who have no account in the workspace it is about. Guest mode, which gave such a chat a group
 * and folder of its own, was retired by the owner on 2026-10-31 and its last code deleted once no chat held any of it: a chat with
 * people who aren't all here is answered from its home (`lib/textGroupHomeOnly.ts`).
 */

import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { hashToken } from "./crypto";
import { getMembership } from "./workspaceAuth";

/** Whether this person may open a workspace to a chat: an owner or editor. */
export async function mayOpenToGuests(ctx: QueryCtx, workspaceId: Id<"workspaces">, userId: Id<"users">): Promise<boolean> {
  const membership = await getMembership(ctx, workspaceId, userId);
  return membership !== null && (membership.role === "owner" || membership.role === "editor");
}

/** How a person with no account is named in a turn: by a hash of the chat and their number, the same in every turn of this chat. */
export async function guestLabel(groupKey: string, phone: string): Promise<string> {
  return `guest-${(await hashToken(`${groupKey}:${phone}`)).slice(0, 4)}`;
}
