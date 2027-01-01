/** A group chat's tokens still in time, and the name each one's connection has in its person's object (`chatConnection.ts`). */

import type { Doc } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { CHAT_GRANT_PREFIX } from "../../../../mcp/src/workspaceStore/chatConnection.js";

/** A connection is kept by its token, not its grant: a grant's newer token must not change what a running turn reads. */
export const chatConnectionId = (tokenHash: string): string => `${CHAT_GRANT_PREFIX}${tokenHash.slice(0, 32)}`;

/** More turns than one person starts in one chat in a token's fifteen minutes; each mint sweeps the older rows. */
const MOST_EARLIER = 500;

/** A grant's newest token, and the earlier ones a running turn holds (`controlPlane/earlierTokens.ts`). */
export async function chatTokensOf(ctx: QueryCtx, grant: Doc<"oauthGrants">): Promise<{ hash: string; expiresAt: number }[]> {
  const earlier = await ctx.db.query("textsEarlierTokens").withIndex("by_grant", (q) => q.eq("grantId", grant._id)).take(MOST_EARLIER);
  const all = [{ hash: grant.hashedAccessToken, expiresAt: grant.accessTokenExpiresAt }, ...earlier.filter((row) => row.seatRun === undefined).map((row) => ({ hash: row.hashedAccessToken, expiresAt: row.expiresAt }))];
  return all.flatMap(({ hash, expiresAt }) => (hash !== undefined && expiresAt !== undefined && expiresAt > Date.now() ? [{ hash, expiresAt }] : []));
}
