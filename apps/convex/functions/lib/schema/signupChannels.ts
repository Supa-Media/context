import { defineTable } from "convex/server";
import { v } from "convex/values";
import { SIGNUP_CHANNELS } from "@context/shared";
import { firstTouchValidator, signupSiteValidator } from "../waitlistCampaign";

/**
 * The one channel each account signed up through (Dev2, 2026-11-28): `ai`,
 * `search`, `social`, `invite`, `direct`, `other`, `tex` or `agent`, and with
 * the `SIGNUP_CHANNEL_SPLIT` switch on `invitation`, `referral` or
 * `guest_pass` in place of `invite` (SUPA-121), worked out
 * once by `signupChannelOf` (`@context/shared`) when the account was made, or
 * within the hour after from the first touch its browser sent
 * (`signupChannels.ts`). One row per account, rewritten only from
 * `direct` to the person's own answer when no referrer was seen, and when they
 * change or take back that answer. Beside the channel it keeps the cleaned
 * first web touch, the `ref` token and the site (`context` or `tex`) the
 * sign-up or sign-in came from (SUPA-523, Sayo's yes 2026-12-31), which
 * `@supa` `data/usage/sign-ups.csv` reads. An account made before this
 * shipped has none, and its row in `sign-ups.csv` stays `unknown`. Deleted
 * with the account.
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
    /**
     * Which site the account signed up or signed in from: `context` for context.lc, `tex` for tex.lc.
     * Client-asserted and validated to these two values (`isSignupSite`); never used for admission,
     * authentication, referrals, rewards or rate limits. Kept beside the channel for `@supa`
     * `data/usage/sign-ups.csv`.
     */
    site: v.optional(signupSiteValidator),
    /**
     * The cleaned first web touch the channel was read from (referrer origin, utm source and medium,
     * ref and landing path; `storedTouchOf`), kept beside the channel so a sign-up by texting Tex does
     * not lose a web visit. Absent when no web touch was seen.
     */
    touch: v.optional(firstTouchValidator),
  })
    .index("by_user", ["userId"])
    .index("by_at", ["at"]),
};
