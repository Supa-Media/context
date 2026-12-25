/**
 * Who each group and address named on a workspace's rows is, as its object keeps them
 * (`apps/mcp/src/workspaceStore/grantFacts.js`): grants hold a group's id and an address, a member row there holds
 * group names and an account.
 */

import { normalizeEmail } from "@context/shared";
import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { settingRowsOf, accessStateOf } from "../nodes/accessRows";
import { accountForEmail, ownedConfirmedEmailsOf } from "../signInEmails";

/** The most one workspace sends (`MAX_GRANT_FACTS`): the rest are left out, which the object reads as not known. */
export const GRANT_FACTS_CAP = 1000;
/** The most rows read to find the workspaces that name one person's addresses. */
const NAMED_CAP = 500;

export interface GrantFact {
  kind: "group" | "email";
  id: string;
  value: string | null;
}

export async function grantFactsOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<GrantFact[]> {
  const rows = await settingRowsOf(ctx, workspaceId, await accessStateOf(ctx, workspaceId));
  const groups = new Set<string>();
  const emails = new Set<string>();
  for (const row of rows) {
    for (const grantee of row.grantees) {
      if (grantee.kind === "group") groups.add(grantee.id);
      if (grantee.kind === "email") emails.add(grantee.id.trim().toLowerCase());
    }
  }
  const named = [...[...groups].map((id) => ({ kind: "group" as const, id })), ...[...emails].map((id) => ({ kind: "email" as const, id }))];
  if (named.length > GRANT_FACTS_CAP) console.log(JSON.stringify({ event: "grant_facts_capped", cap: GRANT_FACTS_CAP, named: named.length }));
  const facts: GrantFact[] = [];
  for (const { kind, id } of named.slice(0, GRANT_FACTS_CAP)) {
    if (kind === "email") {
      facts.push({ kind, id, value: await accountForEmail(ctx, id) });
      continue;
    }
    const groupId = ctx.db.normalizeId("workspaceGroups", id);
    const group = groupId === null ? null : await ctx.db.get(groupId);
    facts.push({ kind, id, value: group !== null && group.workspaceId === workspaceId ? group.name : null });
  }
  return facts;
}

/** The workspaces whose rows name `address`. */
export async function workspacesNamingAddress(ctx: QueryCtx, address: string): Promise<Id<"workspaces">[]> {
  const grants = await ctx.db
    .query("nodeAccess")
    .withIndex("by_grantee_email", (q) => q.eq("granteeEmail", normalizeEmail(address)))
    .take(NAMED_CAP);
  return [...new Set(grants.map((grant) => grant.workspaceId))];
}

/** The workspaces whose rows name an address `userId` holds: theirs are sent again before that person's reach is. */
export async function workspacesNaming(ctx: QueryCtx, userId: Id<"users">): Promise<Id<"workspaces">[]> {
  const found = new Set<Id<"workspaces">>();
  for (const email of await ownedConfirmedEmailsOf(ctx, userId)) for (const workspaceId of await workspacesNamingAddress(ctx, email)) found.add(workspaceId);
  return [...found];
}
