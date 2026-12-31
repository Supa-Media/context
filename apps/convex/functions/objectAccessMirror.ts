/**
 * What the control plane still does with a change of access a workspace object already took (`POST /gateway/rows/mirror`,
 * `functions/lib/gatewayRoutes/rowsMirror.ts`): the audit line, and for a visibility change the activity line and the
 * search retier behind it. The object holds the workspace's access and Convex keeps no copy of it
 * (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Convex keeps no copy"). No check of who may do what is
 * made again: the route holds the gateway secret, and the object checked first.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { recordAudit } from "./lib/audit";
import { personalNameFor } from "./lib/filesFns/access";
import { internalMutation } from "./lib/rowWatch/mutations";

/** A note's visibility changed through the app (`apps/mcp/src/live/noteVisibilityRoute.js`). */
export const access = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    path: v.string(),
    change: v.object({
      actorUserId: v.string(),
      to: v.union(v.literal("private"), v.literal("team")),
      visibility: v.union(v.literal("private"), v.literal("team")),
      exception: v.boolean(),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, path, change }) => {
    const actorUserId = ctx.db.normalizeId("users", change.actorUserId) ?? undefined;
    await recordAudit(ctx, {
      workspaceId,
      actorUserId,
      action: "visibility.note",
      paths: [path],
      details: { visibility: change.visibility, exception: change.exception },
    });
    await ctx.scheduler.runAfter(0, internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private",
      operation: { kind: "indexNotes", written: [], gone: [], retiered: [path] },
    });
    const actorName = actorUserId === undefined ? null : await personalNameFor(ctx, actorUserId);
    await ctx.scheduler.runAfter(0, internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private",
      actorName,
      operation: { kind: "visibilityLine", action: "visibility.note", path, to: change.to, teamVisible: change.visibility === "team" },
    });
    return null;
  },
});

/** One account's own grants taken out of the workspace by the object (`accessDrop.js`), with how many it dropped. */
export const dropGrantee = internalMutation({
  args: { workspaceId: v.id("workspaces"), id: v.string(), actorUserId: v.string(), dropped: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { workspaceId, id, actorUserId, dropped }) => {
    const userId = ctx.db.normalizeId("users", id);
    const actor = ctx.db.normalizeId("users", actorUserId);
    if (userId === null || actor === null) return null;
    await recordAudit(ctx, {
      workspaceId,
      actorUserId: actor,
      action: "access.list",
      details: { removedCount: dropped ?? 0, removed: `user:${userId}` },
    });
    return null;
  },
});
