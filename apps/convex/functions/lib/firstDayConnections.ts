/**
 * Which new accounts connected an AI app in their first 24 hours, for the usage export (SUPA-349).
 *
 * A connection is a grant of a client registered through OAuth (Claude, ChatGPT, ...). Context's own clients
 * (`context_*`: the app, Tex and its jobs, the bot runner) are never one, so a person who only texts Tex has none, and
 * neither is our desktop app, which registers like any outside client (`lib/outsideGrants.ts`, SUPA-347). A grant
 * revoked since still counts: they did connect. Only an account's id and times leave here, never which AI app.
 */

import type { QueryCtx } from "../../_generated/server";
import { DESKTOP_SOFTWARE_ID, isDesktopShellClient } from "./machineGrant";
import { isOutsideClient } from "./outsideGrants";

const DAY_MS = 86_400_000;
/** Accounts are read back this far, so a first run fills a whole month and a late first day is still seen. */
export const FIRST_DAY_EXPORT_DAYS = 31;
/** The newest accounts read in one export: one more read each. Past it, the older ones keep what the sheet holds. */
export const MAX_FIRST_DAY_ACCOUNTS = 1000;
/** Grants read of one account's first day, oldest first. */
const MAX_FIRST_DAY_GRANTS = 500;
/** Desktop registrations read each way, at most. Past it an install counts as an AI app, as all once did. */
const MAX_DESKTOP_CLIENTS = 1000;

export interface FirstDayConnection {
  userId: string;
  /** When the account was made. */
  at: number;
  /** When its first AI app was connected, if that was within 24 hours. */
  aiAt?: number;
  /**
   * When our desktop app was connected, if that came before any AI app. The sheet once counted it and keeps a 1 it has
   * written, so the run needs this to correct those rows (`apps/mcp/src/data/sync/runUsage.js` `firstDayCells`).
   */
  desktopAt?: number;
}

/**
 * The client ids of our desktop app. Two reads for the whole export rather than a lookup per account, because it shares
 * one query's database calls with the guest count (`lib/guestOwnChats.ts`).
 */
async function desktopClientIds(ctx: QueryCtx): Promise<Set<string>> {
  const byId = await ctx.db
    .query("oauthClients")
    .withIndex("by_softwareId_clientName", (q) => q.eq("softwareId", DESKTOP_SOFTWARE_ID))
    .take(MAX_DESKTOP_CLIENTS);
  // Installs from before the software id, by the name they register under: "!" is the first character after a space.
  const byName = await ctx.db
    .query("oauthClients")
    .withIndex("by_softwareId_clientName", (q) => q.eq("softwareId", undefined).gte("clientName", "Context on ").lt("clientName", "Context on!"))
    .take(MAX_DESKTOP_CLIENTS);
  return new Set([...byId, ...byName].filter(isDesktopShellClient).map((client) => client.clientId));
}

export async function firstDayConnections(ctx: QueryCtx, now: number, isTest: (userId: string) => boolean): Promise<FirstDayConnection[]> {
  const accounts = await ctx.db
    .query("users")
    .withIndex("by_creation_time", (q) => q.gte("_creationTime", now - FIRST_DAY_EXPORT_DAYS * DAY_MS))
    .order("desc")
    .take(MAX_FIRST_DAY_ACCOUNTS);
  const desktop = await desktopClientIds(ctx);
  const out: FirstDayConnection[] = [];
  for (const account of accounts) {
    if (isTest(account._id)) continue;
    const grants = await ctx.db
      .query("oauthGrants")
      .withIndex("by_user", (q) => q.eq("userId", account._id).lte("_creationTime", account._creationTime + DAY_MS))
      .take(MAX_FIRST_DAY_GRANTS);
    const outside = grants.filter((grant) => isOutsideClient(grant.clientId, null));
    const first = outside.find((grant) => !desktop.has(grant.clientId));
    const earliest = outside[0];
    out.push({
      userId: account._id,
      at: Math.round(account._creationTime),
      ...(first === undefined ? {} : { aiAt: Math.round(first._creationTime) }),
      ...(earliest === undefined || earliest === first ? {} : { desktopAt: Math.round(earliest._creationTime) }),
    });
  }
  return out;
}
