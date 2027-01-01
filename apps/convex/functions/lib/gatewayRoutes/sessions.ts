/**
 * `POST /gateway/sessions/by-grant`: a batch of grant ids resolved to what the gateway may act as. A token is
 * answered by its person's object, never here (`apps/mcp/src/workspaceStore/personRows.js`).
 *
 * Split out of `http.ts`, which keeps every route declared and registered
 * under the same name and path, built by the same factory, and passes these
 * handlers to it; this module registers nothing. The factory's secret check
 * still runs before any of this code.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringArrayField, stringField } from "../gatewayAuth";
import { personaIsTexLive } from "../stagingPersona";

/**
 * Resolve a bounded set of grants for the live presence relay.  The gateway
 * already holds the grant ids from its authenticated clients; this route
 * re-authorizes each id against current Convex state and returns only the
 * metadata needed to choose a relay room.  A bad grant occupies its original
 * slot as null so one revoked peer cannot hide valid peers in the batch.
 */
export async function gatewaySessionsByGrantHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const expectedWorkspaceId = stringField(body, "expectedWorkspaceId");
  const grantIds = stringArrayField(body, "grantIds");
  if (
    expectedWorkspaceId === null ||
    grantIds === null ||
    grantIds.length > 24 ||
    expectedWorkspaceId.length > 256 ||
    grantIds.some((grantId) => grantId.length > 256) ||
    new Set(grantIds).size !== grantIds.length
  ) {
    return json({ error: "malformed_batch" }, 400);
  }

  const sessions = await ctx.runQuery(
    internal.functions.controlPlane.resolveLivePresenceGrants,
    { expectedWorkspaceId, grantIds },
  );
  return json({ sessions });
}

/**
 * `POST /gateway/grants/tools-listed`: the client holding this access token
 * just fetched `tools/list`. Answers `{ ok: true }` whatever the token, like
 * `lastUsedAt`'s stamp it is bookkeeping, and an unknown token learns nothing.
 */
export async function gatewayToolsListedHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  if (accessToken !== null) {
    try {
      await ctx.runMutation(internal.functions.grants.noteToolsListed, {
        hashedAccessToken: await hashToken(accessToken),
      });
    } catch {
      // Bookkeeping; a failure here changes nothing for the client.
    }
  }
  return json({ ok: true });
}

/**
 * `POST /gateway/staging-persona`: whether `userId` is Tex's staging test account, the word the gateway's staging doors
 * need on a session. The gateway asks it for a token its person object answered (`apps/mcp/src/controlPlane/session.js`),
 * and only when `TEX_STAGING_PERSONA` names that person; anyone else's id answers false without a row read.
 */
async function gatewayStagingPersonaHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const userId = stringField(body, "userId");
  return json({ texLivePersona: userId !== null && (await personaIsTexLive(ctx, userId).catch(() => false)) });
}

/** The paths http.ts registers, each POST and each behind `gatewayRoute`. */
export const STAGING_PERSONA_GATEWAY_ROUTES: ReadonlyArray<readonly [string, (ctx: ActionCtx, body: Record<string, unknown>) => Promise<Response>]> = [
  ["/gateway/staging-persona", gatewayStagingPersonaHandler],
];
