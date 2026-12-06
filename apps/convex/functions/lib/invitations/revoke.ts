/**
 * Withdrawing a pending invitation: the one write `invitations.revokeInvitation`
 * (the app) and `gatewayMembers.change` (an agent acting for the owner) share,
 * so taking an offer back always takes back the sign-in code it mailed too.
 * The caller has already checked that the actor owns the invitation's
 * workspace and that the invitation is still pending.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { invalidateInvitationSignInCode } from "../../invitationEmail";
import { recordAudit } from "../audit";
import { formatInvitee } from "../invitees";

export async function withdrawInvitation(
  ctx: MutationCtx,
  actorUserId: Id<"users">,
  invitation: Doc<"workspaceInvitations">,
  { actorClientId }: { actorClientId?: string } = {},
): Promise<void> {
  await ctx.db.patch(invitation._id, { status: "revoked", respondedAt: Date.now() });
  // Withdrawing the offer withdraws the credential it mailed. Leaving the
  // magic-link code live for the rest of its 24 hours would mean an owner who
  // revoked an invitation had revoked the half that is visible in the console
  // and none of the half sitting in the invitee's inbox.
  await invalidateInvitationSignInCode(ctx, invitation);
  await recordAudit(ctx, {
    workspaceId: invitation.workspaceId,
    actorUserId,
    ...(actorClientId === undefined ? {} : { actorClientId }),
    action: "invitation.revoked",
    details: { invitee: formatInvitee({ kind: invitation.inviteeKind, value: invitation.invitee }) },
  });
}
