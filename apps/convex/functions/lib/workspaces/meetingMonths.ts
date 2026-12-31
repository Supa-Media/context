import { v } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";

export const monthResult = v.object({ ok: v.boolean(), changed: v.boolean(), files: v.number(), more: v.boolean() });
type Result = { ok: boolean; changed: boolean; files: number; more: boolean };
const review = { ok: false, changed: false, files: 0, more: false };

/** The object made the first private meetings folder (`lib/scaffold/inObject.ts`): record it, unless the person has chosen one since. */
export async function scaffoldMeetings(ctx: MutationCtx, id: Id<"workspaces">, publish: boolean): Promise<Result> {
  const workspace = await ctx.db.get(id);
  if (!publish || workspace?.kind !== "personal" || (workspace.meetingsFolder !== undefined && workspace.meetingsFolder !== "meetings")) return review;
  if (workspace.meetingsFolder === undefined) await ctx.db.patch(id, { meetingsFolder: "meetings", meetingsInitialBinding: undefined });
  return { ...review, ok: true };
}
