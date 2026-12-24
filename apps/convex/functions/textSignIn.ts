import { v } from "convex/values";
import { action, type ActionCtx, type MutationCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "./lib/crypto";
import { personalWorkspaceOf } from "./textLinks";
import { hashOneTimeCode } from "./lib/oneTimeCodes";
import { startStatus, textCodeToHolder, type StartStatus } from "./phoneSignIn";
import { checkCode, hasLiveCode } from "./phoneCodes";

/**
 * A ten-digit code that signs `userId` in through `phone-verify`, for a page that has just proved `phone` with a texted
 * code and was made the account itself (`guestPass.ts`, the owner, 2026-10-31). The page then signs in exactly as a
 * number an account holds does: the provider checks this code, `signInUser` names the holder, and the session is the
 * library's. The row has no link to open, so its token is random and never sent; it is spent by the code like any
 * other, and lives the code's five minutes.
 */
export async function mintPhoneSignInCode(ctx: MutationCtx, userId: Id<"users">, phone: string): Promise<string> {
  const code = newLinkCode();
  const now = Date.now();
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  await ctx.db.insert("textSignInLinks", {
    userId,
    phone,
    tokenHash: await hashToken(token),
    next: "/",
    expiresAt: now + SIGN_IN_LINK_TTL_MS,
    openedAt: now,
    codeHash: await hashOneTimeCode("text-sign-in", code),
    codeExpiresAt: now + SIGN_IN_CODE_TTL_MS,
  });
  return code;
}

/**
 * The link Tex texts once somebody's notes are ready, which opens sign-in for
 * the phone it was texted to.
 *
 * It signed in by itself until 2026-12-01 (Dev2, 2026-10-18: "since it's
 * coming from that number already, then it's pre-authenticated"). That made a
 * forwarded link sign in whoever opened it first, so it no longer does (Q14,
 * decided by Sayo and Billy, 2026-11-30: "no auto-login from a chat link; the
 * link opens sign-in, and Tex sends a code to the same number"; built on
 * Billy's conditions of 2026-12-01: the person types the code back, it is
 * short-lived and single-use, and attempts are rate-limited).
 *
 *  - Opening it texts a six-digit code to the phone it was texted to, from
 *    Tex's line when that phone texts Tex (`lib/texLineCodes.ts`), under the
 *    sign-in page's own limits (`phoneSignIn.textCodeToHolder`). The page then
 *    asks for that code, and the code signs in through `text-sign-in-link`
 *    (`linkSignIn`), which reads the phone from the link's own row and applies
 *    every refusal `phone-verify` does (paused phone sign-in, a phone that
 *    changed hands, five wrong tries, ten minutes).
 *  - Opening hands back nothing that signs in: only the phone's last four
 *    digits, so the page can say where the code went, and where to go once
 *    signed in.
 *  - It opens as often as it is tapped, for a day (Dev, 2026-12-21: "why can't
 *    it work for multiple clicks but just remain gated on the code sent"). It
 *    opened once until then, and a browser that loaded the page twice sent its
 *    person to the email sign-in. Opening it again asks for the code already
 *    texted; another is texted only when none is live (`openByHash`), so two
 *    openings at once never text two codes, the second ending the first.
 *  - The token is 256 bits and only its hash is kept. The model never sees a
 *    link: the texting Worker asks for it and sends it (Tex's Worker).
 *  - Where it goes once signed in is built here, never taken from the link.
 *
 * "Opening" here is `open`, which the page calls when its button is pressed,
 * never when it loads (Dev, 2026-12-21), so a preview of the address, or a
 * page loaded twice, texts nobody.
 */

export const SIGN_IN_LINK_ROUTE = "/signin";
export const SIGN_IN_LINK_TTL_MS = 24 * 60 * 60 * 1000;
export const SIGN_IN_CODE_TTL_MS = 5 * 60 * 1000;
/**
 * How long an opening that is texting a code speaks for the ones beside it. It outlasts the wait on Tex's line
 * (`lib/texLineCodes.ts`), after which the code it kept is there to be seen.
 */
export const OPENING_TEXTS_MS = 20 * 1000;
/** The code an opening mints: ten digits, the most the provider takes, so never a texted code's six. */
export const SIGN_IN_CODE_LENGTH = 10;

const TOKEN_SHAPE = /^[0-9a-f]{64}$/;

/** The provider `auth.ts` registers for the link page's sign-in: the link and the code typed back. */
export const LINK_SIGN_IN_PROVIDER = "text-sign-in-link";

/**
 * Whether `phone`'s notes are ready and, when they are, a fresh link's row.
 * Ready means the personal workspace's storage answers and its starting
 * folders are laid out (`lib/textSetup/layout.ts` deletes the `layout` row).
 * `gone` is a phone nobody links any more, or with no personal workspace.
 */
export const readyLink = internalMutation({
  args: { phone: v.string(), tokenHash: v.string() },
  returns: v.union(
    v.object({ status: v.literal("waiting") }),
    v.object({ status: v.literal("gone") }),
    v.object({ status: v.literal("ready"), next: v.string() }),
  ),
  handler: async (ctx, { phone, tokenHash }) => {
    const link = await ctx.db
      .query("phoneLinks")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .first();
    if (link === null) return { status: "gone" as const };
    const workspaceId = await personalWorkspaceOf(ctx, link.userId);
    const workspace = workspaceId === null ? null : await ctx.db.get(workspaceId);
    if (workspace === null) return { status: "gone" as const };
    const binding = await ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
      .first();
    if (binding?.status !== "connected") return { status: "waiting" as const };
    const layingOut = await ctx.db
      .query("textSetups")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
      .first();
    if (layingOut?.stage === "layout") return { status: "waiting" as const };
    const next = `/console/@${workspace.slug}?settings=integrations`;
    await ctx.db.insert("textSignInLinks", {
      userId: link.userId,
      phone,
      tokenHash,
      next,
      expiresAt: Date.now() + SIGN_IN_LINK_TTL_MS,
    });
    return { status: "ready" as const, next };
  },
});

type OpenAnswer = { status: "spent"; next?: string } | { status: "open"; ending: string; next: string; sent: StartStatus };

const openAnswer = v.union(
  v.object({ status: v.literal("spent"), next: v.optional(v.string()) }),
  v.object({
    status: v.literal("open"),
    ending: v.string(),
    next: v.string(),
    // How texting the code went (`phoneSignIn.start`'s statuses); only `sent` leaves a code to type.
    sent: startStatus,
  }),
);

/**
 * The page's button: open the link in `token`. `open` texts the phone a code,
 * unless one is live already, and hands back the phone's last four digits and
 * where to go once the code is typed; `spent` (expired, or never issued) carries where it would have gone,
 * when known, so the page can send them to the ordinary sign-in on the way there.
 */
export const open = action({
  args: { token: v.string() },
  returns: openAnswer,
  handler: async (ctx, { token }): Promise<OpenAnswer> => {
    if (!TOKEN_SHAPE.test(token)) return { status: "spent" as const };
    const opened: { status: "spent"; next?: string } | { status: "open"; phone: string; next: string; textNow: boolean } =
      await ctx.runMutation(internal.functions.textSignIn.openByHash, { tokenHash: await hashToken(token) });
    if (opened.status !== "open") return opened;
    const sent = opened.textNow ? await textCodeToHolder(ctx, opened.phone) : "sent";
    return { status: "open", ending: opened.phone.slice(-4), next: opened.next, sent };
  },
});

/**
 * Opens a link within its day. `textNow` is false when a code is already on its way or live, so this opening texts none.
 * Decided and marked in one mutation, so of two openings at once exactly one texts.
 */
export const openByHash = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.union(
    v.object({ status: v.literal("spent"), next: v.optional(v.string()) }),
    v.object({ status: v.literal("open"), phone: v.string(), next: v.string(), textNow: v.boolean() }),
  ),
  handler: async (ctx, { tokenHash }) => {
    const row = await ctx.db
      .query("textSignInLinks")
      .withIndex("by_token", (q) => q.eq("tokenHash", tokenHash))
      .first();
    if (row === null) return { status: "spent" as const };
    const now = Date.now();
    if (row.expiresAt <= now) return { status: "spent" as const, next: row.next };
    const textingNow = row.openedAt !== undefined && now - row.openedAt < OPENING_TEXTS_MS;
    // A code only counts for a link that was opened: a first opening always texts one.
    const textNow = !textingNow && (row.openedAt === undefined || !(await hasLiveCode(ctx, row.phone)));
    // Nothing that signs in is minted here: that is the six-digit code texted to the phone.
    if (textNow) await ctx.db.patch(row._id, { openedAt: now });
    return { status: "open" as const, phone: row.phone, next: row.next, textNow };
  },
});

