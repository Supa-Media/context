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
import { internalQuery } from "./lib/rowWatch/mutations";
import { resolveGrantByAccessTokenHandler } from "./lib/controlPlane/session";
import { ownedConfirmedEmailsOf } from "./lib/signInEmails";
import { blockedBy } from "./lib/blocks";
import { isReservedReviewer } from "./lib/reviewerAccount";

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
  }),
);

/**
 * The token's live grant's person and their facts, or `null` for a token that resolves no live grant. `workspace`:
 * whether `workspaceId` names a workspace at all, so the gateway never opens (and so makes) an object for an id that
 * names none, and a made-up id answers as every other refusal does.
 */
export const readerOf = internalQuery({
  args: { hashedAccessToken: v.string(), workspaceId: v.string() },
  returns: readerReturns,
  handler: async (ctx, { hashedAccessToken, workspaceId }) => {
    const grant = await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken });
    // The app's own client only, as `readGrantedNote` takes the signed-in app user only: no AI client, helper, run
    // or texting grant learns a person's addresses or reads through their grants here.
    if (grant === null || grant.clientId !== CONSOLE_CLIENT_ID) return null;
    const userId = grant.actorUserId;
    const [emails, blocked, reviewer] = await Promise.all([ownedConfirmedEmailsOf(ctx, userId), blockedBy(ctx, userId), isReservedReviewer(ctx, userId)]);
    const id = ctx.db.normalizeId("workspaces", workspaceId);
    const workspace = id !== null && (await ctx.db.get(id)) !== null;
    return { userId, emails, blocks: blocked.size > 0, blocked: [...blocked].sort(), reviewer, workspace };
  },
});
