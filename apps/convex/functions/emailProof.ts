import { getAuthUserId } from "./lib/signedIn";
import { ConvexError, v } from "convex/values";
import { action, internalAction, internalQuery, query } from "../_generated/server";
import { internalMutation, mutation } from "./lib/rowWatch/mutations";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { tryConsumeRateLimit } from "./lib/rateLimit";
import { sendAccountMail } from "./lib/accountMail";
import { DIRECTORY_REVIEW_EMAIL, DIRECTORY_REVIEW_PROVIDER_ID } from "./lib/reviewerAccount";
import {
  confirmedEmailsOf,
  EMAIL_PROOF_SEND_LIMIT,
  EMAIL_PROOF_SEND_WINDOW_MS,
  EMAIL_PROOF_WINDOW_MS,
  emailProofSendKey,
  hasEmailProof,
  liveSessionOf,
  maskEmail,
  requireEmailProof,
  signOutSession,
  signOutSessions,
} from "./lib/emailProof";
import { hashOneTimeCode } from "./lib/oneTimeCodes";
import { isIsolatedPreview } from "./lib/previewDeployment";
import { deviceLabelsOf } from "./lib/signInDevices";

/**
 * "Check it's you" (board k2): the session mails itself a code at one of the
 * person's own confirmed emails and types it back, which lets it make big
 * changes for fifteen minutes. See `lib/emailProof.ts` for what counts as a
 * big change and why the proof is per session.
 */

const CODE_LENGTH = 6;
const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_WRONG_TRIES = 5;

function requireSignedIn(userId: Id<"users"> | null): Id<"users"> {
  if (userId === null) throw new ConvexError({ code: "NOT_AUTHENTICATED", message: "Not authenticated" });
  return userId;
}

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(1));
  return String(bytes[0] % 10 ** CODE_LENGTH).padStart(CODE_LENGTH, "0");
}

/** Every address a person has confirmed, for the gateway to match a link made for an address. INTERNAL. */
export const confirmedEmails = internalQuery({
  args: { userId: v.id("users") },
  returns: v.array(v.string()),
  handler: async (ctx, { userId }) => await confirmedEmailsOf(ctx, userId),
});

/** Whether this session may make big changes now, and where a code can go. */
export const myEmailProof = query({
  args: {},
  returns: v.object({ proven: v.boolean(), emails: v.array(v.string()) }),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return { proven: false, emails: [] };
    return {
      proven: await hasEmailProof(ctx, userId),
      emails: (await confirmedEmailsOf(ctx, userId)).map(maskEmail),
    };
  },
});

export const prepareCode = internalMutation({
  args: { userId: v.id("users"), sessionId: v.id("authSessions"), to: v.number(), hashedCode: v.string() },
  returns: v.union(
    v.object({ status: v.literal("ok"), email: v.string() }),
    v.object({ status: v.union(v.literal("no_email"), v.literal("too_many"), v.literal("signed_out")) }),
  ),
  handler: async (ctx, { userId, sessionId, to, hashedCode }) => {
    if ((await liveSessionOf(ctx, userId)) !== sessionId) return { status: "signed_out" as const };
    const emails = await confirmedEmailsOf(ctx, userId);
    const email = emails[to];
    if (email === undefined) return { status: "no_email" as const };
    if (!(await tryConsumeRateLimit(ctx, { key: emailProofSendKey(userId), limit: EMAIL_PROOF_SEND_LIMIT, windowMs: EMAIL_PROOF_SEND_WINDOW_MS }))) {
      return { status: "too_many" as const };
    }
    const old = await ctx.db
      .query("emailProofCodes")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .take(10);
    for (const row of old) await ctx.db.delete(row._id);
    await ctx.db.insert("emailProofCodes", {
      userId,
      sessionId,
      email,
      hashedCode,
      expiresAt: Date.now() + CODE_TTL_MS,
      wrongTries: 0,
    });
    return { status: "ok" as const, email };
  },
});

/** Mail a code to one of this person's own emails (`to` indexes `myEmailProof.emails`). */
export const startEmailProof = action({
  args: { to: v.optional(v.number()) },
  returns: v.object({ status: v.string(), sentTo: v.optional(v.string()) }),
  handler: async (ctx, args): Promise<{ status: string; sentTo?: string }> => {
    const userId = requireSignedIn((await getAuthUserId(ctx)) as Id<"users"> | null);
    const sessionId = await ctx.runQuery(internal.functions.emailProof.sessionFor, { userId });
    if (sessionId === null) return { status: "signed_out" };
    const code = newCode();
    const prepared = await ctx.runMutation(internal.functions.emailProof.prepareCode, {
      userId,
      sessionId,
      to: args.to ?? 0,
      hashedCode: await hashOneTimeCode("email-proof", code),
    });
    if (prepared.status !== "ok") return { status: prepared.status };
    await ctx.scheduler.runAfter(0, internal.functions.emailProof.mailCode, { email: prepared.email, code });
    return { status: "sent", sentTo: maskEmail(prepared.email) };
  },
});

