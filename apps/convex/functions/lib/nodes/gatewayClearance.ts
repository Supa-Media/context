/**
 * What a gateway-borne token reads at in one workspace, for the gateway routes that answer from the control plane's own
 * rows (`gatewayFacts.ts`, `gatewayRoutes/pageCover.ts`, `gatewayRoutes/texChatHome.ts`).
 *
 * **Who may ask is the grant's, never the gateway's say.** The gateway secret gets the request through the door; the
 * person's access token is spent here, the workspace is chosen only from that grant's own set, and the clearance is the
 * gateway's own `visibilityTierForGrant` rule read off the grant (`private` only for an owner whose grant asked for
 * it). No field of the request names a scope.
 */

import type { ObjectType } from "convex/values";
import { v } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { audienceOfNames } from "../pinnedReaders";
import type { Audience } from "./rowAccess";
import { placesForGrant, resolveLiveGrant, resolveRunGrant } from "../controlPlane/liveGrants";
import { resolveSeatRunGrant, seatRunScopes, seatRunWorkspaces } from "../controlPlane/seatRunGrants";
import { resolveHelperGrant } from "../controlPlane/helperGrants";
import { TOKEN_HASH_PATTERN } from "../crypto";

/** A path in a gateway request: one path, never more. */
export const GATEWAY_PATH_LENGTH = 1024;

export interface GatewayReader {
  scopes: string[];
  workspaces: Array<{ workspaceId: Id<"workspaces">; role: string; grantedNames?: string[] }>;
}

/**
 * The workspace and tier a grant reads at, or null where it may not read.
 *
 * `expectedWorkspaceId` only selects within the grant's own set. The tier is
 * the gateway's `visibilityTierForGrant` (`apps/mcp/src/session.js`): an
 * owner whose grant carries `context:private` reads privately, and everybody
 * else reads as the team. A grant without `context:read` reads nothing.
 *
 * `names` are the names `memberPlace` and `pinPlace` (`controlPlane/liveGrants.ts`) carry for this workspace: a pin reader's guest names
 * (`lib/pinnedReaders.ts`), or a member's groups, handle and row tokens. Every route that judges by this clearance
 * passes them on, or a pin reader would be judged as a member of the team and a member's chat homes and by-name
 * shares would be missing; `audience` says which rules they are judged by.
 */
export function gatewayReadClearance(
  reader: GatewayReader,
  expectedWorkspaceId: string,
): { workspaceId: Id<"workspaces">; scope: "private" | "team"; names: string[]; audience: Audience } | null {
  if (!reader.scopes.includes("context:read")) return null;
  const covered = reader.workspaces.find((entry) => entry.workspaceId === expectedWorkspaceId);
  if (covered === undefined) return null;
  const scope = covered.role === "owner" && reader.scopes.includes("context:private") ? "private" : "team";
  const audience = audienceOfNames(covered.grantedNames);
  // Every name the session carries: a guest's, and since 2026-11-03 a member's too (their groups, handle and row
  // tokens), which `placesForGrant` hands the app and every AI connection alone
  // (`docs/decisions/privacy-and-sharing/ai-connection-names.md`). Dropping them listed every sealed chat home, and
  // every note shared by name, as missing to the connection the session had just given them to.
  return { workspaceId: covered.workspaceId, scope, names: covered.grantedNames ?? [], audience };
}

export const readClearanceArgs = { hashedAccessToken: v.string(), expectedWorkspaceId: v.string() };

export const readClearanceReturns = v.union(
  v.null(),
  v.object({
    workspaceId: v.id("workspaces"),
    scope: v.union(v.literal("private"), v.literal("team")),
    names: v.array(v.string()),
    audience: v.union(v.literal("member"), v.literal("guest")),
  }),
);

export async function readClearanceHandler(ctx: QueryCtx, args: ObjectType<typeof readClearanceArgs>) {
  if (!TOKEN_HASH_PATTERN.test(args.hashedAccessToken)) return null;
  // A computer job's run grant reads as its parent texting grant, as its session already resolves
  // (`liveGrants.ts` `resolveRunGrant`): without it every lookup a job's save needed answered "not served", and a
  // job could not make a new note (2026-11-20). Reading is all this clears; no owner clearance takes a run grant.
  // A bot's helper reads as its bot's grant the same way (`helperGrants.ts`).
  const live =
    (await resolveLiveGrant(ctx, args.hashedAccessToken)) ??
    (await resolveRunGrant(ctx, args.hashedAccessToken)) ??
    (await resolveHelperGrant(ctx, args.hashedAccessToken));
  if (live === null) {
    // A seat run's bounded token (SUPA-254, `seatRunGrants.ts`): its one shared workspace, at the team tier.
    const seat = await resolveSeatRunGrant(ctx, args.hashedAccessToken);
    if (seat === null) return null;
    return gatewayReadClearance({ scopes: seatRunScopes(seat.grant.scopes), workspaces: seatRunWorkspaces(seat) }, args.expectedWorkspaceId);
  }
  return gatewayReadClearance(
    { scopes: live.grant.scopes, workspaces: await placesForGrant(ctx, live, [args.expectedWorkspaceId]) },
    args.expectedWorkspaceId,
  );
}
