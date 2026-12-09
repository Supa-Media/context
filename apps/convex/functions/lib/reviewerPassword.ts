import { hashOneTimeCode } from "./oneTimeCodes";

/**
 * The review accounts that sign in with a password staff set: YC's, Google's
 * OAuth verification reviewer's (owner, 2026-11-14; Google's approved by Seyi,
 * 2026-11-18), and the directory and App Store reviewer account,
 * `connector-review@supa.media`, for Shopify's App Store review, whose
 * requirement 4.5.5 asks for a login that works whenever the reviewer gets to
 * it (2026-11-29, approved by Seyi with the listing).
 *
 * YC's partners review an application whenever they get to it, so neither a
 * code mailed to an inbox they cannot read nor an issued code that lives ten
 * minutes (`issuedSignInCodes.ts`) lets them in. Google's reviewer works on
 * Google's schedule for the same reason: a ten-minute issued code cannot sit
 * in Google's review form. Both accounts sign in with a password under the
 * same controls CASA holds a code to (1.2.1, 1.3.x, 2.x; the fixed codes
 * failed it on 2026-11-11):
 *
 *  - Staff set it (`functions/reviewerPasswords.ts`, run only with the deploy
 *    key). It is 20 random letters and digits, about 117 bits, never chosen by
 *    a person, never in the repository or an Actions log: it is mailed to the
 *    team inbox only.
 *  - It is stored as a keyed hash with a per-password salt
 *    (`oneTimeCodes.ts`, purpose `reviewer-password`). A copy of the table
 *    without the deployment's environment recovers nothing; an adaptive hash
 *    would add nothing against 117 random bits.
 *  - It expires after 30 days, setting a new one replaces it, and revoking
 *    deletes it. After ten wrong passwords in an hour it refuses everyone,
 *    the right password included, until that hour is up (CASA 2.2.1). It is
 *    not deleted by wrong guesses: the address is public, so a stranger could
 *    otherwise end the reviewer's access at will. The worst a stranger can do
 *    is hold it shut an hour at a time, and the workflow says so.
 *  - It opens only its own account. Each account is held to its own workspace
 *    like the other reviewer accounts (`reviewerAccount.ts`,
 *    `isReservedReviewer`). Google's may still connect Google
 *    (`mayHoldGoogleConnection`), because that is what its review is of.
 *  - Google's account's issued-code provider is retired, so no second path
 *    opens it. `connector-review@supa.media` keeps its issued-code provider
 *    (`reviewerAccount.ts`, "Issue a sign-in code"), because Apple's reviewer
 *    still signs in with one: the password is a second way in for the same
 *    account, under the same controls, and held to the same one workspace.
 *
 * The addresses are public, because the sign-in screen routes them to a
 * password box. They hold no privilege.
 */

export const YC_REVIEW_EMAIL = "yc-review@supa.media";
export const GOOGLE_REVIEW_EMAIL = "google-review@supa.media";
/**
 * The directory and App Store reviewer account (`reviewerAccount.ts`'s
 * `REVIEWER_EMAIL`, re-exported there), defined here beside the other password
 * accounts to avoid an import cycle.
 */
export const CONNECTOR_REVIEW_EMAIL = "connector-review@supa.media";
/**
 * The ChatGPT and Claude directory reviewers' sample-only principal
 * (`reviewerAccount.ts`, re-exported there; isolation and the connector-only
 * proof exception from PRs #2978 and #2983). Defined here to avoid an import
 * cycle. OpenAI rejected the ChatGPT app on 2026-11-17
 * (`asdk_app_6aebbfe1bc8c8191a2c69af9e7818078`) because its reviewers could
 * not sign in: the fixed code in the form was retired on 2026-11-11, and a
 * ten-minute issued code cannot sit in a review form. So it signs in with a
 * staff-set password, under the same controls as the others.
 */
export const DIRECTORY_REVIEW_EMAIL = "directory-review@supa.media";
/**
 * Tex's one staging test account on production Context: the only person Tex's staging Worker reaches there
 * (`stagingPersona.ts`). Billy and Steve Jobs chose one staff-owned account with made-up data only (2026-12-03). On
 * 2026-12-05 Seyi chose a real Google Workspace account of the company's own, so bots can test Tex's real Gmail and
 * Calendar work on staging. Its address is deployment config (`TEX_LIVE_EMAIL`, set by an admin), never written here:
 * this repository is public, and that account holds a real mailbox. Unset, it is a reserved address that receives no
 * mail and that nobody holds. Tex Live signs in to it unattended, so it takes a staff-set password under the same
 * controls as the review accounts, kept in the 1Password Context vault and the Tex repository's staging environment,
 * never printed. It is held to its own workspace like them (`reviewerAccount.ts`, `isReservedReviewer`), but unlike
 * them it may hold a Google connection (`mayHoldGoogleConnection`).
 */
