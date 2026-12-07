/**
 * Is the staging persona the staging test account? Tex's staging Worker on production Context reaches one person
 * (`lib/stagingPersona.ts`), named by ids in `TEX_STAGING_PERSONA`. Since 2026-12-05 that person must be the company's
 * staging test account, whose address is the deployment's `TEX_LIVE_EMAIL` (Seyi approved the staging checks,
 * 2026-12-05). The ids alone can't say whose account they are, so a mistyped or pasted id would hand staging a real
 * person's account. This ties the two settings together: the persona passes only while `TEX_LIVE_EMAIL` is set and the
 * persona's own account holds exactly that address. Read only for the persona's own requests, never per customer.
 */
import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { availableSlug, ownedPersonalWorkspace } from "./lib/accountSetup";
import { TEX_LIVE_FALLBACK_EMAIL, texLiveEmail } from "./lib/reviewerPassword";
import { isTexLivePersonaAccount, stagingPersonaOf } from "./lib/stagingPersona";
import { createWorkspaceHandler } from "./lib/workspaces/create";
import { deploymentOffersFreeManaged, planFor, statusOf } from "./lib/billing/plan";
import { startManagedMoveIfChosen } from "./lib/billing/managedMove";
import { planIsPaying } from "./lib/premium";
import { freeManagedRefusal, startFreeManagedHandler } from "./lib/billing/freeManaged";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";

export const personaIsTexLive = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }): Promise<boolean> => await isTexLivePersonaAccount(ctx, userId, process.env),
});

/**
 * Make the staging test account's personal workspace, if it has none, and answer its two ids for `TEX_STAGING_PERSONA`.
 * Run only by `tex-staging-persona.yml` with the deploy key, after `set-reviewer-password.yml` made the account; it
 * writes the answer straight into the settings and prints nothing, so nobody signs in as the account or handles its
 * ids. Acts only on `TEX_LIVE_EMAIL`'s account: unset (the reserved fallback), or no account there yet, it refuses.
 * The workspace gets the storage a new account's first workspace gets, the free bucket Context runs (`startStorage`),
 * on every run until it has some, so a workspace made before this (2026-12-05) gets it on the next run.
 */
export const setUp = internalMutation({
  args: {},
  returns: v.object({ userId: v.string(), workspaceId: v.string() }),
  handler: async (ctx) => {
    const address = texLiveEmail();
    if (address === TEX_LIVE_FALLBACK_EMAIL) throw new Error("TEX_LIVE_EMAIL is not set on this deployment.");
    const user = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", address)).unique();
    if (user === null) throw new Error("No account at TEX_LIVE_EMAIL yet: run set-reviewer-password.yml first.");
    const existing = await ownedPersonalWorkspace(ctx, user._id);
    if (existing !== null) {
      await startStorage(ctx, user._id, existing._id);
      return { userId: user._id, workspaceId: existing._id };
    }
    const name = "Tex staging";
    await ctx.db.patch(user._id, { name });
    const created = await createWorkspaceHandler(ctx, user._id, { slug: await availableSlug(ctx, name), displayName: name, kind: "personal" });
    await startStorage(ctx, user._id, created.workspaceId);
    return { userId: user._id, workspaceId: created.workspaceId };
  },
});

/**
 * The free managed bucket, as "Start fresh" starts it for a new account (`billing.startFreeManaged`): no plan change,
 * nothing paid. Already started, already bound, or not offered on this deployment: nothing happens.
 */
async function startStorage(ctx: MutationCtx, userId: Id<"users">, workspaceId: Id<"workspaces">): Promise<void> {
  const plan = await planFor(ctx, workspaceId);
  // A paying plan (the account was on Premium before it was the test account): no free bucket for it
  // (`ALREADY_PREMIUM`), so choose Context's storage on that plan, as Settings › Storage does, and start the bucket
  // (`startManagedMoveIfChosen`). The plan itself is not changed. An attempt stuck "running" for 10 minutes is retried.
  if (plan !== null && planIsPaying(statusOf(plan))) {
    if (plan.managedStorage !== true || stuck(plan)) {
      await ctx.db.patch(plan._id, { managedStorage: true, ...(stuck(plan) ? { managedProvisioning: "failed" as const } : {}), updatedAt: Date.now() });
    }
    const current = await planFor(ctx, workspaceId);
    // Stamped, so a run that dies "running" is found stuck by the next setUp.
    if (current !== null && (await startManagedMoveIfChosen(ctx, current))) await ctx.db.patch(current._id, { managedProvisioningAt: Date.now() });
    return;
  }
  if (!deploymentOffersFreeManaged()) return;
  // Started before but no bucket yet (an attempt that failed or never ran): try provisioning again. It adopts a bucket
  // already made under this workspace's name, so a second attempt is safe (`provisionManagedStorage`).
  if (plan?.freeManaged === true && plan.managedStorage === true && !(plan.managedProvisioning === "running" && !stuck(plan)) && (await bindingOf(ctx, workspaceId)) === null) {
    await ctx.scheduler.runAfter(0, internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId });
    return;
  }
  if ((await freeManagedRefusal(ctx, workspaceId, plan)) !== null) return;
  await startFreeManagedHandler(ctx, userId, workspaceId);
}

