/**
 * The names a workspace's rows give a member (`#<noteId>`, `#<noteId>!edit`), as its object answers them
 * (`functions/lib/workspaceObjects/rowNames.ts`). No object runs in a test, so they are read off the rows the test
 * wrote. For a test of what is done with the names; that the object gives the right ones is the gateway's to test
 * (`apps/mcp/test/heldNames.test.mjs`).
 */
import type { Id } from "../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../_generated/server";
import { accessRowsOf } from "../functions/lib/nodes/accessRows";
import { accessNamesFor } from "../functions/lib/nodes/rowAccess";
import { ownedConfirmedEmailsOf } from "../functions/lib/signInEmails";
import { getMembership } from "../functions/lib/workspaceAuth";

export async function rowNamesHeld(ctx: QueryCtx, workspaceId: Id<"workspaces">, userId: Id<"users">): Promise<string[]> {
  if ((await getMembership(ctx, workspaceId, userId)) === null) return [];
  const groups = await ctx.db.query("workspaceGroupMembers").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
  const groupIds = groups.filter((row) => row.workspaceId === workspaceId).map((row) => row.groupId);
  const emails = await ownedConfirmedEmailsOf(ctx, userId);
  return accessNamesFor({ userId, groupIds, emails, member: true, account: true }, await accessRowsOf(ctx, workspaceId)).map((name) => name.slice(1));
}

type Runner = { run: <T>(fn: (ctx: never) => Promise<T>) => Promise<T> };
let world: Runner | null = null;

/** The test deployment `rowNamesFromRows` answers from. */
export function answerRowNamesFrom(t: unknown): void {
  world = t as Runner;
}

/** `rowNamesFromObject` for `vi.mock`, answered from the rows of `answerRowNamesFrom`'s deployment. */
export async function rowNamesFromRows(_ctx: ActionCtx, workspaceId: Id<"workspaces">, userId: Id<"users">): Promise<string[]> {
  if (world === null) throw new Error("answerRowNamesFrom(t) first");
  return await world.run((ctx) => rowNamesHeld(ctx, workspaceId, userId));
}
