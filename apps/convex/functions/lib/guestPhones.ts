/**
 * The people in a Tex guest chat, by number, kept so they can open what the chat reads (the owner, 2026-10-27:
 * "when a note/artifact is shared with a groupchat with guests when they click on it there is an easy screen for
 * them to verify their number and open the artifact").
 *
 * A guest has no account, so the only thing that says they belong to a chat is their number, and until this the
 * chat's numbers were never kept (`lib/schema/textGroups.ts`). They still aren't: each is kept as an HMAC under a
 * key derived from the deployment's storage key, so the rows alone can't be walked back to numbers the way a plain
 * or chat-salted hash of a ten-digit number can.
 *
 *  - **Rewritten on every tag** from the participants the message came with (`syncHomePhones`), so someone who left is
 *    gone at the next tag and someone who joined is there.
 *  - **A number opens nothing by itself.** It may be texted a code, and the code makes an account named on the chat's
 *    home (`functions/guestPass.ts`); what that account reads is decided where every account's reads are.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { requireEncryptionKey } from "./crypto";
import { pinnedContextWorkspace } from "./pinnedContext";
import { isPhoneNumber } from "../textLinks";

/** What the derived key is for, so it can never equal a key derived for anything else. */
const KEY_LABEL = "context/guest-phone-hash/v1";
/** Most chats one number opens notes through; nobody is in this many guest chats. */
const MAX_CHATS_PER_PHONE = 32;
/** Most numbers kept for one chat: a chat holds at most 32 people (`MAX_GROUP_PARTICIPANTS`). */
const MAX_PHONES_PER_CHAT = 32;

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmac(key: BufferSource, message: string): Promise<ArrayBuffer> {
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return await crypto.subtle.sign("HMAC", imported, new TextEncoder().encode(message));
}

/** A number (E.164) as these tables keep it, or `null` on a deployment with no storage key to derive one from. */
export async function guestPhoneHash(phone: string): Promise<string | null> {
  let material: string;
  try {
    material = requireEncryptionKey();
  } catch {
    return null;
  }
  const key = await hmac(new TextEncoder().encode(material), KEY_LABEL);
  return hex(await hmac(key, phone));
}

/**
 * Keep the numbers of a chat answered from its home (E1, `lib/textGroupHomeOnly.ts`) as they are now: the ones gone come
 * off, the new ones go on. They are kept against the pinned workspace its home is in, so a number in the chat may open
 * a note link there. Nothing for a chat with no home. Best effort.
 */
export async function syncHomePhones(
  ctx: MutationCtx,
  chatId: Id<"textGroups">,
  phones: readonly string[],
  /** Which numbers stand in the chat by its newest list (`lib/chatRoster.ts` `numberStands`); null when it has none. */
  stands: ((phoneHash: string) => boolean) | null = null,
): Promise<void> {
  const chat = await ctx.db.get(chatId);
  const pinned = await pinnedContextWorkspace(ctx);
  if (chat === null || chat.homeWords === undefined || pinned === null) return;
  await keepPhones(ctx, chatId, pinned._id, phones, stands);
}

async function keepPhones(ctx: MutationCtx, chatId: Id<"textGroups">, workspaceId: Id<"workspaces">, phones: readonly string[], stands: ((phoneHash: string) => boolean) | null = null): Promise<void> {
  const wanted = new Set<string>();
  // Only a number: somebody the app lists by a private id or an email has none to sign in with.
  for (const phone of phones.filter(isPhoneNumber).slice(0, MAX_PHONES_PER_CHAT)) {
    const hash = await guestPhoneHash(phone);
    if (hash === null) return;
    if (stands === null || stands(hash)) wanted.add(hash);
  }
  const rows = await ctx.db
    .query("chatGuestPhones")
    .withIndex("by_chat", (q) => q.eq("chatId", chatId))
    .take(MAX_PHONES_PER_CHAT * 2);
  const kept = new Set<string>();
  for (const row of rows) {
    // A row for another workspace is from before the chat was bound again: it goes.
    // A chat with a list keeps its rows to the list where the list is applied (`chatRoster.ts`), never here.
    if ((stands === null && !wanted.has(row.phoneHash)) || row.workspaceId !== workspaceId || kept.has(row.phoneHash)) {
      await ctx.db.delete(row._id);
    } else {
      kept.add(row.phoneHash);
    }
  }
  const now = Date.now();
  for (const phoneHash of wanted) {
    if (!kept.has(phoneHash)) await ctx.db.insert("chatGuestPhones", { chatId, workspaceId, phoneHash, seenAt: now });
  }
}

/** The live chats this number is in, each answered from its home in the pinned workspace. The chat row decides, not the number's row. */
export async function guestChatsOf(ctx: QueryCtx, phoneHash: string, workspaceId?: Id<"workspaces">): Promise<Doc<"textGroups">[]> {
  const rows = await ctx.db
    .query("chatGuestPhones")
    .withIndex("by_phone_hash", (q) => q.eq("phoneHash", phoneHash))
    .take(MAX_CHATS_PER_PHONE);
  const chats: Doc<"textGroups">[] = [];
  const pinned = await pinnedContextWorkspace(ctx);
  for (const row of rows) {
    if (workspaceId !== undefined && row.workspaceId !== workspaceId) continue;
    const chat = await ctx.db.get(row.chatId);
    if (chat === null) continue;
    // A home counts only in the pin it is in.
    if (chat.homeWords !== undefined && pinned !== null && row.workspaceId === pinned._id) chats.push(chat);
  }
  return chats;
}
