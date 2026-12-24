/**
 * The grants the caller's person object lists for Shared with me (SUPA-93 step 2, `lib/shares/grantCandidates.ts`),
 * read-only and not yet used by the app: `source: "convex"` while `shares.grants-from-object` is off for the caller.
 * The next slice feeds these into the list in place of `outsiderGrantsFor`'s index scan.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, internalQuery } from "../_generated/server";
import { GRANTS_FROM_OBJECT_FLAG } from "./lib/grants/fromObject";
import { flagOnFor } from "./lib/featureFlags";
import { grantCandidatesFromPerson, type GrantCandidate } from "./lib/shares/grantCandidates";
import { requireAuthId } from "./lib/signedIn";
import { personalWorkspaceOf } from "./textLinks";

const candidate = v.object({ workspaceId: v.id("workspaces"), noteId: v.string() });

export const askOf = internalQuery({
  args: {},
  returns: v.object({ personal: v.union(v.id("workspaces"), v.null()), on: v.boolean() }),
  handler: async (ctx) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    return { personal: await personalWorkspaceOf(ctx, userId), on: await flagOnFor(ctx, userId, GRANTS_FROM_OBJECT_FLAG) };
  },
});

export const list = action({
  args: {},
  returns: v.object({ source: v.union(v.literal("convex"), v.literal("object")), candidates: v.array(candidate) }),
  handler: async (ctx): Promise<{ source: "convex" | "object"; candidates: GrantCandidate[] }> => {
    const { personal, on } = await ctx.runQuery(internal.functions.sharedGrantCandidates.askOf, {});
    if (personal === null) return { source: "convex", candidates: [] };
    const found = await grantCandidatesFromPerson(ctx, personal, on);
    return found === null ? { source: "convex", candidates: [] } : { source: "object", candidates: found };
  },
});
