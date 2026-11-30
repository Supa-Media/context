/**
 * A person's "Check it's you" code limit, on the staff console's People panel.
 *
 * Dev (2026-11-28): an agent pressing Approve on a consent screen five times
 * mailed five codes in a few minutes and used up the hour, so the person could
 * not get another one. "make a way for me to reset this limit in /admin". The
 * panel shows how many codes went out in the current window and lets staff
 * clear it, so the next code can be sent at once.
 *
 * Handlers only. The exported functions in `functions/admin.ts` authorize with
 * `requireAdmin` inline before calling these (`__tests__/adminSurface.test.ts`).
 *
 * Resetting deletes the window's row in `rateLimits`, which is what a window
 * running out does anyway: it gives back the hour's budget and nothing else.
 * It proves nothing about the person and does not sign anyone in.
 */

import { v } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import type { AdminActor } from "../admin";
import { EMAIL_PROOF_SEND_LIMIT, EMAIL_PROOF_SEND_WINDOW_MS, emailProofSendKey } from "../emailProof";
import { recordAdminAudit } from "./audit";

export const codeLimitValidator = v.object({
  /** Codes mailed in the current window; 0 when no window is open. */
  sent: v.number(),
  limit: v.number(),
  /** When the current window ends and the count goes back to 0; null when none is open. */
  resetsAt: v.union(v.number(), v.null()),
});

export type CodeLimit = typeof codeLimitValidator.type;

export const resetCodeLimitResultValidator = v.object({
  status: v.union(v.literal("reset"), v.literal("nothing_sent"), v.literal("not_found")),
});

async function windowRow(ctx: QueryCtx, userId: Id<"users">) {
  return await ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", emailProofSendKey(userId)))
    .unique();
}

/** How many codes this person was mailed in the open window, and when it ends. */
export async function codeLimitHandler(ctx: QueryCtx, userId: Id<"users">, now = Date.now()): Promise<CodeLimit> {
  const row = await windowRow(ctx, userId);
  const resetsAt = row === null ? null : row.windowStartedAt + EMAIL_PROOF_SEND_WINDOW_MS;
  if (row === null || resetsAt === null || resetsAt <= now) return { sent: 0, limit: EMAIL_PROOF_SEND_LIMIT, resetsAt: null };
  return { sent: row.count, limit: EMAIL_PROOF_SEND_LIMIT, resetsAt };
}

/** Clear the open window, so the next code can be sent now. Audited. */
export async function resetCodeLimitHandler(
  ctx: MutationCtx,
  actor: AdminActor,
  userId: Id<"users">,
): Promise<typeof resetCodeLimitResultValidator.type> {
  if ((await ctx.db.get(userId)) === null) return { status: "not_found" };
  const row = await windowRow(ctx, userId);
  if (row === null) return { status: "nothing_sent" };
  await ctx.db.delete(row._id);
  await recordAdminAudit(ctx, actor, "person.code_limit_reset", userId, { sent: row.count });
  return { status: "reset" };
}
