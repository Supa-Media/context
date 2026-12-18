import { ConvexError, v } from "convex/values";
import { normalizeEmail } from "@context/shared";
import { internalAction, internalQuery, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { internalMutation, mutation } from "./lib/rowWatch/mutations";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { getAuthUserId } from "./lib/signedIn";
import { maskEmail, phoneSignInPaused, requireEmailProof } from "./lib/emailProof";
import { accountsForEmail } from "./lib/signInEmails";
import { tryConsumeRateLimit } from "./lib/rateLimit";
import { isPhoneAdmitted, mayCreateUser } from "./lib/waitlist";
import { sendAccountMail } from "./lib/accountMail";
import { newPhoneAccount, phoneHolder } from "./phoneSignIn";
import { scheduleSignInAlert } from "./signInAlerts";
import { afterAccountCreated } from "./lib/oneSignIn/accountCreated";
import {
  GOOGLE_PROVIDER,
  GOOGLE_SIGN_IN_TTL_MS,
  MAX_EMAIL_CODE_TRIES,
  decide,
  fillNameIfEmpty,
  googleAccountOf,
  googleOn,
  hasConfirmedEmail,
  keyMatches,
  oneSignInOn,
  recordGoogle,
} from "./lib/oneSignIn/rules";

/**
 * Sign-in step 3: one sign-in for Tex and Context, and Google as the one new way in
 * (projects/sign-in-sign-up-redo/step-3-architecture.md; Seyi, 2026-12-09, "Yes to sign-in step 3").
 *
 * Google never makes a second account for someone who already has one. The rules are in
 * `lib/oneSignIn/rules.ts` (its `decide()`); this file holds the Google sign-in in flight (`googleSignIns`) and what
 * finishing it does. The HTTP half, Google's round trip, is `lib/oneSignIn/routes.ts`; the provider that signs in
 * is `lib/oneSignIn/provider.ts`.
 *
 * - A row is bound to the browser that started it: the browser keeps a key, the row keeps its hash, and nothing here
 *   reads or spends a row without the key. A completion secret set in a cookie on the start binds Google's callback to
 *   the same browser, the binding every third-party connect carries (`hashedState` with `hashedCompletion`), so a
 *   sign-in somebody else started cannot be finished by sending its Google link to another person.
 * - It is spent once, within 15 minutes of the callback, and every rule is read again in the transaction that signs
 *   in (`finish`): what Google said is kept, what it means is decided fresh.
 * - With no match nothing is created until a phone's texted code is typed back. An account is made only then, only
 *   through the invite gate, and only then does a signup alert or conversion fire.
 * - A texted code alone never puts a Google ID or an address on an account that has a confirmed email (the SIM-swap
 *   rule, docs/decisions/identity-and-access/account-safety.md): that waits on `attachGoogle`, behind an emailed proof.
 *
 * Unless `CONTEXT_ONE_SIGNIN` is "on", every function here answers as if there were nothing to find.
 */

const START_PER_HOUR = 600;
const HOUR_MS = 60 * 60 * 1000;
/** The same per-address budget as adding an email with a mailed code (`signInEmails.ts`, `ADDRESS_SEND_LIMIT`). */
const ADDRESS_SEND_LIMIT = 3;

const refused = (reason: "unverified" | "ambiguous" | "expired" | "too_many") => ({ kind: "refused" as const, reason });

const stateValidator = v.union(
  v.object({ kind: v.literal("ready") }),
  v.object({ kind: v.literal("email_code"), masked: v.string() }),
  v.object({ kind: v.literal("phone"), allowNew: v.boolean() }),
  v.object({ kind: v.literal("attach_needs_email_proof") }),
  v.object({
    kind: v.literal("refused"),
    reason: v.union(v.literal("unverified"), v.literal("ambiguous"), v.literal("expired"), v.literal("too_many")),
  }),
);

/** The row `g` names, when `key` is the browser key it was started with and it has not lapsed. */
async function rowFor(ctx: QueryCtx, g: string, key: string): Promise<Doc<"googleSignIns"> | null> {
  const id = ctx.db.normalizeId("googleSignIns", g);
  if (id === null) return null;
  const row = await ctx.db.get(id);
  if (row === null || row.expiresAt <= Date.now() || !(await keyMatches(row, key))) return null;
  return row;
}

/** The same, for the provider, which has hashed the key already. */
async function rowForHash(ctx: QueryCtx, g: string, keyHash: string): Promise<Doc<"googleSignIns"> | null> {
  const id = ctx.db.normalizeId("googleSignIns", g);
  if (id === null) return null;
  const row = await ctx.db.get(id);
  if (row === null || row.expiresAt <= Date.now() || row.keyHash !== keyHash) return null;
  return row;
}

// ── For the screens ────────────────────────────────────────────────────────

/** Whether the one sign-in is on, and whether Google is offered. Public: the sign-in page asks before anyone is in. */
export const settings = query({
  args: {},
  returns: v.object({ on: v.boolean(), google: v.boolean() }),
  handler: async () => ({ on: oneSignInOn(), google: googleOn() }),
});

/** What the `/login/google` screen shows for the row `g`, to the browser holding its key only. */
export const googleState = query({
  args: { g: v.string(), key: v.string() },
  returns: stateValidator,
  handler: async (ctx, { g, key }) => {
    if (!oneSignInOn()) return refused("expired");
    const row = await rowFor(ctx, g, key);
    if (row === null || row.outcome === undefined || row.email === undefined) return refused("expired");
    if (row.attachTo !== undefined) return { kind: "attach_needs_email_proof" as const };
    switch (row.outcome) {
      case "ready":
        return { kind: "ready" as const };
      case "email_code":
        return { kind: "email_code" as const, masked: maskEmail(row.email) };
      case "phone":
        return { kind: "phone" as const, allowNew: row.from !== "tex" };
      default:
        return refused(row.outcome);
    }
  },
});

/** The Google sign-in on this account, for Account settings. */
export const myGoogle = query({
  args: {},
  returns: v.union(v.null(), v.object({ email: v.string() })),
  handler: async (ctx) => {
    if (!oneSignInOn()) return null;
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const account = await googleAccountOf(ctx, userId);
    return account === null ? null : { email: account.emailVerified ?? "" };
  },
});

function requireSignedIn(userId: Id<"users"> | null): Id<"users"> {
  if (userId === null) throw new ConvexError({ code: "NOT_AUTHENTICATED", message: "Not authenticated" });
  return userId;
}

/** Take Google off this account's sign-in methods. A big change: it needs an emailed proof. */
export const removeGoogle = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (!oneSignInOn()) return null;
    const userId = requireSignedIn(await getAuthUserId(ctx));
    await requireEmailProof(ctx, userId);
    for (const account of await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) => q.eq("userId", userId).eq("provider", GOOGLE_PROVIDER))
      .take(10)) {
      await ctx.db.delete(account._id);
    }
    return null;
  },
});

