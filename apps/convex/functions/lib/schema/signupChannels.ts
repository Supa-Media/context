import { defineTable } from "convex/server";
import { v } from "convex/values";
import { SIGNUP_CHANNELS } from "@context/shared";

/**
 * The one channel each account signed up through (Dev2, 2026-11-28): `ai`,
 * `search`, `social`, `invite`, `direct`, `other`, `tex` or `agent`, and with
 * the `SIGNUP_CHANNEL_SPLIT` switch on `invitation`, `referral` or
 * `guest_pass` in place of `invite` (SUPA-121), worked out
 * once by `signupChannelOf` (`@context/shared`) when the account was made, or
 * within the hour after from the first touch its browser sent
 * (`signupChannels.ts`). One row per account, rewritten only from
 * `direct` to the person's own answer when no referrer was seen, and when they
 * change or take back that answer. Only the
 * channel and the `ref` token: the rest of the touch it was read from is not
 * kept here. An account made before
 * this shipped has none, and its row in `@supa` `data/usage/sign-ups.csv`
 * stays `unknown`. Deleted with the account.
 */
export const signupChannelTables = {
  signupChannels: defineTable({
    userId: v.id("users"),
    channel: v.union(...SIGNUP_CHANNELS.map((channel) => v.literal(channel))),
    at: v.number(),
    /**
     * Set when the channel is the person's own answer to "How did you hear
     * about us?" (`signupChannels.heard`), asked only when no site or link was
     * seen. Theirs to change or take back within a day of signing up.
     */
    heard: v.optional(v.boolean()),
    /**
     * The `ref` parameter of the first touch, cleaned to a short token by
     * `refTokenOf` (`@context/shared`; Billy, 2026-12-01), when one was seen:
     * `x-contextdotlc`. Never a URL or another query key. Kept beside the
     * channel, which still names the coarse bucket. Absent for an account
     * made before this shipped; nothing is backfilled.
     */
    ref: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_at", ["at"]),
};
