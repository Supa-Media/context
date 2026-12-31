/**
 * Who still sends their access token in a URL.
 *
 * The gateway accepts `/t/<token>/...` for clients that cannot set an
 * Authorization header, and tells `/gateway/session` when a token came that
 * way (`apps/mcp/src/http/presentedToken.js`). This stamps the grant, at most
 * hourly, with when and on which coarse route; the census counts them. Before
 * the URL form is refused anywhere, the census for that route has to read zero
 * (docs/decisions/gateway-protocol/token-transport.md).
 *
 * Nothing here names a person, a workspace or a token: the stamp lives on the
 * grant row the token already resolves to, and the census answers counts.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";

/** One stamp an hour per grant: enough to count, cheap on a hot path. */
export const PATH_TOKEN_STAMP_EVERY_MS = 60 * 60 * 1000;

/** The gateway's route names (`PATH_TOKEN_ROUTES`); anything else is "other". */
const ROUTES = new Set(["mcp", "agent", "inbox", "collaboration", "presence", "agent-activity", "other"]);

export function pathTokenRouteOf(route: unknown): string {
  return typeof route === "string" && ROUTES.has(route) ? route : "other";
}

export const notePathToken = internalMutation({
  args: { grantId: v.id("oauthGrants"), route: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (grant === null || grant.status !== "active") return null;
    const now = Date.now();
    const route = pathTokenRouteOf(args.route);
    const recent = grant.pathTokenSeenAt !== undefined && now - grant.pathTokenSeenAt < PATH_TOKEN_STAMP_EVERY_MS;
    if (recent && grant.pathTokenRoute === route) return null;
    await ctx.db.patch(args.grantId, { pathTokenSeenAt: now, pathTokenRoute: route });
    return null;
  },
});

