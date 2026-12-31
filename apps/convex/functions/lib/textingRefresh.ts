/**
 * After a change to what a person's texting record says (a phone linked or unlinked, a pause, their Tex style), push
 * the record to their person object again (`functions/textingObjects.ts`), so an unlink or a pause revokes the tokens
 * it opened at once. Convex also re-checks every session the object opens, and a push that fails is tried until it lands.
 * Nothing for a person whose object opens none.
 */

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { personalWorkspaceOf } from "./faces/people";

/** How old the object's record may grow before a turn has it pushed again: a zone, style or name changed elsewhere. */
export const REFRESH_MS = 10 * 60 * 1000;

/** The personal workspace whose object answers `userId`'s texts, its record pushed again when old; null where Convex does. */
export async function textingAt(ctx: MutationCtx, userId: Id<"users">): Promise<Id<"workspaces"> | null> {
  const workspace = await personalWorkspaceOf(ctx, userId);
  if (workspace === null) return null;
  const row = await ctx.db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
    .unique();
  if (row?.texting !== "object") return null;
  if (Date.now() - (row.textingPushedAt ?? 0) >= REFRESH_MS) await ctx.scheduler.runAfter(0, internal.functions.textingObjects.push, { workspaceId: workspace._id, attempt: 0 });
  return workspace._id;
}

export async function refreshTexting(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const workspace = await personalWorkspaceOf(ctx, userId);
  if (workspace === null) return;
  const row = await ctx.db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
    .unique();
  // `personAccess`: their object opens the app's chat before their texting is there (`accessHandOff/textsMint.ts`).
  if (row?.texting !== "object" && row?.personAccess !== "object") return;
  await ctx.scheduler.runAfter(0, internal.functions.textingObjects.push, { workspaceId: workspace._id, attempt: 0 });
}
