/**
 * The handler for `workspaces.createWorkspace`.
 *
 * Split out of `functions/workspaces.ts` — see that file's header for what
 * owns a context and why a personal and a shared context are the same row,
 * and see `createWorkspace`'s own doc comment there for why this is one
 * mutation rather than an action that orchestrates several.
 */

import { ConvexError } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { claimName, checkAvailability, nameRejectionError } from "../nameClaims";
import { seedIngestionSettings } from "../ingestionStore";
import { consumeRateLimit } from "../rateLimit";
import { isProductionTestAccount } from "../testAccount";
import { applyFoundingPremium, foundingGrantOf } from "../billing/founding";
import { normalizeDisplayName } from "./rename";
import { mayCreateWorkspace } from "../reviewerAccount";
import { gatewayReachable } from "../workspaceObjects/door";
import {
  MAX_WORKSPACES_PER_USER,
  WORKSPACE_CREATE_LIMIT,
  WORKSPACE_CREATE_WINDOW_MS,
} from "./constants";

/**
 * `userId` is the person creating it, already authenticated by the caller:
 * the app's mutation passes its signed-in user, and the gateway's route
 * (`gatewayRoutes/workspaces.ts`) the person a live grant resolved to. One
 * handler, so the cap, the rate limit and the name rules are the same however
 * the request arrived.
 */
export async function createWorkspaceHandler(
  ctx: MutationCtx,
  userId: Id<"users">,
  args: {
    slug: string;
    displayName: string;
    kind: "personal" | "shared";
    structureTemplate?: "para" | "custom";
  },
): Promise<{ workspaceId: Id<"workspaces">; slug: string }> {
  const user = await ctx.db.get(userId);
  const isTestAccount = isProductionTestAccount(user);

  // The directory reviewers' account owns only its seeded sample workspace: a cap of zero,
  // before anything else, test account or not (`reviewerAccount.ts`, `mayCreateWorkspace`).
  if (!(await mayCreateWorkspace(ctx, userId))) {
    throw new ConvexError({
      code: "WORKSPACE_LIMIT_REACHED",
      message: "This review account can't create contexts.",
      limit: 0,
    });
  }

  const displayName = normalizeDisplayName(args.displayName);

  // How many contexts this account already owns. Read before the name is
  // even looked at: hitting the cap must not depend on what you asked for.
  // The owner filter runs before the limit, never after it: memberships come
  // back in the order they were made, so someone who joined many contexts
  // before creating their own would otherwise have every owned row past the
  // limit, counted as none, and never meet the cap. No index covers the role,
  // so this scans the person's memberships until it has found enough owners.
  const owned = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .filter((q) => q.eq(q.field("role"), "owner"))
    .take(MAX_WORKSPACES_PER_USER);
  if (!isTestAccount && owned.length >= MAX_WORKSPACES_PER_USER) {
    throw new ConvexError({
      code: "WORKSPACE_LIMIT_REACHED",
      message: `You can own at most ${MAX_WORKSPACES_PER_USER} contexts.`,
      limit: MAX_WORKSPACES_PER_USER,
    });
  }

  // Counts commits, not attempts: this whole mutation is one transaction, so
  // a creation that goes on to fail rolls the increment back with it. That
  // is the right unit here — a failed claim takes nothing out of the
  // namespace — but see `lib/rateLimit.ts` for what it does not protect.
  if (!isTestAccount) {
    await consumeRateLimit(ctx, {
      key: `workspace.create:${userId}`,
      limit: WORKSPACE_CREATE_LIMIT,
      windowMs: WORKSPACE_CREATE_WINDOW_MS,
    });
  }

  // Check first so a bad slug fails before we write anything. `claimName`
  // re-checks inside the same transaction, which is what actually enforces
  // uniqueness; this pass only buys a clean early error.
  const availability = await checkAvailability(ctx, args.slug);
  if (!availability.available) {
    throw nameRejectionError(availability.normalized, availability.reason);
  }

  const now = Date.now();
  const workspaceId = await ctx.db.insert("workspaces", {
    slug: availability.normalized,
    displayName,
    createdBy: userId,
    kind: args.kind,
    ...(args.kind === "personal" && { meetingsSetupPending: true }),
    structureTemplate: args.structureTemplate ?? "para",
    createdAt: now,
    updatedAt: now,
  });

  await claimName(ctx, availability.normalized, userId, {
    kind: "workspace",
    workspaceId,
  });

  await ctx.db.insert("workspaceMembers", {
    workspaceId,
    userId,
    role: "owner",
    joinedAt: now,
  });

  // A **personal** context's capture address `<slug>@context.lc` becomes live
  // the moment the slug is claimed, so the policy governing it has to exist by
  // the time this transaction commits — a context that is addressable but has
  // no stored policy is a window, however brief. Seeded closed: the owner's
  // own account email and nobody else.
  //
  // A shared context gets no row, because it has no capture address to govern.
  // Mail lands in a personal context and nowhere else; a shared context
  // receives a note only when a person moves one there. Read the header of
  // `lib/ingestionStore.ts` before changing this line — the absence of the row
  // is the feature, and `seedIngestionSettings` throws if called anyway.
  if (args.kind === "personal") {
    await seedIngestionSettings(ctx, { workspaceId, ownerUserId: userId, now });
    // A founder's personal workspace is Premium from its first moment
    // (`lib/billing/founding.ts`).
    if ((await foundingGrantOf(ctx, userId)) !== null) {
      await applyFoundingPremium(ctx, workspaceId, userId);
    }
    // Who they are and what they reach is their own object's answer from now on, before there is any storage.
    if (args.kind === "personal" && gatewayReachable()) await ctx.scheduler.runAfter(0, internal.functions.workspaceObjectsMove.advance, { workspaceId });
  }

  return { workspaceId, slug: availability.normalized };
}
