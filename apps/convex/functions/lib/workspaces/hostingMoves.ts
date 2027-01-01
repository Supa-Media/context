import { ConvexError } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { CONSOLE_CLIENT_ID } from "../../agentGrant";
import { refreshCopies } from "../accessHandOff/refreshCopies";
import { recordAudit } from "../audit";
import { refreshSnapshot } from "../nodes/accessBackfill";
import { cloudRoom, hasCloudCopy, requireRoomFor } from "./cloudRoom";
import { requirePrimaryOwner } from "./primaryOwner";

/** Long enough after the switch for the gateway to have let the object go. */
const SETTLED_MS = 30_000;

/**
 * The control plane's part in moving a workspace that holds notes between Context Cloud and its owner's Mac
 * (`docs/decisions/storage-and-credentials/hosting-moves.md`).
 *
 * One field is the switch: `localServerHash`. While it is set, `getBindingRow` answers no binding, so the cloud copy
 * is a backup nobody opens. The gateway holds the workspace object still and has compared both copies before it asks
 * for either switch. Nothing here deletes anything.
 */
export type MoveRequest = {
  hosting: "approve" | "local" | "cloud" | "check" | "room";
  move: "mac" | "cloud";
  approvalHash: string;
  serverHash?: string;
  notes?: number;
  start?: boolean;
};

const refuse = (code: string, message: string) => new ConvexError({ code, message });
const APPROVAL_MS = 5 * 60_000;

/** Why a workspace in the cloud cannot go to a Mac, in words for its owner; nothing when it can. */
async function requireMovable(ctx: MutationCtx, workspaceId: Id<"workspaces">) {
  const home = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
  if (home?.home !== "object" || home.backfilledAt === undefined) {
    throw refuse("NOT_READY", "This workspace is still being set up in Context Cloud. Try again in an hour.");
  }
  const website = await ctx.db.query("websiteStates").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).first();
  if (website?.state === "enabled") {
    throw refuse("WEBSITE_ON", "This workspace has a website, which only Context Cloud can serve. Turn the website off first.");
  }
}

/** One born on its Mac switches only into storage that has been made for it (`cloudRoom.ts`). */
async function requireCloudCopy(ctx: MutationCtx, workspace: Doc<"workspaces">) {
  if (!(await hasCloudCopy(ctx, workspace))) throw refuse("NO_CLOUD_COPY", "Its storage in Context Cloud isn't ready yet. Try again in a few minutes.");
}

function requireApproval(workspace: Doc<"workspaces">, userId: Id<"users">, request: MoveRequest) {
  const approval = workspace.localApproval;
  if (!request.serverHash || !approval || approval.move !== request.move || approval.userId !== userId ||
      approval.expiresAt <= Date.now() || approval.digest !== request.approvalHash) {
    throw refuse("APPROVAL_REQUIRED", "Approve the move again in the app.");
  }
}

/**
 * A switch the Mac is told did not happen must never happen later: it starts taking changes again on that answer. So a
 * refusal takes back the approval it was asked under, in the same transaction, and a first try still on its way here
 * finds none. That is why it is answered rather than thrown, which would undo it.
 */
export async function moveHosting(
  ctx: MutationCtx, workspaceId: Id<"workspaces">, userId: Id<"users">, client: string, request: MoveRequest,
) {
  try {
    return await moveOrRefuse(ctx, workspaceId, userId, client, request);
  } catch (error) {
    if (!(error instanceof ConvexError) || (request.hosting !== "local" && request.hosting !== "cloud")) throw error;
    const { workspace } = await requirePrimaryOwner(ctx, workspaceId, userId);
    const theirs = request.hosting === "local" ? workspace.localServerHash === undefined : workspace.localServerHash === request.serverHash;
    if (!theirs || workspace.localApproval?.move !== request.move) throw error;
    await ctx.db.patch(workspaceId, { localApproval: undefined });
    return { refused: (error.data as { message: string }).message };
  }
}

