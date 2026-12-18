import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalAction } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import {
  DIRECTORY_REVIEW_EMAIL,
  texLiveEmail,
  texLiveInviterEmail,
  MAX_REVIEWER_PASSWORD_MISSES,
  REVIEWER_PASSWORD_LENGTH,
  REVIEWER_PASSWORD_LIFETIME_MS,
  REVIEWER_PASSWORD_MISS_WINDOW_MS,
  hashReviewerPassword,
  newReviewerPassword,
  newSalt,
  passwordAccount,
  sameHash,
} from "./lib/reviewerPassword";
import { stagingPersonaOf } from "./lib/stagingPersona";
import { sendAccountMail } from "./lib/accountMail";
import { teamInbox } from "./signupAlerts";

/**
 * The password staff set for a review account (`lib/reviewerPassword.ts` says
 * why it exists and what holds it to CASA's controls).
 *
 * `set`, `setFromVault`, `mailToTeam` and `revoke` are internal: only someone holding the
 * deployment's deploy key runs them, through the "Set a reviewer password"
 * workflow. `check` is internal too, and reached only from the
 * `reviewer-password` sign-in provider in `auth.ts`.
 */

async function accountFor(ctx: MutationCtx, email: string): Promise<Id<"users">> {
  const existing = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).unique();
  if (existing !== null) return existing._id;
  // Made here, not by signing in: a credentials sign-in never makes an
  // account. It starts with no workspace, so its first sign-in picks a handle
  // like anyone's. It takes no founding slot (`billing/founding.ts`).
  const now = Date.now();
  return await ctx.db.insert("users", { email, emailVerificationTime: now, isActive: true, createdAt: now });
}

async function rowsFor(ctx: MutationCtx, email: string) {
  return await ctx.db.query("reviewerPasswords").withIndex("by_email", (q) => q.eq("email", email)).collect();
}

const setAnswer = v.object({ email: v.string(), password: v.string(), expiresAt: v.number() });

/** Replace the account's password with `password`, for 30 days. Returns when it expires. */
async function store(ctx: MutationCtx, email: string, password: string): Promise<number> {
  const userId = await accountFor(ctx, email);
  for (const row of await rowsFor(ctx, email)) await ctx.db.delete(row._id);
  const salt = newSalt();
  const now = Date.now();
  const expiresAt = now + REVIEWER_PASSWORD_LIFETIME_MS;
  await ctx.db.insert("reviewerPasswords", {
    email,
    userId,
    salt,
    hash: await hashReviewerPassword(email, salt, password),
    issuedAt: now,
    expiresAt,
    misses: 0,
    missWindowStart: now,
  });
  console.log(JSON.stringify({ event: "reviewerPassword.set", expiresAt }));
  return expiresAt;
}

/** What a password kept in 1Password must look like: `check` compares exactly 20 characters. */
/**
 * The accounts whose password is kept in 1Password (vault Context) and never leaves it: the directory reviewers'
 * (Billy, 2026-11-30) and Tex's staging test account (Billy, 2026-12-03; `texLiveEmail`).
 */
function isVaultAccount(email: string): boolean {
  return email === DIRECTORY_REVIEW_EMAIL || email === texLiveEmail() || email === texLiveInviterEmail();
}
const VAULT_PASSWORD = new RegExp(`^[A-Za-z0-9]{${REVIEWER_PASSWORD_LENGTH}}$`);

export const set = internalMutation({
  args: { email: v.string() },
  returns: setAnswer,
  handler: async (ctx, args) => {
    const email = passwordAccount(args.email);
    if (email === null) throw new Error("passwords are set only for the review accounts");
    // `set` answers with the password. The directory reviewers' password never leaves
    // 1Password in any form (Billy, 2026-11-30), so it is set only by `setFromVault`.
    if (isVaultAccount(email)) throw new Error(`${email}'s password is kept in 1Password; set it with setFromVault.`);
    const password = newReviewerPassword();
    const expiresAt = await store(ctx, email, password);
    return { email, password, expiresAt };
  },
});

/**
 * Set the directory reviewers' password to the one staff generated in 1Password
 * (vault Context). The workflow reads it with the repository's read-only
 * service account and hands it here; it answers only with the expiry, so nothing
 * derived from the password reaches a log, an artifact or mail (Billy,
 * 2026-11-30: not even sealed).
 */
/**
 * The staging test account's address and the persona Tex's staging Worker may act for are two settings
 * (`TEX_LIVE_EMAIL` and `TEX_STAGING_PERSONA`, `lib/stagingPersona.ts`), and the code means them to name one account.
 * A password is the stronger of the two capabilities: it signs a bot in unattended, whatever the persona door allows.
 * So where the persona is set and an account already exists at the configured address, that account must be the
 * persona's; a positive mismatch is a misconfigured deployment and is refused.
 *
 * Only a mismatch refuses. No account at the address yet is the ordinary first run — `store` makes it — and an unset
 * persona leaves the staging door shut anyway, so neither is a reason to hold the password back.
 */
