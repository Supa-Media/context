import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { accessHomeOf } from "../accessObjects/home";
import { forgetGrantResolveCache } from "../controlPlane/grantCacheRows";
import { personalWorkspaceOf } from "../faces/people";
import { bookTry } from "./tries";

/**
 * Tell every copy of what a session says of a workspace, once its row changed: saved sessions, each member's reach, and
 * the workspace object's own record. Its handle (`../usernameChange.ts`), and whether it is on a Mac
 * (`../workspaces/hostingMoves.ts`, `localHosting.ts`).
 */
export async function refreshCopies(ctx: MutationCtx, workspaceId: Id<"workspaces">, now: number): Promise<void> {
  await forgetGrantResolveCache(ctx, { workspaceId });
  const members = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(500);
  const persons = new Set<Id<"workspaces">>();
  for (const member of members) {
    const personal = await personalWorkspaceOf(ctx, member.userId);
    if (personal !== null) persons.add(personal._id);
  }
  for (const person of persons) {
    if ((await accessHomeOf(ctx.db, person, "person")) === "convex") continue;
    await ctx.db.insert("accessObjectOutbox", { workspaceId: person, tables: ["reach"], at: now });
    await ctx.scheduler.runAfter(0, internal.functions.accessObjectPush.drain, { workspaceId: person });
  }
  // A workspace object that decides its members writes reach rows itself, with what it was last told: tell it.
  if ((await accessHomeOf(ctx.db, workspaceId, "workspace")) === "object") {
    const id = await ctx.db.insert("accessTakeAways", { kind: "rename", workspaceId, at: now, attempt: 0 });
    await bookTry(ctx, id, "rename");
  }
}
