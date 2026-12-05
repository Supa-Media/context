/**
 * The invitations addressed to one person that they can still answer: the
 * app's `listMyInvitations` and an agent's `join_workspace`
 * (`gatewayWorkspaces.myInvitations`, t116) read this one list, so neither can
 * show an invitation the other would refuse.
 *
 * Every row is re-checked through `resolveAddressedUser`, the authority
 * `acceptInvitation` uses, rather than trusting the identifiers gathered for
 * the lookup. A row from somebody this person blocked is absent, as accepting
 * it is refused.
 */

import type { QueryCtx } from "../../../_generated/server";
import type { Doc, Id } from "../../../_generated/dataModel";
import { hasBlocked } from "../blocks";
import { identifiersForUser, resolveAddressedUser } from "../identities";
import { isPending } from "./forCaller";
import { MAX_INVITATIONS_RETURNED } from "./invite";

export type MyInvitation = { invitation: Doc<"workspaceInvitations">; workspace: Doc<"workspaces"> };

/** The person's pending invitations, oldest first, each with the workspace it is to. */
export async function myPendingInvitations(ctx: QueryCtx, userId: Id<"users">, now: number): Promise<MyInvitation[]> {
  // Candidates only. `resolveAddressedUser` below is the authority, and
  // anything gathered here that it disagrees with is dropped.
  const identifiers = await identifiersForUser(ctx, userId);
  const rows: Doc<"workspaceInvitations">[] = [];
  for (const identifier of identifiers) {
    const found = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_invitee", (q) => q.eq("inviteeKind", identifier.kind).eq("invitee", identifier.value))
      .take(MAX_INVITATIONS_RETURNED);
    rows.push(...found.filter((row) => isPending(row, now)));
  }

  const mine: MyInvitation[] = [];
  for (const invitation of rows) {
    const addressed = await resolveAddressedUser(ctx, { kind: invitation.inviteeKind, value: invitation.invitee });
    if (addressed !== userId) continue;
    if (await hasBlocked(ctx, userId, invitation.invitedBy)) continue;
    const workspace = await ctx.db.get(invitation.workspaceId);
    if (workspace === null) continue;
    mine.push({ invitation, workspace });
  }
  return mine.sort((a, b) => a.invitation.createdAt - b.invitation.createdAt);
}
