/**
 * What the app asks about a routine note, and the two things it may change:
 * "run it now", and the time zone a person's routines fall back to.
 */

import { ConvexError } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import { internal } from "../../../_generated/api";
import type { ActionCtx, MutationCtx, QueryCtx } from "../../../_generated/server";
import { callerId, personalNameFor } from "../filesFns/access";
import { requireWorkspaceAccess, requireWorkspaceRole } from "../workspaceAuth";
import { isTimeZone, namesNoPlace, scheduleFromNote } from "./model";
import { refreshTexting } from "../textingRefresh";
import { fileAccessOf } from "../filesFns/fileAccess";

export type RoutineView = {
  cadence: { unit: "minute" | "hour" | "day" | "week" | "month" | "once"; every: number };
  at: { hour: number; minute: number } | null;
  days: number[] | null;
  monthDay: number | null;
  timeZone: string | null;
  paused: boolean;
  send: "text" | "note" | "both";
  to: string[];
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastOutcome: string | null;
  writer: string | null;
};

/**
 * The routine row for a note, for any member of its workspace; `null` when
 * the note is not a routine (or not one yet). A non-member is refused exactly
 * as for a workspace that does not exist.
 */
export async function routineForNoteHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces">; path: string },
): Promise<RoutineView | null> {
  const userId = await callerId(ctx);
  await requireWorkspaceAccess(ctx, args.workspaceId, userId);
  if (scheduleFromNote(args.path, "") === null) return null;
  const row = await ctx.db
    .query("routines")
    .withIndex("by_workspace_path", (q) => q.eq("workspaceId", args.workspaceId).eq("path", args.path))
    .unique();
  if (row === null) return null;
  return {
    cadence: row.cadence,
    at: row.at ?? null,
    days: row.days ?? null,
    monthDay: row.monthDay ?? null,
    timeZone: row.timeZone ?? null,
    paused: row.paused,
    send: row.send,
    to: row.to,
    nextRunAt: row.nextRunAt,
    lastRunAt: row.lastRunAt ?? null,
    lastOutcome: row.lastOutcome ?? null,
    writer: await personalNameFor(ctx, row.writerUserId),
  };
}

/** Run a routine at the next poll. Editors and owners only; a paused one stays paused. */
export async function runRoutineNowHandler(
  ctx: MutationCtx,
  args: { workspaceId: Id<"workspaces">; path: string },
): Promise<boolean> {
  const userId = await callerId(ctx);
  await requireWorkspaceRole(ctx, args.workspaceId, userId, "editor");
  const row = await ctx.db
    .query("routines")
    .withIndex("by_workspace_path", (q) => q.eq("workspaceId", args.workspaceId).eq("path", args.path))
    .unique();
  if (row === null || row.paused || row.nextRunAt === null) return false;
  await ctx.db.patch(row._id, { nextRunAt: Date.now(), updatedAt: Date.now() });
  return true;
}

/** The zone a person's routines run in when the file names none. */
export async function setMyTimeZoneHandler(
  ctx: MutationCtx,
  args: { timeZone: string },
): Promise<null> {
  const userId = await callerId(ctx);
  if (!isTimeZone(args.timeZone)) {
    throw new ConvexError({
      code: "INVALID_ARGUMENT",
      message: "That isn't a time zone. Use a name like America/New_York.",
    });
  }
  const existing = await ctx.db
    .query("accountTimeZones")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  const now = Date.now();
  if (existing.length === 0) {
    await ctx.db.insert("accountTimeZones", { userId, timeZone: args.timeZone, updatedAt: now });
  } else {
    await ctx.db.patch(existing[0]!._id, { timeZone: args.timeZone, updatedAt: now });
    for (const extra of existing.slice(1)) await ctx.db.delete(extra._id);
  }
  // A text's session answers with the zone the person object keeps: it hears the new one now, not ten minutes on (2026-11-05).
  await refreshTexting(ctx, userId);
  return null;
}

/** Account deletion: the zone goes with the person. */
export async function deleteAccountTimeZoneOf(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const rows = await ctx.db
    .query("accountTimeZones")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
}

/** Workspace deletion: its routine rows and any pending scan. The notes stay in the bucket. */
export async function deleteWorkspaceRoutines(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<void> {
  const rows = await ctx.db
    .query("routines")
    .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
  const pending = await ctx.db
    .query("routineReconciles")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const row of pending) await ctx.db.delete(row._id);
}

export type RoutineRunView = { at: number; outcome: string; text: string };

/**
 * A routine's recent runs, newest first, read from the customer's bucket.
 *
 * Authorized like any note read: a member of the workspace, at their own
 * clearance, and the barrier then asks `canSee` about the routine note itself
 * (`fileOps/routineRuns.ts`). The runs are handed straight back and never
 * stored here: what a routine answered is note content.
 */
export async function routineRunsHandler(
  ctx: ActionCtx,
  args: { workspaceId: Id<"workspaces">; path: string },
): Promise<RoutineRunView[]> {
  const actorUserId = await callerId(ctx);
  const { scope, grantedNames } = await fileAccessOf(ctx, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "member",
  });
  const result = await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    operation: { kind: "routineRuns", path: args.path },
  });
  return result.kind === "routineRuns" ? result.runs : [];
}

/** The zone this person's routines fall back to, so the app can tell whether to set it. */
export async function myTimeZoneHandler(ctx: QueryCtx): Promise<string | null> {
  const userId = await callerId(ctx);
  const row = await ctx.db
    .query("accountTimeZones")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  return row?.timeZone ?? null;
}

/**
 * A workspace owner's own zone, for the gateway's date properties (`apps/mcp/src/notes/dateStamp.js`, Dev2
 * 2026-11-10): the zone of the account that made the workspace (a personal workspace's person; a shared one's
 * owner), or null when they never set one. Asked only by `/gateway/time-zone` for a workspace the caller's live grant
 * reaches.
 */
export async function ownerTimeZoneHandler(ctx: QueryCtx, args: { workspaceId: Id<"workspaces"> }): Promise<string | null> {
  const workspace = await ctx.db.get(args.workspaceId);
  if (workspace === null) return null;
  const row = await ctx.db
    .query("accountTimeZones")
    .withIndex("by_user", (q) => q.eq("userId", workspace.createdBy))
    .first();
  return row?.timeZone !== undefined && !namesNoPlace(row.timeZone) ? row.timeZone : null;
}