function stuck(plan: { managedProvisioning?: string; managedProvisioningAt?: number }): boolean {
  return plan.managedProvisioning === "running" && Date.now() - (plan.managedProvisioningAt ?? 0) >= 10 * 60_000;
}

async function bindingOf(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  return await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
}

/**
 * Where the staging test account's storage stands, for `tex-staging-persona.yml` mode `status`: statuses and error codes
 * only, never an id, an address or a bucket name (this repository's Actions logs are public).
 */
export const status = internalQuery({
  args: {},
  returns: v.any(),
  handler: async (ctx) => {
    const address = texLiveEmail();
    if (address === TEX_LIVE_FALLBACK_EMAIL) return { account: "TEX_LIVE_EMAIL unset" };
    const user = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", address)).unique();
    if (user === null) return { account: "none" };
    const workspace = await ownedPersonalWorkspace(ctx, user._id);
    if (workspace === null) return { account: "found", workspace: "none" };
    const plan = await planFor(ctx, workspace._id);
    const binding = await bindingOf(ctx, workspace._id);
    return {
      account: "found",
      workspace: "found",
      freeManagedOffered: deploymentOffersFreeManaged(),
      freeManagedRefusal: await freeManagedRefusal(ctx, workspace._id, plan),
      plan:
        plan === null
          ? null
          : {
              status: plan.status ?? null,
              managedStorage: plan.managedStorage ?? null,
              freeManaged: plan.freeManaged ?? null,
              provisioning: plan.managedProvisioning ?? null,
              provisioningError: plan.managedProvisioningError ?? null,
              provisioningAgeMinutes: plan.managedProvisioningAt ? Math.round((Date.now() - plan.managedProvisioningAt) / 60000) : null,
            },
      binding: binding === null ? null : { provider: binding.provider ?? null, status: binding.status ?? null, errorCode: binding.errorCode ?? null },
      // What the staging door needs (`apps/mcp/src/http/stagingPersona.js`): the control plane's TEX_STAGING_PERSONA
      // naming this account and workspace, the account being the test account (`texLivePersona` on its sessions), and
      // the account reaching no other workspace. Yes/no and a count only.
      door: await doorFacts(ctx, user._id, workspace._id),
    };
  },
});

async function doorFacts(ctx: QueryCtx, userId: Id<"users">, workspaceId: Id<"workspaces">) {
  const persona = stagingPersonaOf(process.env);
  const memberships = await ctx.db.query("workspaceMembers").withIndex("by_user", (q) => q.eq("userId", userId)).take(50);
  return {
    personaSetOnControlPlane: persona !== null,
    personaNamesThisAccount: persona?.userId === userId,
    personaNamesThisWorkspace: persona?.workspaceId === workspaceId,
    texLivePersona: await isTexLivePersonaAccount(ctx, userId, process.env),
    workspacesReached: new Set(memberships.map((m) => m.workspaceId)).size,
  };
}

/**
 * The one account a phone is linked to (`phoneLinks`), or null when it is linked to none or to more than one. Read only
 * by the staging texting door, and only while `TEX_STAGING_DEVELOPERS` names someone (`lib/stagingPersona.ts`).
 */
export const phoneOwner = internalQuery({
  args: { phone: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { phone }) => {
    const owners = await ownersOfPhone(ctx, phone);
    return owners !== null && owners.length === 1 ? owners[0] : null;
  },
});

/**
 * A phone's distinct owners, or null when it holds more rows than are read. One account can hold the same number twice
 * (a `text` row and a `sign_in` row), so reading only the first two or three rows could miss a second account behind
 * them and call a shared phone one person's: every row is read, up to a bound past which the phone names nobody.
 */
const PHONE_LINKS_READ = 20;
async function ownersOfPhone(ctx: QueryCtx, phone: string): Promise<string[] | null> {
  const links = await ctx.db.query("phoneLinks").withIndex("by_phone", (q) => q.eq("phone", phone)).take(PHONE_LINKS_READ + 1);
  if (links.length > PHONE_LINKS_READ) return null;
  return [...new Set(links.map((link) => link.userId as string))];
}

/**
 * Every account a phone is linked to, or null when there are too many rows to read: the staging door's check that a
 * simulated group's fictional phones are the persona's own or nobody's (`lib/stagingPersona.ts`
 * `stagingBodyIsSimulatedGroup`, which refuses on null).
 */
export const phoneOwners = internalQuery({
  args: { phone: v.string() },
  returns: v.union(v.array(v.string()), v.null()),
  handler: async (ctx, { phone }) => ownersOfPhone(ctx, phone),
});
