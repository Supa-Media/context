import { storedTouchOf, type FirstTouch, type SignupSite, type TextedSource } from "@context/shared";
import { ConvexError, v } from "convex/values";
import { isFictionalPhone } from "./lib/testAccounts";
import { action, type ActionCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { normalizePhone } from "./lib/phoneCheck";
import { canTextCodes, textCode } from "./phoneCodes";
import { tryConsumeRateLimit } from "./lib/rateLimit";
import { isPhoneAdmitted } from "./lib/waitlist";
import { scheduleSignupAlert } from "./signupAlerts";
import { scheduleXConversion } from "./xConversions";
import { scheduleMetaConversion } from "./metaConversions";
import { WAITLIST_JOINS_PER_HOUR } from "./waitlist";
import { PENDING_PHONE_ORIGIN_TTL_MS, scheduleSignupChannel } from "./signupChannels";
import { adCampaignValidator, firstTouchValidator, signUpOrigin } from "./lib/waitlistCampaign";
import { waitlistConversionId } from "./lib/xConversion";
import { phoneSignInPaused } from "./lib/emailProof";
import { APP_REVIEW_PHONE } from "./lib/reviewerAccount";
import { scheduleSignInAlert } from "./signInAlerts";
import { newReceipt } from "./lib/waitlistReceipt";
import { syncSignInNumber } from "./lib/numberList";

/**
 * Signing in, and joining the waitlist, with a phone (Dev2, 2026-10-09:
 * "switch things to sign in with phone number", then "login and waitlist sign
 * up"). The sign-in page asks for a phone first.
 *
 *  - A phone an account holds gets a texted code, and the code signs in
 *    through the `phone-verify` provider (`auth.ts`, `@supa-media/convex`):
 *    Twilio checks it, `signInUser` below says whose phone it is.
 *  - A phone staff let in from the waitlist gets a texted code too, and the
 *    code makes its account: the phone is confirmed by that code, so the
 *    account starts with it. The app then asks for an email once.
 *  - Any other phone goes on the waitlist and is texted nothing. So a
 *    stranger can only make us text numbers an account holds or staff let
 *    in, which is what keeps this public action from being an SMS pump.
 *
 * A phone counts as held when it is confirmed on the account (`users.phone`
 * with `phoneVerificationTime`, by a texted code or typed by staff) or linked
 * for texting (`phoneLinks`). One phone is one account (`phoneHeldByAnother`).
 *
 * Saying "joined" or "already" tells a caller whether a number is on the list
 * and has no account, as `waitlist.enter` does for an address (decided by
 * Dev2 for addresses, 2026-09-29). Both are rate limited; neither says whose.
 */

/** Codes texted to one phone per hour (shared with the phone check). */
const SEND_PER_PHONE = 5;
/** Codes texted for sign-in per hour, everybody together. */
const SEND_PER_HOUR = 300;
/** Phones looked up per hour, everybody together: bounds asking about numbers. */
const LOOKUPS_PER_HOUR = 1000;
/** Codes typed for one phone per hour, right or wrong. */
const CHECK_PER_PHONE = 10;
const WINDOW_MS = 60 * 60 * 1000;

export const startStatus = v.union(
  v.literal("sent"),
  v.literal("joined"),
  v.literal("already"),
  v.literal("invalid_phone"),
  v.literal("too_many"),
  v.literal("unavailable"),
  v.literal("failed"),
  v.literal("paused"),
);
export type StartStatus = typeof startStatus.type;

/** The account `phone` (E.164) signs in to, or `null`. */
export async function phoneHolder(ctx: QueryCtx, phone: string): Promise<Id<"users"> | null> {
  const users = await ctx.db
    .query("users")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .take(10);
  const confirmed = users.find((user) => user.phoneVerificationTime !== undefined);
  if (confirmed !== undefined) return confirmed._id;
  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .first();
  return link?.userId ?? null;
}

const reservedValidator = v.object({
  status: v.union(v.literal("ok"), v.literal("joined"), v.literal("already"), v.literal("too_many"), v.literal("paused")),
  // On `joined` only: the id the page's X and Meta pixel events report.
  conversionId: v.optional(v.string()),
  // On `joined` only: the row's status receipt (`lib/waitlistReceipt.ts`).
  receipt: v.optional(v.string()),
});
type Reserved = typeof reservedValidator.type;

/** Put `phone` on the waitlist, or say it already is. */
async function joinWaitlist(
  ctx: MutationCtx,
  phone: string,
  origin: { landing?: string; campaign?: unknown; touch?: unknown; site?: unknown },
): Promise<Reserved> {
  const existing = await ctx.db
    .query("waitlist")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .first();
  if (existing !== null) return { status: "already" };
  // The same deployment-wide cap as joining with an address.
  if (!(await tryConsumeRateLimit(ctx, { key: "waitlist.join", limit: WAITLIST_JOINS_PER_HOUR, windowMs: WINDOW_MS }))) {
    return { status: "too_many" };
  }
  const { receipt, receiptHash } = await newReceipt();
  const id = await ctx.db.insert("waitlist", {
    phone,
    status: "waiting",
    joinedAt: Date.now(),
    source: "login",
    receiptHash,
    ...signUpOrigin(origin),
  });
  await scheduleSignupAlert(ctx, { kind: "waitlist", waitlistId: id });
  return { status: "joined", conversionId: waitlistConversionId(id), receipt };
}

/**
 * Keep an admitted phone's first web touch and site until the account it signs up to is made, as optional
 * pending fields on its existing admitted waitlist row (`by_phone`). First touch wins. Never creates a row,
 * never writes for a phone that already holds an account (`reserveSend` calls this only when `holder === null`),
 * and never reads the fields for admission, code sending or any response. A scheduled `clearPendingPhoneOrigin`
 * deletes them 24 hours after they were written; an expired write seen here is cleared and ignored.
 */
async function rememberPhoneOrigin(ctx: MutationCtx, phone: string, origin: { touch?: unknown; site?: unknown }): Promise<void> {
  const cleaned = signUpOrigin(origin);
  const cleanedTouch = cleaned.touch === undefined ? undefined : storedTouchOf(cleaned.touch);
  const touch: FirstTouch | undefined = cleanedTouch !== undefined && Object.keys(cleanedTouch).length > 0 ? cleanedTouch : undefined;
  const site: SignupSite | undefined = cleaned.site;
  if (touch === undefined && site === undefined) return;
  const row = await ctx.db
    .query("waitlist")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .first();
  if (row === null || row.status !== "admitted") return;
  const now = Date.now();
  const expired = row.pendingAt !== undefined && row.pendingAt + PENDING_PHONE_ORIGIN_TTL_MS <= now;
  const hasLivePending = !expired && (row.pendingTouch !== undefined || row.pendingSite !== undefined);
  // First touch wins: the row's join touch/site or a live pending write is kept, never rewritten.
  if (row.touch !== undefined || row.site !== undefined || hasLivePending) {
    if (expired && (row.pendingTouch !== undefined || row.pendingSite !== undefined || row.pendingAt !== undefined)) {
      await ctx.db.patch(row._id, { pendingTouch: undefined, pendingSite: undefined, pendingAt: undefined });
    }
    return;
  }
  await ctx.db.patch(row._id, {
    ...(touch === undefined ? {} : { pendingTouch: touch }),
    ...(site === undefined ? {} : { pendingSite: site }),
    pendingAt: now,
  });
  await ctx.scheduler.runAfter(PENDING_PHONE_ORIGIN_TTL_MS, internal.functions.phoneSignIn.clearPendingPhoneOrigin, {
    waitlistId: row._id,
    at: now,
  });
}

/**
 * Scheduled 24 hours after an admitted phone's pending touch and site were written: clears them if the row
 * still holds that same pending write. Never creates or deletes a waitlist row.
 */
export const clearPendingPhoneOrigin = internalMutation({
  args: { waitlistId: v.id("waitlist"), at: v.number() },
  returns: v.null(),
  handler: async (ctx, { waitlistId, at }) => {
    const row = await ctx.db.get(waitlistId);
    if (row === null || row.pendingAt !== at) return null;
    await ctx.db.patch(waitlistId, { pendingTouch: undefined, pendingSite: undefined, pendingAt: undefined });
    return null;
  },
});

/**
 * Whether `phone` may be texted a sign-in code, spending one send when it
 * may. A phone that may not joins the waitlist instead, and is texted nothing.
 */
export const reserveSend = internalMutation({
  args: { phone: v.string(), landing: v.optional(v.string()), campaign: v.optional(adCampaignValidator), touch: v.optional(firstTouchValidator), site: v.optional(v.string()) },
  returns: reservedValidator,
  handler: async (ctx, { phone, ...origin }): Promise<Reserved> => {
    if (!(await tryConsumeRateLimit(ctx, { key: "phoneSignIn.lookup", limit: LOOKUPS_PER_HOUR, windowMs: WINDOW_MS }))) {
      return { status: "too_many" };
    }
    const holder = await phoneHolder(ctx, phone);
    if (holder === null && !(await isPhoneAdmitted(ctx.db, phone))) {
      return await joinWaitlist(ctx, phone, origin);
    }
    // A new account made from an admitted phone keeps this visit's first web touch, even if it is
    // made by texting Tex rather than entering the code here.
    if (holder === null) await rememberPhoneOrigin(ctx, phone, origin);
    // Paused by "This wasn't me": no text is spent on it.
    if (holder !== null && (await phoneSignInPaused(ctx, holder))) return { status: "paused" };
    if (!(await tryConsumeRateLimit(ctx, { key: `phoneCheck.sendTo:${phone}`, limit: SEND_PER_PHONE, windowMs: WINDOW_MS }))) {
      return { status: "too_many" };
    }
    if (!(await tryConsumeRateLimit(ctx, { key: "phoneSignIn.send", limit: SEND_PER_HOUR, windowMs: WINDOW_MS }))) {
      // Rolls back the other spends with it.
      throw new ConvexError({ code: "RATE_LIMITED", message: "too_many" });
    }
    return { status: "ok" };
  },
});

/**
 * The account a phone Twilio just approved signs in to, for the provider in
 * `auth.ts`. Runs only after that approval. A phone no account holds makes
 * one only when staff let it in, and then the account starts with the phone
 * confirmed. Anything else is `null`, which refuses the sign-in.
 */
export const signInUser = internalMutation({
  args: { phone: v.string() },
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx, { phone }) => {
    // The retired App Store review alias signs nobody in (`lib/reviewerAccount.ts`).
    if (phone === APP_REVIEW_PHONE) return null;
    const held = await phoneHolder(ctx, phone);
    if (held !== null) {
      // "This wasn't me" paused this phone: it signs nobody in until the
      // person turns it back on from an email sign-in (`signInAlerts.ts`).
      if (await phoneSignInPaused(ctx, held)) return null;
      // Every email on the account hears about it (board k3).
      await scheduleSignInAlert(ctx, held, phone);
      return held;
    }
    if (!(await isPhoneAdmitted(ctx.db, phone))) return null;
    return await newPhoneAccount(ctx, phone);
  },
});

