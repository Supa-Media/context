/**
 * Tex asks an invited person whether they want to join (SUPA-202; Seyi, 2026-12-09, through Steve Jobs's brief
 * `projects/tex-workspace-invite-confirm/brief.md` in @supa). Behind the flag `tex.invite-confirm`, read for the
 * invitee, so it is off for everyone until staff turn it on.
 *
 * When an invitation lands for somebody who texts Tex (a linked phone, sign-in by text not paused), Context sends Tex
 * one `invite` job signal (`lib/texCheckIn.ts`): their id, time zone and one random opaque invitation id, nothing else. Tex reads the invitation
 * itself, through `join_workspace` under the person's own grant, and a yes or a no is answered there too, so this
 * module adds no way in and nothing that names the invitation.
 *
 * Why it cannot become the oracle `functions/invitations.ts` is shaped around: it runs only for an identifier that
 * already resolved to an account (the inviter's call has read that far for the member check already), the signal
 * is scheduled, never called, so neither its answer nor its time reaches the inviter, and `inviteMember` still
 * returns `null` in every case. A phone invitation is left out: it was made from a chat the person is already in.
 */

import type { MutationCtx } from "../../../_generated/server";
import type { Id } from "../../../_generated/dataModel";
import { phoneSignInPaused } from "../emailProof";
import { flagOnFor } from "../featureFlags";
import { signalTex, zoneOf } from "../texCheckIn";
import type { Invitee } from "../invitees";

export const INVITE_CONFIRM_FLAG = "tex.invite-confirm";

/** What happened, for the tests: nothing reaches the inviter. */
export type TexAskOutcome = "phone_invite" | "no_account" | "flag_off" | "not_texting" | "signalled";

/**
 * Tell Tex that `invitee` (already resolved to `inviteeUserId`, or null) has a new invitation, when the flag is on
 * for them and they text Tex. Call only after the invitation row is written.
 */
export async function tellTexOfInvitation(
  ctx: MutationCtx,
  invitee: Invitee,
  inviteeUserId: Id<"users"> | null,
): Promise<TexAskOutcome> {
  if (invitee.kind === "phone") return "phone_invite";
  if (inviteeUserId === null) return "no_account";
  if (!(await flagOnFor(ctx, inviteeUserId, INVITE_CONFIRM_FLAG))) return "flag_off";
  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", inviteeUserId))
    .first();
  if (link === null || (await phoneSignInPaused(ctx, inviteeUserId))) return "not_texting";
  // One random opaque id per invitation (not the row id; nothing from the workspace, inviter or time): Tex keys its
  // one ask on it, so a retry never asks twice and two invitations in one minute each get an ask.
  await signalTex(ctx, { signal: "invite", userId: inviteeUserId, timeZone: await zoneOf(ctx, inviteeUserId), invitationId: crypto.randomUUID() });
  return "signalled";
}
