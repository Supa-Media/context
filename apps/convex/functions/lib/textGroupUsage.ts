/**
 * Who a group chat's turns are charged to, and what each person spent there (decided by the owner, 2026-10-31).
 *
 * The sponsor is the person who brought Tex into the chat: their personal workspace's plan, cap and meter pay for every
 * turn in it, whoever tagged Tex (`functions/textGroups.ts`, `mintGroupGrant`). Alongside that meter, each finished
 * turn's cost is recorded in `textGroupUsage` against the person who tagged Tex, so the chat can show each person's
 * share. Counts and cost only: never a message, and never a number the gateway was not given.
 */

import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { utcDay } from "./jev/meter";

/** Who a turn is recorded against: `user:<userId>` for an account holder, or `guest` for a guest tagger. */
export type UsageWho = `user:${string}` | `phone:${string}` | "guest";

/**
 * The sponsor a chat's turns are metered to: the row's `sponsorId`, else its `boundBy`, else the tagger. The last two
 * are for rows written before the sponsor existed; the first mint that finds the sponsor unset writes this value.
 */
export function sponsorOf(chat: { sponsorId?: Id<"users">; boundBy?: Id<"users"> }, tagger: Id<"users">): Id<"users"> {
  return chat.sponsorId ?? chat.boundBy ?? tagger;
}

/**
 * Who a group grant's turn is recorded against. A home-only grant (`lib/textGroupHomeOnly.ts`) is held for its sponsor,
 * so it names the tagger it was minted for: a guest by number (`phone:<E.164>`, the owner's decision of 2026-10-31),
 * an account holder as themselves. An ordinary grant's `userId` is the tagger for an account holder, and a guest
 * tagger's grant is the binder's, recorded as `guest` until guest chats are retired (E2).
 */
export function usageWho(grant: {
  userId: Id<"users">;
  texGroup?: { guestTagger?: boolean; homeOnly?: true; taggerId?: Id<"users">; guestPhone?: string };
}): UsageWho {
  const texGroup = grant.texGroup;
  if (texGroup?.homeOnly === true) {
    if (texGroup.guestPhone !== undefined) return `phone:${texGroup.guestPhone}`;
    return `user:${texGroup.taggerId ?? grant.userId}`;
  }
  return texGroup?.guestTagger === true ? "guest" : `user:${grant.userId}`;
}

/** Add one finished turn's cost to the chat's usage for its person, for today's UTC day. */
export async function recordGroupUsage(
  ctx: MutationCtx,
  groupId: Id<"textGroups">,
  who: UsageWho,
  costMicroUsd: number,
  now: number,
): Promise<void> {
  const day = utcDay(now);
  const row = await ctx.db
    .query("textGroupUsage")
    .withIndex("by_group_day_who", (q) => q.eq("groupId", groupId).eq("day", day).eq("who", who))
    .unique();
  if (row) {
    await ctx.db.patch(row._id, { turns: row.turns + 1, costMicroUsd: row.costMicroUsd + costMicroUsd, updatedAt: now });
    return;
  }
  await ctx.db.insert("textGroupUsage", { groupId, who, day, turns: 1, costMicroUsd, updatedAt: now });
}