/**
 * Put the Google ID on the account a phone just signed in to, when that account has a confirmed email: only after
 * this session confirmed a code mailed to it (`EMAIL_PROOF_REQUIRED` otherwise; the app's proof dialog retries).
 */
export const attachGoogle = mutation({
  args: { g: v.string(), key: v.string() },
  returns: v.object({ status: v.union(v.literal("attached"), v.literal("expired"), v.literal("taken")) }),
  handler: async (ctx, { g, key }) => {
    if (!oneSignInOn()) return { status: "expired" as const };
    const userId = requireSignedIn(await getAuthUserId(ctx));
    const row = await rowFor(ctx, g, key);
    if (row === null || row.attachTo !== userId || row.sub === undefined || row.email === undefined) {
      return { status: "expired" as const };
    }
    await requireEmailProof(ctx, userId);
    const recorded = await recordGoogle(ctx, userId, row.sub, row.email);
    await ctx.db.delete(row._id);
    if (recorded) await tellGoogleAdded(ctx, userId);
    return { status: recorded ? ("attached" as const) : ("taken" as const) };
  },
});

// ── Google's round trip (`lib/oneSignIn/routes.ts`) ────────────────────────

/** `/auth/google/start`: keep the attempt. `false` when the hourly budget is spent. */
export const park = internalMutation({
  args: {
    keyHash: v.string(),
    hashedState: v.string(),
    hashedCompletion: v.string(),
    next: v.optional(v.string()),
    from: v.optional(v.literal("tex")),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    if (!(await tryConsumeRateLimit(ctx, { key: "googleSignIn.start", limit: START_PER_HOUR, windowMs: HOUR_MS }))) return false;
    await ctx.db.insert("googleSignIns", { ...args, expiresAt: Date.now() + GOOGLE_SIGN_IN_TTL_MS });
    // Lapsed rows are swept a few at a time as new ones start.
    for (const stale of await ctx.db
      .query("googleSignIns")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", Date.now()))
      .take(20)) {
      await ctx.db.delete(stale._id);
    }
    return true;
  },
});

