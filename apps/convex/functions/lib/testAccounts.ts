/**
 * Test users (Dev, 2026-12-07: "just mark them as test users or something and get them out of my dashboards, and out
 * of my emails"). A test user is an account whose sign-in number is a fictional 555-01XX one (which no real person
 * holds: the Tex simulator's and the staging scripts' numbers). Nothing is stored for it: the number is already on
 * the account, and Convex keeps sign-in only (Dev, 2026-11-26; `docs/decisions/storage-and-credentials/
 * convex-auth-only.md`), so the old `testAccounts` mark table is retired. Being one deletes nothing and blocks
 * nothing. What asks:
 *
 *  - the staff console's People list, which leaves test users out unless its "Test users" filter is picked
 *    (`consolePeople.ts`'s `test` on each row);
 *  - Growth and Usage (`adminFns/census.ts`, through `consoleHiddenUserIds`, beside archived accounts);
 *  - the usage sheets (Active humans, sign-ups and the rest), whose run drops every row of a test user
 *    (`usagePeople.ts`'s `testPeople`, `apps/mcp/src/data/sync/runUsage.js`);
 *  - the staff sign-up alert mail, never sent for a test user or a fictional number (`signupAlerts.ts`).
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { DatabaseReader, QueryCtx } from "../../_generated/server";
import { texLiveEmail, texLiveInviterEmail } from "./reviewerPassword";

/** A North American 555-01XX number: reserved for fiction, so no real person holds one. */
const FICTIONAL_PHONE = /^\+1\d{3}55501\d{2}$/;
/** Accounts read to find every test user; far above how many accounts there are today. A list past it stops. */
export const TEST_ACCOUNT_SCAN = 5000;

export function isFictionalPhone(phone: unknown): phone is string {
  return typeof phone === "string" && FICTIONAL_PHONE.test(phone);
}

/**
 * An account is a test user when its number is fictional, or when it is one of Tex's two staging test accounts
 * (`TEX_LIVE_EMAIL` and the inviter, `TEX_LIVE_INVITER_EMAIL`; Billy, 2026-12-09: both stay out of active-user,
 * sign-up and scorecard counts).
 */
export function isTestUser(user: Pick<Doc<"users">, "phone" | "email"> | null): boolean {
  if (user === null) return false;
  if (isFictionalPhone(user.phone)) return true;
  const email = user.email?.trim().toLowerCase();
  return email !== undefined && (email === texLiveEmail() || email === texLiveInviterEmail());
}

export async function isTestAccount(db: DatabaseReader, userId: Id<"users">): Promise<boolean> {
  return isTestUser(await db.get(userId));
}

/** Every test user's id: one bounded read of the accounts, shared by a whole page or report. */
export async function testUserIds(ctx: QueryCtx): Promise<Set<Id<"users">>> {
  const users = await ctx.db.query("users").take(TEST_ACCOUNT_SCAN);
  return new Set(users.filter(isTestUser).map((user) => user._id));
}

/** The workspaces `userIds` made (up to 100 memberships each): a test user's own workspaces count as test too. */
export async function workspacesMadeBy(ctx: QueryCtx, userIds: Iterable<Id<"users">>): Promise<Set<Id<"workspaces">>> {
  const made = new Set<Id<"workspaces">>();
  for (const userId of userIds) {
    const memberships = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(100);
    for (const membership of memberships) {
      const workspace = await ctx.db.get(membership.workspaceId);
      if (workspace?.createdBy === userId) made.add(workspace._id);
    }
  }
  return made;
}
