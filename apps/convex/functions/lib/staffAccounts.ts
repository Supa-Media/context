/**
 * Staff and synthetic accounts, for the non-staff count of Active humans (Sayo through Billy, 2026-12-08, SUPA-188:
 * "Active humans counts our own team and test accounts"). Nothing is stored for it: every fact below is already on the
 * account, and Convex keeps sign-in only (`docs/decisions/storage-and-credentials/convex-auth-only.md`).
 *
 * An account is staff when any of these holds:
 *  - **staff**: its verified address is on `ADMIN_EMAILS` (`lib/admin.ts` `userIsStaff`). Tex's developers
 *    (`labWho.ts` `developsOnTex`) are staff who also edit the pinned context, so they are already in;
 *  - **test**: its sign-in number is a fictional 555-01XX one (`lib/testAccounts.ts` `isTestUser`);
 *  - **synthetic**: a number it texts from is a fictional one (a `phoneLinks` row), or its handle is one the staging
 *    sign-up check makes (`signup<letters>`, `scripts/staging-text-signup-live.mjs` `runName`);
 *  - **a staff member's second account** (SUPA-364): its verified address is a staff address plus a "+tag";
 *  - **listed**: its address is a reviewer or test one already named in code or settings (`listedTestEmails`);
 *  - **archived** by staff on the People page.
 *
 * The word "test" in a name or an address never counts.
 *
 * This is for counting only and opens nothing: who may use the console is `isAdminEmail` (`lib/admin.ts`), exact
 * addresses only, which this file reads and never widens. Being on this list changes nothing about the account. It only marks the person's rows in the usage sheets (`staff` on
 * `activity.csv`, `apps/mcp/src/data/sync/runUsage.js`) and their row on the console's Active page, so a count can
 * leave them out.
 */

import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { isAdminEmail } from "./admin";
import { archivedUserIds } from "./adminFns/people";
import { STAGING_PERSONAS } from "./issuedSignInCodes";
import { CONNECTOR_REVIEW_EMAIL, DIRECTORY_REVIEW_EMAIL, GOOGLE_REVIEW_EMAIL, texLiveEmail, texLiveInviterEmail, YC_REVIEW_EMAIL } from "./reviewerPassword";
import { testAccountAddress } from "./testAccount";
import { isFictionalPhone, isTestUser, TEST_ACCOUNT_SCAN } from "./testAccounts";

/** The handle the staging sign-up check gives its fresh account: `signup` then lowercase letters only. */
const SIGNUP_HANDLE = /^signup[a-z]+$/;
/** Texting numbers read to find synthetic ones; far above how many there are today. */
export const PHONE_LINK_SCAN = 5000;
/** Personal workspaces read whose slug starts `signup`. */
const SIGNUP_SCAN = 500;

export function isSignupHandle(handle: unknown): boolean {
  return typeof handle === "string" && SIGNUP_HANDLE.test(handle);
}

type Env = Record<string, string | undefined>;

/** Whether an address is a staff one plus a "+tag". For counting only: `isAdminEmail` never says yes to one. */
export function isStaffPlusAddress(email: string | undefined, env: Env = process.env): boolean {
  const [, name, domain] = /^([^+@\s]+)\+[^@\s]*@([^@\s]+)$/.exec(email?.trim() ?? "") ?? [];
  return name !== undefined && domain !== undefined && isAdminEmail(`${name}@${domain}`, env);
}

/** The reviewer and test addresses already named in code or settings, lower case. */
export function listedTestEmails(env: Env = process.env): ReadonlySet<string> {
  const journeys = testAccountAddress(env);
  return new Set([
    YC_REVIEW_EMAIL,
    GOOGLE_REVIEW_EMAIL,
    CONNECTOR_REVIEW_EMAIL,
    DIRECTORY_REVIEW_EMAIL,
    texLiveEmail(env),
    texLiveInviterEmail(env),
    ...STAGING_PERSONAS,
    ...(journeys === undefined ? [] : [journeys]),
  ]);
}

/** Every account a count of real people leaves out, by id: bounded reads, shared by one export or one page. */
export async function staffUserIds(ctx: QueryCtx, env: Env = process.env): Promise<Set<Id<"users">>> {
  const staff = await archivedUserIds(ctx);
  const listed = listedTestEmails(env);
  const users = await ctx.db.query("users").take(TEST_ACCOUNT_SCAN);
  for (const user of users) {
    if (isTestUser(user)) staff.add(user._id);
    else if (user.emailVerificationTime !== undefined && (isAdminEmail(user.email, env) || isStaffPlusAddress(user.email, env))) staff.add(user._id);
    // Verified or not: a reviewer signs in with a password, and nobody else can own one of these addresses.
    else if (user.email !== undefined && listed.has(user.email.trim().toLowerCase())) staff.add(user._id);
  }
  const links = await ctx.db.query("phoneLinks").take(PHONE_LINK_SCAN);
  for (const link of links) if (isFictionalPhone(link.phone)) staff.add(link.userId);
  const signups = await ctx.db
    .query("workspaces")
    .withIndex("by_slug", (q) => q.gte("slug", "signup").lt("slug", "signup￿"))
    .take(SIGNUP_SCAN);
  for (const workspace of signups) if (workspace.kind === "personal" && isSignupHandle(workspace.slug)) staff.add(workspace.createdBy);
  return staff;
}
