import { checkTwilioVerification, sendTwilioSms, sendTwilioVerification, twilioSmsKeys } from "@supa-media/convex/auth";
import type { TwilioCheckResult, TwilioSendResult } from "@supa-media/convex/auth";
import { v } from "convex/values";
import { internalQuery, type ActionCtx, type QueryCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { internal } from "../_generated/api";
import { contextVerifyKeys } from "./lib/phoneCheck";
import { hashOneTimeCode } from "./lib/oneTimeCodes";
import { smsKeysWithSender, storedMessagingServiceSid } from "./lib/adminFns/signInTexts";
import { texCodesReady, textCodeFromTex } from "./lib/texLineCodes";
import { holdsPreviewCode } from "./lib/previewTexLine";
import { isIsolatedPreview } from "./lib/previewDeployment";
import { isFictionalPhone } from "./lib/testAccounts";

/**
 * Sign-in codes in Context's own words (Dev2, 2026-10-09).
 *
 * Twilio Verify wrote "Your togather verification code", because the Verify
 * service is shared with Togather and signs codes with its name, and it
 * refused a per-text name (tried once, then undone). So Context texts the code
 * itself, through its Messaging Service, and keeps a hash of it here to
 * check against. The service comes from the deployment
 * (`TWILIO_MESSAGING_SERVICE_SID`) or, when that names none, from the admin
 * console's Credentials tab.
 *
 * Until either is set, codes still go through Verify, and a code
 * Verify sent is still checked by Verify: a code is checked by whoever sent
 * it, so switching over never strands a code already on someone's phone.
 */

const CODE_LIFETIME_MS = 10 * 60 * 1000;
/** Wrong codes allowed against one texted code; the per-hour limits sit on top. */
const MAX_ATTEMPTS = 5;
/** A code with less than this left is not worth asking for: it would die while being typed. */
const LIVE_CODE_MIN_MS = 60 * 1000;

/** Six digits, every one equally likely. */
export function newCode(): string {
  const buffer = new Uint32Array(1);
  // Rejection sampling: 4,294,000,000 is the largest multiple of 1,000,000 under 2^32.
  do crypto.getRandomValues(buffer);
  while (buffer[0]! >= 4_294_000_000);
  return String(buffer[0]! % 1_000_000).padStart(6, "0");
}

/** What is kept for the code texted to `phone`: a keyed hash (`lib/oneTimeCodes.ts`), never the code. */
export async function hashCode(phone: string, code: string): Promise<string> {
  return await hashOneTimeCode("phone-sign-in", `${phone}:${code}`);
}

/**
 * The text: the code first, so a lock screen shows it, and nothing after it.
 *
 * No WebOTP `@host #code` line. iOS treats a text carrying one as a
 * domain-bound code and offers it only on that site or in an app associated
 * with it; the app has no associated domains, so the line kept the code out of
 * autofill everywhere it is typed (Dev2, 2026-10-10). A plain code is offered
 * in any one-time-code field.
 */
export function codeText(code: string): string {
  return `${code} is your Context code. It expires in 10 minutes.`;
}

/** Whether a code can be texted at all, by any route: Context's SMS sender, Verify, or Tex's line (`lib/texLineCodes.ts`). */
export function canTextCodes(): boolean {
  return twilioSmsKeys() !== null || contextVerifyKeys() !== null || texCodesReady();
}

/** The deployment's sender, else the one staff set in the console, else none. */
export async function smsKeys(ctx: ActionCtx) {
  const fromDeployment = twilioSmsKeys();
  if (fromDeployment !== null) return fromDeployment;
  const stored: string | null = await ctx.runQuery(internal.functions.phoneCodes.storedSender, {});
  return stored === null ? null : smsKeysWithSender(stored);
}

/**
 * Text a sign-in code to `phone` (E.164). A phone that texts Tex gets it in that thread, from Tex's line, when Tex's
 * Worker says it went (`lib/texLineCodes.ts`); otherwise Context's own words when it has a sender, else Verify.
 */
export async function textCode(ctx: ActionCtx, phone: string): Promise<TwilioSendResult> {
  if (texCodesReady() && (await ctx.runQuery(internal.functions.phoneCodes.textsTex, { phone }))) {
    const code = newCode();
    const codeHash = await hashCode(phone, code);
    await ctx.runMutation(internal.functions.phoneCodes.issue, { phone, codeHash, expiresAt: Date.now() + CODE_LIFETIME_MS });
    const outcome = await textCodeFromTex(phone, code);
    console.log(JSON.stringify({ event: "sign_in_code_tex", outcome }));
    if (outcome === "sent") return { ok: true };
    // Not sent from Tex's line: this code is withdrawn, so a code Verify sends instead is the one that checks. Only this
    // attempt's code: a second sign-in that issued its own code meanwhile keeps it (Pass 19 F-9).
    await ctx.runMutation(internal.functions.phoneCodes.withdraw, { phone, codeHash });
  }
  const sms = await smsKeys(ctx);
  if (sms === null) {
    const verify = contextVerifyKeys();
    if (verify !== null) return await sendTwilioVerification(verify, phone);
    // A preview has no sender: a fictional number's code is held for the preview's CI (`previewReissue`), never sent.
    if (holdsPreviewCode(phone)) {
      await ctx.runMutation(internal.functions.phoneCodes.issue, {
        phone,
        codeHash: await hashCode(phone, newCode()),
        expiresAt: Date.now() + CODE_LIFETIME_MS,
      });
      return { ok: true };
    }
    return { ok: false, reason: "failed" };
  }
  const code = newCode();
  await ctx.runMutation(internal.functions.phoneCodes.issue, {
    phone,
    codeHash: await hashCode(phone, code),
    expiresAt: Date.now() + CODE_LIFETIME_MS,
  });
  return await sendTwilioSms(sms, phone, codeText(code));
}

/** Whether `code` is the one texted to `phone`. Spends it when it is. */
export async function checkCode(ctx: ActionCtx, phone: string, code: string): Promise<TwilioCheckResult> {
  const own: "approved" | "wrong" | "too_many" | "none" = await ctx.runMutation(internal.functions.phoneCodes.consume, {
    phone,
    codeHash: await hashCode(phone, code),
  });
  if (own !== "none") return own;
  // No code of ours for this phone: Verify sent it, before or without a number.
  const verify = contextVerifyKeys();
  return verify === null ? "wrong" : await checkTwilioVerification(verify, phone, code);
}

/** Whether `phone` holds a texted code that can still be typed: not used, not out of tries, and not about to expire. */
export async function hasLiveCode(ctx: QueryCtx, phone: string): Promise<boolean> {
  const row = await ctx.db
    .query("phoneCodes")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .first();
  return row !== null && row.attempts < MAX_ATTEMPTS && row.expiresAt - Date.now() > LIVE_CODE_MIN_MS;
}

export const storedSender = internalQuery({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => await storedMessagingServiceSid(ctx),
});

/** Whether `phone` is linked for texting Tex: the people Tex's line can text a code to. */
export const textsTex = internalQuery({
  args: { phone: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { phone }) =>
    (await ctx.db
      .query("phoneLinks")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .first()) !== null,
});

/** Drop the code `codeHash` kept for `phone`, and no other: Tex's line did not send it. */
export const withdraw = internalMutation({
  args: { phone: v.string(), codeHash: v.string() },
  returns: v.null(),
  handler: async (ctx, { phone, codeHash }) => {
    for (const row of await ctx.db
      .query("phoneCodes")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .take(10)) {
      if (row.codeHash === codeHash) await ctx.db.delete(row._id);
    }
    return null;
  },
});

/** Keep `codeHash` as the one code for `phone`, replacing any earlier one. */
export const issue = internalMutation({
  args: { phone: v.string(), codeHash: v.string(), expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { phone, codeHash, expiresAt }) => {
    for (const row of await ctx.db
      .query("phoneCodes")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .take(10)) {
      await ctx.db.delete(row._id);
    }
    await ctx.db.insert("phoneCodes", { phone, codeHash, expiresAt, attempts: 0 });
    // Expired rows of other phones are swept a few at a time as codes are issued.
    for (const stale of await ctx.db
      .query("phoneCodes")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", Date.now()))
      .take(20)) {
      await ctx.db.delete(stale._id);
    }
    return null;
  },
});

/** Check a code against the one texted to `phone`; `none` when Context texted it none. */
export const consume = internalMutation({
  args: { phone: v.string(), codeHash: v.string() },
  returns: v.union(v.literal("approved"), v.literal("wrong"), v.literal("too_many"), v.literal("none")),
  handler: async (ctx, { phone, codeHash }) => {
    const row = await ctx.db
      .query("phoneCodes")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .first();
    if (row === null) return "none";
    if (row.expiresAt <= Date.now()) {
      await ctx.db.delete(row._id);
      return "wrong";
    }
    if (row.attempts >= MAX_ATTEMPTS) return "too_many";
    if (row.codeHash === codeHash) {
      await ctx.db.delete(row._id);
      return "approved";
    }
    await ctx.db.patch(row._id, { attempts: row.attempts + 1 });
    return "wrong";
  },
});

/**
 * The digits of the sign-in code a fictional number's sign-in just asked for on a preview (`lib/previewTexLine.ts`),
 * for the preview's CI, which holds the deploy key and has no phone. The waiting code is replaced by a fresh one,
 * returned once. Refused anywhere but an isolated preview, for any number but a fictional 555-01XX one, and when no
 * code is waiting: the sign-in page's send comes first.
 */
export const previewReissue = internalMutation({
  args: { phone: v.string() },
  returns: v.object({ code: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { phone }) => {
    if (!isIsolatedPreview()) throw new Error("phoneCodes:previewReissue runs only on a preview deployment.");
    if (!isFictionalPhone(phone)) throw new Error("phoneCodes:previewReissue is only for fictional 555-01XX numbers.");
    const waiting = await ctx.db
      .query("phoneCodes")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .first();
    if (waiting === null || waiting.expiresAt <= Date.now()) throw new Error("No code is waiting: send one from the sign-in page first.");
    const code = newCode();
    const expiresAt = Date.now() + CODE_LIFETIME_MS;
    await ctx.db.patch(waiting._id, { codeHash: await hashCode(phone, code), attempts: 0, expiresAt });
    return { code, expiresAt };
  },
});