/** A link that was opened and is within its day: the phone its code went to, from the link's own row. */
export const openedLinkPhone = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.union(v.null(), v.object({ phone: v.string(), userId: v.id("users") })),
  handler: async (ctx, { tokenHash }) => {
    const row = await ctx.db
      .query("textSignInLinks")
      .withIndex("by_token", (q) => q.eq("tokenHash", tokenHash))
      .first();
    if (row === null || row.openedAt === undefined || row.expiresAt <= Date.now()) return null;
    return { phone: row.phone, userId: row.userId };
  },
});

/**
 * The link page's sign-in (Pass 19 F-10): the page holds the link and the code
 * typed back, never the number. The phone is read from the link's own row, and
 * the same guess limit, code check and refusals as `phone-verify` apply.
 */
export async function linkSignIn(ctx: ActionCtx, token: unknown, code: unknown): Promise<{ userId: Id<"users"> } | null> {
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) return null;
  if (typeof code !== "string") return null;
  const digits = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(digits)) return null;
  const link = await ctx.runMutation(internal.functions.textSignIn.openedLinkPhone, { tokenHash: await hashToken(token) });
  if (link === null) return null;
  if (!(await ctx.runMutation(internal.functions.phoneSignIn.spendCheck, { phone: link.phone }))) return null;
  if ((await checkCode(ctx, link.phone, digits)) !== "approved") return null;
  const userId = await ctx.runMutation(internal.functions.phoneSignIn.signInUser, { phone: link.phone });
  // The phone must still be held by the account the link was made for.
  return userId !== null && userId === link.userId ? { userId } : null;
}

