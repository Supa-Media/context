/**
 * Tex look-ahead, Context's half: a typed new-mail signal per message (Steve Jobs's brief
 * `projects/backlog/tex-look-ahead/brief.md` in @supa, approved by Seyi 2026-12-09). The shape, and why each field,
 * is `packages/shared/src/texContract/mailArrived.cjs`; Tex's half (the `mailArrived`, `mailSkip` and `lookAhead`
 * steps) is in Tex's own repository.
 *
 * Off for everyone until staff turn on `tex.mail-arrived` for a person. Only for the owner of a personal workspace
 * whose mailbox it is, who texts Tex (a linked phone, sign-in by text not paused): the signal goes to their own 1:1,
 * never to a group chat. It carries ids, times and yes/no facts; never a body, a subject or an address.
 *
 * Asked twice, on purpose: the pass's job (`googleSync/forwardSyncJob.ts`) asks before the pass spends Gmail calls on
 * the extra look, and the pass's record (`googleSync.ts`) asks again before it sends, so a flag turned off mid-pass
 * sends nothing.
 */

import { v } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import {
  MAIL_ARRIVED_FLAG,
  MAIL_ARRIVED_PER_PASS,
  MAIL_ARRIVED_SIGNAL,
  isMailArrived,
  type MailArrived,
} from "@context/shared/src/texContract/mailArrived.cjs";
import { phoneSignInPaused } from "./emailProof";
import { flagOnFor } from "./featureFlags";
import { signalTex, zoneOf } from "./texCheckIn";

/** One message's facts, as the pass hands them to `recordGoogleForwardSyncPass`. */
export const mailArrivedValidator = v.object({
  messageId: v.string(),
  threadId: v.string(),
  internalDate: v.number(),
  read: v.boolean(),
  fromSelf: v.boolean(),
  startedByPerson: v.union(v.boolean(), v.null()),
  senderLastReplyAt: v.union(v.number(), v.null()),
});

/** Who a mailbox's new mail is signalled to: the personal workspace's owner, when the flag is on and they text Tex. */
export async function mailArrivedRecipient(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<Id<"users"> | null> {
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null || workspace.kind !== "personal") return null;
  const userId = workspace.createdBy;
  if (!(await flagOnFor(ctx, userId, MAIL_ARRIVED_FLAG))) return null;
  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (link === null || (await phoneSignInPaused(ctx, userId))) return null;
  return userId;
}

export type MailArrivedOutcome = { sent: number; why?: "no_recipient" };

/**
 * Send Tex one `mailArrived` signal per message, oldest first, at most `MAIL_ARRIVED_PER_PASS`. Anything not exactly
 * the contract's shape is dropped, not sent. Logs counts only.
 */
export async function signalMailArrived(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  arrived: readonly MailArrived[],
): Promise<MailArrivedOutcome> {
  const userId = await mailArrivedRecipient(ctx, workspaceId);
  if (userId === null) return { sent: 0, why: "no_recipient" };
  const typed = arrived.filter((mail) => isMailArrived(mail));
  const batch = [...typed].sort((a, b) => a.internalDate - b.internalDate).slice(-MAIL_ARRIVED_PER_PASS);
  const timeZone = await zoneOf(ctx, userId);
  for (const mail of batch) {
    await signalTex(ctx, { signal: MAIL_ARRIVED_SIGNAL, userId, timeZone, mail });
  }
  console.log(
    JSON.stringify({
      event: "tex_mail_arrived",
      workspace: workspaceId,
      sent: batch.length,
      dropped: arrived.length - batch.length,
      unread: batch.filter((mail) => !mail.read && !mail.fromSelf).length,
    }),
  );
  return { sent: batch.length };
}
