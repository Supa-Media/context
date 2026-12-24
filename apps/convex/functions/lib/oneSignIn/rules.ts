import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { accountsForEmail, confirmedEmailsOf } from "../signInEmails";

/**
 * Sign-in step 3's rules for Google: one person, one account (projects/sign-in-sign-up-redo/step-3-architecture.md,
 * the "Google sign-in: one person, one account" table; signed off by Seyi, 2026-12-09). Pure reads here; the
 * writes are in `functions/oneSignIn.ts`.
 */

export const ONE_SIGNIN_ENV_VAR = "CONTEXT_ONE_SIGNIN";
export const GOOGLE_PROVIDER = "google";
/** A Google sign-in in flight lives this long after its callback, and its start this long before. */
export const GOOGLE_SIGN_IN_TTL_MS = 15 * 60 * 1000;
export const GOOGLE_SCOPES = "openid email profile";
export const GOOGLE_CALLBACK_PATH = "/auth/google/callback";
export const GOOGLE_START_PATH = "/auth/google/start";
/** Wrong mailed codes allowed against one Google sign-in. */
export const MAX_EMAIL_CODE_TRIES = 5;

/** The switch's value for the one sign-in without Google, whatever Google client the deployment holds (Dev, 2026-12-24). */
export const ONE_SIGNIN_NO_GOOGLE = "no-google";

/** Off unless `CONTEXT_ONE_SIGNIN` is exactly "on" or "no-google": unset is the old sign-in page. */
export function oneSignInOn(env: Record<string, string | undefined> = process.env): boolean {
  const value = env[ONE_SIGNIN_ENV_VAR];
  return value === "on" || value === ONE_SIGNIN_NO_GOOGLE;
}

/** Google is offered only when the flag is "on" itself and the OAuth client is set. */
export function googleOn(env: Record<string, string | undefined> = process.env): boolean {
  return env[ONE_SIGNIN_ENV_VAR] === "on" && Boolean(env.AUTH_GOOGLE_ID) && Boolean(env.AUTH_GOOGLE_SECRET);
}

/** Google runs these mailboxes, so its verification of one is reading it. Any other domain is only a claim. */
export function isGmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@").pop() ?? "";
  return domain === "gmail.com" || domain === "googlemail.com";
}

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomBase64Url(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** base64url(SHA-256(key)): what the browser sends as `key_hash`, and what a key must hash to. */
export async function keyHashOf(key: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))));
}

export const KEY_HASH_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const KEY_SHAPE = /^[A-Za-z0-9_-]{16,128}$/;

/** Whether `key` is the browser key this row was started with. */
export async function keyMatches(row: { keyHash: string }, key: unknown): Promise<boolean> {
  if (typeof key !== "string" || !KEY_SHAPE.test(key)) return false;
  return (await keyHashOf(key)) === row.keyHash;
}

/**
 * The `next` carried through Google: a rooted path inside the app, or nothing. The same narrowing as the app's
 * `safeNextRoute` (`apps/mobile/features/auth/redirect.ts`), which narrows it again on arrival.
 */
export function safeNext(next: string | null | undefined): string | undefined {
  if (typeof next !== "string") return undefined;
  const trimmed = next.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return undefined;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return undefined;
  return trimmed;
}

/** What Google said about the person, from the id token of a code this server exchanged. */
export interface GoogleClaims {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

export type Decision =
  | { kind: "ready"; userId: Id<"users"> }
  | { kind: "email_code"; userId: Id<"users"> }
  | { kind: "phone" }
  | { kind: "unverified" }
  | { kind: "ambiguous" };

/** The account a Google ID is on, if any. */
export async function accountForSub(ctx: QueryCtx, sub: string): Promise<Doc<"authAccounts"> | null> {
  return await ctx.db
    .query("authAccounts")
    .withIndex("providerAndAccountId", (q) => q.eq("provider", GOOGLE_PROVIDER).eq("providerAccountId", sub))
    .unique();
}

/** The Google sign-in on an account, if any. */
export async function googleAccountOf(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"authAccounts"> | null> {
  return await ctx.db
    .query("authAccounts")
    .withIndex("userIdAndProvider", (q) => q.eq("userId", userId).eq("provider", GOOGLE_PROVIDER))
    .first();
}

/**
 * The table, row by row. The Google ID first: Google's stable key. Then `email_verified` false or missing refuses.
 * Then the verified address, through `accountsForEmail` (verified rows only, never `.first()`): two or more is
 * refused, one is a sign-in for Gmail and a mailed code first for any other domain, none waits for a phone.
 */
export async function decide(ctx: QueryCtx, claims: GoogleClaims): Promise<Decision> {
  const known = await accountForSub(ctx, claims.sub);
  if (known !== null && (await ctx.db.get(known.userId)) !== null) return { kind: "ready", userId: known.userId };
  if (claims.emailVerified !== true) return { kind: "unverified" };
  const matches = await accountsForEmail(ctx, claims.email);
  if (matches.length > 1) return { kind: "ambiguous" };
  if (matches.length === 1) return { kind: isGmail(claims.email) ? "ready" : "email_code", userId: matches[0]! };
  return { kind: "phone" };
}

/**
 * Put the Google ID on `userId`, keeping the address Google gave in `emailVerified`. Nothing when the ID is on
 * another account already, or this account has a different Google ID: one Google per account, one account per
 * Google. Says whether it was put on now.
 */
export async function recordGoogle(ctx: MutationCtx, userId: Id<"users">, sub: string, email: string): Promise<boolean> {
  const known = await accountForSub(ctx, sub);
  if (known !== null) return false;
  if ((await googleAccountOf(ctx, userId)) !== null) return false;
  await ctx.db.insert("authAccounts", { userId, provider: GOOGLE_PROVIDER, providerAccountId: sub, emailVerified: email.toLowerCase() });
  return true;
}

/** A returning sign-in fills the name only when it is empty: the name the person typed wins. */
export async function fillNameIfEmpty(ctx: MutationCtx, userId: Id<"users">, name: string | undefined): Promise<void> {
  if (name === undefined || name.trim() === "") return;
  const user = await ctx.db.get(userId);
  if (user === null || (user.name ?? "").trim() !== "") return;
  await ctx.db.patch(userId, { name: name.trim().slice(0, 100) });
}

/** Whether the account has an email it proved: then a texted code alone never adds a sign-in method to it. */
export async function hasConfirmedEmail(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  return (await confirmedEmailsOf(ctx, userId)).length > 0;
}
