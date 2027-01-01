import { ConvexError } from "convex/values";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { internal } from "../../../_generated/api";
import { freeManagedRefusal, startFreeManagedHandler } from "../billing/freeManaged";
import { planFor } from "../billing/plan";
import { retryManagedProvisioningHandler } from "../managedProvisioningFns/retry";
import { noteCapFor } from "../premium";
import { TEXTS_DONE } from "../scaffold/missedTexts";

/**
 * Storage in Context Cloud for a workspace that was born on a computer and never had any, so it can move here
 * (`docs/decisions/storage-and-credentials/hosting-moves.md`).
 *
 * It is the storage every new shared workspace gets, made by the same jobs: the free managed bucket, then the
 * workspace's object, opened empty (`workspaceObjectsMove.ts`). Nothing switches here. The notes stay on the
 * computer, and until the switch only those jobs may open what they are making (`getBindingRow`, `settingUp`). Nothing is
 * charged: a workspace too big for the free plan is told so and stays where it is.
 */
const refuse = (code: string, message: string) => new ConvexError({ code, message });
const count = (n: number) => n.toLocaleString("en-US");

async function homeOf(ctx: MutationCtx, workspaceId: Id<"workspaces">) {
  return await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
}

async function bindingOf(ctx: MutationCtx, workspaceId: Id<"workspaces">) {
  return await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
}

/** The object is named as the home with the binding, before it is open; the run that opens it says when it has. */
function opened(home: Doc<"workspaceObjectHomes"> | null): boolean {
  return home?.home === "object" && home.access === "object" && (home.moveNote === "done" || home.moveNote === TEXTS_DONE || home.moveNote === "texting_skipped");
}

/** Whether there is a whole workspace here to bring up to date. New storage counts once its own key has answered too. */
export async function hasCloudCopy(ctx: MutationCtx, workspace: Doc<"workspaces">): Promise<boolean> {
  const home = await homeOf(ctx, workspace._id);
  if (home?.home !== "object" || home.backfilledAt === undefined) return false;
  if (workspace.localCloudAt === undefined) return true;
  return opened(home) && (await bindingOf(ctx, workspace._id))?.status === "connected";
}

/** Refuses, in words, a workspace that has no storage here and could not get enough of it for free. */
export async function requireRoomFor(ctx: MutationCtx, workspace: Doc<"workspaces">, notes: number) {
  if (workspace.localCloudAt === undefined && (await hasCloudCopy(ctx, workspace))) return;
  const plan = await planFor(ctx, workspace._id);
  if (plan?.freeManaged !== true) {
    const refusal = await freeManagedRefusal(ctx, workspace._id, plan, true);
    if (refusal !== null) throw refuse(refusal, "Context Cloud can't make storage for this workspace here, so it stays on your computer.");
  }
  const cap = noteCapFor(plan ?? { status: "none" }, true);
  if (cap !== null && notes > cap) {
    throw refuse("OVER_FREE_PLAN", `The free plan in Context Cloud holds ${count(cap)} notes, and this workspace has ${count(notes)}. It stays on your computer.`);
  }
}

/**
 * Whether the storage is ready, starting it when nothing has. Asked every few seconds while it is made. `start` is the
 * person's own press: only that begins again after a failure, which is otherwise said.
 */
export async function cloudRoom(
  ctx: MutationCtx, workspace: Doc<"workspaces">, userId: Id<"users">, { notes = 0, start = false }: { notes?: number; start?: boolean },
): Promise<boolean> {
  const workspaceId = workspace._id;
  await requireRoomFor(ctx, workspace, notes);
  if (await hasCloudCopy(ctx, workspace)) return true;
  if (workspace.localCloudAt === undefined) await ctx.db.patch(workspaceId, { localCloudAt: Date.now() });
  const plan = await planFor(ctx, workspaceId);
  if (plan?.freeManaged !== true) {
    await startFreeManagedHandler(ctx, userId, workspaceId, { movingIn: true });
    return false;
  }
  const failed = refuse("NO_ROOM", "Context Cloud couldn't get storage ready for this workspace, so it stays on your computer. Try again.");
  if (plan.managedProvisioning === "failed") {
    if (!start) throw failed;
    await retryManagedProvisioningHandler(ctx, userId, workspaceId);
    return false;
  }
  const binding = await bindingOf(ctx, workspaceId);
  if (binding === null) return false;
  if (binding.status === "error") {
    if (!start) throw failed;
    await ctx.db.patch(binding._id, { status: "unverified", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.functions.provisioning.verifyStorageBinding, { workspaceId });
  }
  const home = await homeOf(ctx, workspaceId);
  const working = home?.moveLeaseUntil !== undefined && home.moveLeaseUntil > Date.now();
  if (working || opened(home)) return false;
  const stopped = home?.moveTriedAt !== undefined;
  if (stopped && !start) throw failed;
  // One that never got as far as a record left nothing to say so, and starting twice is harmless (`claimMove`).
  if (start) {
    if (home !== null) await ctx.db.patch(home._id, { moveTriedAt: undefined, moveNote: undefined });
    await ctx.scheduler.runAfter(0, internal.functions.workspaceObjectsMove.advance, { workspaceId });
  }
  return false;
}