/** The attempt Google's round trip left under `hashedState`, before the callback fills it in. */
async function attemptUnder(ctx: QueryCtx, hashedState: string): Promise<Doc<"googleSignIns"> | null> {
  return await ctx.db
    .query("googleSignIns")
    .withIndex("by_hashed_state", (q) => q.eq("hashedState", hashedState))
    .unique();
}

/**
 * Whether this attempt may go on: a row under this state, unlapsed and unanswered, whose completion hash is this
 * browser's. A row under the state with any other secret is deleted, so a wrong secret spends the attempt and is
 * never something to retry against a state somebody holds. Every refusal is the same `null`.
 */
async function claimable(ctx: MutationCtx, hashedState: string, hashedCompletion: string): Promise<Doc<"googleSignIns"> | null> {
  const row = await attemptUnder(ctx, hashedState);
  if (row === null || row.outcome !== undefined) return null;
  if (row.hashedCompletion !== hashedCompletion || row.expiresAt <= Date.now()) {
    await ctx.db.delete(row._id);
    return null;
  }
  return row;
}

/** `/auth/google/callback`: the attempt this state and this browser's completion secret started, before the code is spent. */
export const open = internalMutation({
  args: { hashedState: v.string(), hashedCompletion: v.string() },
  returns: v.union(v.null(), v.object({ next: v.optional(v.string()), from: v.optional(v.literal("tex")) })),
  handler: async (ctx, { hashedState, hashedCompletion }) => {
    const row = await claimable(ctx, hashedState, hashedCompletion);
    if (row === null) return null;
    return {
      ...(row.next === undefined ? {} : { next: row.next }),
      ...(row.from === undefined ? {} : { from: row.from }),
    };
  },
});

/**
 * `/auth/google/callback`: what Google said, and what it means. The state is spent here, so a callback replays
 * nothing. For a verified non-Gmail address matching one account, the code the callback will mail is kept, hashed,
 * under the same per-address budget as adding an email.
 */
