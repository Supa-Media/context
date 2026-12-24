/**
 * Wiping a developer's test account on staging, by its phone (Dev, 2026-12-21, choosing "Wipe the staging account each
 * time" for Tex's `tex:fresh`). Tex's test-phone Worker asks through `/agent-texts/unlink` with `wipe: true`, so the
 * number meets onboarding again and the username it took is free.
 *
 * It deletes for good, so it is held to staging and to test accounts:
 *
 *  - Only the isolated staging deployment (`isIsolatedStaging`, four checks, one of them set by the platform). Anywhere
 *    else, production included, it refuses before it reads a row, whichever secret asked.
 *  - Never the reviewer's number or account, or the production test account.
 *  - Never an account that is the only owner of a workspace somebody else is in: they would lose it.
 *
 * One blocked account stops the whole wipe. The deletion itself is `deleteAccount`'s: objects first (`takeAwayFirst`),
 * then `deleteAccountFor`. While that is queued the answer is `wiping`; asking again never queues it twice.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { deleteAccountFor } from "../../account";
import { takeAwayFirst } from "../accessHandOff/takeAway";
import { isIsolatedStaging } from "../otpBypass";
import { APP_REVIEW_PHONE, REVIEWER_EMAIL } from "../reviewerAccount";
import { YC_REVIEW_EMAIL } from "../reviewerPassword";
import { isProductionTestAccount } from "../testAccount";
import { soleOwnerOf } from "./soleOwner";

export type WipeAnswer = "nothing" | "wiping" | "wiped" | "refused";

/** The most rows any read here takes: far above a test account's. */
const MAX_ROWS = 100;

/** Every account this number is on: linked for texting, or held as a sign-in phone. */
async function accountsOf(ctx: MutationCtx, phone: string): Promise<Doc<"users">[]> {
  const links = await ctx.db.query("phoneLinks").withIndex("by_phone", (q) => q.eq("phone", phone)).take(MAX_ROWS);
  const holders = await ctx.db.query("users").withIndex("by_phone", (q) => q.eq("phone", phone)).take(MAX_ROWS);
  const ids = new Set<Id<"users">>([...links.map((link) => link.userId), ...holders.map((user) => user._id)]);
  const users = await Promise.all([...ids].map((id) => ctx.db.get(id)));
  return users.filter((user) => user !== null);
}

async function mayWipe(ctx: MutationCtx, user: Doc<"users">): Promise<boolean> {
  const address = user.email?.trim().toLowerCase();
  if (address === REVIEWER_EMAIL || address === YC_REVIEW_EMAIL || isProductionTestAccount(user)) return false;
  const memberships = await ctx.db.query("workspaceMembers").withIndex("by_user", (q) => q.eq("userId", user._id)).take(MAX_ROWS);
  // Too many to have read them all: nothing is deleted on a check that could not finish.
  if (memberships.length === MAX_ROWS) return false;
  for (const membership of memberships) {
    if (!(await soleOwnerOf(ctx, membership, user._id))) continue;
    const members = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", membership.workspaceId))
      .take(2);
    if (members.some((member) => member.userId !== user._id)) return false;
  }
  return true;
}

export async function wipeStagingAccount(ctx: MutationCtx, phone: string): Promise<WipeAnswer> {
  if (!isIsolatedStaging() || phone === APP_REVIEW_PHONE) return "refused";
  const users = await accountsOf(ctx, phone);
  for (const user of users) if (!(await mayWipe(ctx, user))) return "refused";

  // A setup left half done, and the hour's count of setup texts, would carry into the next run.
  const asked = await ctx.db.query("textSetups").withIndex("by_phone", (q) => q.eq("phone", phone)).take(MAX_ROWS);
  for (const row of asked) await ctx.db.delete(row._id);
  const spent = await ctx.db.query("rateLimits").withIndex("by_key", (q) => q.eq("key", `texts.setup:${phone}`)).take(MAX_ROWS);
  for (const row of spent) await ctx.db.delete(row._id);

  let queued = false;
  for (const user of users) {
    if (await takeAwayFirst(ctx, { kind: "account", userId: user._id })) queued = true;
    else await deleteAccountFor(ctx, user._id);
  }
  return users.length === 0 ? "nothing" : queued ? "wiping" : "wiped";
}
