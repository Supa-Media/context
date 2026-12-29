/**
 * Changing a flag's mode, from either place staff can: the console's Features tab (`functions/featureFlags.ts`) and an
 * AI connection with write access (`lib/flagConnections.ts`). One path for both, so a change is audited and pushed to the
 * people it touches the same way wherever it came from.
 */

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { FLAGS, type FlagMode } from "@context/shared/src/flags.cjs";
import type { AdminActor } from "./admin";
import { recordAdminAudit } from "./adminFns/audit";

/** What a flag can be set to. `default` deletes the row, so the flag reads what the code says again. */
export type FlagSetting = FlagMode | "default";

/**
 * Write the change into the person objects it touches, at once (`functions/flagObjects.ts`): these people, or every
 * switched person when a flag goes to or from everyone or is on for staff in code. The hourly reconcile catches any
 * push that fails.
 */
export async function pushTo(ctx: MutationCtx, who: Id<"users">[] | "everyone"): Promise<void> {
  if (who === "everyone") await ctx.scheduler.runAfter(0, internal.functions.flagObjects.reconcile, { all: true });
  else if (who.length > 0) await ctx.scheduler.runAfter(0, internal.functions.flagObjects.pushPeople, { userIds: [...new Set(who)] });
}

/** People or groups read for one push. Past it, everyone switched is pushed instead, so nobody is left out. */
export const PUSH_MAX = 500;

/** A group's people, or `everyone` where there are too many to name. */
export async function membersOf(ctx: QueryCtx, groupId: Id<"testerGroups">): Promise<Id<"users">[] | "everyone"> {
  const rows = await ctx.db.query("testerGroupPeople").withIndex("by_group", (q) => q.eq("groupId", groupId)).take(PUSH_MAX + 1);
  return rows.length > PUSH_MAX ? "everyone" : rows.map((row) => row.userId);
}

/** Everyone on a flag's list, by name or through a group, or `everyone` where there are too many to name. */
async function listedOn(ctx: QueryCtx, flagId: string): Promise<Id<"users">[] | "everyone"> {
  const named = await ctx.db.query("featureFlagPeople").withIndex("by_flag", (q) => q.eq("flagId", flagId)).take(PUSH_MAX + 1);
  const links = await ctx.db.query("featureFlagGroups").withIndex("by_flag", (q) => q.eq("flagId", flagId)).take(PUSH_MAX + 1);
  if (named.length > PUSH_MAX || links.length > PUSH_MAX) return "everyone";
  const ids = named.map((row) => row.userId);
  for (const link of links) {
    const members = await membersOf(ctx, link.groupId);
    if (members === "everyone" || ids.length + members.length > PUSH_MAX) return "everyone";
    ids.push(...members);
  }
  return ids;
}

/** A flag's own row: its mode and when it was set, or `default` with no row. */
export async function settingOf(ctx: QueryCtx, flagId: string): Promise<{ setting: FlagSetting; at: number | null }> {
  const row = await ctx.db.query("featureFlags").withIndex("by_flag", (q) => q.eq("flagId", flagId)).first();
  return row === null ? { setting: "default", at: null } : { setting: row.mode, at: row.updatedAt };
}

/** Who a setting turns the flag on for, before the off switch: nobody, staff and testers, or everyone. */
export function modeOf(flagId: string, setting: FlagSetting): FlagMode {
  if (setting !== "default") return setting;
  const flag = FLAGS[flagId];
  return flag?.defaultOn === true ? "everyone" : flag?.staff === true ? "people" : "off";
}

/** Set one known flag, record who did it and what it was before, and push it. The caller has checked who is asking. */
export async function applyFlagSetting(
  ctx: MutationCtx,
  actor: AdminActor,
  flagId: string,
  to: FlagSetting,
  details: Record<string, string> = {},
): Promise<void> {
  const row = await ctx.db.query("featureFlags").withIndex("by_flag", (q) => q.eq("flagId", flagId)).first();
  const from: FlagSetting = row?.mode ?? "default";
  if (to === "default") {
    if (row !== null) await ctx.db.delete(row._id);
  } else {
    const fields = { mode: to, updatedAt: Date.now(), updatedBy: actor.userId };
    if (row === null) await ctx.db.insert("featureFlags", { flagId, ...fields });
    else await ctx.db.patch(row._id, fields);
  }
  await recordAdminAudit(ctx, actor, "flag.mode_set", flagId, { mode: to, from, ...details });
  if (from === to) return;
  // Staff have a `staff: true` flag with no row and are on no list, so every move of one reaches everyone.
  const wide = FLAGS[flagId]?.staff === true || modeOf(flagId, from) === "everyone" || modeOf(flagId, to) === "everyone";
  await pushTo(ctx, wide ? "everyone" : await listedOn(ctx, flagId));
}