export const complete = internalMutation({
  args: {
    hashedState: v.string(),
    hashedCompletion: v.string(),
    sub: v.string(),
    email: v.string(),
    emailVerified: v.boolean(),
    name: v.optional(v.string()),
    emailCodeHash: v.string(),
  },
  returns: v.union(v.null(), v.object({ g: v.string(), mail: v.boolean() })),
  handler: async (ctx, { hashedState, hashedCompletion, emailCodeHash, ...claims }) => {
    const row = await claimable(ctx, hashedState, hashedCompletion);
    if (row === null) return null;
    const email = normalizeEmail(claims.email);
    const decision = await decide(ctx, { ...claims, email });
    let outcome: NonNullable<Doc<"googleSignIns">["outcome"]> = decision.kind;
    if (outcome === "email_code") {
      const room = await tryConsumeRateLimit(ctx, { key: `signInEmail.sendTo:${email}`, limit: ADDRESS_SEND_LIMIT, windowMs: HOUR_MS });
      if (!room) outcome = "too_many";
    }
    await ctx.db.patch(row._id, {
      hashedState: undefined,
      hashedCompletion: undefined,
      sub: claims.sub,
      email,
      emailVerified: claims.emailVerified,
      ...(claims.name === undefined ? {} : { name: claims.name }),
      outcome,
      ...(outcome === "email_code" ? { emailCodeHash, emailCodeWrongTries: 0 } : {}),
      expiresAt: Date.now() + GOOGLE_SIGN_IN_TTL_MS,
    });
    return { g: row._id as string, mail: outcome === "email_code" };
  },
});

// ── Signing in (`lib/oneSignIn/provider.ts`) ──────────────────────────────

/** Whether `g` is this browser's, before a texted-code guess is spent on it. */
export const rowIsMine = internalQuery({
  args: { g: v.string(), keyHash: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { g, keyHash }) => {
    const row = await rowForHash(ctx, g, keyHash);
    return row !== null && row.outcome === "phone" && row.attachTo === undefined;
  },
});

/**
 * Finish a Google sign-in, re-reading the rules now. `phone` is set only once the provider has checked its texted
 * code; `emailCodeHash` is the hash of the code typed back. The row is spent by any sign-in it makes; a phone sign-in
 * into an account with a confirmed email keeps it, marked, for `attachGoogle`.
 */
export const finish = internalMutation({
  args: {
    g: v.string(),
    keyHash: v.string(),
    phone: v.optional(v.string()),
    emailCodeHash: v.optional(v.string()),
    newAccount: v.boolean(),
  },
  returns: v.union(v.null(), v.id("users")),
  handler: async (ctx, { g, keyHash, phone, emailCodeHash, newAccount }) => {
    if (!oneSignInOn()) return null;
    const row = await rowForHash(ctx, g, keyHash);
    if (row === null || row.outcome === undefined || row.attachTo !== undefined) return null;
    const { sub, email, emailVerified } = row;
    if (sub === undefined || email === undefined || emailVerified === undefined) return null;
    const decision = await decide(ctx, { sub, email, emailVerified, ...(row.name === undefined ? {} : { name: row.name }) });
    switch (decision.kind) {
      case "unverified":
      case "ambiguous":
        await ctx.db.delete(row._id);
        return null;
      case "ready":
        return await signInThere(ctx, row, decision.userId);
      case "email_code": {
        if (emailCodeHash === undefined || row.emailCodeHash === undefined) return null;
        if (emailCodeHash !== row.emailCodeHash) {
          const tries = (row.emailCodeWrongTries ?? 0) + 1;
          if (tries >= MAX_EMAIL_CODE_TRIES) await ctx.db.delete(row._id);
          else await ctx.db.patch(row._id, { emailCodeWrongTries: tries });
          return null;
        }
        return await signInThere(ctx, row, decision.userId);
      }
      case "phone":
        if (phone !== undefined) return await finishWithPhone(ctx, row, phone);
        if (newAccount) return await newGoogleAccount(ctx, row);
        return null;
    }
  },
});

/** Sign in to `userId`, putting the Google ID on it if it has none, and spend the row. */
async function signInThere(ctx: MutationCtx, row: Doc<"googleSignIns">, userId: Id<"users">): Promise<Id<"users">> {
  if (await recordGoogle(ctx, userId, row.sub!, row.email!)) await tellGoogleAdded(ctx, userId);
  await fillNameIfEmpty(ctx, userId, row.name);
  await ctx.db.delete(row._id);
  return userId;
}

