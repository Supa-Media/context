/**
 * Who each group and address named on a workspace's rows is, as its object keeps them
 * (`apps/mcp/src/workspaceStore/grantFacts.js`): grants hold a group's id and an address, a member row there holds
 * group names and an account. Which ones are named is the object's own answer: Convex keeps no rows.
 */

import { v, type Infer } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { accountForEmail } from "../signInEmails";

/** The most one workspace sends (`MAX_GRANT_FACTS`): the rest are left out, which the object reads as not known. */
export const GRANT_FACTS_CAP = 1000;
/** The most workspaces one person's change of address is told to. */
const MEMBERSHIPS_CAP = 500;

export interface GrantFact {
  kind: "group" | "email";
  id: string;
  value: string | null;
}

/** The groups and addresses an object's rows name, as it answers them (`apps/mcp/src/workspaceStore/namedHere.js`). */
export const namedValidator = v.object({ groups: v.array(v.object({ id: v.string(), rows: v.number() })), emails: v.array(v.string()) });

/** Who each of `names` is now. */
export async function grantFactsOf(ctx: QueryCtx, workspaceId: Id<"workspaces">, { groups, emails }: Infer<typeof namedValidator>): Promise<GrantFact[]> {
  const named = [...groups.map(({ id }) => ({ kind: "group" as const, id })), ...emails.map((id) => ({ kind: "email" as const, id }))];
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

/** The workspaces `userId` is in: each asks its object again whether its rows name an address of theirs. */
export async function workspacesOf(ctx: QueryCtx, userId: Id<"users">): Promise<Id<"workspaces">[]> {
  const memberships = await ctx.db.query("workspaceMembers").withIndex("by_user", (q) => q.eq("userId", userId)).take(MEMBERSHIPS_CAP);
  return memberships.map((membership) => membership.workspaceId);
}
