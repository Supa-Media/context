/**
 * Whether a person has an AI app of their own (Claude, ChatGPT, ...) connected right now, as information for their own
 * Tex's future offer decision (SUPA-349). This read does not change what Tex offers today. What counts as one is the
 * staff console's rule (`outsideGrants.ts` `isOutsideClient`): never Context's own clients or our desktop app.
 *
 * Read for each workspace they are in, on either side of Context's own clients, so the many grants those make are
 * never read. `null` is "couldn't tell" (a read filled up before one was found), which is never "none".
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { AFTER_OWN, clientLookup, CLIENT_LOOKUPS, isOutsideClient, OWN_PREFIX } from "./outsideGrants";

/** Workspaces looked in for one person. */
export const AI_APP_WORKSPACES_MAX = 100;
/** Grants read in one workspace on each side of the prefix, ended ones included. */
export const AI_APP_GRANTS_MAX = 100;

export async function aiAppConnected(ctx: QueryCtx, userId: Id<"users">, clientLookupLimit = CLIENT_LOOKUPS): Promise<boolean | null> {
  const memberships = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(AI_APP_WORKSPACES_MAX);
  let full = memberships.length === AI_APP_WORKSPACES_MAX;
  const grantRows: Doc<"oauthGrants">[] = [];
  for (const { workspaceId } of memberships) {
    const before = await ctx.db
      .query("oauthGrants")
      .withIndex("by_workspace_user_client_status", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId).lt("clientId", OWN_PREFIX))
      .take(AI_APP_GRANTS_MAX);
    const after = await ctx.db
      .query("oauthGrants")
      .withIndex("by_workspace_user_client_status", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId).gte("clientId", AFTER_OWN))
      .take(AI_APP_GRANTS_MAX);
    if (before.length === AI_APP_GRANTS_MAX || after.length === AI_APP_GRANTS_MAX) full = true;
    grantRows.push(...before, ...after);
  }
  const active = grantRows.filter((grant) => grant.status === "active");
  const clientIds = [...new Set(active.map((grant) => grant.clientId))];
  const clients = clientLookup(ctx, clientLookupLimit);
  const idsToLookUp = clientIds.slice(0, clientLookupLimit);
  const registrations = await Promise.all(idsToLookUp.map((clientId) => clients.get(clientId)));
  if (clientIds.length > idsToLookUp.length || clients.capped()) full = true;
  for (let i = 0; i < idsToLookUp.length; i += 1) {
    const client = registrations[i];
    if (client === undefined) continue;
    if (isOutsideClient(idsToLookUp[i], client)) return true;
  }
  return full ? null : false;
}