/**
 * The account a phone staff let in makes, with the phone already confirmed by
 * whatever proved it: a texted code (`signInUser`) or an iMessage from it
 * (`textSetup.ts`). The caller has checked the phone is admitted and held by
 * nobody.
 */
export async function newPhoneAccount(
  ctx: MutationCtx,
  phone: string,
  { adConversions = true, signup = {} }: { adConversions?: boolean; signup?: { via?: "tex"; source?: TextedSource; site?: SignupSite; invited?: boolean; invitedAs?: "guest_pass" } } = {},
): Promise<Id<"users">> {
  const now = Date.now();
  const userId = await ctx.db.insert("users", { phone, phoneVerificationTime: now, isActive: true, createdAt: now });
  // The number the code proved is on the one list from the start (`lib/numberList.ts`): an account is Tex's to text.
  await syncSignInNumber(ctx, userId);
  // A fictional 555-01XX number is a test user from the start (`lib/testAccounts.ts`): no alert mail, no ad network,
  // and out of the console's figures.
  const test = isFictionalPhone(phone);
  // What `onUserCreated` does for an account made by email (`auth.ts`),
  // founding Premium included: scheduled, so nothing in it fails this.
  await scheduleSignupAlert(ctx, { kind: "account", userId });
  // Its sign-up channel: what the caller knows (set up by texting Tex, a guest pass), else the waitlist row's touch.
  await scheduleSignupChannel(ctx, userId, signup);
  // An account made for someone in a Tex chat (`guestPass.ts`) did not sign up from an ad: no ad network hears of it.
  if (adConversions && !test) {
    await scheduleXConversion(ctx, { kind: "account", userId });
    await scheduleMetaConversion(ctx, { kind: "account", userId });
  }
  await ctx.scheduler.runAfter(0, internal.functions.foundingPremium.catchUp, {});
  return userId;
}

