import { defineTable } from "convex/server";
import { v } from "convex/values";
import { TEXTED_SOURCES } from "@context/shared";

/**
 * Which phone numbers may text the Context assistant, and as whom.
 *
 * Metadata only: a phone number, the account it belongs to and when. Never a
 * message. The number is the whole of a texter's identity, so a link is made
 * only by texting a code the signed-in app showed for that exact number, which
 * proves the person holds both the account and the phone.
 *
 * Deleted with the account (`personalRows.ts`). A link points at an account and
 * never at a workspace: the answer always comes from the account's own personal
 * workspace, resolved when the text arrives.
 */
export const textLinkTables = {
  phoneLinks: defineTable({
    userId: v.id("users"),
    /** E.164, e.g. +15555550100. */
    phone: v.string(),
    linkedAt: v.number(),
    /**
     * How the number was proven (Dev2, 2026-11-16: "there should only be 1 list"): a code texted to Tex (`text`, and
     * every row from before this field), or a code the app's phone sign-in texted (`sign_in`, `lib/numberList.ts`).
     * Either is the one list every reader goes by; only a `sign_in` row follows the account's sign-in number.
     */
    via: v.optional(v.union(v.literal("text"), v.literal("sign_in"))),
    /**
     * The Gmail page's two taps, as signals for Tex (Tex onboarding, req 6: quiet until done): when the person last
     * pressed Connect or Add another (`gmailAddingAt`), and when they last pressed "I'm done" (`gmailDoneAt`). Times
     * only, never an address. Tex reads them through `POST /agent-texts/gmail` and decides when to pick back up.
     */
    gmailAddingAt: v.optional(v.number()),
    gmailDoneAt: v.optional(v.number()),
  })
    .index("by_phone", ["phone"])
    .index("by_user", ["userId"]),

  /**
   * A person who turned Tex off (texted STOP, unlinked in the app, or "This wasn't me" unlinked them): their sign-in
   * number is not put back on the list (`lib/numberList.ts`) until they link again by code or set up by text.
   * Deleted with the account.
   */
  textingStops: defineTable({
    userId: v.id("users"),
    at: v.number(),
  }).index("by_user", ["userId"]),

  /**
   * A code the app showed, waiting to be texted from `phone`. Only its hash is
   * kept. Ten minutes, five wrong tries, then it is gone.
   */
  phoneLinkCodes: defineTable({
    userId: v.id("users"),
    phone: v.string(),
    hashedCode: v.string(),
    expiresAt: v.number(),
    wrongTries: v.number(),
  })
    .index("by_phone", ["phone"])
    .index("by_user", ["userId"]),

  /**
   * A link texted to an unlinked phone. Opening it signed in shows a code for
   * that phone, so nobody types their number; the code still has to be texted
   * back from the phone, so a forwarded link links nothing. Only the token's
   * hash is kept, for thirty minutes, one live link per phone.
   */
  phoneLinkInvites: defineTable({
    phone: v.string(),
    hashedToken: v.string(),
    expiresAt: v.number(),
  })
    .index("by_phone", ["phone"])
    .index("by_hashed_token", ["hashedToken"])
    .index("by_expires", ["expiresAt"]),

  /**
   * Setting somebody up by text (`functions/textSetup.ts`), one row per step
   * still owed. `asked`: this unlinked, admitted `phone` is being set up,
   * at the step `lib/textSetup/nameFirst.ts` keeps here. `layout`: the
   * workspace was made and its free managed bucket is on the way; the first
   * verification of that bucket lays out the five starting folders for
   * `userId`, and the row goes. Never a message. Swept a day after `at`, and
   * deleted with the account.
   */
  textSetups: defineTable({
    stage: v.union(v.literal("asked"), v.literal("layout")),
    /** E.164, on `asked` only: a `layout` row keeps no number. */
    phone: v.optional(v.string()),
    /** Asking for the name, or offering a handle made from `name`. */
    step: v.optional(v.union(v.literal("name"), v.literal("handle"))),
    /** The name the person gave (`plainName`), or the account's own (`cleanName`), kept for the account they are setting up. */
    name: v.optional(v.string()),
    /** The free handle offered from `name`. */
    suggested: v.optional(v.string()),
    /** Where their first text said they found Tex (SUPA-326), from the fixed list: the new account's `ref`. */
    source: v.optional(v.union(...TEXTED_SOURCES.map((source) => v.literal(source)))),
    /** Which site's text carried them here (`tex` for tex.lc's prefilled text, SUPA-523); the first valid site stands. */
    site: v.optional(v.union(v.literal("context"), v.literal("tex"))),
    /** Over SMS: the handle picked, waiting on the code Tex texted the number. */
    pending: v.optional(v.string()),
    /** That code's keyed hash (`lib/oneTimeCodes.ts`, purpose `text-setup`), never the code. */
    codeHash: v.optional(v.string()),
    /** Wrong codes tried against it; five drop the pick. */
    codeTries: v.optional(v.number()),
    /** When that code stops checking: ten minutes after it was texted. */
    codeExpiresAt: v.optional(v.number()),
    userId: v.optional(v.id("users")),
    workspaceId: v.optional(v.id("workspaces")),
    at: v.number(),
  })
    .index("by_phone", ["phone"])
    .index("by_workspace", ["workspaceId"])
    .index("by_user", ["userId"])
    .index("by_at", ["at"]),
};
