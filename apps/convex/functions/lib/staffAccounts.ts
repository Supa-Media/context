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
 *    sign-up check makes (`signup<letters>`, `scripts/staging-text-signup-live.mjs` `runName`).
 *
 * Being staff changes nothing about the account. It only marks the person's rows in the usage sheets (`staff` on
 * `activity.csv`, `apps/mcp/src/data/sync/runUsage.js`) and their row on the console's Active page, so a count can
 * leave them out.
 */

import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { isAdminEmail } from "./admin";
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

/** Every staff, test and synthetic account's id: bounded reads, shared by one export or one page. */
export async function staffUserIds(ctx: QueryCtx, env: Record<string, string | undefined> = process.env): Promise<Set<Id<"users">>> {
  const staff = new Set<Id<"users">>();
  const users = await ctx.db.query("users").take(TEST_ACCOUNT_SCAN);
  for (const user of users) {
    if (isTestUser(user)) staff.add(user._id);
    else if (user.emailVerificationTime !== undefined && isAdminEmail(user.email, env)) staff.add(user._id);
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