/** Spend one code check for `phone`; asked by the provider before Twilio is. */
export const spendCheck = internalMutation({
  args: { phone: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { phone }) =>
    await tryConsumeRateLimit(ctx, { key: `phoneSignIn.check:${phone}`, limit: CHECK_PER_PHONE, windowMs: WINDOW_MS }),
});

/** The sign-in page's first step: text a code, or put the phone on the list. */
export const start = action({
  // `landing` is the page the person saw and `campaign` the ad that sent
  // them; both are kept only if they join.
  args: { phone: v.string(), landing: v.optional(v.string()), campaign: v.optional(adCampaignValidator), touch: v.optional(firstTouchValidator), site: v.optional(v.string()) },
  returns: v.object({
    status: startStatus,
    phone: v.optional(v.string()),
    conversionId: v.optional(v.string()),
    // On `joined` only, to the browser that made the row and nobody else.
    receipt: v.optional(v.string()),
  }),
  handler: async (ctx, args): Promise<{ status: StartStatus; phone?: string; conversionId?: string; receipt?: string }> => {
    const phone = normalizePhone(args.phone);
    if (phone === null) return { status: "invalid_phone" };
    // The retired App Store review alias is a fictional number that took a
    // fixed code; it is texted nothing and signs nobody in (CASA 1.2.1, 2026-11-11).
    if (phone === APP_REVIEW_PHONE || !canTextCodes()) return { status: "unavailable", phone };
    let reserved: Reserved;
    try {
      reserved = await ctx.runMutation(internal.functions.phoneSignIn.reserveSend, {
        phone,
        ...(args.landing === undefined ? {} : { landing: args.landing }),
        ...(args.campaign === undefined ? {} : { campaign: args.campaign }),
        ...(args.touch === undefined ? {} : { touch: args.touch }),
        ...(args.site === undefined ? {} : { site: args.site }),
      });
    } catch (error) {
      if (error instanceof ConvexError && (error.data as { code?: string }).code === "RATE_LIMITED") {
        return { status: "too_many" };
      }
      throw error;
    }
    if (reserved.status !== "ok") return { ...reserved, status: reserved.status, phone };
    return { status: await textReservedCode(ctx, phone), phone };
  },
});