export const TEX_LIVE_FALLBACK_EMAIL = "tex-live@context.invalid";

const STATIC_PASSWORD_ACCOUNTS: ReadonlyArray<string> = [YC_REVIEW_EMAIL, GOOGLE_REVIEW_EMAIL, CONNECTOR_REVIEW_EMAIL, DIRECTORY_REVIEW_EMAIL];

/**
 * The staging test account's address: the deployment's `TEX_LIVE_EMAIL`, lowercased, or the reserved fallback when
 * it is unset, malformed, or names a review account (which would hand that account the staging account's rules).
 */
export function texLiveEmail(env: Record<string, string | undefined> = process.env): string {
  const configured = env.TEX_LIVE_EMAIL?.trim().toLowerCase() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(configured)) return TEX_LIVE_FALLBACK_EMAIL;
  if (STATIC_PASSWORD_ACCOUNTS.includes(configured)) return TEX_LIVE_FALLBACK_EMAIL;
  return configured;
}
/**
 * The second staging test account, the inviter (SUPA-202, Tex Live suite=invite): it owns one shared workspace and
 * invites the staging test account to it, so staging can test Tex asking about an invitation end to end. Asked by
 * Grok Bot for Bug Basher's QA, 2026-12-09. Same rules as `TEX_LIVE_EMAIL`: deployment config
 * (`TEX_LIVE_INVITER_EMAIL`), a staff-set password kept in 1Password, held to its own workspaces as a reserved
 * reviewer, no Google connection. Unset, malformed, a review account's address or the staging account's own, it is a
 * reserved address that receives no mail and that nobody holds.
 */
export const TEX_LIVE_INVITER_FALLBACK_EMAIL = "tex-live-inviter@context.invalid";

export function texLiveInviterEmail(env: Record<string, string | undefined> = process.env): string {
  const configured = env.TEX_LIVE_INVITER_EMAIL?.trim().toLowerCase() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(configured)) return TEX_LIVE_INVITER_FALLBACK_EMAIL;
  if (STATIC_PASSWORD_ACCOUNTS.includes(configured) || configured === texLiveEmail(env)) return TEX_LIVE_INVITER_FALLBACK_EMAIL;
  return configured;
}
export const REVIEWER_PASSWORD_PROVIDER_ID = "reviewer-password";

/** The accounts a staff-set password may open, read at call time. Every other address is refused before anything is read. */
export function passwordAccounts(): ReadonlyArray<string> {
  return [...STATIC_PASSWORD_ACCOUNTS, texLiveEmail(), texLiveInviterEmail()];
}

export const REVIEWER_PASSWORD_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_REVIEWER_PASSWORD_MISSES = 10;
export const REVIEWER_PASSWORD_MISS_WINDOW_MS = 60 * 60 * 1000;
export const REVIEWER_PASSWORD_LENGTH = 20;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** The address if a staff-set password may open it, else `null`. */
export function passwordAccount(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  return passwordAccounts().includes(email) ? email : null;
}

/** Random characters from an unambiguous alphabet, every one equally likely. */
function randomString(length: number): string {
  // Rejection sampling: the largest multiple of the alphabet's size under 256.
  const limit = 256 - (256 % ALPHABET.length);
  let out = "";
  const buffer = new Uint8Array(1);
  while (out.length < length) {
    crypto.getRandomValues(buffer);
    if (buffer[0]! < limit) out += ALPHABET[buffer[0]! % ALPHABET.length];
  }
  return out;
}

/** A new password: 20 characters from a 57-character alphabet, about 117 bits. */
export function newReviewerPassword(): string {
  return randomString(REVIEWER_PASSWORD_LENGTH);
}

export function newSalt(): string {
  return randomString(24);
}

/** The value stored for `password` under `salt`, bound to the account. */
export async function hashReviewerPassword(email: string, salt: string, password: string): Promise<string> {
  return await hashOneTimeCode("reviewer-password", `${email}:${salt}:${password}`);
}

/** Equal-length hex compared without an early exit. */
export function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