async function personaMismatch(ctx: MutationCtx, email: string): Promise<string | null> {
  if (email !== texLiveEmail()) return null;
  const persona = stagingPersonaOf(process.env);
  if (persona === null) return null;
  const existing = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).unique();
  if (existing === null || existing._id === persona.userId) return null;
  return "TEX_LIVE_EMAIL names an account that TEX_STAGING_PERSONA does not: set them to one account, and check the address for a typo.";
}

export const setFromVault = internalMutation({
  args: { email: v.string(), password: v.string() },
  returns: v.object({ expiresAt: v.number() }),
  handler: async (ctx, args) => {
    const email = passwordAccount(args.email);
    if (email === null || !isVaultAccount(email)) throw new Error("only directory-review's, tex-live's and tex-live-inviter's passwords are kept in 1Password");
    if (!VAULT_PASSWORD.test(args.password)) throw new Error(`the 1Password item must hold ${REVIEWER_PASSWORD_LENGTH} letters and digits`);
    const mismatch = await personaMismatch(ctx, email);
    if (mismatch !== null) throw new Error(mismatch);
    return { expiresAt: await store(ctx, email, args.password) };
  },
});

export const mailToTeam = internalAction({
  args: { email: v.string() },
  returns: v.object({ mailed: v.boolean(), expiresAt: v.number() }),
  handler: async (ctx, args): Promise<{ mailed: boolean; expiresAt: number }> => {
    // The directory reviewers' password never goes into mail (Billy, 2026-11-30): it is
    // kept in 1Password and set from there (`setFromVault`).
    if (isVaultAccount(passwordAccount(args.email) ?? "")) {
      throw new Error("this password is never mailed; it is kept in 1Password (setFromVault).");
    }
    const to = teamInbox();
    if (to === null) throw new Error("SIGNUP_ALERTS_EMAIL names no team inbox; nowhere to send the password.");
    const { email, password, expiresAt } = await ctx.runMutation(internal.functions.reviewerPasswords.set, args);
    const until = new Date(expiresAt).toUTCString();
    await sendAccountMail("reviewerPassword.mailed", {
      to,
      subject: `Password for ${email}`,
      text:
        `Sign in at https://context.lc/login with ${email} and this password:\n\n${password}\n\n` +
        `It expires ${until}. Setting another replaces it; revoking it ends it now. ` +
        `After ten wrong passwords in an hour it refuses everyone until the hour is up. ` +
        `Give it only through the reviewer's private form.\n`,
    });
    return { mailed: true, expiresAt };
  },
});

export const revoke = internalMutation({
  args: { email: v.string() },
  returns: v.object({ revoked: v.number() }),
  handler: async (ctx, args) => {
    const email = passwordAccount(args.email);
    if (email === null) throw new Error("passwords are set only for the review accounts");
    const rows = await rowsFor(ctx, email);
    for (const row of rows) await ctx.db.delete(row._id);
    console.log(JSON.stringify({ event: "reviewerPassword.revoked", count: rows.length }));
    return { revoked: rows.length };
  },
});

/**
 * The account `password` opens, or `null`. Spends a miss for every wrong
 * password, and refuses everything once ten are spent in the hour.
 */
export const check = internalMutation({
  args: { email: v.string(), password: v.string() },
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx, args) => {
    const email = passwordAccount(args.email);
    if (email === null) return null;
    const [row] = await rowsFor(ctx, email);
    if (row === undefined) return null;
    const now = Date.now();
    if (row.expiresAt <= now) {
      await ctx.db.delete(row._id);
      return null;
    }
    const windowOver = now - row.missWindowStart >= REVIEWER_PASSWORD_MISS_WINDOW_MS;
    const misses = windowOver ? 0 : row.misses;
    if (misses >= MAX_REVIEWER_PASSWORD_MISSES) return null;
    const typed = args.password;
    const right =
      typed.length === REVIEWER_PASSWORD_LENGTH && sameHash(await hashReviewerPassword(email, row.salt, typed), row.hash);
    if (!right) {
      await ctx.db.patch(row._id, { misses: misses + 1, missWindowStart: windowOver ? now : row.missWindowStart });
      console.log(JSON.stringify({ event: "reviewerPassword.miss", misses: misses + 1 }));
      return null;
    }
    const user = await ctx.db.get(row.userId);
    if (user === null || user.email?.trim().toLowerCase() !== email) return null;
    console.log(JSON.stringify({ event: "reviewerPassword.signIn" }));
    return row.userId;
  },
});