/** Text the code a reserved send paid for: from Tex's line for a phone that texts Tex, else by SMS (`phoneCodes.ts`). */
async function textReservedCode(ctx: ActionCtx, phone: string): Promise<"sent" | "invalid_phone" | "too_many" | "failed"> {
  const sent = await textCode(ctx, phone);
  return sent.ok ? "sent" : sent.reason;
}

/**
 * Text a sign-in code to a phone an account already holds, under the same limits as the sign-in page's own send:
 * the opening of a link Tex texted (`textSignIn.ts`), which no longer signs in by itself (Q14, decided by Sayo and
 * Billy, 2026-11-30: "no auto-login from a chat link; the link opens sign-in, and Tex sends a code to the same
 * number"). The person types the code back; the link alone never signs anyone in.
 */
export async function textCodeToHolder(ctx: ActionCtx, phone: string): Promise<StartStatus> {
  if (phone === APP_REVIEW_PHONE || !canTextCodes()) return "unavailable";
  let reserved: Reserved;
  try {
    reserved = await ctx.runMutation(internal.functions.phoneSignIn.reserveSend, { phone });
  } catch (error) {
    if (error instanceof ConvexError && (error.data as { code?: string }).code === "RATE_LIMITED") return "too_many";
    throw error;
  }
  if (reserved.status !== "ok") return reserved.status === "paused" || reserved.status === "too_many" ? reserved.status : "failed";
  return await textReservedCode(ctx, phone);
}