export const mailCode = internalAction({
  args: { email: v.string(), code: v.string() },
  returns: v.null(),
  handler: async (_ctx, { email, code }) => {
    await sendAccountMail("email_proof_code", {
      to: email,
      subject: `${code} is your Context code`,
      text:
        `${code} is your code to confirm a change to your Context account.\n\n` +
        `It expires in ten minutes. If you didn't ask for it, someone may be signed in with your phone number: ` +
        `open Context, go to Account › Signed in and sign out the devices you don't know, then call your carrier.`,
    });
    return null;
  },
});

/** This request's live session, for the actions above (they cannot read the database). */
export const sessionFor = internalQuery({
  args: { userId: v.id("users") },
  returns: v.union(v.id("authSessions"), v.null()),
  handler: async (ctx, { userId }) => await liveSessionOf(ctx, userId),
});

export const consumeCode = internalMutation({
  args: { userId: v.id("users"), sessionId: v.id("authSessions"), hashedCode: v.string() },
  returns: v.union(v.literal("confirmed"), v.literal("wrong"), v.literal("expired")),
  handler: async (ctx, { userId, sessionId, hashedCode }) => {
    if ((await liveSessionOf(ctx, userId)) !== sessionId) return "expired";
    const row = await ctx.db
      .query("emailProofCodes")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .first();
    if (row === null || row.userId !== userId) return "expired";
    if (row.expiresAt <= Date.now()) {
      await ctx.db.delete(row._id);
      return "expired";
    }
    if (row.hashedCode !== hashedCode) {
      if (row.wrongTries + 1 >= MAX_WRONG_TRIES) await ctx.db.delete(row._id);
      else await ctx.db.patch(row._id, { wrongTries: row.wrongTries + 1 });
      return "wrong";
    }
    await ctx.db.delete(row._id);
    // The address may have been removed since the code was mailed.
    if (!(await confirmedEmailsOf(ctx, userId)).includes(row.email)) return "expired";
    const old = await ctx.db
      .query("emailProofs")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .take(10);
    for (const proof of old) await ctx.db.delete(proof._id);
    await ctx.db.insert("emailProofs", { userId, sessionId, until: Date.now() + EMAIL_PROOF_WINDOW_MS });
    return "confirmed";
  },
});

/** Type back the mailed code. */
export const confirmEmailProof = action({
  args: { code: v.string() },
  returns: v.object({ status: v.string() }),
  handler: async (ctx, args): Promise<{ status: string }> => {
    const userId = requireSignedIn((await getAuthUserId(ctx)) as Id<"users"> | null);
    const code = args.code.replace(/\s/g, "");
    if (!/^\d{6}$/.test(code)) return { status: "wrong" };
    const sessionId = await ctx.runQuery(internal.functions.emailProof.sessionFor, { userId });
    if (sessionId === null) return { status: "expired" };
    const status = await ctx.runMutation(internal.functions.emailProof.consumeCode, {
      userId,
      sessionId,
      hashedCode: await hashOneTimeCode("email-proof", code),
    });
    return { status };
  },
});

// ── Signed in (board k3's footer) ──────────────────────────────────────────

/**
 * The devices signed in to this account: when each started, and which is this one.
 *
 * This one is read by itself, never left to the page of the newest hundred:
 * the app takes an empty list to mean its own session has ended, and goes to
 * sign-in (`EndedSession`), so a live session must always be in it.
 */
