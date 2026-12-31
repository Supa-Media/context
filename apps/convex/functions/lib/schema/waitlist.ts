import { defineTable } from "convex/server";
import { v } from "convex/values";
import { adCampaignValidator, firstTouchValidator, signupSiteValidator } from "../waitlistCampaign";

/**
 * Who asked to be let in, and who has been.
 *
 * One slice of the control-plane schema, spread into `defineSchema` by
 * `apps/convex/schema.ts`. Metadata only — see that file's header. An address
 * and a one-line answer to "what would you use it for?" are about a person,
 * never about their notes.
 *
 * Context is invite-only (Dev2, 2026-09-28): a stranger cannot be mailed a
 * sign-in code or given an account until staff let their address in. The
 * rule itself is `lib/waitlist.ts`'s `isAdmitted`; this table is only one of
 * the things it reads. An existing account, a pending invitation to a
 * workspace and the staff allowlist admit an address without any row here.
 */
export const waitlistTables = {
  waitlist: defineTable({
    /**
     * Lowercased and trimmed — `normalizeEmail` from `@context/shared`. Absent
     * on a row somebody joined with a phone (Dev2, 2026-10-09: "login and
     * waitlist sign up" by phone); every row has one or the other.
     */
    email: v.optional(v.string()),
    /** E.164, for a row joined with a phone on the sign-in page. */
    phone: v.optional(v.string()),
    /**
     * `waiting` until staff act. `admitted` may be mailed a code. `removed` is
     * staff saying no for now: the person still reads "you're already on the
     * list", so a removal is never announced to them.
     */
    status: v.union(v.literal("waiting"), v.literal("admitted"), v.literal("removed")),
    joinedAt: v.number(),
    /** Where the address was typed, or `staff` for one added from the console. */
    source: v.union(v.literal("homepage"), v.literal("login"), v.literal("staff")),
    /** The optional one-line answer, at most `USE_FOR_MAX` characters. */
    useFor: v.optional(v.string()),
    /**
     * When the answer was last written through the status receipt
     * (`waitlistStatus.answer`), so staff can tell an edited answer from one
     * given at joining. Absent for an answer written by the old `describe`.
     */
    useForAt: v.optional(v.number()),
    /**
     * The SHA-256 of the row's status receipt (`lib/waitlistReceipt.ts`): the
     * secret handed, once, to the browser that made this row, so that browser
     * alone can read where the row stands and write its answer. Never the
     * secret itself, and never set on a row somebody was told "already" about.
     */
    receiptHash: v.optional(v.string()),
    /**
     * Which landing page (`/a` to `/c`, `LANDING_PAGES` in `@context/shared`)
     * the person saw before joining. Set once, when the row is made, and never
     * changed after; read for the landing-page test. `enter` and `phoneSignIn`
     * validate it and drop anything that is not one, so a stored value is
     * always a landing page.
     */
    landing: v.optional(v.string()),
    /**
     * The ad the person came from, as its UTM parameters said (Dev,
     * 2026-10-11). Set once, with `landing`, and cleaned by `adCampaignOf`
     * before it is stored, so every field is short plain text.
     */
    campaign: v.optional(adCampaignValidator),
    /**
     * The first touch the browser saw (referrer origin, utm_source,
     * utm_medium, ref, landing segment), set once with `landing`. The account
     * made from this row reads it for its sign-up channel
     * (`signupChannels.ts`).
     */
    touch: v.optional(firstTouchValidator),
    /** Which site the join was made on (`context` for context.lc, `tex` for tex.lc), when known. */
    site: v.optional(signupSiteValidator),
    /**
     * An admitted phone's first web touch and site from phone sign-in (`phoneSignIn.start`), kept until the
     * account is made: optional fields on this existing admitted row only, never a new row. First touch wins,
     * never read for admission, code sending or any response, cleared when the account is made, and deleted
     * by the scheduled 24-hour sweep (`phoneSignIn.clearPendingPhoneOrigin`) and lazily on expiry.
     * `storedTouchOf` cleans the touch before it is written.
     */
    pendingTouch: v.optional(firstTouchValidator),
    pendingSite: v.optional(signupSiteValidator),
    /** When the pending touch and site were written (ms); the 24-hour window starts here. */
    pendingAt: v.optional(v.number()),
    admittedAt: v.optional(v.number()),
    admittedBy: v.optional(v.id("users")),
    /**
     * When each message was claimed for sending. Set in the same transaction
     * that schedules the send, so one row produces at most one of each.
     */
    joinedMailAt: v.optional(v.number()),
    admittedMailAt: v.optional(v.number()),
    /**
     * The "You're in" text to a row joined with a phone, claimed the same way
     * (Dev2, 2026-10-12). Only staff letting a row in ever claims it, so a
     * stranger typing numbers never makes Context text anyone.
     */
    admittedTextAt: v.optional(v.number()),
  })
    .index("by_email", ["email"])
    .index("by_phone", ["phone"])
    .index("by_receiptHash", ["receiptHash"])
    .index("by_status_joinedAt", ["status", "joinedAt"]),

  /**
   * Staff who asked to be emailed about each new waitlist signup and each new
   * account (Dev2, 2026-10-03). One row per staff member who turned it on, from
   * the console's Waitlist tab. The address is read from the user row at send
   * time and must still be on `ADMIN_EMAILS`, so somebody taken off staff stops
   * getting alerts without anybody remembering to switch them off.
   */
  signupAlertSubscribers: defineTable({
    userId: v.id("users"),
    createdAt: v.number(),
  }).index("by_user", ["userId"]),
};
