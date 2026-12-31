import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { CONSOLE_CLIENT_ID } from "../../agentGrant";
import { refreshCopies } from "../accessHandOff/refreshCopies";
import { recordAudit } from "../audit";
import { resolveLiveGrant } from "../controlPlane/liveGrants";
import { refreshSnapshot } from "../nodes/accessBackfill";
import { moveHosting } from "./hostingMoves";
import { requirePrimaryOwner } from "./primaryOwner";

/**
 * `move` is the way a workspace that already holds notes goes (`hostingMoves.ts`). Without it this is the pairing of
 * an empty workspace, which never takes one with notes.
 */
export const hostingRequest = v.object({
  hosting: v.union(v.literal("approve"), v.literal("local"), v.literal("cloud"), v.literal("check"), v.literal("room")),
  move: v.optional(v.union(v.literal("mac"), v.literal("cloud"))),
  tokenHash: v.string(),
  approvalHash: v.string(),
  serverHash: v.optional(v.string()),
  /** With `check` and `room`: how many notes would move in, and whether a failed try is begun again. */
  notes: v.optional(v.number()),
  start: v.optional(v.boolean()),
});

export function requireCloudHosting(workspace: Doc<"workspaces">) {
  if (workspace.localServerHash !== undefined) {
    throw new ConvexError({ code: "LOCAL_HOSTING", message: "This workspace is hosted on a computer." });
  }
}

// No migration here. Even a disconnected binding, a pending plan, a deleted
// note's row or a prior move into an object means we cannot prove it empty.
async function requireUnbound(ctx: MutationCtx, workspaceId: Id<"workspaces">) {
  const occupied = await Promise.all([
    ctx.db.query("storageBindings").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).first(),
    ctx.db.query("workspacePlans").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).first(),
    ctx.db.query("managedStorageMigrations").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).first(),
    ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).first(),
    ctx.db.query("nodes").withIndex("by_workspace_path", q => q.eq("workspaceId", workspaceId)).first(),
    ctx.db.query("nodeTrees").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).first(),
    ctx.db.query("nodeAccess").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).first(),
  ]);
  if (occupied.some(row => row !== null)) {
    throw new ConvexError({ code: "NOT_EMPTY", message: "Local hosting needs an empty workspace without cloud storage." });
  }
}

/** The console authorizes one pairing. Only the native client knows its server identity. */
export async function chooseLocalHosting(
  ctx: MutationCtx, workspaceId: Id<"workspaces">, userId: Id<"users">, request: Infer<typeof hostingRequest>,
) {
  const live = await resolveLiveGrant(ctx, request.tokenHash);
  if (!live || live.grant.userId !== userId || !live.grant.scopes.includes("context:write")) return null;
  const client = live.grant.clientId;
  if (request.move !== undefined) return await moveHosting(ctx, workspaceId, userId, client, { ...request, move: request.move });
  if (request.hosting === "cloud" || request.hosting === "check" || request.hosting === "room") return null;
  if (request.hosting === "approve" ? client !== CONSOLE_CLIENT_ID : !client.startsWith("mcp_")) return null;
  const { workspace } = await requirePrimaryOwner(ctx, workspaceId, userId);
  if (workspace.kind !== "shared") {
    throw new ConvexError({ code: "SHARED_ONLY", message: "Choose a shared workspace for local hosting." });
  }
  const result = { workspaceId, name: workspace.displayName.replace(/\p{Cc}/gu, " ").trim() || workspace.slug, slug: workspace.slug };
  const now = Date.now();
  if (workspace.localServerHash !== undefined) {
    if (request.hosting === "approve" || request.serverHash === workspace.localServerHash) return result;
    throw new ConvexError({ code: "ALREADY_LOCAL", message: "This workspace already has a local server." });
  }
  await requireUnbound(ctx, workspaceId);
  if (request.hosting === "approve") {
    await ctx.db.patch(workspaceId, {
      localApproval: { userId, digest: request.approvalHash, expiresAt: now + 5 * 60_000 },
    });
    return result;
  }
  const approval = workspace.localApproval;
  if (!request.serverHash || !approval || approval.move !== undefined || approval.userId !== userId ||
      approval.expiresAt <= now || approval.digest !== request.approvalHash) {
    throw new ConvexError({ code: "APPROVAL_REQUIRED", message: "Approve local hosting again in the app." });
  }
  await ctx.db.patch(workspaceId, {
    localApproval: undefined, localServerHash: request.serverHash, updatedAt: now,
  });
  // The workspace's access version is part of every cached grant fingerprint.
  await refreshSnapshot(ctx, workspaceId);
  // And of the copies the people's own objects sign them in from.
  await refreshCopies(ctx, workspaceId, now);
  await recordAudit(ctx, { workspaceId, actorUserId: userId, actorClientId: client, action: "workspace.hosted_locally" });
  return result;
}