export const mySessions = query({
  args: {},
  returns: v.array(
    v.object({ id: v.id("authSessions"), signedInAt: v.number(), current: v.boolean(), label: v.optional(v.string()) }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const current = await liveSessionOf(ctx, userId);
    const now = Date.now();
    const labels = await deviceLabelsOf(ctx, userId);
    const mine = current === null ? null : await ctx.db.get(current);
    const newest = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", userId))
      .order("desc")
      .take(100);
    return [...(mine === null ? [] : [mine]), ...newest.filter((session) => session._id !== current)]
      .filter((session) => session.expirationTime > now)
      .sort((a, b) => b._creationTime - a._creationTime)
      .map((session) => {
        // A coarse label like "Chrome on Mac" once the device reported itself; never its id (`lib/signInDevices.ts`).
        const label = labels.get(session._id);
        return { id: session._id, signedInAt: session._creationTime, current: session._id === current, ...(label ? { label } : {}) };
      });
  },
});

/** Sign out one other device, or every other device. A big change: it can lock somebody out. */
export const signOutOthers = mutation({
  args: { session: v.optional(v.id("authSessions")) },
  returns: v.object({ signedOut: v.number() }),
  handler: async (ctx, args) => {
    const userId = requireSignedIn(await getAuthUserId(ctx));
    await requireEmailProof(ctx, userId);
    const current = await liveSessionOf(ctx, userId);
    if (args.session === undefined) return { signedOut: await signOutSessions(ctx, userId, current) };
    const target = await ctx.db.get(args.session);
    if (target === null || target.userId !== userId || target._id === current) return { signedOut: 0 };
    await signOutSession(ctx, target._id);
    return { signedOut: 1 };
  },
});

/**
 * Sign out every device, this one included (Dev2, 2026-11-16: "sign out of all
 * devices I'm currently signed into"). The same big change as signing the
 * others out, with this session's own rows going in the same transaction, so
 * a sign-out here that never reaches the server cannot leave this one behind.
 * The app clears its own copy afterwards; that call's server half then finds
 * nothing to delete, which the auth client swallows.
 */
export const signOutEverywhere = mutation({
  args: {},
  returns: v.object({ signedOut: v.number() }),
  handler: async (ctx) => {
    const userId = requireSignedIn(await getAuthUserId(ctx));
    await requireEmailProof(ctx, userId);
    return { signedOut: await signOutSessions(ctx, userId, null) };
  },
});

// ── For actions ────────────────────────────────────────────────────────────

/**
 * `requireEmailProof` for an action, which cannot read the database itself.
 * The caller's identity travels with `ctx.runQuery`, so this reads the same
 * session the action was called from.
 */
export const requireProof = internalQuery({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = requireSignedIn(await getAuthUserId(ctx));
    await requireEmailProof(ctx, userId);
    return null;
  },
});

/**
 * Directory reviewers receive the isolated sample account's fixed credential,
 * not access to our inbox. Only connector approval accepts that credential as
 * sufficient: account changes, storage changes and the historical reviewer
 * account still require the ordinary emailed proof.
 */
export const requireConnectorProof = internalQuery({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = requireSignedIn(await getAuthUserId(ctx));
    const user = await ctx.db.get(userId);
    if (user?.email === DIRECTORY_REVIEW_EMAIL && user.emailVerificationTime !== undefined && await liveSessionOf(ctx, userId)) {
      const accounts = await ctx.db.query("authAccounts").withIndex("providerAndAccountId", q => q.eq("provider", DIRECTORY_REVIEW_PROVIDER_ID).eq("providerAccountId", DIRECTORY_REVIEW_EMAIL)).take(2);
      if (accounts.length === 1 && accounts[0]!.userId === userId) return null;
    }
    await requireEmailProof(ctx, userId);
    return null;
  },
});

/** Rebinding storage a workspace already has is a big change; binding new storage is not. */
export const requireProofToRebind = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    const userId = requireSignedIn(await getAuthUserId(ctx));
    const existing = await ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (existing !== null) await requireEmailProof(ctx, userId);
    return null;
  },
});

/** The preview seed's fictional personas (packages/sandbox/src/sign-in-code.mjs PERSONAS). */
const PREVIEW_PERSONA_EMAIL = /^(alpha|beta|gamma|delta|epsilon)@supa\.media$/;

/**
 * Preview only: replace the code a persona's session just asked for with a
 * fresh one and return it, so an agent testing a pull request's preview can
 * pass "Check it's you" without a mailbox (a preview sends no mail). The app
 * still has to press Send first, so the flow under test is the real one: the
 * code row, its session, its expiry and its wrong-try limit are all the
 * ordinary ones; only the digits come back here instead of by mail.
 *
 * Internal, and refused anywhere but an isolated preview and for anyone but a
 * seeded persona: only the preview deploy key runs it (`convex run`), through
 * `packages/sandbox/src/agent-sign-in.mjs proof`, which seals the code to the
 * agent's key because Actions logs are public.
 */
export const previewReissue = internalMutation({
  args: { email: v.string() },
  returns: v.object({ code: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { email }) => {
    if (!isIsolatedPreview()) throw new Error("emailProof:previewReissue runs only on a preview deployment.");
    const address = email.trim().toLowerCase();
    if (!PREVIEW_PERSONA_EMAIL.test(address)) throw new Error("emailProof:previewReissue is only for the preview personas.");
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", address))
      .first();
    if (user === null) throw new Error("No such persona on this preview.");
    const rows = await ctx.db
      .query("emailProofCodes")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();
    const waiting = rows.filter((row) => row.expiresAt > Date.now()).sort((a, b) => b._creationTime - a._creationTime)[0];
    if (waiting === undefined) throw new Error("No code is waiting: press Send in the app's \"Check it's you\" first.");
    const code = newCode();
    const expiresAt = Date.now() + CODE_TTL_MS;
    await ctx.db.patch(waiting._id, { hashedCode: await hashOneTimeCode("email-proof", code), wrongTries: 0, expiresAt });
    return { code, expiresAt };
  },
});
