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
import { isTexLivePersonaAccount } from "./lib/stagingPersona";
import { createWorkspaceHandler } from "./lib/workspaces/create";
import { deploymentOffersFreeManaged, planFor } from "./lib/billing/plan";
import { freeManagedRefusal, startFreeManagedHandler } from "./lib/billing/freeManaged";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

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
  if (!deploymentOffersFreeManaged()) return;
  if ((await freeManagedRefusal(ctx, workspaceId, await planFor(ctx, workspaceId))) !== null) return;
  await startFreeManagedHandler(ctx, userId, workspaceId);
}

/**
 * The one account a phone is linked to (`phoneLinks`), or null when it is linked to none or to more than one. Read only
 * by the staging texting door, and only while `TEX_STAGING_DEVELOPERS` names someone (`lib/stagingPersona.ts`).
 */
export const phoneOwner = internalQuery({
  args: { phone: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { phone }) => {
    const links = await ctx.db.query("phoneLinks").withIndex("by_phone", (q) => q.eq("phone", phone)).take(2);
    const owners = new Set(links.map((link) => link.userId));
    return owners.size === 1 ? [...owners][0] : null;
  },
});
