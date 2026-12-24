/**
 * Which new accounts connected an AI app in their first 24 hours, for the usage export (SUPA-349).
 *
 * A connection is a grant of a client registered through OAuth (Claude, ChatGPT, ...). Context's own clients
 * (`context_*`: the app, Tex and its jobs, the bot runner) are never one, so a person who only texts Tex has none. A
 * grant revoked since still counts: they did connect. Only an account's id and two times leave here, never which app.
 */

import type { QueryCtx } from "../../_generated/server";

const DAY_MS = 86_400_000;
/** Accounts are read back this far, so a first run fills a whole month and a late first day is still seen. */
export const FIRST_DAY_EXPORT_DAYS = 31;
/** The newest accounts read in one export: one more read each. Past it, the older ones keep what the sheet holds. */
export const MAX_FIRST_DAY_ACCOUNTS = 1000;
/** Grants read of one account's first day, oldest first. */
const MAX_FIRST_DAY_GRANTS = 500;

export interface FirstDayConnection {
  userId: string;
  /** When the account was made. */
  at: number;
  /** When its first AI app was connected, if that was within 24 hours. */
  aiAt?: number;
}

export async function firstDayConnections(ctx: QueryCtx, now: number, isTest: (userId: string) => boolean): Promise<FirstDayConnection[]> {
  const accounts = await ctx.db
    .query("users")
    .withIndex("by_creation_time", (q) => q.gte("_creationTime", now - FIRST_DAY_EXPORT_DAYS * DAY_MS))
    .order("desc")
    .take(MAX_FIRST_DAY_ACCOUNTS);
  const out: FirstDayConnection[] = [];
  for (const account of accounts) {
    if (isTest(account._id)) continue;
    const grants = await ctx.db
      .query("oauthGrants")
      .withIndex("by_user", (q) => q.eq("userId", account._id).lte("_creationTime", account._creationTime + DAY_MS))
      .take(MAX_FIRST_DAY_GRANTS);
    const first = grants.find((grant) => !grant.clientId.startsWith("context_"));
    out.push({
      userId: account._id,
      at: Math.round(account._creationTime),
      ...(first === undefined ? {} : { aiAt: Math.round(first._creationTime) }),
    });
  }
  return out;
}
