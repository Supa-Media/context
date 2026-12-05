import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Context's side of Tex's check-in, one row per person, now that Tex keeps the
 * check-in's schedule itself (`lib/texCheckIn.ts`).
 *
 * METADATA ONLY: how many attention pings the person's agents asked for on one
 * local day (the limit is Context's to keep), which of their mailboxes'
 * states a check-in has told them about, and when they last asked for a
 * dream now. A connection id and a state word
 * each, never an address or mail; counts and a day, never a ping's words.
 * Deleted with the account (`deleteTextLinksOf`).
 */
export const texCheckInTables = {
  texCheckInState: defineTable({
    userId: v.id("users"),
    /** The local day (`YYYY-MM-DD`) the two counts are for. */
    attentionDay: v.optional(v.string()),
    attentionCount: v.optional(v.number()),
    emergencyCount: v.optional(v.number()),
    /** Mailbox states told, and when, so one that needs reconnecting is said once a day (`lib/mailHealth/`). */
    mailNotices: v.optional(
      v.array(v.object({ connectionId: v.id("googleConnections"), state: v.string(), at: v.number() })),
    ),
    /** What the running look is about to say; told only once its end says it texted. */
    mailRaising: v.optional(v.array(v.object({ connectionId: v.id("googleConnections"), state: v.string() }))),
    /** When the current look's grant was made, so only a running look raises notices. */
    lookGrantedAt: v.optional(v.number()),
    /** When their agent last started a dream now, so the next ask waits six hours (`lib/dreamNow.ts`). */
    dreamAskedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),
};
