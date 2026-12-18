import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { recordAudit } from "../audit";
import { MAX_EMAILS_PER_ACCOUNT } from "../signInEmails";
import { deletePersonalRows } from "./personalRows";
import { queueFold } from "../accessHandOff/fold";
import { GOOGLE_PROVIDER } from "../oneSignIn/rules";

/**
 * Option C (Dev2, 2026-10-09): accounts are never joined, but an account that
 * owns nothing can be folded into another, by adding its address on Account
 * settings (`functions/signInEmails.ts`).
 */

/** Whether `userId` owns any workspace, personal or shared. */
export async function ownsAnything(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const memberships = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(200);
  return memberships.some((membership) => membership.role === "owner");
}

/**
 * Fold an account that owns nothing into `intoId`: its memberships move (the
 * stronger role wins where both are members), then it closes. Its address
 * is cleared before the close so the close does not revoke what was shared
 * with it — that address now belongs to `intoId`.
 */
export async function foldIn(ctx: MutationCtx, fromId: Id<"users">, intoId: Id<"users">): Promise<void> {
  const rank: Record<Doc<"workspaceMembers">["role"], number> = { member: 0, editor: 1, owner: 2 };
  const moving = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", fromId))
    .take(200);
  // Workspaces whose members live in their objects hear of the move from a queue (`accessHandOff/fold.ts`).
  await queueFold(ctx, fromId, intoId, moving.map((membership) => membership.workspaceId));
  for (const membership of moving) {
    const existing = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", intoId))
      .filter((q) => q.eq(q.field("workspaceId"), membership.workspaceId))
      .first();
    if (existing === null) {
      await ctx.db.patch(membership._id, { userId: intoId });
    } else {
      if (rank[membership.role] > rank[existing.role]) await ctx.db.patch(existing._id, { role: membership.role });
      await ctx.db.delete(membership._id);
    }
    await recordAudit(ctx, {
      workspaceId: membership.workspaceId,
      actorUserId: intoId,
      action: "member.merged_sign_in_email",
    });
  }
  // Every address on the closing account moves with it, so nothing shared
  // with any of them is revoked by the close below.
  const attached = await ctx.db
    .query("signInEmails")
    .withIndex("by_user", (q) => q.eq("userId", fromId))
    .take(MAX_EMAILS_PER_ACCOUNT + 1);
  for (const row of attached) await ctx.db.patch(row._id, { userId: intoId });
  const from = await ctx.db.get(fromId);
  const fromEmail = from?.email?.toLowerCase();
  if (fromEmail !== undefined && from?.emailVerificationTime !== undefined) {
    await ctx.db.insert("signInEmails", { userId: intoId, email: fromEmail, addedAt: Date.now() });
  }
  // A Google sign-in moves too (sign-in step 3), unless this account has its own: one Google per account.
  await moveGoogleSignIn(ctx, fromId, intoId);
  await ctx.db.patch(fromId, { email: undefined });
  await deletePersonalRows(ctx, fromId);
}

/** The closing account's Google ID, onto the account it folds into, so the next Google sign-in lands there. */
async function moveGoogleSignIn(ctx: MutationCtx, fromId: Id<"users">, intoId: Id<"users">): Promise<void> {
  const into = await ctx.db
    .query("authAccounts")
    .withIndex("userIdAndProvider", (q) => q.eq("userId", intoId).eq("provider", GOOGLE_PROVIDER))
    .first();
  if (into !== null) return;
  const from = await ctx.db
    .query("authAccounts")
    .withIndex("userIdAndProvider", (q) => q.eq("userId", fromId).eq("provider", GOOGLE_PROVIDER))
    .first();
  if (from !== null) await ctx.db.patch(from._id, { userId: intoId });
}
