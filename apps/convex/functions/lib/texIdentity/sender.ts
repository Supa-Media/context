/**
 * Whether a text's sender is one of a group chat's people, so the gateway may keep that text's words as the sharing
 * judge's words for the chat's turn over Tex's MCP door (`apps/mcp/src/tools/texTurnWords.js`;
 * `docs/decisions/texting-assistant/tex-service.md`).
 *
 * The people are the ones `ownTag` names (`cards.ts`): only on an account holder's own newest tag. A chat with anyone
 * in it who has no account (a guest, an invited number: the chat's `reachGuests` as its last tag found them) keeps no
 * words here, so a guest chat's turn stays in-process. The phone is one of theirs when a phone link for it names one of
 * them. Every refusal is the same `false`.
 */

import type { QueryCtx } from "../../../_generated/server";
import { ownTag } from "./cards";

const E164 = /^\+[1-9]\d{6,14}$/;

export async function chatSenderHandler(ctx: QueryCtx, args: { hashedAccessToken: string; phone: string }): Promise<boolean> {
  if (!E164.test(args.phone)) return false;
  const tag = await ownTag(ctx, args.hashedAccessToken);
  if (tag === null || (tag.chat.reachGuests ?? []).length > 0) return false;
  const links = await ctx.db
    .query("phoneLinks")
    .withIndex("by_phone", (q) => q.eq("phone", args.phone))
    .take(5);
  return links.some((link) => tag.people.includes(link.userId));
}
