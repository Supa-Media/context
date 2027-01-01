import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { CONNECTOR_REVIEW_EMAIL, DIRECTORY_REVIEW_EMAIL, GOOGLE_REVIEW_EMAIL, YC_REVIEW_EMAIL, texLiveEmail, texLiveInviterEmail } from "./reviewerPassword";


/**
 * The accounts outside reviewers sign in to: the Claude and ChatGPT directory
 * reviewers, Apple's App Store reviewer, YC's partners and Google's
 * verification reviewer.
 *
 * None of them can read our email, so none is mailed a code. The directory
 * and App Store reviewers each have a provider of their own that refuses
 * every other address, and the only codes it accepts are ones staff issue for
 * one review (`functions/signInCodes.ts`): random, single-use, expiring after
 * ten minutes, ten wrong tries in all and the same ten an hour under the
 * address as every customer. Starting a sign-in through one mints nothing
 * (`patches/@convex-dev__auth.patch`). YC's and Google's reviewers sign in
 * with a password staff set instead (`reviewerPassword.ts`), because they
 * review on their own schedule.
 *
 * Until 2026-11-11 each took a fixed code from the deployment's environment
 * (`REVIEWER_SIGNIN_CODE` and the rest), and the App Store phone alias took a
 * code that was once public in this repository. A fixed code that works every
 * time for whoever read it is what CASA 1.2.1 and 1.3.1/1.3.2/1.3.4 failed;
 * those variables are read nowhere now.
 *
 * The addresses are public, because the sign-in screen has to route them to
 * their providers. They hold no privileges: `isProductionTestAccount` names
 * only the CUJ address.
 */

export const REVIEWER_EMAIL = CONNECTOR_REVIEW_EMAIL;
export const REVIEWER_PROVIDER_ID = "test-email-reviewer";

export type IssuedCodeAccount = { email: string; id: string };

/** The directory and App Store reviewer's provider. Always registered; it opens only with an issued code. */
export function reviewerTestEmail(): IssuedCodeAccount[] {
  return [{ email: REVIEWER_EMAIL, id: REVIEWER_PROVIDER_ID }];
}

/**
 * A fresh sample-only principal for directory review. Since 2026-11-30 the
 * sign-in screen asks it only for its staff-set password (`reviewerPassword.ts`);
 * its issued-code provider stays registered because the connector-only proof
 * exception (`emailProof.requireConnectorProof`) is anchored to the account
 * that provider made.
 */
export { DIRECTORY_REVIEW_EMAIL };
export const DIRECTORY_REVIEW_PROVIDER_ID = "test-email-directory-review";
export function directoryReviewTestEmail(): IssuedCodeAccount[] {
  return [{ email: DIRECTORY_REVIEW_EMAIL, id: DIRECTORY_REVIEW_PROVIDER_ID }];
}

/**
 * The retired App Store review phone alias: a reserved fictional number that
 * once took a fixed code. It is texted nothing and signs nobody in
 * (`phoneSignIn.ts`), and stays reserved so no account can claim it
 * (`textSetup.ts`). Apple's reviewer signs in to `REVIEWER_EMAIL` with an
 * issued code instead.
 */
export const APP_REVIEW_PHONE = "+12025550123";

/**
 * Google's verification reviewer has to press Connect Google and see the
 * consent screen, so this account, unlike the directory and App Store ones,
 * may hold a Google connection: the reviewer's own test Google account. It
 * signs in with a staff-set password (`reviewerPassword.ts`). Its issued-code
 * provider `test-email-google-review` was retired on 2026-11-18, so no second
 * path opens it.
 *
 * The address is defined in `reviewerPassword.ts`, beside the other password
 * account, to avoid an import cycle; it is re-exported here.
 */
export { GOOGLE_REVIEW_EMAIL };

async function emailOf(ctx: QueryCtx, userId: Id<"users">): Promise<string | undefined> {
  return (await ctx.db.get(userId))?.email?.trim().toLowerCase();
}

/**
 * Is this one of the accounts an outside reviewer signs in to: the directory
 * and App Store one, Google's, or YC's (`reviewerPassword.ts`)?
 *
 * Their codes are handed to people outside the company. So these accounts are
 * held to their own workspace: they
 * never join another workspace by invitation or email domain
 * (`invitations/join.ts`, `workspaceDomains.ts`), read nothing through a grant
 * or a share in a workspace they are not members of (`grants/fromObject.ts`,
 * `shares/standing.ts`), and keep the one address that names them
 * (`signInEmails.ts`). A row naming one grants nothing rather than erroring,
 * the same answer as for a stranger.
 */
export async function isReservedReviewer(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const email = await emailOf(ctx, userId);
  return (
    email === REVIEWER_EMAIL || email === GOOGLE_REVIEW_EMAIL || email === DIRECTORY_REVIEW_EMAIL || email === YC_REVIEW_EMAIL ||
    email === texLiveEmail() ||
    email === texLiveInviterEmail()
  );
}

/**
 * May this account start a Google connection? Every account but the ones the
 * directory and App Store reviewers sign in to (`googleConnect/attempts.ts`). Google's
 * reviewer may: that is what its review is of. So may Tex's staging test account
 * (`texLiveEmail`): its real Gmail and Calendar are what the staging checks test
 * (Seyi, 2026-12-05).
 */
export async function mayHoldGoogleConnection(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const email = await emailOf(ctx, userId);
  return email !== REVIEWER_EMAIL && email !== DIRECTORY_REVIEW_EMAIL && email !== YC_REVIEW_EMAIL && email !== texLiveInviterEmail();
}

/**
 * Is this the directory reviewers' sample principal (`DIRECTORY_REVIEW_EMAIL`)?
 * That account is handed to outside reviewers, so it must skip steps nobody
 * can complete for it. The phone onboarding gate (`lib/phoneCheck.ts`) uses
 * this so an OAuth review goes straight to the approval page.
 */
export function isDirectoryReviewEmail(email: string | undefined): boolean {
  return email?.trim().toLowerCase() === DIRECTORY_REVIEW_EMAIL;
}

/**
 * May this account create a workspace? Every account but the directory
 * reviewers' sample principal (Billy, 2026-11-30): its password is handed to
 * outside reviewers, so it stays in `@directory-review` (and reads the public
 * `@context-lc` help workspace) and makes nothing new. A cap of zero, checked
 * in `createWorkspaceHandler`, so every way of creating one (the app, the
 * gateway, onboarding, text setup) refuses it. Its own workspace is seeded
 * directly, not through that handler.
 */
export async function mayCreateWorkspace(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  return (await emailOf(ctx, userId)) !== DIRECTORY_REVIEW_EMAIL;
}

/**
 * The one invitation a reserved reviewer may accept (SUPA-202, Tex Live suite=invite; Grok Bot for Bug Basher's QA,
 * 2026-12-09): Tex's staging test account (`texLiveEmail`) joining a workspace on an invitation from the second staging
 * test account, the inviter (`texLiveInviterEmail`). Both are staff-held, both addresses are deployment config, and
 * every other reserved reviewer, or an invitation from anyone else, is still refused (`invitations/join.ts`).
 */
export async function isStagingInviteJoin(ctx: QueryCtx, userId: Id<"users">, invitedBy: Id<"users">): Promise<boolean> {
  return (await emailOf(ctx, userId)) === texLiveEmail() && (await emailOf(ctx, invitedBy)) === texLiveInviterEmail();
}