async function moveOrRefuse(
  ctx: MutationCtx, workspaceId: Id<"workspaces">, userId: Id<"users">, client: string, request: MoveRequest,
) {
  const { hosting, move, serverHash } = request;
  // The console approves; only the Mac's own client checks and switches. Each switch goes one way.
  if (hosting === "approve" ? client !== CONSOLE_CLIENT_ID : !client.startsWith("mcp_")) return null;
  if ((hosting === "local" && move !== "mac") || ((hosting === "cloud" || hosting === "room") && move !== "cloud")) return null;
  const { workspace } = await requirePrimaryOwner(ctx, workspaceId, userId);
  if (workspace.kind !== "shared") throw refuse("SHARED_ONLY", "Your own workspace stays in Context Cloud. Only shared workspaces can move to a computer.");
  const result = { workspaceId, name: workspace.displayName.replace(/\p{Cc}/gu, " ").trim() || workspace.slug, slug: workspace.slug };

  // A repeat of a switch that landed (its reply was lost) is answered as it was. Any other Mac is refused.
  if (hosting === "local" && workspace.localServerHash !== undefined) {
    if (serverHash === workspace.localServerHash) return result;
    throw refuse("ALREADY_LOCAL", "This workspace is already on another computer.");
  }
  if (hosting === "cloud" && workspace.localServerHash === undefined) {
    if (serverHash !== undefined && serverHash === workspace.localReturnedFrom) return result;
    throw refuse("NOT_LOCAL", "This workspace is already in Context Cloud.");
  }

  if (move === "mac") {
    if (workspace.localServerHash !== undefined) throw refuse("ALREADY_LOCAL", "This workspace is already on a computer.");
    await requireMovable(ctx, workspaceId);
  } else {
    if (workspace.localServerHash === undefined) throw refuse("NOT_LOCAL", "This workspace is already in Context Cloud.");
    if (hosting === "room") {
      if (serverHash !== workspace.localServerHash) throw refuse("ANOTHER_MAC", "This workspace is on another computer.");
      return { ...result, ready: await cloudRoom(ctx, workspace, userId, request) };
    }
    if (hosting === "check") await requireRoomFor(ctx, workspace, request.notes ?? 0);
    else await requireCloudCopy(ctx, workspace);
  }
  if (hosting === "check") {
    const members = await ctx.db.query("workspaceMembers").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).take(200);
    return { ...result, people: members.length - 1 };
  }

  const now = Date.now();
  if (hosting === "approve") {
    await ctx.db.patch(workspaceId, { localApproval: { userId, digest: request.approvalHash, expiresAt: now + APPROVAL_MS, move } });
    return result;
  }

  requireApproval(workspace, userId, request);
  if (hosting === "local") {
    await ctx.db.patch(workspaceId, {
      localApproval: undefined, localServerHash: serverHash, localSince: now, localReturnedFrom: undefined, updatedAt: now,
    });
  } else {
    if (serverHash !== workspace.localServerHash) throw refuse("ANOTHER_MAC", "This workspace is on another computer.");
    await ctx.db.patch(workspaceId, {
      localApproval: undefined, localServerHash: undefined, localSince: undefined, localCloudAt: undefined, localReturnedFrom: serverHash, updatedAt: now,
    });
    // Links and pins the return's own moves left behind waited for this (`functions/linkRepairs.ts`, `claim`).
    // After the gateway has let the object go, which it does once this answers.
    await ctx.scheduler.runAfter(SETTLED_MS, internal.functions.linkRepairs.repairWorkspace, { workspaceId });
  }
  // The workspace's access version is part of every cached grant fingerprint.
  await refreshSnapshot(ctx, workspaceId);
  // And of the copies the people's own objects sign them in from.
  await refreshCopies(ctx, workspaceId, now);
  await recordAudit(ctx, {
    workspaceId, actorUserId: userId, actorClientId: client,
    action: hosting === "local" ? "workspace.moved_to_mac" : "workspace.moved_to_cloud",
  });
  return result;
}
