/**
 * Test users (Dev, 2026-12-07: "just mark them as test users or something and get them out of my dashboards, and out
 * of my emails"). A mark is a `testAccounts` row; it deletes nothing and blocks nothing. What reads it:
 *
 *  - the staff console's People list, which leaves marked accounts out unless its "Test users" filter is picked
 *    (`consolePeople.ts`'s `test` on each row);
 *  - Growth and Usage (`adminFns/census.ts`, through `consoleHiddenUserIds`, beside archived accounts);
 *  - the usage sheets (Active humans, sign-ups and the rest), whose run drops every row of a marked person
 *    (`usagePeople.ts`'s `testPeople`, `apps/mcp/src/data/sync/runUsage.js`);
 *  - the staff sign-up alert mail, never sent for a marked account or a fictional number (`signupAlerts.ts`).
 *
 * An account made with a fictional 555-01XX number (which no real person holds: the Tex simulator's and the staging
 * scripts' numbers) is marked the moment it is made (`newPhoneAccount`); accounts made before this shipped are marked
 * by `testAccounts.backfill` (the "Test accounts backfill" workflow).
 */

import type { Id } from "../../_generated/dataModel";
import type { DatabaseReader, MutationCtx, QueryCtx } from "../../_generated/server";

/** A North American 555-01XX number: reserved for fiction, so no real person holds one. */
const FICTIONAL_PHONE = /^\+1\d{3}55501\d{2}$/;
/** Far above how many test accounts there will ever be; a list past it stops, and the rest still show. */
export const TEST_ACCOUNT_LIMIT = 2000;

export function isFictionalPhone(phone: unknown): phone is string {
  return typeof phone === "string" && FICTIONAL_PHONE.test(phone);
}

async function markOf(db: DatabaseReader, userId: Id<"users">) {
  return await db
    .query("testAccounts")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
}

export async function isTestAccount(db: DatabaseReader, userId: Id<"users">): Promise<boolean> {
  return (await markOf(db, userId)) !== null;
}

/** Every marked account's id: one bounded read, shared by a whole page or report. */
export async function testUserIds(ctx: QueryCtx): Promise<Set<Id<"users">>> {
  const rows = await ctx.db.query("testAccounts").take(TEST_ACCOUNT_LIMIT);
  return new Set(rows.map((row) => row.userId));
}

/** Mark `userId` a test user; marking twice changes nothing. */
export async function markTestAccount(ctx: MutationCtx, userId: Id<"users">, why: "fictional_phone"): Promise<boolean> {
  if ((await markOf(ctx.db, userId)) !== null) return false;
  await ctx.db.insert("testAccounts", { userId, why, markedAt: Date.now() });
  return true;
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
