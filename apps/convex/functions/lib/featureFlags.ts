/**
 * Feature flags as the control plane reads them: whether one person has a flag, everyone a flag is on for, and a
 * person's whole set. The ids and their expiry dates are `packages/shared/src/flags.cjs`; staff set each flag's mode
 * and list in the console (`functions/featureFlags.ts`).
 *
 * In `people` mode a flag is on for the people listed by name and for everyone in a tester group on its list
 * (`testerGroups`).
 *
 * A flag marked `staff: true` in the list is on for staff (`userIsStaff`: the verified `ADMIN_EMAILS` addresses) with
 * no row or in `people` mode; a row set to `off` turns it off for them too. `peopleWithFlag` does not add staff: it
 * serves flags with no staff default (`mail.in-notes`).
 *
 * The two check-in flags (`switchedOff`) also have an off switch a workflow can press
 * (`.github/workflows/check-in-flags-off.yml`): while a flag's own setting holds anything, the flag is off for
 * everyone, whatever its row or the code says. It can only turn those two off.
 *
 * Off is the answer for anything unsure: an id not on the list (a typo, or a flag already launched or removed), a flag
 * with no row, a flag in `people` mode the person is not on.
 */

import type { QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { FLAGS, LAUNCHED_FLAGS_OLD_APPS_ASK, isFlagId, type FlagMode } from "@context/shared/src/flags.cjs";
import { userIsStaff } from "./admin";

type Db = Pick<QueryCtx, "db">;

/** The ids on the list, read through here so a test can stand in its own (`vi.mock` of `flags.cjs`). */
export function flagIds(): string[] {
  return Object.keys(FLAGS);
}

/**
 * The off switch's settings: these flags change how bots check in, so a bot must be able to stop them in minutes.
 * One Convex setting per flag, so two runs at once cannot undo each other. It holds the time it was switched off.
 */
export const ONE_TRIP_OFF_ENV_VAR = "CHECK_IN_FLAGS_OFF_ONE_TRIP";
export const CHECK_ONCE_OFF_ENV_VAR = "CHECK_IN_FLAGS_OFF_CHECK_ONCE";

/** Whether the off switch holds `flagId` off for everyone. */
export function switchedOff(flagId: string, env: Record<string, string | undefined> = process.env): boolean {
  if (flagId === "mcp.orient-one-trip-check") return Boolean(env[ONE_TRIP_OFF_ENV_VAR]);
  if (flagId === "mcp.orient-check-once") return Boolean(env[CHECK_ONCE_OFF_ENV_VAR]);
  return false;
}

/** Whether the list turns `flagId` on for everyone in code (`defaultOn: true`). */
function defaultOn(flagId: string): boolean {
  return isFlagId(flagId) && FLAGS[flagId]?.defaultOn === true;
}

/** Whether the list turns `flagId` on for staff in code (`staff: true`). */
function staffDefault(flagId: string): boolean {
  return isFlagId(flagId) && FLAGS[flagId]?.staff === true;
}

/** A flag's mode; `everyone` when `defaultOn: true` and no row exists, else `off` for a missing row or unknown id. */
export async function flagMode(ctx: Db, flagId: string): Promise<FlagMode> {
  if (!isFlagId(flagId) || switchedOff(flagId)) return "off";
  const row = await ctx.db
    .query("featureFlags")
    .withIndex("by_flag", (q) => q.eq("flagId", flagId))
    .first();
  return row?.mode ?? (defaultOn(flagId) ? "everyone" : "off");
}

/** Whether `userId` has `flagId` on. */
export async function flagOnFor(ctx: Db, userId: Id<"users">, flagId: string): Promise<boolean> {
  if (!isFlagId(flagId) || switchedOff(flagId)) return false;
  const row = await ctx.db
    .query("featureFlags")
    .withIndex("by_flag", (q) => q.eq("flagId", flagId))
    .first();
  const mode = row?.mode ?? (defaultOn(flagId) ? "everyone" : "off");
  if (mode === "everyone") return true;
  if ((row === null || mode === "people") && staffDefault(flagId) && (await userIsStaff(ctx, userId))) return true;
  if (mode !== "people") return false;
  const named = await ctx.db
    .query("featureFlagPeople")
    .withIndex("by_flag_user", (q) => q.eq("flagId", flagId).eq("userId", userId))
    .first();
  if (named !== null) return true;
  for (const membership of await groupsOf(ctx, userId)) {
    const listed = await ctx.db
      .query("featureFlagGroups")
      .withIndex("by_flag_group", (q) => q.eq("flagId", flagId).eq("groupId", membership))
      .first();
    if (listed !== null) return true;
  }
  return false;
}

/** The tester groups `userId` is in. */
async function groupsOf(ctx: Db, userId: Id<"users">): Promise<Id<"testerGroups">[]> {
  const rows = await ctx.db
    .query("testerGroupPeople")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  return rows.map((row) => row.groupId);
}

/**
 * Everyone `flagId` is on for: `{everyone: true}` when it is open to all (walk your own table then), the listed people
 * in `people` mode, and nobody otherwise.
 */
export async function peopleWithFlag(
  ctx: Db,
  flagId: string,
): Promise<{ everyone: true } | { everyone: false; userIds: Id<"users">[] }> {
  const mode = await flagMode(ctx, flagId);
  if (mode === "everyone") return { everyone: true };
  if (mode !== "people") return { everyone: false, userIds: [] };
  const userIds = new Set<Id<"users">>();
  for (const row of await ctx.db
    .query("featureFlagPeople")
    .withIndex("by_flag", (q) => q.eq("flagId", flagId))
    .collect()) userIds.add(row.userId);
  for (const listed of await ctx.db
    .query("featureFlagGroups")
    .withIndex("by_flag", (q) => q.eq("flagId", flagId))
    .collect()) {
    for (const row of await ctx.db
      .query("testerGroupPeople")
      .withIndex("by_group", (q) => q.eq("groupId", listed.groupId))
      .collect()) userIds.add(row.userId);
  }
  return { everyone: false, userIds: [...userIds] };
}

/** Every flag `userId` has on, sorted, with the launched ones an earlier app update still asks about. */
export async function flagsFor(ctx: Db, userId: Id<"users">): Promise<string[]> {
  const ids = new Set(flagIds().filter((flagId) => !switchedOff(flagId)));
  const modes = new Map<string, FlagMode>();
  for (const row of await ctx.db.query("featureFlags").collect()) {
    if (ids.has(row.flagId)) modes.set(row.flagId, row.mode);
  }
  const on = new Set<string>();
  for (const [flagId, mode] of modes) if (mode === "everyone") on.add(flagId);
  for (const flagId of ids) if (!modes.has(flagId) && defaultOn(flagId)) on.add(flagId);
  const listed: Doc<"featureFlagPeople">[] = await ctx.db
    .query("featureFlagPeople")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of listed) if (modes.get(row.flagId) === "people") on.add(row.flagId);
  for (const groupId of await groupsOf(ctx, userId)) {
    for (const row of await ctx.db
      .query("featureFlagGroups")
      .withIndex("by_group", (q) => q.eq("groupId", groupId))
      .collect()) if (modes.get(row.flagId) === "people") on.add(row.flagId);
  }
  const staffFlags = [...ids].filter((flagId) => staffDefault(flagId) && !on.has(flagId) && (modes.get(flagId) ?? "people") === "people");
  if (staffFlags.length > 0 && (await userIsStaff(ctx, userId))) for (const flagId of staffFlags) on.add(flagId);
  for (const flagId of LAUNCHED_FLAGS_OLD_APPS_ASK) on.add(flagId);
  return [...on].sort();
}

