/**
 * What the control plane still does with a change of access a workspace object already took (`POST /gateway/rows/mirror`,
 * `functions/lib/gatewayRoutes/rowsMirror.ts`): the audit line, and for a visibility change the activity line and the
 * search retier behind it, and word to the published website. The object holds the workspace's access and Convex keeps no copy of it
 * (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Convex keeps no copy"). No check of who may do what is
 * made again: the route holds the gateway secret, and the object checked first.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { recordAudit } from "./lib/audit";
import { hashToken } from "./lib/crypto";
import { flushAccessWrites } from "./lib/accessHandOff/flush";
import type { AccessWrite } from "./lib/accessHandOff/record";
import { personalNameFor } from "./lib/filesFns/access";
import { recordRouteChangeAtHandler } from "./lib/websites/routeChangeAt";
import { internalMutation } from "./lib/rowWatch/mutations";

const granteeValidator = v.object({
  kind: v.string(),
  id: v.string(),
  role: v.string(),
  grantedBy: v.optional(v.string()),
  grantedAt: v.optional(v.number()),
});

/** The token a grant is audited by: its kind, its id and its role. An email is audited only as its SHA-256. */
async function auditToken({ kind, id, role }: { kind: string; id: string; role: string }): Promise<string> {
  return `${kind}:${kind === "email" ? await hashToken(id.toLowerCase()) : id}:${role}`;
}

/**
 * Who can see a note or folder, changed through the app (`apps/mcp/src/workspaceStore/sharingWrite.js`). A tier writes
 * its audit event, its activity line and the search retier behind it; a list writes who was put on it and taken off.
 * `action` is absent on a change queued before folders and lists were made there: a note's tier.
 */
export const access = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    path: v.string(),
    change: v.object({
      actorUserId: v.string(),
      action: v.optional(v.union(v.literal("visibility.note"), v.literal("visibility.folder"), v.literal("access.list"))),
      to: v.optional(v.union(v.literal("private"), v.literal("team"))),
      visibility: v.optional(v.union(v.literal("private"), v.literal("team"))),
      exception: v.optional(v.boolean()),
    }),
    nodeId: v.optional(v.string()),
    added: v.optional(v.array(granteeValidator)),
    removed: v.optional(v.array(granteeValidator)),
  },
  /** Whether the site may be nested where only the object knows (`markNestedSite`). */
  returns: v.boolean(),
  handler: async (ctx, { workspaceId, path, change, nodeId, added = [], removed = [] }) => {
    const actorUserId = ctx.db.normalizeId("users", change.actorUserId) ?? undefined;
    const { action = "visibility.note", to, visibility } = change;
    // Who a group or an address now on the list is, sent to the object, which knows neither.
    const unknown = added.filter(({ kind }) => kind === "group" || kind === "email");
    await flushAccessWrites(ctx, unknown.map(({ kind, id }): AccessWrite => ({ table: "nodeAccess", id: "", op: "insert", doc: { workspaceId, granteeKind: kind, granteeId: id } })), { writeBehind: false });
    // A narrowing the published site reaches withholds its menu until its index is rebuilt.
    const nested = (await recordRouteChangeAtHandler(ctx, { workspaceId, paths: [path], unsafe: true })) === "elsewhere";
    await ctx.scheduler.runAfter(0, internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private",
      operation: { kind: "indexNotes", written: [], gone: [], retiered: [path] },
    });
    if (action === "access.list") {
      if (added.length + removed.length === 0) return nested;
      const tokens = async (list: typeof added) => (await Promise.all(list.map(auditToken))).join(",");
      await recordAudit(ctx, {
        workspaceId,
        actorUserId,
        action,
        details: {
          ...(nodeId === undefined ? {} : { nodeId }),
          addedCount: added.length,
          removedCount: removed.length,
          added: await tokens(added),
          removed: await tokens(removed),
        },
      });
      return nested;
    }
    if (to === undefined || visibility === undefined) return nested;
    await recordAudit(ctx, {
      workspaceId,
      actorUserId,
      action,
      paths: [path],
      details: { visibility, ...(action === "visibility.note" ? { exception: change.exception === true } : {}) },
    });
    const actorName = actorUserId === undefined ? null : await personalNameFor(ctx, actorUserId);
    await ctx.scheduler.runAfter(0, internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private",
      actorName,
      operation: { kind: "visibilityLine", action, path, to, teamVisible: visibility === "team" },
    });
    return nested;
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
