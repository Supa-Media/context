/**
 * Who reads through a grant, for the gateway's `/files/granted-read` and `/files/granted-list` (`apps/mcp/src/live/grantReadRoute.js`),
 * which have the granting workspace's object judge the grant (`apps/mcp/src/workspaceStore/grantView.js`). The object
 * holds the grant rows; the person's own facts stay here: their confirmed addresses (an email grant opens by them,
 * `ownedConfirmedEmailsOf`), everyone they have blocked (the object drops grants a blocked person wrote, from the
 * writers its held set carries; a set that carries none leaves such a reader to Convex as before), and whether the
 * account is the reserved reviewer.
 *
 * Asked by `/gateway/grant-reader` with the session's own access token, so the gateway can only learn these for the
 * person whose token it holds. Behind `shares.granted-in-objects`: the gateway asks only when the flag is on.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { internalQuery } from "./lib/rowWatch/mutations";
import { resolveGrantByAccessTokenHandler } from "./lib/controlPlane/session";
import { accountForEmail, ownedConfirmedEmailsOf } from "./lib/signInEmails";
import { blockedBy } from "./lib/blocks";
import { isReservedReviewer } from "./lib/reviewerAccount";
import { grantJudgeOf } from "./lib/grants/fromObject";

const CONSOLE_CLIENT_ID = "context_console";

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
 * The token's live grant's person and their facts, or `null` for a token that resolves no live grant. `workspace`:
 * whether `workspaceId` names a workspace at all, so the gateway never opens (and so makes) an object for an id that
 * names none, and a made-up id answers as every other refusal does.
 *
 * `grantee` instead of a token is the grants dry run's own way in (`workspaceObjectAccessParity.ts` with `grants`,
 * SUPA-93 step 2): the same facts for the account a grantee in an access set names, so Convex's guest view and the
 * object's are asked for the same person. Internal only, and `/gateway/grant-reader` passes nothing but the hashed
 * token, so no gateway request can name a person by id. Exactly one of the two. The granted read through Convex
 * (`lib/grants/fromObject.ts`) asks the same way, for the signed-in caller, with `judge`.
 */
export const readerOf = internalQuery({
  args: {
    hashedAccessToken: v.optional(v.string()),
    grantee: v.optional(granteeValidator),
    workspaceId: v.string(),
    /** With `grantee` only: add who judges the workspace's grants (`judge` above), for a granted read through Convex. */
    judge: v.optional(v.literal(true)),
  },
  returns: readerReturns,
  handler: async (ctx, { hashedAccessToken, grantee, workspaceId, judge }) => {
    if ((hashedAccessToken === undefined) === (grantee === undefined)) throw new Error("a reader is named by one token or one grantee");
    if (judge === true && grantee === undefined) throw new Error("who judges is asked by grantee only");
    if (grantee !== undefined) {
      const userId = await granteeAccount(ctx, grantee);
      if (userId === null) return null;
      const facts = await readerFacts(ctx, userId, workspaceId);
      if (judge !== true) return facts;
      const id = ctx.db.normalizeId("workspaces", workspaceId);
      return { ...facts, judge: id === null ? ("convex" as const) : await grantJudgeOf(ctx, id) };
    }
    const grant = await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken: hashedAccessToken as string });
    // The app's own client only, as `readGrantedNote` takes the signed-in app user only: no AI client, helper, run
    // or texting grant learns a person's addresses or reads through their grants here.
    if (grant === null || grant.clientId !== CONSOLE_CLIENT_ID) return null;
    return await readerFacts(ctx, grant.actorUserId, workspaceId);
  },
});
