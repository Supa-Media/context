/**
 * Start a staging account's storage, by its handle, from a manual workflow
 * (`.github/workflows/staging-start-storage.yml`).
 *
 * Staging Tex on the real line (Slice 0) answers a switched person from their
 * staging account. An account whose personal workspace has no storage there is
 * refused by every gateway call (`storage_unavailable`, reason `not_bound`), and
 * Tex can only say "Something went wrong on my side". Until now only the owner
 * could start it, from the app's storage screen; staff switching someone to
 * staging need to do it for them.
 *
 * Staging only: it refuses on any deployment that is not staging. It starts what
 * text setup starts (`lib/textSetup/storage.ts`), or asks again where storage we
 * keep was chosen and never finished, as the owner's "Try again" does. The
 * answer is booleans and fixed states, never an id, an address or a bucket name:
 * this repository is public, and so is the workflow's log.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { recordAudit } from "./lib/audit";
import { planFor } from "./lib/billing/plan";
import { personalWorkspaceOf } from "./lib/faces/people";
import { managedBucketName, stagingStorageIsFree } from "./lib/managedStorage";
import { startTextedStorage } from "./lib/textSetup/storage";

/**
 * The personal workspace of the account a texting number is linked to, the number named by the hex SHA-256 of its
 * E.164 form, so the workflow's public log never carries it. Staging's link list is small; each is hashed here.
 */
async function personalWorkspaceOfPhone(ctx: MutationCtx, phoneSha256: string): Promise<Doc<"workspaces"> | null> {
  const wanted = phoneSha256.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(wanted)) return null;
  for (const link of await ctx.db.query("phoneLinks").take(5000)) {
    if ((await sha256Hex(link.phone)) !== wanted) continue;
    return await personalWorkspaceOf(ctx, link.userId);
  }
  return null;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

type Report = {
  staging: boolean;
  found: boolean;
  personal: boolean;
  hasStorage: boolean;
  managedStorage: boolean;
  provisioning: string | null;
  started: "none" | "asked_again" | "started" | "refused" | "reset";
  /** The binding's kind, never its values: its provider, and whether its bucket is the one we keep for this workspace. */
  provider: string | null;
  ourBucket: boolean | null;
  temporaryKey: boolean | null;
};

export const startStagingStorage = internalMutation({
  args: { handle: v.optional(v.string()), phoneSha256: v.optional(v.string()), dryRun: v.boolean(), reset: v.optional(v.boolean()) },
  handler: async (ctx, { handle, phoneSha256, dryRun, reset }): Promise<Report> => {
    const empty: Report = { staging: stagingStorageIsFree(), found: false, personal: false, hasStorage: false, managedStorage: false, provisioning: null, started: "none", provider: null, ourBucket: null, temporaryKey: null };
    if (!empty.staging) return empty;
    const workspace = phoneSha256 !== undefined ? await personalWorkspaceOfPhone(ctx, phoneSha256) : handle !== undefined ? await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", handle.trim().replace(/^@/, "").toLowerCase())).unique() : null;
    if (workspace === null) return empty;
    const binding = await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id)).unique();
    const plan = await planFor(ctx, workspace._id);
    const report: Report = {
      ...empty,
      found: true,
      personal: workspace.kind === "personal",
      hasStorage: binding !== null,
      managedStorage: plan?.managedStorage === true,
      provisioning: plan?.managedProvisioning ?? null,
      provider: binding?.provider ?? null,
      ourBucket: binding === null ? null : binding.bucket === managedBucketName(workspace._id),
      temporaryKey: binding === null ? null : typeof binding.temporaryAccessKeyId === "string",
    };
    if (dryRun || !report.personal) return report;
    const owner = workspace.createdBy;
    if (reset === true && binding !== null) {
      // Staging only, and only when asked: an old staging workspace whose binding no longer opens (an earlier storage
      // account, a retired key) is given a new bucket we keep. Its staging notes are not carried over. Its plan is set
      // to storage we keep, and the run adopts the bucket by its name where it already exists.
      await ctx.db.delete(binding._id);
      const now = Date.now();
      if (plan === null) {
        await ctx.db.insert("workspacePlans", { workspaceId: workspace._id, managedStorage: true, fastSearch: false, status: "none", freeManaged: true, managedProvisioning: "running", createdAt: now, updatedAt: now });
      } else {
        await ctx.db.patch(plan._id, { managedStorage: true, managedProvisioning: "running", managedProvisioningError: undefined, updatedAt: now });
      }
      await ctx.scheduler.runAfter(0, internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId: workspace._id });
      await recordAudit(ctx, { workspaceId: workspace._id, actorUserId: owner, actorClientId: "staff_workflow", action: "staging.storage.reset", details: {} });
      return { ...report, hasStorage: false, managedStorage: true, provisioning: "running", started: "reset" };
    }
    if (report.hasStorage) return report;
    if (plan !== null && plan.managedStorage === true) {
      // Chosen and never finished: ask again, as the owner's "Try again" does. Safe twice: the run adopts a bucket it made.
      await ctx.db.patch(plan._id, { managedProvisioning: "running", managedProvisioningError: undefined, updatedAt: Date.now() });
      await ctx.scheduler.runAfter(0, internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId: workspace._id });
      await recordAudit(ctx, { workspaceId: workspace._id, actorUserId: owner, actorClientId: "staff_workflow", action: "staging.storage.asked_again", details: {} });
      return { ...report, started: "asked_again", provisioning: "running" };
    }
    const started = await startTextedStorage(ctx, owner, workspace._id);
    if (started) await recordAudit(ctx, { workspaceId: workspace._id, actorUserId: owner, actorClientId: "staff_workflow", action: "staging.storage.started", details: {} });
    return { ...report, started: started ? "started" : "refused" };
  },
});
