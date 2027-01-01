/**
 * A Tex group chat's sign-in, kept by the object of the person it acts as
 * (`docs/decisions/identity-and-access/access-in-objects.md`, "A group chat's connection";
 * `apps/mcp/src/workspaceStore/chatConnection.js` is the object's side).
 *
 * Who holds a chat's grant is decided inside the mutation that mints it, and the token has to name that person's object.
 * So the action makes the secret, the mutation makes the token's hash from it once it knows the holder (`heldBy`), and
 * hands back the connection as the object is to keep it (`chatRows.ts` `keptChat`). The secret is never stored.
 *
 * What a connection carries is what the session its token resolves to here carries, so the object can say nothing else.
 * It is worked out again, for every token of a chat still in time, when who is in the chat changes, when it is muted or
 * started again, when somebody in it stops their phone signing in or lets it again, and when its grant is removed
 * (`tellChat`): the object hears of none of those by itself.
 */

import { v } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { objectToken } from "../../../../mcp/src/workspaceStore/access.js";
import { TEXTS_GROUP_CLIENT_ID } from "../../../../mcp/src/workspaceStore/chatConnection.js";
import { hashToken } from "../crypto";
import { personHome } from "./heldGrants";
import { bookTry } from "./tries";

/** The token one turn mints: its hash, and whose object keeps it once the holder is known. */
export interface ChatKey {
  secret?: string;
  hashedAccessToken: string;
  personal: Id<"workspaces"> | null;
}
/** A connection for the object of `personal` to keep. */
export const keptChatValidator = v.object({ personal: v.id("workspaces"), row: v.any() });
export type KeptChat = { personal: Id<"workspaces">; row: Record<string, unknown> };

/** A mint that has no holder yet. `hashedAccessToken` is of a value nobody is given, until `heldBy` names the token. */
export const chatKey = (args: { secret?: string; hashedAccessToken: string }): ChatKey => ({ secret: args.secret, hashedAccessToken: args.hashedAccessToken, personal: null });

/** Name `userId`'s object in the token, when their connections are decided there. Called before the grant is written. */
export async function heldBy(ctx: QueryCtx, key: ChatKey, userId: Id<"users">): Promise<void> {
  if (key.secret === undefined) return;
  const home = await personHome(ctx, userId);
  if (home === null || home.access !== "object") return;
  key.personal = home.personalWorkspaceId;
  key.hashedAccessToken = await hashToken(objectToken("access", home.personalWorkspaceId, key.secret));
}

/** Every live grant of a group chat. One a person and chat, and Tex is in few chats, so it is read whole. */
export function chatGrants(ctx: QueryCtx) {
  return ctx.db.query("oauthGrants").withIndex("by_status_client", (q) => q.eq("status", "active").eq("clientId", TEXTS_GROUP_CLIENT_ID));
}

/**
 * Work out the connections of a chat's running turns again, and give each to the object that keeps it (`chatTell.ts`).
 * `grantId` when one of its grants was just ended: only that one's, which is no longer among the chat's live ones.
 */
export async function tellChat(ctx: MutationCtx, chatId: Id<"textGroups">, grantId?: Id<"oauthGrants">): Promise<void> {
  const id = await ctx.db.insert("accessTakeAways", { kind: "chat", chatId, ...(grantId === undefined ? {} : { grantId }), at: Date.now(), attempt: 0 });
  await bookTry(ctx, id, "chat");
}

/** `tellChat` for every chat that reads for `userId`, or stands on them: they stopped their phone signing in, or let it again. */
export async function tellChatsOf(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const chats = new Set<Id<"textGroups">>();
  for await (const { userId: holder, texGroup } of chatGrants(ctx)) {
    if (texGroup === undefined || chats.has(texGroup.groupId)) continue;
    const theirs = holder === userId || texGroup.coViewerIds.includes(userId) || (texGroup.reachPeople ?? []).includes(userId);
    if (theirs || (await ctx.db.get(texGroup.groupId))?.sponsorId === userId) chats.add(texGroup.groupId);
  }
  for (const chatId of chats) await tellChat(ctx, chatId);
}
