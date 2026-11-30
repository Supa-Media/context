/**
 * The one place an address is normalized before it reaches auth.
 *
 * ## Why this exists, and why it is not cosmetic
 *
 * Invitations lowercase the address they are addressed to — `parseInvitee` in
 * `apps/convex/functions/lib/invitees.ts` — because an invitation has to match
 * an account by string equality later, and `@name` and email invitees are
 * looked up in indexes that are byte-exact.
 *
 * Nothing on the sign-in side used to do the same. `@convex-dev/auth` performs
 * no normalization of its own, and `createSupaAuth`'s `createOrUpdateUser`
 * stores `profile.email` verbatim, so signing in as `Ada@Example.com` wrote a
 * `users` row whose `email` is `Ada@Example.com`.
 *
 * The two halves then disagree, and the consequence is not a cosmetic
 * duplicate:
 *
 *  - `shouldMintSignInCode` looks the invitee up by the **lowercased** address
 *    and finds nothing, so it decides this is a stranger with no account and
 *    mints a sign-in link — the exact case the "never mail an auto-sign-in
 *    link to somebody already using Context" rule exists to prevent.
 *  - Minting creates a **second** `users` row, verified and active. One person,
 *    two accounts.
 *  - `listMyInvitations` resolves to the lowercase row, so the invitation is
 *    invisible from the account the person actually signs in to.
 *  - The link signs them into the empty duplicate, which can accept — so they
 *    join somebody's context as an identity that is not theirs.
 *
 * `autoCapitalize="none"` on the input does not cover this: it constrains
 * typing, not paste, autofill, or a password manager.
 *
 * ## What this does and does not fix
 *
 * It closes the only path in the product that creates a mixed-case account.
 * The durable fix belongs upstream, in `createSupaAuth`'s `createOrUpdateUser`,
 * so that a caller reaching the API directly cannot create one either — this
 * repository's rule is upstream-first, and that change is filed separately.
 * Rows created before this landed are unaffected and need a data check.
 *
 * ## The rule itself lives in `packages/shared`, and this is an ALIAS for it
 *
 * `normalizeSignInEmail` is the sign-in side's *name* for the rule — kept
 * because that is what `LoginScreen` calls and because the reasoning above is
 * about this screen. It is a re-export rather than a one-line wrapper, and that
 * is the whole guard: `normalizeSignInEmail === normalizeEmail` is checkable by
 * identity, so replacing it with a function — even one spelled
 * `raw.trim().toLowerCase()`, which is what the rule does *today* — fails a
 * test immediately rather than at some later point when the two have drifted.
 *
 * That matters because a behavioural test cannot see the difference. Measured
 * before the identity check existed: re-inlining the identical chain here left
 * **every** check in both suites green — zero failures either side. With the
 * check, it fails one. (Failure counts rather than suite totals, throughout:
 * a total is somebody else's merge away from being stale, and one in this
 * change already went stale that way.) Duplication is the defect this
 * move exists to remove; waiting for it to *become* a divergence is waiting for
 * the bug.
 *
 * `parseInvitee` cannot be pinned the same way — it calls `normalizeEmail`
 * inside a larger parse, so there is no identity to compare. **An earlier
 * version of this comment said its half was "held behaviourally, by the table
 * in `invitations.test.ts`", four lines after saying a behavioural test cannot
 * see the difference. Both cannot be true, and the measurement says which:**
 * re-inlining `trimmed.toLowerCase()` there failed nothing, in either suite.
 * `apps/convex/__tests__/sharedEmailRule.test.ts` is what holds it now, by
 * asserting the *call* rather than the value — the standing question is "does
 * anything test that it is CALLED?", and for that half nothing did.
 *
 * Two ways this identity could stop meaning what it means here, neither live:
 * `packages/shared/tsconfig.json` declares an `outDir`, so pointing `main` at a
 * build while jest and Metro still resolve `src` would make the two importers
 * different module instances; and `jest.config.js` resolves `web.ts` ahead of
 * `ts`, so a future `email.web.ts` would have the check assert about a file the
 * native app does not use.
 *
 * Why the whole address is lowercased, RFC 5321 notwithstanding, is argued
 * where the rule now lives.
 */
import { normalizeEmail } from "@context/shared";
export { normalizeEmail as normalizeSignInEmail } from "@context/shared";

/** The directory reviewer's address; see apps/convex/functions/lib/reviewerAccount.ts. */
export const REVIEWER_EMAIL = "connector-review@supa.media";
export const REVIEWER_PROVIDER_ID = "test-email-reviewer";
/**
 * Google's verification reviewer. Signs in with the staff-set reviewer
 * password, like YC's (2026-11-18); its issued-code provider is retired.
 */
export const GOOGLE_REVIEW_EMAIL = "google-review@supa.media";

export const DIRECTORY_REVIEW_EMAIL = "directory-review@supa.media";
export const DIRECTORY_REVIEW_PROVIDER_ID = "test-email-directory-review";

/**
 * The YC review account and Google's verification reviewer sign in with a
 * password staff set, not a code (apps/convex/functions/lib/reviewerPassword.ts).
 */
export const YC_REVIEW_EMAIL = "yc-review@supa.media";
export const REVIEWER_PASSWORD_PROVIDER_ID = "reviewer-password";

/**
 * Client routing only: whether this address gets a password box. The provider
 * refuses every other address. The directory reviewers' sample principal joined
 * on 2026-11-30: ChatGPT's reviewers could not get past a code screen.
 */
export function usesPassword(email: string): boolean {
  return email === YC_REVIEW_EMAIL || email === GOOGLE_REVIEW_EMAIL || email === DIRECTORY_REVIEW_EMAIL;
}

/**
 * Client routing only: whether this address, which signs in with a code, may
 * also sign in with a staff-set password. The directory and App Store reviewer
 * account keeps its issued code for Apple's reviewer and takes a password for
 * Shopify's (2026-11-29), so its code step offers the password box too.
 */
export function mayUsePassword(email: string): boolean {
  return usesPassword(email) || email === REVIEWER_EMAIL;
}

/**
 * Whether asking for a code mails one. Only the ordinary provider does: an
 * issued-code account (a reviewer's) opens only with a code staff issue, so
 * the screen must never say one is on its way (Billy, 2026-11-30).
 */
export function mailsSignInCode(email: string): boolean {
  return signInProviderForEmail(normalizeEmail(email)) === "email";
}

/** The code step's line for an account whose codes are not mailed. */
export const ISSUED_CODE_NOT_MAILED = "This account's codes aren't mailed. Enter the code staff issued for it.";
/** What "Resend code" says for such an account: nothing was sent. */
export const ISSUED_CODE_NOT_RESENT = "No code was mailed: this account's codes come from staff. Ask them for a new one.";

/** Client routing only; the provider repeats the exact check server-side. */
export function signInProviderForEmail(
  email: string,
): "email" | typeof REVIEWER_PROVIDER_ID | typeof DIRECTORY_REVIEW_PROVIDER_ID {
  // The CUJ account is not here: it signs in with a mailed code, like anyone
  // (2026-11-30, apps/convex/functions/lib/testAccount.ts).
  if (email === DIRECTORY_REVIEW_EMAIL) return DIRECTORY_REVIEW_PROVIDER_ID;
  if (email === REVIEWER_EMAIL) return REVIEWER_PROVIDER_ID;
  return "email";
}
