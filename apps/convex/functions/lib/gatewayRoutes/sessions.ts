/**
 * `POST /gateway/session` and `POST /gateway/sessions/by-grant`: an access
 * token, or a batch of grant ids, resolved to what the gateway may act as.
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
 * The same `{ "session": null }` covers an unknown token, a revoked grant, an
 * expired token, a grant whose user is no longer a member, and a client that
 * has been removed. `resolveGrantByAccessToken` re-checks membership on every
 * call, which is what makes removing someone from a shared context cut off
 * their already-issued clients immediately.
 *
 * `lastUsedAt` is stamped afterwards and its failure is swallowed: the contract
 * says the stamp MUST NOT fail the resolution. It powers "last seen 3 minutes
 * ago" next to a connected client, which is how a person notices a client they
 * do not recognize.
 */
export async function gatewaySessionHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  if (accessToken === null) return json({ session: null });

  const { session, touchDue, flags, remember, stagingChat, labChat } = await ctx.runQuery(
    internal.functions.controlPlane.resolveGatewaySession,
    { hashedAccessToken: await hashToken(accessToken) },
  );
  if (remember !== null) {
    try {
      await ctx.runMutation(internal.functions.controlPlane.rememberGrantResolve, remember);
    } catch {
      // The next request resolves in full. A failed cache write must not log anyone out.
    }
  }
  if (session === null) return json({ session: null });

  // Only when a stamp is due (at most every five minutes per grant): the
  // mutation wrote nothing on every other request and still cost a round trip.
  if (touchDue) {
    try {
      await ctx.runMutation(internal.functions.grants.touchGrant, {
        grantId: session.grantId,
      });
    } catch {
      // Deliberately swallowed. A failed bookkeeping write must not log someone
      // out of their AI client.
    }
  }
  // The token came in the URL (`/t/<token>/...`): counted, so the URL form
  // can be retired once nobody depends on it (`functions/tokenTransport.ts`).
  if (body.transport === "path") {
    try {
      await ctx.runMutation(internal.functions.tokenTransport.notePathToken, {
        grantId: session.grantId,
        route: typeof body.route === "string" ? body.route.slice(0, 32) : "other",
      });
    } catch {
      // Bookkeeping, as above.
    }
  }

  // Tex's staging doors on the gateway answer only this (`apps/mcp/src/http/stagingPersona.js`): the persona's account
  // is the staging test account (`TEX_LIVE_EMAIL`). Asked only for the persona's own grants, so no one else's resolve
  // reads a row; a failed read is `false`, which closes staging and nothing else.
  const texLivePersona = await personaIsTexLive(ctx, session.actorUserId).catch(() => false);
  // And, for that account's group chat grant only, the chat's home when the chat is staging-only, read in the same query
  // (`lib/stagingChat.ts`): `GatewayStaging` admits a group grant reaching that one home alone. Null closes that door alone.
  const texStagingChat = texLivePersona ? stagingChat : null;

  return json({
    session: {
      grantId: session.grantId,
      clientId: session.clientId,
      // Display text only — see `resolveGrantByAccessToken`. The gateway puts
      // it in `activity.md` and nowhere else.
      clientName: session.clientName,
      // The desktop shell's registered client may host a local workspace
      // (`controlPlane/session.ts`). Only ever present when true; the gateway
      // refuses device hosting without it.
      ...(session.clientDesktopShell === true ? { clientDesktopShell: true as const } : {}),
      actorUserId: session.actorUserId,
      scopes: session.scopes,
      expiresAt: session.expiresAt,
      // When this client last fetched our tool list (or connected); see
      // `oauthGrants.toolsListedAt`.
      toolsListedAt: session.toolsListedAt,
      // The context this grant was approved against: what a bare `/mcp` and an
      // unaddressed tool call resolve to.
      defaultWorkspaceId: session.workspaceId,
      // Every context this connection may address — the `/@slug/mcp` path form
      // and a tool call's `context` argument both select within it, and it may
      // never hold one its person is not a live member of. Built in
      // `resolveGrantByAccessToken` from memberships read on this request, so
      // access given or taken away between two calls takes effect on the second
      // one. Reach, not permission: the role on each entry is what the gateway
      // clamps that context's scopes and visibility tier to.
      workspaces: session.workspaces,
      // A group chat's own key, on its turn's grant only (`liveGrants.ts` `texChatIdOf`): the chat whose Tex notes it reaches.
      ...(session.texChatId === undefined ? {} : { texChatId: session.texChatId }),
      ...(session.texTaggerId === undefined ? {} : { texTaggerId: session.texTaggerId }),
      // That tagger is staff (`controlPlane/session.ts`), so a flag Tex sets to "staff" is on for their group turn.
      ...(session.texTaggerStaff === true ? { texTaggerStaff: true } : {}),
      // A bot's helper (`helperGrants.ts`): who it works for, so the gateway signs it "<name> via <bot>".
      ...(session.helper === undefined ? {} : { helper: session.helper }), // whose own tag: logins they saved for themselves count (`vault/access.js`)
      // A seat run's bounded token (`lib/controlPlane/seatRunGrants.ts`, SUPA-254): the note and asks it answers. The
      // gateway refuses everything but note reads and that answer for a session that has it (`apps/mcp/src/tools/seatRun.js`).
      ...(session.seatRun === undefined ? {} : { seatRun: session.seatRun }),
      // The acting person's feature flags (`lib/featureFlags.ts`): ids only.
      flags,
      ...(texLivePersona ? { texLivePersona: true } : {}),
      ...(texStagingChat !== null ? { texStagingChat } : {}),
      // A named staging developer's Lab group grant: its chat's home (`lib/stagingChat.ts` `labChatHomeFor`, Dev,
      // 2026-12-14). Read by `TexMcpStaging` alone (`apps/mcp/src/http/stagingGroup.js`).
      ...(labChat !== null ? { texLabChat: labChat } : {}),
    },
  });
}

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
 * `POST /gateway/staging-persona`: whether `userId` is Tex's staging test account, the word `/gateway/session` adds to
 * its sessions. The gateway asks it for a token its person object answered (`apps/mcp/src/controlPlane/session.js`),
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