/**
 * Whether `flagId` is on for a whole workspace: on for **every** member of it (`flagOnFor`), since a flag that changes
 * what the workspace's own rows serve changes it for all of its members at once. A workspace with no members, or with
 * more than `maxMembers`, is off unless the flag is on for everyone and `everyoneUnbounded` is set: a member walk is
 * for small, known groups first (staff). Used by `files.tree-copy-stopped` (`lib/nodes/treeCopyStop.ts`) and
 * `files.privacy-from-object` (`nodesPrivacy.authority`).
 */
export async function flagOnForEveryMember(
  ctx: Db,
  workspaceId: Id<"workspaces">,
  flagId: string,
  { maxMembers, everyoneUnbounded = false }: { maxMembers: number; everyoneUnbounded?: boolean },
): Promise<boolean> {
  if (!isFlagId(flagId) || switchedOff(flagId)) return false;
  const row = await ctx.db
    .query("featureFlags")
    .withIndex("by_flag", (q) => q.eq("flagId", flagId))
    .first();
  // Off for everyone is the common case: one indexed read and no member walk. A row set to `off` wins over the staff
  // default, as `flagOnFor` has it.
  const mode = row?.mode ?? (defaultOn(flagId) ? "everyone" : staffDefault(flagId) ? "people" : "off");
  if (mode === "off") return false;
  if (mode === "everyone" && everyoneUnbounded) return true;
  const members = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(maxMembers + 1);
  if (members.length === 0 || members.length > maxMembers) return false;
  if (mode === "everyone") return true;
  for (const member of members) {
    if (!(await flagOnFor(ctx, member.userId, flagId))) return false;
  }
  return true;
}
