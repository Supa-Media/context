/**
 * Who reads through a grant, for the granted read (`lib/grants/fromObject.ts`) and the grants dry run, which have the
 * granting workspace's object judge the grant (`apps/mcp/src/workspaceStore/grantView.js`). The object
 * holds the grant rows; the person's own facts stay here: their confirmed addresses (an email grant opens by them,
 * `ownedConfirmedEmailsOf`), everyone they have blocked (the object drops grants a blocked person wrote, from the
 * writers its held set carries; a set that carries none leaves such a reader to Convex as before), and whether the
 * account is the reserved reviewer.
 *
 * Internal only: no gateway route asks this, so no request from outside can ask for a person's facts.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { internalQuery } from "./lib/rowWatch/mutations";
import { accountForEmail, ownedConfirmedEmailsOf } from "./lib/signInEmails";
import { blockedBy } from "./lib/blocks";
import { isReservedReviewer } from "./lib/reviewerAccount";
import { grantJudgeOf } from "./lib/grants/fromObject";

export const readerReturns = v.union(
  v.null(),
  v.object({
    userId: v.id("users"),
    emails: v.array(v.string()),
    blocks: v.boolean(),
    // Every account the reader has blocked, for the object's block rule (`grantView.js` `blockedGrantNames`).
    blocked: v.array(v.id("users")),
    reviewer: v.boolean(),
    workspace: v.boolean(),
    /**
     * Only when asked with `judge` (`lib/grants/fromObject.ts` `resolveGrant`): who judges this workspace's grants,
     * Convex's copy, the object (Convex when it declines), or the object alone once the copy has stopped (`grantJudgeOf`).
     */
    judge: v.optional(v.union(v.literal("convex"), v.literal("object"), v.literal("object-only"))),
  }),
);

/** One grantee as an access set names it (`lib/nodes/accessSet.ts`): an account id or an address. */
const granteeValidator = v.object({ kind: v.union(v.literal("user"), v.literal("email")), id: v.string() });

/** The person's facts the object's grant view takes (`grantView.js`), for a person already named. */
async function readerFacts(ctx: QueryCtx, userId: Id<"users">, workspaceId: string) {
  const [emails, blocked, reviewer] = await Promise.all([ownedConfirmedEmailsOf(ctx, userId), blockedBy(ctx, userId), isReservedReviewer(ctx, userId)]);
  const id = ctx.db.normalizeId("workspaces", workspaceId);
  const workspace = id !== null && (await ctx.db.get(id)) !== null;
  return { userId, emails, blocks: blocked.size > 0, blocked: [...blocked].sort(), reviewer, workspace };
}

/** The account a grantee names: the account by id, or the one account an address answers to (`accountForEmail`). */
async function granteeAccount(ctx: QueryCtx, grantee: { kind: "user" | "email"; id: string }): Promise<Id<"users"> | null> {
  if (grantee.kind === "email") return await accountForEmail(ctx, grantee.id);
  const id = ctx.db.normalizeId("users", grantee.id);
  return id !== null && (await ctx.db.get(id)) !== null ? id : null;
}

/**
 * The facts of the account a grantee names, or `null` when it names none. `workspace`: whether `workspaceId` names a
 * workspace at all, so no object is ever opened (and so made) for an id that names none.
 *
 * Asked by the granted read through Convex (`lib/grants/fromObject.ts`), for the signed-in caller, with `judge`, and by
 * the grants dry run (`workspaceObjectAccessParity.ts` with `grants`, SUPA-93 step 2), for the account a grantee in an
 * access set names, so Convex's guest view and the object's are asked for the same person.
 */
export const readerOf = internalQuery({
  args: {
    grantee: granteeValidator,
    workspaceId: v.string(),
    /** Add who judges the workspace's grants (`judge` above), for a granted read through Convex. */
    judge: v.optional(v.literal(true)),
  },
  returns: readerReturns,
  handler: async (ctx, { grantee, workspaceId, judge }) => {
    const userId = await granteeAccount(ctx, grantee);
    if (userId === null) return null;
    const facts = await readerFacts(ctx, userId, workspaceId);
    if (judge !== true) return facts;
    const id = ctx.db.normalizeId("workspaces", workspaceId);
    return { ...facts, judge: id === null ? ("convex" as const) : await grantJudgeOf(ctx, id) };
  },
});
