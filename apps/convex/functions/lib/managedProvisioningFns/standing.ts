/**
 * The handlers for `managedProvisioning.provisioningStanding` and
 * `recordManagedProvisioning`.
 *
 * Split out of `functions/managedProvisioning.ts` — see that file's header
 * comment on `provisionManagedStorage` for the whole flow this belongs to.
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { managedBucketName } from "../managedStorage";
import { involvesManagedStorage, intoOwnersBucket } from "./direction";
import { managedStorageEntitled } from "../premium";
import { deploymentOffersFreeManaged } from "../billing/plan";

/**
 * What the action needs to know before it mints anything.
 *
 * One query rather than three reads inside the action, so the preconditions
 * are asked as one consistent picture rather than three that can disagree.
 */
export async function provisioningStandingHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<{
  entitled: boolean;
  bindingId: Id<"storageBindings"> | null;
  migrationStatus?: "copying" | "failed";
  bindingIsManaged: boolean;
  /** An owner's move between their own buckets is copying; not ours to resume. */
  ownMoveInProgress: boolean;
  ownerId: Id<"users"> | null;
} | null> {
  const workspace = await ctx.db.get(args.workspaceId);
  if (workspace === null || (workspace.localServerHash !== undefined && workspace.localCloudAt === undefined)) return null;
  const plan = await ctx.db
    .query("workspacePlans")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .unique();
  const binding = await ctx.db
    .query("storageBindings")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .unique();
  const migration = await ctx.db
    .query("managedStorageMigrations")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .unique();
  const owner = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .collect();
  return {
    // Chosen *and* paying — or on the free tier while this deployment offers
    // it. `managedStorageEntitled` is the one place that decides; turning the
    // free tier off stops new free buckets and touches no existing one.
    entitled: managedStorageEntitled(plan, {
      freeTierOffered: deploymentOffersFreeManaged(),
    }),
    bindingId: binding?._id ?? null,
    // Only a move into Context's storage is the upgrade's to resume. Any other
    // row is somebody's own move, which the upgrade must never pick up.
    migrationStatus:
      migration !== null && involvesManagedStorage(migration) && !intoOwnersBucket(migration)
        ? migration.status
        : undefined,
    ownMoveInProgress: migration?.direction === "to_own" && migration.status === "copying",
    bindingIsManaged: binding?.bucket === managedBucketName(args.workspaceId),
    ownerId: owner.find((member) => member.role === "owner")?.userId ?? null,
  };
}

/** Where an attempt got to. Written by the action, read by the console. */
export async function recordManagedProvisioningHandler(
  ctx: MutationCtx,
  args: {
    workspaceId: Id<"workspaces">;
    state: "running" | "ready" | "failed";
    errorCode?: string;
  },
): Promise<"running" | null> {
  const plan = await ctx.db
    .query("workspacePlans")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .unique();
  if (plan === null) return null;
  // Do not let a concurrent retry adopt the bucket the creator is still
  // preparing. Expire a claim after the maximum lifetime of an action.
  const ws = await ctx.db.get(args.workspaceId);
  if (ws?.meetingsSetupPending) {
    // An unpaid attempt can fail from an older standing query before
    // acquiring a claim. It cannot release the paid creator's claim.
    const now = Date.now();
    const active = ws.meetingsCreatingAt !== undefined && now - ws.meetingsCreatingAt < 10 * 60_000;
    if (active && (args.state === "running" || (args.state === "failed" && args.errorCode === "NOT_ENTITLED"))) return "running";
    await ctx.db.patch(args.workspaceId, { meetingsCreatingAt: args.state === "running" ? now : undefined });
  }
  await ctx.db.patch(plan._id, {
    managedProvisioning: args.state,
    managedProvisioningError: args.errorCode,
    managedProvisioningAt: Date.now(),
    updatedAt: Date.now(),
  });
  return null;
}