/** Texts the code again to the link's own phone, for the page's "send again"; the page never holds the number. */
export const resend = action({
  args: { token: v.string() },
  returns: v.object({ status: startStatus }),
  handler: async (ctx, { token }): Promise<{ status: StartStatus }> => {
    if (!TOKEN_SHAPE.test(token)) return { status: "failed" };
    const link = await ctx.runMutation(internal.functions.textSignIn.openedLinkPhone, { tokenHash: await hashToken(token) });
    if (link === null) return { status: "failed" };
    return { status: await textCodeToHolder(ctx, link.phone) };
  },
});

/**
 * Asked by `auth.ts` for a ten-digit code: `approved` once, for the phone it
 * was minted for, within five minutes; `wrong` otherwise. Only a guest pass
 * mints one now (`mintPhoneSignInCode`), for a page that has just proved the
 * phone with a texted code; opening a link mints none.
 */
export const consumeCode = internalMutation({
  args: { phone: v.string(), codeHash: v.string() },
  returns: v.union(v.literal("approved"), v.literal("wrong")),
  handler: async (ctx, { phone, codeHash }) => {
    const now = Date.now();
    for (const row of await ctx.db
      .query("textSignInLinks")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .take(50)) {
      if (row.codeHash !== codeHash || (row.codeExpiresAt ?? 0) <= now) continue;
      await ctx.db.delete(row._id);
      return "approved" as const;
    }
    return "wrong" as const;
  },
});

/** `auth.ts`'s check for a ten-digit code, typed here so `auth.ts` stays out of `api`'s inference. */
export async function checkLinkCode(ctx: ActionCtx, phone: string, code: string): Promise<"approved" | "wrong"> {
  return await ctx.runMutation(internal.functions.textSignIn.consumeCode, { phone, codeHash: await hashOneTimeCode("text-sign-in", code) });
}

/** Hourly: links a day past their life, opened or not. */
export const purgeExpired = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const cutoff = Date.now() - SIGN_IN_CODE_TTL_MS;
    for (const row of await ctx.db
      .query("textSignInLinks")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", cutoff))
      .take(200)) {
      await ctx.db.delete(row._id);
    }
    return null;
  },
});

/** Ten digits, leading zeros kept. */
export function newLinkCode(): string {
  const buffer = new Uint32Array(2);
  crypto.getRandomValues(buffer);
  // 2^64 is not a multiple of 10^10; the bias is under one part in 10^9.
  const value = (BigInt(buffer[0]!) << 32n) | BigInt(buffer[1]!);
  return (value % 10n ** BigInt(SIGN_IN_CODE_LENGTH)).toString().padStart(SIGN_IN_CODE_LENGTH, "0");
}