/** Whether `email` is free for `userId`: no other account holds it, confirmed or not. */
async function emailFreeFor(ctx: QueryCtx, email: string, userId: Id<"users"> | null): Promise<boolean> {
  return (await accountsForEmail(ctx, email, { verifiedOnly: false })).every((holder) => holder === userId);
}

/** No match, and the person proved a phone. */
async function finishWithPhone(ctx: MutationCtx, row: Doc<"googleSignIns">, phone: string): Promise<Id<"users"> | null> {
  const email = row.email!;
  const holder = await phoneHolder(ctx, phone);
  if (holder !== null) {
    if (await phoneSignInPaused(ctx, holder)) return null;
    await scheduleSignInAlert(ctx, holder, phone);
    if (await hasConfirmedEmail(ctx, holder)) {
      // A texted code alone: sign in only. The Google ID waits for an emailed proof (`attachGoogle`).
      await ctx.db.patch(row._id, { attachTo: holder });
      return holder;
    }
    // Both the mailbox and the phone are proven: the Google address becomes the account's first email.
    if (await emailFreeFor(ctx, email, holder)) await ctx.db.patch(holder, { email, emailVerificationTime: Date.now() });
    return await signInThere(ctx, row, holder);
  }
  // Held by nobody: an account is made now, through the gate the phone or the address would pass on its own.
  const admitted = (await mayCreateUser(ctx.db as never, { provider: GOOGLE_PROVIDER, email })) || (await isPhoneAdmitted(ctx.db, phone));
  if (!admitted) return null;
  const userId = await newPhoneAccount(ctx, phone, row.from === "tex" ? { signup: { via: "tex" } } : {});
  if (await emailFreeFor(ctx, email, userId)) await ctx.db.patch(userId, { email, emailVerificationTime: Date.now() });
  await recordGoogle(ctx, userId, row.sub!, email);
  await fillNameIfEmpty(ctx, userId, row.name);
  await ctx.db.delete(row._id);
  return userId;
}

/** "I'm new", with no phone: never for a Tex arrival, who must give one, and only through the invite gate. */
async function newGoogleAccount(ctx: MutationCtx, row: Doc<"googleSignIns">): Promise<Id<"users"> | null> {
  if (row.from === "tex") return null;
  const email = row.email!;
  if (!(await mayCreateUser(ctx.db as never, { provider: GOOGLE_PROVIDER, email }))) return null;
  if (!(await emailFreeFor(ctx, email, null))) return null;
  const now = Date.now();
  const userId = await ctx.db.insert("users", { email, emailVerificationTime: now, isActive: true, createdAt: now });
  await afterAccountCreated(ctx, userId);
  await recordGoogle(ctx, userId, row.sub!, email);
  await fillNameIfEmpty(ctx, userId, row.name);
  await ctx.db.delete(row._id);
  return userId;
}

// ── Telling the person ─────────────────────────────────────────────────────

/** A Google ID went on an existing account: its email hears about it. */
async function tellGoogleAdded(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.functions.oneSignIn.mailGoogleAdded, { userId });
}

export const mailTo = internalQuery({
  args: { userId: v.id("users") },
  returns: v.union(v.null(), v.object({ to: v.string(), google: v.string() })),
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    const google = await googleAccountOf(ctx, userId);
    if (user?.email === undefined || user.emailVerificationTime === undefined || google === null) return null;
    return { to: user.email, google: google.emailVerified ?? "" };
  },
});

export const mailGoogleAdded = internalAction({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const target = await ctx.runQuery(internal.functions.oneSignIn.mailTo, { userId });
    if (target === null) return null;
    await sendAccountMail("google_sign_in_added", {
      to: target.to,
      subject: "Google sign-in was added to your Context account",
      text:
        `You can now sign in to Context with the Google account ${target.google}.\n\n` +
        "If this wasn't you, open Account settings, remove Google from your sign-in methods, and sign out your other devices.",
    });
    return null;
  },
});
