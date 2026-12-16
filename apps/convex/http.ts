/**
 * HTTP routes.
 *
 * Three families live here: the auth framework's own callbacks, the ten
 * control-plane routes the MCP gateway resolves every request through, and the
 * three ingest routes the Cloudflare Email Worker calls.
 *
 * ============================================================================
 * THE GATEWAY ROUTES
 * ============================================================================
 *
 * `apps/mcp/src/controlPlane.js` is the normative contract — request shapes,
 * response shapes, and the reasoning. `apps/mcp/test/controlPlaneStub.mjs` is
 * an executable reference implementation of it. These routes must be
 * behaviourally indistinguishable from that stub. If they and it disagree, one
 * of them is a bug and it is probably this file.
 *
 * Four properties are load-bearing, and each of them is easy to lose in a
 * refactor that looks like a tidy-up:
 *
 * 1. **The gateway secret is necessary and never sufficient.** Every route
 *    below is built by `gatewayRoute`, which refuses anything that does not
 *    carry it — that is proof #1, "this caller is the gateway". It authorizes
 *    *nothing else*. `/gateway/binding` additionally requires the end user's
 *    access token and derives the workspace from the grant that token resolves
 *    to; `expectedWorkspaceId` can only veto, never select. A leaked gateway
 *    secret on its own must yield no credential, no session, and no
 *    enumeration.
 *
 * 2. **Presented tokens arrive verbatim and are hashed here, on arrival.** An
 *    access token, a refresh token, a revocation token, and an authorization
 *    code all reach these routes in the clear over TLS and are turned into a
 *    SHA-256 digest before they touch anything else. Nothing downstream ever
 *    receives a raw token. Tokens the gateway *minted* arrive already hashed,
 *    because only the client needs the plaintext. That asymmetry is what makes
 *    a dump of `oauthGrants` inert.
 *
 * 3. **Every negative is the same negative.** `{ "session": null }`,
 *    `{ "binding": null }`, and `{ "authorization": null }` are built in one
 *    place each and are byte-identical across every reason they can occur.
 *    Distinguishing "not yours" from "does not exist" turns a route into an
 *    oracle for the customer list.
 *
 * 4. **No route returns more than one workspace's anything.** There is no call
 *    shape here that lists, searches, or enumerates. Bulk extraction is meant
 *    to be impossible because the surface has no shape for it, not because
 *    nobody has tried.
 *
 *    `/gateway/usage` is the one route whose *request* names several
 *    workspaces, and it is not an exception to this: it returns a count of
 *    rows written and nothing else. Naming a context there cannot read it,
 *    confirm it exists, or distinguish a real id from an invented one — every
 *    input is answered identically.
 *
 * The handlers behind these routes are in `functions/lib/gatewayRoutes/`,
 * grouped by what they answer. Each route is still declared here, built by
 * its factory, and registered at the bottom of this file.
 *
 * `__tests__/structure.test.ts` reads this file and enforces (1) structurally,
 * along with the rule that only an enumerated route may reach a decrypted
 * storage credential.
 *
 * The ingest routes, and why they relax the two-proof rule, are explained at
 * the top of `functions/ingestionGateway.ts`.
 */

import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { api, internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { hashToken } from "./functions/lib/crypto";
import { logIngest } from "./functions/lib/ingestLog";
import { DEV_SIGN_IN_PATH, devSignInCodeHandler, devSignInRoute } from "./functions/lib/devSignInRoute";
import { withOneSignInRoutes } from "./functions/lib/oneSignIn/routes";
import {
  badRequest,
  json,
  randomOpaqueToken,
  MAX_PRIVACY_REQUEST_BYTES,
  readJsonBody,
  requestIsFromEmailWorker,
  requestIsFromGateway,
  stringField,
  unauthorized,
} from "./functions/lib/gatewayAuth";
import { STRIPE_WEBHOOK_SECRET_ENV_VAR } from "./functions/lib/premium";
import { agentWorkerBody, requestIsFromAgentWorker, requestIsFromStagingAgentWorker, type StagingSubject } from "./functions/lib/stagingPersona";
import {
  STRIPE_SIGNATURE_HEADER,
  stripeEventFacts,
  stripeSignatureIsValid,
} from "./functions/lib/stripe";
import * as sessions from "./functions/lib/gatewayRoutes/sessions";
import * as connections from "./functions/lib/gatewayRoutes/connections";
import { BOT_RUN_GATEWAY_ROUTES, gatewayBotHookHandler, gatewayBotHookTicketHandler, gatewayBotMailHandler } from "./functions/lib/gatewayRoutes/botMail";
import { gatewayCommentEmailHandler } from "./functions/lib/gatewayRoutes/commentEmail";
import * as noteMail from "./functions/lib/gatewayRoutes/noteMail";
import * as credentials from "./functions/lib/gatewayRoutes/credentials";
import * as privacyRoute from "./functions/lib/gatewayRoutes/privacy";
import * as signals from "./functions/lib/gatewayRoutes/signals";
import { gatewayUsageExportHandler } from "./functions/lib/gatewayRoutes/usageExport";
import { gatewayTreeManifestHandler } from "./functions/lib/nodes/gatewayManifest";
import { gatewayTreeFactsHandler } from "./functions/lib/nodes/gatewayFacts";
import { gatewayNoteIdsAdoptHandler, gatewayNoteIdsLookupHandler, gatewayNoteIdsRemovedHandler, gatewayNoteIdsResolveHandler, gatewayNoteIdsWroteHandler } from "./functions/lib/noteIds/http";
import { ingestNoteIdsAdoptHandler, ingestNoteIdsLookupHandler, ingestNoteIdsWroteHandler } from "./functions/lib/noteIds/ingestHttp";
import { servedNoteCount } from "./functions/lib/nodes/servedCount";
import * as moveRoutes from "./functions/lib/gatewayRoutes/moves";
import { gatewayMoveAcrossHandler } from "./functions/lib/gatewayRoutes/moveAcross";
import * as jobs from "./functions/lib/gatewayRoutes/jobs";
import * as oauth from "./functions/lib/gatewayRoutes/oauth";
import * as links from "./functions/lib/gatewayRoutes/links";
import * as vault from "./functions/lib/gatewayRoutes/vault";
import * as vaultText from "./functions/lib/gatewayRoutes/vaultText";
import * as accountName from "./functions/lib/gatewayRoutes/accountName";
import * as grantReader from "./functions/lib/gatewayRoutes/grantReader";
import * as groupHolds from "./functions/lib/gatewayRoutes/groupHolds";
import * as personEmail from "./functions/lib/gatewayRoutes/personEmail";
import * as personMail from "./functions/lib/gatewayRoutes/personMail";
import * as personCalendar from "./functions/lib/gatewayRoutes/personCalendar";
import * as calendarWrite from "./functions/lib/gatewayRoutes/calendarWrite";
import * as googleChat from "./functions/lib/gatewayRoutes/googleChat";
import * as googleChatRead from "./functions/lib/gatewayRoutes/googleChatRead";
import * as site from "./functions/lib/gatewayRoutes/site";
import * as renderPass from "./functions/lib/gatewayRoutes/renderPass";
import { gatewayPageCoverHandler, MAX_COVER_REQUEST_BYTES } from "./functions/lib/gatewayRoutes/pageCover";
import * as workspaceRoutes from "./functions/lib/gatewayRoutes/workspaces";
import * as feedback from "./functions/lib/gatewayRoutes/feedback";
import * as texReview from "./functions/lib/gatewayRoutes/texReview";
import * as agentTexts from "./functions/lib/gatewayRoutes/agentTexts";
import * as agentTextMoves from "./functions/lib/gatewayRoutes/agentTextMoves";
import * as agentTextGroups from "./functions/lib/gatewayRoutes/agentTextGroups";
import * as textDecideMeter from "./functions/lib/gatewayRoutes/textDecideMeter";
import * as textEngagement from "./functions/lib/gatewayRoutes/textEngagement";
import * as texStyleRoutes from "./functions/lib/gatewayRoutes/texStyle";
import * as texReviewSharing from "./functions/lib/gatewayRoutes/texReviewSharing";
import { LAB_WHO_ROUTES, STAGING_LAB_ROUTES } from "./functions/lib/gatewayRoutes/labWho";
import { retiredLinesExportHandler } from "./functions/lib/gatewayRoutes/retiredLines";
import * as noteCard from "./functions/lib/gatewayRoutes/noteCard";
import * as builtinModel from "./functions/lib/gatewayRoutes/builtinModel";
import * as meetingSummary from "./functions/lib/gatewayRoutes/meetingSummary";
import * as agentTurns from "./functions/lib/gatewayRoutes/agentTurns";
import * as searchTiming from "./functions/lib/gatewayRoutes/searchTiming";
import * as searchOpen from "./functions/lib/gatewayRoutes/searchOpen";
import { ingestBindingHandler, ingestRecordHandler, ingestResolveHandler } from "./functions/lib/gatewayRoutes/ingestEmail";
import * as routines from "./functions/lib/gatewayRoutes/routines";
import * as dreams from "./functions/lib/gatewayRoutes/dreams";
import * as texIdentity from "./functions/lib/gatewayRoutes/texIdentity";
import { gatewayTranscriptionConsentHandler } from "./functions/lib/gatewayRoutes/transcriptionConsent";
import * as heartbeats from "./functions/lib/gatewayRoutes/heartbeats";
import * as texJobGrants from "./functions/lib/gatewayRoutes/texJobGrants";
import * as mailHealth from "./functions/lib/gatewayRoutes/mailHealth";
import * as gmailPush from "./functions/lib/gatewayRoutes/gmailPush";
import { serverError } from "./functions/lib/gatewayRoutes/responses";
import * as sharePreviews from "./functions/lib/publicRoutes/sharePreviews";
import * as shortLinkCards from "./functions/lib/publicRoutes/shortLinkCards";
import * as siteCards from "./functions/lib/publicRoutes/siteCards";
import * as noteLinkCards from "./functions/lib/publicRoutes/noteLinkCards";
import * as siteHomeRoute from "./functions/lib/publicRoutes/siteHome";
import * as sitePageRoute from "./functions/lib/publicRoutes/sitePage";
import { calendarChannelRoute, calendarPushHandler, pubsubPushHandler, pubsubPushRoute } from "./functions/lib/googlePush/routes";
import { sheetRowsHandler, sheetSourceRoute } from "./functions/lib/sheetSourceRoute";
import { TEX_MACHINE_GATEWAY_ROUTES } from "./functions/lib/gatewayRoutes/texMachines";
import { BOT_HELPER_GATEWAY_ROUTES } from "./functions/lib/gatewayRoutes/botHelpers";
import { TEX_ONBOARDING_GATEWAY_ROUTES } from "./functions/lib/gatewayRoutes/texOnboarding";
import { ingestEncryptionSiblings } from "./functions/lib/managedEncryptionFns/storeOption";
import { addAuthHttpRoutes, withSecurityHeaders } from "./functions/lib/httpSecurityHeaders";

const http = httpRouter();

// Auth routes (OTP callbacks, the JWKS and OpenID discovery), with the security headers.
addAuthHttpRoutes(http, auth.addHttpRoutes);

/**
 * Wrap a control-plane handler so it cannot be reached without the gateway
 * secret.
 *
 * A factory rather than a line at the top of each handler, deliberately: nine
 * handlers each remembering to check is nine chances to forget, and the tenth
 * route somebody adds in a hurry is the one that does. Here the check is not
 * something a route *does*, it is something a route *is* —
 * `__tests__/structure.test.ts` asserts that every exported route in this file
 * is built by this factory.
 *
 * The refusal carries no detail. "No header", "wrong scheme", and "wrong
 * secret" are one answer, because a caller could not act on the difference and
 * an attacker could.
 */
function gatewayRoute(
  handler: (ctx: ActionCtx, body: Record<string, unknown>) => Promise<Response>,
  maxBytes?: number,
) {
  return httpAction(async (ctx, request) => {
    if (!(await requestIsFromGateway(request))) return withSecurityHeaders(unauthorized());
    const body = await readJsonBody(request, maxBytes);
    return withSecurityHeaders(body === null ? badRequest() : await handler(ctx, body));
  });
}

/**
 * The same wrapper, for the email worker's own secret.
 *
 * A sibling factory rather than a parameter on `gatewayRoute`, so that which
 * secret opens which route is visible at the route's own declaration and not
 * buried in an argument. `__tests__/structure.test.ts` enumerates both factories
 * and asserts that every route in this file is built by one of them, and that
 * each one really does check a secret — so adding a third door is a diff to that
 * file, exactly like adding a credential route is.
 *
 * ## Why this one logs and `gatewayRoute` does not
 *
 * A Worker whose `EMAIL_WORKER_SECRET` does not match this deployment's is
 * answered 401, throws `ControlPlaneError("status 401")` in
 * `infra/email-worker/src/controlPlane.ts`, is rethrown by `index.ts`, and
 * surfaces to the operator as Cloudflare's "worker script threw an exception" —
 * with nothing on either side naming the cause. That has happened, and it is
 * what cost hours: the two halves of this secret are set from two different
 * places (a GitHub secret for the Worker, `convex env set` for this
 * deployment), and no check anywhere compares them.
 *
 * The response is untouched — same status, same headers, same bytes, no detail
 * for the caller. The line goes to the deployment's own log, which only an
 * operator can read. See `functions/lib/ingestLog.ts`.
 */
function emailWorkerRoute(
  handler: (ctx: ActionCtx, body: Record<string, unknown>) => Promise<Response>,
) {
  return httpAction(async (ctx, request) => {
    if (!(await requestIsFromEmailWorker(request))) {
      logIngest({ event: "unauthorized" });
      return unauthorized();
    }
    const body = await readJsonBody(request);
    if (body === null) {
      logIngest({ event: "bad_request", reason: "body_not_a_json_object" });
      return badRequest();
    }
    return await handler(ctx, body);
  });
}

/**
 * The same wrapper again, for the texting assistant's own secret. A fourth
 * door for a third bearer secret: it can mint a short-lived grant for whoever
 * linked a phone, so it shares a key with neither caller above. See
 * `AGENT_WORKER_SECRET_ENV_VAR` in `functions/lib/gatewayAuth.ts`.
 */
function agentWorkerRoute(
  handler: (ctx: ActionCtx, body: Record<string, unknown>) => Promise<Response>,
  // The body key this route reads its subject from (none: Tex's staging Worker never reaches it); `developerPhone`: a
  stagingSubject: StagingSubject | null = null, doors: { developerPhone?: boolean; simulatedGroup?: boolean; simulatedGroupRow?: boolean; simulatedGroupHome?: boolean } = {}, // developer's own phone may too; `simulatedGroup`: the simulator's fictional group (`/agent-texts/group`); `simulatedGroupRow`: decide's gate and usage for one already let in; `simulatedGroupHome`: its home sign-in
) {
  return httpAction(async (ctx, request) => {
    const door = (await requestIsFromAgentWorker(request)) ? "production" : (await requestIsFromStagingAgentWorker(request)) ? "staging" : null;
    const asked = door === null ? unauthorized() : await agentWorkerBody(ctx, request, door, stagingSubject, doors); // staging: its persona only
    return asked instanceof Response ? asked : await handler(ctx, asked);
  });
}

/**
 * The third door, and the only one whose key is a signature rather than a
 * bearer secret.
 *
 * Stripe posts to this endpoint from an address nobody here controls, with no
 * Authorization header, because that is how webhooks work — so the two
 * factories above cannot be reused and this is not a shortcut around them. What
 * replaces the bearer check is strictly more than one: the body carries an
 * HMAC-SHA256 over `<timestamp>.<raw body>`, computed with a secret only Stripe
 * and this deployment hold, and the timestamp is both *inside* the MAC and
 * checked against the clock, so a captured delivery is not a standing key.
 *
 * `STRIPE_WEBHOOK_SECRET` is an environment variable and not an `appSecrets`
 * row, deliberately: this check has to happen before anything in the request is
 * trusted, and reading it out of the database would make this route the fourth
 * HTTP route able to reach a decrypted credential — a list
 * `__tests__/structure.test.ts` pins at three, each argued for. Same reasoning
 * `RESERVED_SECRET_NAMES` gives about `GATEWAY_SECRET`, and it is in that
 * refusal list for the same reason.
 *
 * **A deployment with no signing secret refuses every delivery.** Not "allows",
 * which would be a free upgrade for anybody who can find this URL, and is
 * exactly the shape of mistake that ships because it makes a staging
 * environment work.
 *
 * The raw body is read once, verified, and only then parsed. Re-serialising a
 * parsed object and hashing that verifies a different document from the one
 * Stripe signed.
 */
function stripeWebhookRoute(
  handler: (ctx: ActionCtx, body: unknown) => Promise<Response>,
) {
  return httpAction(async (ctx, request) => {
    const payload = await request.text();
    const signed = await stripeSignatureIsValid({
      payload,
      header: request.headers.get(STRIPE_SIGNATURE_HEADER),
      secret: process.env[STRIPE_WEBHOOK_SECRET_ENV_VAR],
    });
    if (!signed) return unauthorized();
    let body: unknown;
    try {
      body = JSON.parse(payload);
    } catch {
      return badRequest();
    }
    return await handler(ctx, body);
  });
}

/* -------------------------------------------------------------------------- */
/* 1. POST /gateway/session — resolve an access token to a session            */
/* -------------------------------------------------------------------------- */

export const gatewaySession = gatewayRoute(sessions.gatewaySessionHandler);
export const gatewayToolsListed = gatewayRoute(sessions.gatewayToolsListedHandler);
export const gatewayMailJoin = gatewayRoute(noteMail.gatewayMailJoinHandler);
export const gatewayMailGet = gatewayRoute(noteMail.gatewayMailGetHandler);
export const gatewayMailLeave = gatewayRoute(noteMail.gatewayMailLeaveHandler);
export const gatewayMailHandOver = gatewayRoute(noteMail.gatewayMailHandOverHandler);
export const gatewayMailRead = gatewayRoute(noteMail.gatewayMailReadHandler);
export const gatewayMailJobs = gatewayRoute(noteMail.gatewayMailJobsHandler);
export const gatewayMailTex = gatewayRoute(noteMail.gatewayMailTexHandler);
export const gatewayMailTexSeat = gatewayRoute(noteMail.gatewayMailTexSeatHandler);
export const gatewayMailChat = gatewayRoute(noteMail.gatewayMailChatHandler);

/* -------------------------------------------------------------------------- */
/* 1b. POST /gateway/sessions/by-grant — resolve live relay grant metadata    */
/* -------------------------------------------------------------------------- */

export const gatewaySessionsByGrant = gatewayRoute(sessions.gatewaySessionsByGrantHandler);

/* -------------------------------------------------------------------------- */
/* 2. POST /gateway/binding — fetch a workspace's storage binding            */
/* -------------------------------------------------------------------------- */

export const gatewayBinding = gatewayRoute(credentials.gatewayBindingHandler);
export const gatewayPrivacy = gatewayRoute(privacyRoute.gatewayPrivacyHandler, MAX_PRIVACY_REQUEST_BYTES);

/** The built-in model's gate and meter: the only model the assistant runs on. */
export const gatewayBuiltinModel = gatewayRoute(builtinModel.gatewayBuiltinModelHandler);
export const gatewayBuiltinUsage = gatewayRoute(builtinModel.gatewayBuiltinUsageHandler);
export const gatewayBuiltinShare = gatewayRoute(builtinModel.gatewayBuiltinShareHandler);
/** Meeting summaries' gate and meter, for any live grant. */
export const gatewayMeetingSummary = gatewayRoute(meetingSummary.gatewayMeetingSummaryHandler);
export const gatewayMeetingSummaryUsage = gatewayRoute(meetingSummary.gatewayMeetingSummaryUsageHandler);
export const gatewayAgentTurn = gatewayRoute(agentTurns.gatewayAgentTurnHandler);

/* -------------------------------------------------------------------------- */
/* 2b. POST /gateway/search-index/progress — the backfill reporting in        */
/* -------------------------------------------------------------------------- */

export const gatewaySearchIndexProgress = gatewayRoute(signals.gatewaySearchIndexProgressHandler);

/* -------------------------------------------------------------------------- */
/* 2b-bis. POST /gateway/activity — a context changed                        */
/* -------------------------------------------------------------------------- */

export const gatewayActivity = gatewayRoute(signals.gatewayActivityHandler);

/* 2b-quater. POST /gateway/moves — an AI client moved a note between contexts */
export const gatewayMoves = gatewayRoute(signals.gatewayMovesHandler);

/* 2b-quinquies. POST /gateway/moves/start — an AI client's folder move, queued */
export const gatewayMoveStart = gatewayRoute(moveRoutes.gatewayMoveStartHandler);

/* -------------------------------------------------------------------------- */
/* 2b-tree. POST /gateway/tree — a context's file tree changed               */
/* -------------------------------------------------------------------------- */

export const gatewayTree = gatewayRoute(signals.gatewayTreeHandler);
export const gatewayPageCover = gatewayRoute(gatewayPageCoverHandler, MAX_COVER_REQUEST_BYTES); // a page's cover, for its link's card
export const gatewayTreeTouch = gatewayRoute(signals.gatewayTreeTouchHandler);
export const gatewayTreeManifest = gatewayRoute(gatewayTreeManifestHandler);
export const gatewayTreeFacts = gatewayRoute(gatewayTreeFactsHandler);
/* -------------------------------------------------------------------------- */
/* 2b-noteids. POST /gateway/note-ids/lookup and /wrote — the id copy         */
/* -------------------------------------------------------------------------- */

export const gatewayNoteIdsLookup = gatewayRoute(gatewayNoteIdsLookupHandler);
export const gatewayNoteIdsWrote = gatewayRoute(gatewayNoteIdsWroteHandler);
export const gatewayNoteIdsResolve = gatewayRoute(gatewayNoteIdsResolveHandler);

/* -------------------------------------------------------------------------- */
/* 2b-ter. POST /gateway/website — a write of ours moved the site's bytes   */
/* -------------------------------------------------------------------------- */

export const gatewayWebsite = gatewayRoute(signals.gatewayWebsiteHandler);

/* POST /gateway/routines — a write touched a routine root; re-read both. */
export const gatewayRoutines = gatewayRoute(routines.gatewayRoutinesHandler);

/* -------------------------------------------------------------------------- */
/* 2b-bis. POST /gateway/forms/notify — a form took an answer                */
/* -------------------------------------------------------------------------- */

export const gatewayFormsNotify = gatewayRoute(signals.gatewayFormsNotifyHandler);

/* -------------------------------------------------------------------------- */
/* 2c. POST /gateway/jobs/create — mint queued gateway work                  */
/* 2d. POST /gateway/jobs/open — spend queued work for one bounded attempt    */
/* 2e. POST /gateway/jobs/report — report a queue attempt outcome             */
/* -------------------------------------------------------------------------- */

export const gatewayJobsCreate = gatewayRoute(jobs.gatewayJobsCreateHandler);
export const gatewayJobsOpen = gatewayRoute(jobs.gatewayJobsOpenHandler);
export const gatewayJobsReport = gatewayRoute(jobs.gatewayJobsReportHandler);

/* 2f. POST /gateway/mover/open, /gateway/tex-store/open — the control plane's tickets */
export const gatewayMoverOpen = gatewayRoute(jobs.gatewayMoverOpenHandler);
export const gatewayTexStoreOpen = gatewayRoute(jobs.gatewayTexStoreOpenHandler);

/* -------------------------------------------------------------------------- */
/* 3. POST /gateway/clients/register — RFC 7591 dynamic client registration  */
/* -------------------------------------------------------------------------- */

export const gatewayClientsRegister = gatewayRoute(
  oauth.gatewayClientsRegisterHandler,
);

/* -------------------------------------------------------------------------- */
/* 4. POST /gateway/clients/get — look up a registered client                */
/* -------------------------------------------------------------------------- */

export const gatewayClientsGet = gatewayRoute(oauth.gatewayClientsGetHandler);

/* -------------------------------------------------------------------------- */
/* 5. POST /gateway/authorize/start — park a validated authorization request */
/* -------------------------------------------------------------------------- */

export const gatewayAuthorizeStart = gatewayRoute(
  oauth.gatewayAuthorizeStartHandler,
);

/* -------------------------------------------------------------------------- */
/* 6. POST /gateway/codes/consume — atomically spend an authorization code   */
/* -------------------------------------------------------------------------- */

export const gatewayCodesConsume = gatewayRoute(
  oauth.gatewayCodesConsumeHandler,
);

/* -------------------------------------------------------------------------- */
/* 7. POST /gateway/grants/create — a grant at the end of a token exchange   */
/* -------------------------------------------------------------------------- */

export const gatewayGrantsCreate = gatewayRoute(
  oauth.gatewayGrantsCreateHandler,
);

/* -------------------------------------------------------------------------- */
/* 8. POST /gateway/grants/rotate — refresh, with mandatory rotation         */
/* -------------------------------------------------------------------------- */

export const gatewayGrantsRotate = gatewayRoute(
  oauth.gatewayGrantsRotateHandler,
);

/* -------------------------------------------------------------------------- */
/* 9. POST /gateway/grants/revoke — RFC 7009                                 */
/* -------------------------------------------------------------------------- */

export const gatewayGrantsRevoke = gatewayRoute(
  oauth.gatewayGrantsRevokeHandler,
);

/* -------------------------------------------------------------------------- */
/* 10. POST /gateway/ingest/resolve — a recipient name to a personal context  */
/* -------------------------------------------------------------------------- */

/**
 * The one route a total stranger can drive, by sending mail.
 *
 * `{ "ingestion": null }` is the answer to every kind of no: no such name, a
 * reserved or malformed name, **the name is a shared context**, a personal
 * context with no resolvable owner, no policy row, unbound or unusable
 * storage, and over the rate limit. They are built here in one place so they
 * are byte-identical, because the difference between any two of them is a
 * username-enumeration oracle probeable from any mail client on earth.
 *
 * The ticket is minted here rather than in the mutation because hashing needs
 * the action runtime — the same reason `approveAuthorization` is an action. The
 * plaintext goes back to the worker and is never stored; only its digest is.
 */
export const gatewayIngestResolve = emailWorkerRoute(ingestResolveHandler);

/* -------------------------------------------------------------------------- */
/* 11. POST /gateway/ingest/binding — spend a ticket for a credential         */
/* -------------------------------------------------------------------------- */

/**
 * THE SECOND CREDENTIAL ROUTE. Read `functions/ingestionGateway.ts` and the
 * "THE INGEST ROUTES" note at the top of this file before changing it.
 *
 * The ticket is the only input and it is not a lookup key for a workspace — it
 * is matched against `ingestionTickets.by_hashed_ticket`, and the workspace is
 * read off the row the control plane wrote at mint time. There is no path in
 * which anything the caller sends selects a context.
 *
 * Presented, so it arrives verbatim and is hashed here, like every other
 * presented token in this file. Single-use: `spendIngestionTicket` stamps and
 * checks in one transaction, so two concurrent presentations cannot both win.
 */
export const gatewayIngestBinding = emailWorkerRoute(ingestBindingHandler);

/* -------------------------------------------------------------------------- */
/* 12. POST /gateway/ingest/record — accounting, after the note is written    */
/* -------------------------------------------------------------------------- */

/**
 * Always `{ "ok": true }`.
 *
 * The note is already written by the time the worker calls this, so there is
 * nothing it could usefully do with a failure — and the worker swallows the
 * result anyway, because turning a bookkeeping error into an SMTP refusal would
 * tell the sender their message failed when it did not. Saying `true`
 * unconditionally also means a spent, expired, or invented ticket looks like a
 * good one from outside, which keeps this route from becoming a way to test
 * whether a ticket was real.
 */
export const gatewayIngestRecord = emailWorkerRoute(ingestRecordHandler);

/* -------------------------------------------------------------------------- */
/* The share link preview — the one route here with no secret at all           */
/* -------------------------------------------------------------------------- */

// The title a share unfurls with. Handler: functions/lib/publicRoutes/sharePreviews.ts.
export const sharePreview = httpAction(sharePreviews.sharePreviewHandler);

http.route({ path: "/share/preview", method: "POST", handler: sharePreview });

// The card image for a share. Handler: functions/lib/publicRoutes/sharePreviews.ts.
export const shareCard = httpAction(sharePreviews.shareCardHandler);

http.route({ path: "/share/card", method: "POST", handler: shareCard });

// The card for a readable team link. Handler: functions/lib/publicRoutes/sharePreviews.ts.
export const shareNotePreview = httpAction(sharePreviews.shareNotePreviewHandler);

http.route({ path: "/share/note", method: "POST", handler: shareNotePreview });

/**
 * `POST /share/short` — the card for a short link, `/@seyi/intake`. Why this
 * unauthenticated route may answer at all is argued above its handler.
 */
export const shareShortLinkPreview = httpAction(
  shortLinkCards.shareShortLinkPreviewHandler,
);

http.route({ path: "/share/short", method: "POST", handler: shareShortLinkPreview });

/* -------------------------------------------------------------------------- */
/* POST /share/short/card — the card image for a short link                    */
/* -------------------------------------------------------------------------- */

/**
 * The picture behind `/og/n/@handle/slug.png`.
 *
 * Short links had no image, and the reason was right: a card was addressable
 * only by the share's **token**, a slug is a word anybody can type, and a
 * preview route that answered a guessed word with a 64-character secret
 * publishes the secret.
 *
 * What was wrong was the conclusion. The image does not have to be addressed by
 * the token — it can be addressed by the handle and slug the crawler already
 * used to ask for the title. The token stays where it was, nothing new is
 * disclosed (the picture says the note's name, which `/share/short` already
 * answers with), and a link somebody reads off a card unfurls like every other
 * link this product mints.
 *
 * Its argument is guessable, like `/share/note`'s and unlike the two token
 * routes', so it is bounded the same way: it answers only for a slug the owner
 * deliberately claimed on an `anyone` link, and a slug nobody claimed is
 * byte-identical to one that does not exist.
 */
export const shareShortLinkCard = httpAction(
  shortLinkCards.shareShortLinkCardHandler,
);

http.route({ path: "/share/short/card", method: "POST", handler: shareShortLinkCard });

/* -------------------------------------------------------------------------- */
/* POST /site/preview, /site/card — a website page's unfurl and its picture    */
/* -------------------------------------------------------------------------- */

/**
 * A published page unfurls as itself. Both take a handle and a route path and
 * resolve the page as an anonymous visitor: they answer only for a live public
 * page of a site its owner turned on, which is what that address already shows
 * to anyone who opens it. See `lib/websites/preview.ts` and the "unfurls as
 * itself" section of `docs/decisions/websites.md`.
 */
export const sitePreview = httpAction(siteCards.sitePreviewHandler);
http.route({ path: "/site/preview", method: "POST", handler: sitePreview });

export const siteCard = httpAction(siteCards.siteCardHandler);
http.route({ path: "/site/card", method: "POST", handler: siteCard });

/* -------------------------------------------------------------------------- */
/* POST /note/preview, /note/card — a note link Tex texted, and its picture    */
/* -------------------------------------------------------------------------- */

/**
 * A note link Tex texts carries the note's name and a key the gateway signed
 * over the workspace, path and name. Both answer only for a key this
 * deployment would have made, with only what the link itself says, and read
 * nothing else: no note, no row, no bucket. See `publicRoutes/noteLinkCards.ts`
 * and `docs/decisions/privacy-and-sharing/note-link-previews.md`.
 */
export const noteLinkPreview = httpAction(noteLinkCards.notePreviewHandler);
http.route({ path: "/note/preview", method: "POST", handler: noteLinkPreview });

export const noteLinkCard = httpAction(noteLinkCards.noteCardHandler);
http.route({ path: "/note/card", method: "POST", handler: noteLinkCard });

/** The homepage's whole site, for the router to put in its HTML. `siteHome.ts`. */
export const siteHome = httpAction(siteHomeRoute.siteHomeHandler);
http.route({ path: "/site/home", method: "POST", handler: siteHome });

/**
 * The homepage site's revision alone: one database read, asked on every visit
 * so the router can serve the copy it keeps until the next Publish.
 */
export const siteHomeRevision = httpAction(siteHomeRoute.siteHomeRevisionHandler);
http.route({ path: "/site/home/revision", method: "POST", handler: siteHomeRevision });

/** Any site's revision, and an address as anyone sees it, kept per revision by the router. `sitePage.ts`. */
export const siteRevisionRoute = httpAction(sitePageRoute.siteRevisionRouteHandler);
http.route({ path: "/site/revision", method: "POST", handler: siteRevisionRoute });
export const sitePage = httpAction(sitePageRoute.sitePageHandler);
http.route({ path: "/site/page", method: "POST", handler: sitePage });

/* -------------------------------------------------------------------------- */
/* POST /domain/resolve — which workspace a customer domain serves             */
/* -------------------------------------------------------------------------- */

/**
 * The router's question for a request that arrived at a customer's domain.
 *
 * Always 200, always `{ "handle": string | null, "homeSlug": string | null }`,
 * plus `"redirect": "<root>"` for a root domain's live `www.`, which serves
 * nothing of its own. Unknown, pending, suspended and removed domains are all
 * the null shape, so
 * the router fails closed on every one of them the same way. It discloses what
 * the domain itself publishes and nothing else. POST, like the share routes,
 * so a hostname does not land in an outbound URL.
 */
export const domainResolve = httpAction(async (ctx, request) => {
  const body = await readJsonBody(request);
  const hostname = body === null ? null : stringField(body, "hostname");
  if (hostname === null) return json({ handle: null, homeSlug: null });
  const result = await ctx.runQuery(api.functions.customDomains.resolveHost, {
    hostname,
  });
  if (result !== null && "redirect" in result) {
    return json({ handle: null, homeSlug: null, redirect: result.redirect });
  }
  return json({
    handle: result?.handle ?? null,
    homeSlug: result?.homeSlug ?? null,
  });
});

http.route({ path: "/domain/resolve", method: "POST", handler: domainResolve });

/* -------------------------------------------------------------------------- */
/* POST /stripe/webhook — a signed subscription event                          */
/* -------------------------------------------------------------------------- */

/**
 * What Stripe tells us about a subscription.
 *
 * The signature is checked by the factory; everything here runs on a body that
 * has been proved to come from Stripe. What is left is deliberately thin: read
 * the handful of fields `stripeEventFacts` names and hand them to one internal
 * mutation, which decides which context the event is about and whether it is
 * still news.
 *
 * **It answers 200 to everything it understood, including work it chose not to
 * do.** A type nobody handles, an event for a context that no longer exists, a
 * redelivery of an event already applied — all 200, because a non-2xx tells
 * Stripe to retry, and retrying will not change any of those answers. A 4xx is
 * reserved for a body that is not an event at all, and a 5xx for our own
 * failure, which is the one case a retry can fix.
 *
 * The response body says nothing about which context, which subscription, or
 * whether anything changed. The caller is Stripe and does not need it, and this
 * endpoint is reachable by anybody who can construct a signed request — which
 * during a secret leak is more people than we would like.
 */
export const stripeWebhook = stripeWebhookRoute(async (ctx, body) => {
  const facts = stripeEventFacts(body);
  if (facts === null) return badRequest();
  try {
    await ctx.runMutation(internal.functions.billing.applyStripeEvent, {
      id: facts.id,
      type: facts.type,
      createdSeconds: facts.createdSeconds,
      customerId: facts.customerId,
      subscriptionId: facts.subscriptionId,
      checkoutRef: facts.checkoutRef,
      rawStatus: facts.rawStatus,
      sessionStatus: facts.sessionStatus,
      paymentStatus: facts.paymentStatus,
      currentPeriodEndSeconds: facts.currentPeriodEndSeconds,
      cancelAtPeriodEnd: facts.cancelAtPeriodEnd,
    });
  } catch {
    // Ours, so Stripe should retry. Nothing about the failure goes back.
    return serverError();
  }
  return json({ received: true });
});

http.route({ path: "/stripe/webhook", method: "POST", handler: stripeWebhook });

/** Google's push notifications: each only makes a sync due sooner. `lib/googlePush/routes.ts`. */
export const googlePubsubPush = pubsubPushRoute(pubsubPushHandler);
http.route({ path: "/google/push/pubsub", method: "POST", handler: googlePubsubPush });
export const googleCalendarPush = calendarChannelRoute(calendarPushHandler);
http.route({ path: "/google/push/calendar", method: "POST", handler: googleCalendarPush });
/** Rows a sheet source key adds to its one sheet, from anything that can POST. `lib/sheetSourceRoute.ts`. */
export const sheetRows = sheetSourceRoute(sheetRowsHandler);
http.route({ path: "/api/sheets/rows", method: "POST", handler: sheetRows });
/** A persona code for a supa.media developer behind Cloudflare Access; previews and staging only, 404 elsewhere. */
export const devSignInCode = devSignInRoute(devSignInCodeHandler);
http.route({ path: DEV_SIGN_IN_PATH, method: "POST", handler: devSignInCode });
export const gatewayUsage = gatewayRoute(signals.gatewayUsageHandler);
/** The hourly Context usage run's read (`functions/usagePeople.ts`). */
export const gatewayUsageExport = gatewayRoute(gatewayUsageExportHandler);
export const gatewaySearchTiming = gatewayRoute(searchTiming.gatewaySearchTimingHandler);
export const gatewaySearchOpen = gatewayRoute(searchOpen.gatewaySearchOpenHandler);

/* -------------------------------------------------------------------------- */

// POST only, every one of them. The contract has no GET shape, and a GET would
// put a token in a URL — in a log, in a referrer, in browser history.
http.route({ path: "/gateway/session", method: "POST", handler: gatewaySession });
http.route({ path: "/gateway/sessions/by-grant", method: "POST", handler: gatewaySessionsByGrant });
http.route({ path: "/gateway/binding", method: "POST", handler: gatewayBinding });
http.route({ path: "/gateway/privacy", method: "POST", handler: gatewayPrivacy });
http.route({ path: "/gateway/builtin-model", method: "POST", handler: gatewayBuiltinModel });
http.route({ path: "/gateway/builtin-model/usage", method: "POST", handler: gatewayBuiltinUsage });
http.route({ path: "/gateway/builtin-model/share", method: "POST", handler: gatewayBuiltinShare });
http.route({ path: "/gateway/meeting-summary", method: "POST", handler: gatewayMeetingSummary });
http.route({ path: "/gateway/meeting-summary/usage", method: "POST", handler: gatewayMeetingSummaryUsage });
http.route({ path: "/gateway/agent-turn", method: "POST", handler: gatewayAgentTurn });
http.route({ path: "/gateway/tool-failures", method: "POST", handler: gatewayRoute(agentTurns.gatewayToolFailuresHandler) });
http.route({ path: "/gateway/search-index/progress", method: "POST", handler: gatewaySearchIndexProgress });
http.route({ path: "/gateway/activity", method: "POST", handler: gatewayActivity });
http.route({ path: "/gateway/moves", method: "POST", handler: gatewayMoves });
http.route({ path: "/gateway/moves/start", method: "POST", handler: gatewayMoveStart });
http.route({ path: "/gateway/moves/batch", method: "POST", handler: gatewayRoute(moveRoutes.gatewayMoveBatchHandler) });
http.route({ path: "/gateway/moves/across", method: "POST", handler: gatewayRoute(gatewayMoveAcrossHandler) });
http.route({ path: "/gateway/tree", method: "POST", handler: gatewayTree });
http.route({ path: "/gateway/tree/touch", method: "POST", handler: gatewayTreeTouch });
http.route({ path: "/gateway/objects/behind", method: "POST", handler: gatewayRoute(signals.gatewayObjectBehindHandler) });
http.route({ path: "/gateway/tree/manifest", method: "POST", handler: gatewayTreeManifest });
http.route({ path: "/gateway/tree/facts", method: "POST", handler: gatewayTreeFacts });
http.route({ path: "/gateway/page-cover", method: "POST", handler: gatewayPageCover });
http.route({ path: "/gateway/note-ids/lookup", method: "POST", handler: gatewayNoteIdsLookup });
http.route({ path: "/gateway/note-ids/wrote", method: "POST", handler: gatewayNoteIdsWrote });
http.route({ path: "/gateway/note-ids/resolve", method: "POST", handler: gatewayNoteIdsResolve });
http.route({ path: "/gateway/note-ids/adopt", method: "POST", handler: gatewayRoute(gatewayNoteIdsAdoptHandler) });
http.route({ path: "/gateway/note-ids/removed", method: "POST", handler: gatewayRoute(gatewayNoteIdsRemovedHandler) });
http.route({ path: "/gateway/website", method: "POST", handler: gatewayWebsite });
http.route({ path: "/gateway/routines", method: "POST", handler: gatewayRoutines });
http.route({ path: "/gateway/time-zone", method: "POST", handler: gatewayRoute(routines.gatewayTimeZoneHandler) }); // the owner's zone for date properties
http.route({ path: "/gateway/forms/notify", method: "POST", handler: gatewayFormsNotify });
http.route({ path: "/gateway/jobs/create", method: "POST", handler: gatewayJobsCreate });
http.route({ path: "/gateway/jobs/open", method: "POST", handler: gatewayJobsOpen });
http.route({ path: "/gateway/jobs/report", method: "POST", handler: gatewayJobsReport });
http.route({ path: "/gateway/mover/open", method: "POST", handler: gatewayMoverOpen });
http.route({ path: "/gateway/tex-store/open", method: "POST", handler: gatewayTexStoreOpen });
http.route({ path: "/gateway/clients/register", method: "POST", handler: gatewayClientsRegister });
http.route({ path: "/gateway/clients/get", method: "POST", handler: gatewayClientsGet });
http.route({ path: "/gateway/authorize/start", method: "POST", handler: gatewayAuthorizeStart });
http.route({ path: "/gateway/codes/consume", method: "POST", handler: gatewayCodesConsume });
http.route({ path: "/gateway/grants/create", method: "POST", handler: gatewayGrantsCreate });
http.route({ path: "/gateway/grants/rotate", method: "POST", handler: gatewayGrantsRotate });
http.route({ path: "/gateway/grants/revoke", method: "POST", handler: gatewayGrantsRevoke });
http.route({ path: "/gateway/grants/tools-listed", method: "POST", handler: gatewayToolsListed });
http.route({ path: "/gateway/mail/join", method: "POST", handler: gatewayMailJoin });
http.route({ path: "/gateway/mail/get", method: "POST", handler: gatewayMailGet });
http.route({ path: "/gateway/mail/leave", method: "POST", handler: gatewayMailLeave });
http.route({ path: "/gateway/mail/hand-over", method: "POST", handler: gatewayMailHandOver });
http.route({ path: "/gateway/mail/read", method: "POST", handler: gatewayMailRead });
http.route({ path: "/gateway/mail/jobs", method: "POST", handler: gatewayMailJobs });
http.route({ path: "/gateway/mail/tex", method: "POST", handler: gatewayMailTex });
http.route({ path: "/gateway/mail/tex-seat", method: "POST", handler: gatewayMailTexSeat });
http.route({ path: "/gateway/mail/chat", method: "POST", handler: gatewayMailChat });
http.route({ path: "/gateway/ingest/resolve", method: "POST", handler: gatewayIngestResolve });
http.route({ path: "/gateway/ingest/binding", method: "POST", handler: gatewayIngestBinding });
http.route({ path: "/gateway/ingest/record", method: "POST", handler: gatewayIngestRecord });
export const gatewayIngestNoteIdsLookup = emailWorkerRoute(ingestNoteIdsLookupHandler);
export const gatewayIngestNoteIdsWrote = emailWorkerRoute(ingestNoteIdsWroteHandler);
export const gatewayIngestNoteIdsAdopt = emailWorkerRoute(ingestNoteIdsAdoptHandler);
http.route({ path: "/gateway/ingest/note-ids/lookup", method: "POST", handler: gatewayIngestNoteIdsLookup });
http.route({ path: "/gateway/ingest/note-ids/wrote", method: "POST", handler: gatewayIngestNoteIdsWrote });
http.route({ path: "/gateway/ingest/note-ids/adopt", method: "POST", handler: gatewayIngestNoteIdsAdopt });
/* -------------------------------------------------------------------------- */
/* Links, for an agent that asked for one                                     */
/* -------------------------------------------------------------------------- */

export const gatewayLinksCreate = gatewayRoute(links.gatewayLinksCreateHandler);

http.route({ path: "/gateway/links/create", method: "POST", handler: gatewayLinksCreate });

// A page where the person saves or shares a vault login themselves.
export const gatewayVaultRequest = gatewayRoute(vault.gatewayVaultRequestHandler);

http.route({ path: "/gateway/vault/request", method: "POST", handler: gatewayVaultRequest });
export const gatewayVaultText = gatewayRoute(vaultText.gatewayVaultTextHandler); // who each vault login is for, by text (`vaultByText.ts`)
http.route({ path: "/gateway/vault/text", method: "POST", handler: gatewayVaultText });
export const gatewayAccountName = gatewayRoute(accountName.gatewayAccountNameHandler); // their own name, from their own chat with Tex (`accountName.ts`)
http.route({ path: "/gateway/account/name", method: "POST", handler: gatewayAccountName });
export const gatewayGrantReader = gatewayRoute(grantReader.gatewayGrantReaderHandler); // who reads through a grant, for the object that judges it (`grantReader.ts`)
http.route({ path: "/gateway/grant-reader", method: "POST", handler: gatewayGrantReader });
// An answer held from a group chat, and the asker's yes that shares it (`groupHolds.ts`).
export const gatewayGroupHold = gatewayRoute(groupHolds.gatewayGroupHoldHandler);
http.route({ path: "/gateway/group/hold", method: "POST", handler: gatewayGroupHold });
export const gatewayGroupShare = gatewayRoute(groupHolds.gatewayGroupShareHandler);
http.route({ path: "/gateway/group/share", method: "POST", handler: gatewayGroupShare });
for (const [path, handler] of [...vault.BROWSER_GATEWAY_ROUTES, ...BOT_RUN_GATEWAY_ROUTES]) http.route({ path, method: "POST", handler: gatewayRoute(handler) }); // a browser's profile, "Done" on its take-over screen, and a bot's run on Cloudflare (`functions/botRunGrants.ts`)

// A connector: a link for the person to connect an app, and one call through it.
export const gatewayConnectRequest = gatewayRoute(connections.gatewayConnectRequestHandler);
export const gatewayConnectCall = gatewayRoute(connections.gatewayConnectCallHandler, 128_000);
export const gatewayConnectApps = gatewayRoute(connections.gatewayConnectAppsHandler);

http.route({ path: "/gateway/connect/request", method: "POST", handler: gatewayConnectRequest });
http.route({ path: "/gateway/connect/call", method: "POST", handler: gatewayConnectCall });
export const gatewayBotMail = gatewayRoute(gatewayBotMailHandler); // a workspace object telling an area's bot mail arrived (`functions/botHooks.ts`)
http.route({ path: "/gateway/bots/mail", method: "POST", handler: gatewayBotMail });
export const gatewayCommentEmail = gatewayRoute(gatewayCommentEmailHandler); // a workspace object's comment email digest (`functions/commentEmail.ts`)
http.route({ path: "/gateway/comments/email", method: "POST", handler: gatewayCommentEmail });
export const gatewayBotHook = gatewayRoute(gatewayBotHookHandler); // an agent setting, testing or listing a bot's webhook (`manage area`)
http.route({ path: "/gateway/bots/hook", method: "POST", handler: gatewayBotHook });
export const gatewayBotHookTicket = gatewayRoute(gatewayBotHookTicketHandler); // a bot spending its one-time webhook command from its shell
http.route({ path: "/gateway/bots/hook-ticket", method: "POST", handler: gatewayBotHookTicket });
http.route({ path: "/gateway/connect/apps", method: "POST", handler: gatewayConnectApps });

// One email, as the token's person, after they said yes to its exact copy.
export const gatewayPersonEmail = gatewayRoute(personEmail.gatewayPersonEmailHandler, 128_000);

http.route({ path: "/gateway/email/send", method: "POST", handler: gatewayPersonEmail });

// One email saved as a draft in the token's person's Gmail; it reaches nobody.
export const gatewayPersonEmailDraft = gatewayRoute(personEmail.gatewayPersonEmailDraftHandler, 128_000);

http.route({ path: "/gateway/email/draft", method: "POST", handler: gatewayPersonEmailDraft });

// The person's own mail, read live for what their synced notes do not hold.
export const gatewayPersonMailSearch = gatewayRoute(personMail.gatewayPersonMailSearchHandler);
export const gatewayPersonMailRead = gatewayRoute(personMail.gatewayPersonMailReadHandler);

http.route({ path: "/gateway/email/search", method: "POST", handler: gatewayPersonMailSearch });
http.route({ path: "/gateway/email/read", method: "POST", handler: gatewayPersonMailRead });

// One calendar change, as the token's person, after they said yes to it.
export const gatewayCalendarWrite = gatewayRoute(calendarWrite.gatewayCalendarWriteHandler);

http.route({ path: "/gateway/calendar/event", method: "POST", handler: gatewayCalendarWrite });

// One Google Chat message, as the token's person, after they said yes to it; and their spaces, by name.
export const gatewayChatSend = gatewayRoute(googleChat.gatewayChatSendHandler);
export const gatewayChatSpaces = gatewayRoute(googleChat.gatewayChatSpacesHandler);

http.route({ path: "/gateway/chat/send", method: "POST", handler: gatewayChatSend });
http.route({ path: "/gateway/chat/spaces", method: "POST", handler: gatewayChatSpaces });

// The Chat messages written to the token's person lately, read live for Tex's check-ins.
export const gatewayChatRecent = gatewayRoute(googleChatRead.gatewayChatRecentHandler);

http.route({ path: "/gateway/chat/recent", method: "POST", handler: gatewayChatRecent });

// Days of the person's own calendars, read live: nothing of a calendar is copied into notes.
export const gatewayPersonCalendarDays = gatewayRoute(personCalendar.gatewayPersonCalendarDaysHandler);

http.route({ path: "/gateway/calendar/days", method: "POST", handler: gatewayPersonCalendarDays });

export const gatewayFeedback = gatewayRoute(feedback.gatewayFeedbackHandler);

http.route({ path: "/gateway/feedback", method: "POST", handler: gatewayFeedback });

// Tex's review of a finished conversation: scores for everyone, words only where everyone said yes.
http.route({ path: "/gateway/tex-review", method: "POST", handler: gatewayRoute(texReview.gatewayTexReviewHandler) });

export const gatewayLinksList = gatewayRoute(links.gatewayLinksListHandler);

http.route({ path: "/gateway/links/list", method: "POST", handler: gatewayLinksList });

export const gatewayLinksRevoke = gatewayRoute(links.gatewayLinksRevokeHandler);

http.route({ path: "/gateway/links/revoke", method: "POST", handler: gatewayLinksRevoke });

export const gatewayWorkspacesCreate = gatewayRoute(workspaceRoutes.gatewayWorkspacesCreateHandler); // setting a workspace up through an agent: create, lay out, connect Google
export const gatewayWorkspacesLayout = gatewayRoute(workspaceRoutes.gatewayWorkspacesLayoutHandler);
export const gatewayWorkspacesConnectGoogle = gatewayRoute(workspaceRoutes.gatewayWorkspacesConnectGoogleHandler);
export const gatewayWorkspacesInvite = gatewayRoute(workspaceRoutes.gatewayWorkspacesInviteHandler);
export const gatewayWorkspacesInvitations = gatewayRoute(workspaceRoutes.gatewayWorkspacesInvitationsHandler); // the person's own invitations, and their answer (t116)
http.route({ path: "/gateway/workspaces/create", method: "POST", handler: gatewayWorkspacesCreate });
http.route({ path: "/gateway/workspaces/layout", method: "POST", handler: gatewayWorkspacesLayout });
http.route({ path: "/gateway/workspaces/connect-google", method: "POST", handler: gatewayWorkspacesConnectGoogle });
http.route({ path: "/gateway/workspaces/invite", method: "POST", handler: gatewayWorkspacesInvite });
http.route({ path: "/gateway/workspaces/invitations", method: "POST", handler: gatewayWorkspacesInvitations });
http.route({ path: "/gateway/workspaces/members", method: "POST", handler: gatewayRoute(workspaceRoutes.gatewayWorkspacesMembersHandler) }); // an owner's members, through an agent (`functions/gatewayMembers.ts`)
http.route({ path: "/gateway/access/profiles", method: "POST", handler: gatewayRoute(workspaceRoutes.gatewayAccessProfilesHandler) }); // names for a workspace object's members (`functions/accessProfiles.ts`)
http.route({ path: "/gateway/access/mirror", method: "POST", handler: gatewayRoute(workspaceRoutes.gatewayAccessMirrorHandler) }); // Convex written behind an object's access write (`functions/accessMirror.ts`)
http.route({ path: "/gateway/rows/mirror", method: "POST", handler: gatewayRoute(workspaceRoutes.gatewayRowsMirrorHandler) }); // Convex written behind an object's note writes (`functions/objectRowsMirror.ts`)
export const gatewayDreamsStart = gatewayRoute(dreams.gatewayDreamsStartHandler); // Tex's dream now, for the owner's own agent (`lib/dreamNow.ts`)
http.route({ path: "/gateway/dreams/start", method: "POST", handler: gatewayDreamsStart });
for (const [path, handler] of texStyleRoutes.TEX_ROUTES) http.route({ path, method: "POST", handler: gatewayRoute(handler) }); // the agent's chat commands on its own grant, and the Tex page's two calls on the console's (`texCommands.ts`, `texPage.ts`)
export const gatewayAgentIdentity = gatewayRoute(texIdentity.gatewayAgentIdentityHandler); // who is texting Tex (`lib/texIdentity/identity.ts`)
http.route({ path: "/gateway/agent/identity", method: "POST", handler: gatewayAgentIdentity });
http.route({ path: "/gateway/texts/opened", method: "POST", handler: gatewayRoute(texIdentity.gatewayTextsOpenedHandler) }); // a text's session the person object opened (`functions/textingObjects.ts`)
export const gatewayTranscriptionConsent = gatewayRoute(gatewayTranscriptionConsentHandler);
http.route({ path: "/gateway/transcription/consent", method: "POST", handler: gatewayTranscriptionConsent });
/* An agent asks for the person's attention (`lib/attention/ask.ts`); delivered by their check-in row. */
export const gatewayAttentionAsk = gatewayRoute(heartbeats.gatewayAttentionAskHandler);
http.route({ path: "/gateway/attention/ask", method: "POST", handler: gatewayAttentionAsk });
/* Whether the person's own mailboxes are working, for their agents (`lib/mailHealth/`). */
http.route({ path: "/gateway/mail-health", method: "POST", handler: gatewayRoute(mailHealth.gatewayMailHealthHandler) });
http.route({ path: "/gateway/mail-health/raised", method: "POST", handler: gatewayRoute(mailHealth.gatewayMailHealthRaisedHandler) });

/* Gmail push, for the flagged people's mailboxes (`functions/gmailPush.ts`): the gateway's timer and its push route. */
export const gatewayGmailPushMailboxes = gatewayRoute(gmailPush.gatewayGmailPushMailboxesHandler);
export const gatewayGmailPushLanded = gatewayRoute(gmailPush.gatewayGmailPushLandedHandler);
export const gatewayGmailPushRenew = gatewayRoute(gmailPush.gatewayGmailPushRenewHandler);
http.route({ path: "/gateway/gmail-push/mailboxes", method: "POST", handler: gatewayGmailPushMailboxes });
http.route({ path: "/gateway/gmail-push/landed", method: "POST", handler: gatewayGmailPushLanded });
http.route({ path: "/gateway/gmail-push/renew", method: "POST", handler: gatewayGmailPushRenew });

/* A website's status or a publish, for an owner's or editor's agent. */
export const gatewaySite = gatewayRoute(site.gatewaySiteHandler);
http.route({ path: "/gateway/site", method: "POST", handler: gatewaySite });
// A one-time pass for the page-picture browser to open the app as the asking person (`functions/renderPasses.ts`).
export const gatewayRenderPass = gatewayRoute(renderPass.gatewayRenderPassHandler);
http.route({ path: "/gateway/render-pass", method: "POST", handler: gatewayRenderPass });
http.route({ path: "/gateway/usage", method: "POST", handler: gatewayUsage });
http.route({ path: "/gateway/usage/export", method: "POST", handler: gatewayUsageExport });
http.route({ path: "/gateway/search-timing", method: "POST", handler: gatewaySearchTiming });
http.route({ path: "/gateway/search-open", method: "POST", handler: gatewaySearchOpen });

/* The texting assistant: link a phone, and open a session for one text. */
export const agentTextsLink = agentWorkerRoute(agentTexts.agentTextsLinkHandler, "phone");
export const agentTextsSession = agentWorkerRoute(agentTexts.agentTextsSessionHandler, "phone", { developerPhone: true });
http.route({ path: "/agent-texts/link", method: "POST", handler: agentTextsLink });
http.route({ path: "/agent-texts/session", method: "POST", handler: agentTextsSession });
// An in-app chat's session, by user id (`agentTextsAppSessionHandler`): the same grant as a phone's, for the person's own personal workspace.
http.route({ path: "/agent-texts/app-session", method: "POST", handler: agentWorkerRoute(agentTexts.agentTextsAppSessionHandler, "userId") });
export const agentTextsInvite = agentWorkerRoute(agentTexts.agentTextsInviteHandler, "phone");
export const agentTextsUnlink = agentWorkerRoute(agentTexts.agentTextsUnlinkHandler, "phone");
http.route({ path: "/agent-texts/invite", method: "POST", handler: agentTextsInvite });
http.route({ path: "/agent-texts/unlink", method: "POST", handler: agentTextsUnlink });
/* A tagged message or a command in a group chat Tex is in (`functions/textGroups.ts`). */
export const agentTextsGroup = agentWorkerRoute(agentTextGroups.agentTextsGroupHandler, null, { simulatedGroup: true });
http.route({ path: "/agent-texts/group", method: "POST", handler: agentTextsGroup });
/* Decide's daily cap and usage when the gateway asks the judge (staging: the simulator's group once let in), and a group's chosen style. */
http.route({ path: "/agent-texts/decide/gate", method: "POST", handler: agentWorkerRoute(textDecideMeter.agentTextsDecideGateHandler, null, { simulatedGroupRow: true }) });
http.route({ path: "/agent-texts/decide/usage", method: "POST", handler: agentWorkerRoute(textDecideMeter.agentTextsDecideUsageHandler, null, { simulatedGroupRow: true }) });
/* A group chat's own short sign-in, its home alone, for the judge in Tex's Worker (`lib/textGroupHomeSession.ts`). */
http.route({ path: "/agent-texts/group/home-session", method: "POST", handler: agentWorkerRoute(agentTextGroups.agentTextsGroupHomeSessionHandler, null, { simulatedGroupHome: true }) });
http.route({ path: "/agent-texts/group/engagement", method: "POST", handler: agentWorkerRoute(textEngagement.agentTextsGroupEngagementHandler) });
http.route({ path: "/agent-texts/style", method: "POST", handler: agentWorkerRoute(texStyleRoutes.agentTextsStyleHandler, "phone") });
for (const [path, handler] of texStyleRoutes.AGENT_GROUP_ROUTES) http.route({ path, method: "POST", handler: agentWorkerRoute(handler) }); // a group's style, and its name for its home (`textGroupNames.ts`)
/* Facts for a texted yes to sharing with the devs, which Tex keeps (`functions/texReviews.ts` `textsSharingFacts`). */
http.route({ path: "/agent-texts/review-sharing", method: "POST", handler: agentWorkerRoute(texReviewSharing.agentTextsReviewSharingHandler, "phone") });
/* The Lab in Tex's Worker asks who its caller is, their Tex page and the chats shared with developers (`labWho.ts`). */
for (const [path, handler] of LAB_WHO_ROUTES) http.route({ path, method: "POST", handler: agentWorkerRoute(handler, STAGING_LAB_ROUTES.has(path) ? "accessToken" : null) });
http.route({ path: "/agent-texts/lab-export", method: "POST", handler: agentWorkerRoute(retiredLinesExportHandler) }); // retired old-line rows, phones hashed (`retiredLines.ts`)
export const agentTextsSetup = agentWorkerRoute(agentTexts.agentTextsSetupHandler); // never staging Tex's: it set fictional numbers up on production (Dev, 2026-12-07; docs/decisions/app-and-console/test-users.md)
http.route({ path: "/agent-texts/setup", method: "POST", handler: agentTextsSetup });
http.route({ path: "/agent-texts/ready", method: "POST", handler: agentWorkerRoute(agentTexts.agentTextsReadyHandler, "phone") });
http.route({ path: "/agent-texts/gmail", method: "POST", handler: agentWorkerRoute(agentTexts.agentTextsGmailHandler, "phone") });
for (const [path, handler] of vault.AGENT_CARRY_ON_ROUTES) http.route({ path, method: "POST", handler: agentWorkerRoute(handler) }); // a login saved, a browser handed back
http.route({ path: "/agent-texts/phones", method: "POST", handler: agentWorkerRoute(agentTexts.agentTextsPhonesHandler) });
http.route({ path: "/agent-texts/old-line", method: "POST", handler: agentWorkerRoute(agentTexts.agentTextsOldLineHandler) });
// Staff moving chats to the new number one at a time (`functions/texChatMoves.ts`).
http.route({ path: "/agent-texts/moves", method: "POST", handler: agentWorkerRoute(agentTextMoves.agentTextsMovesHandler) });
http.route({ path: "/agent-texts/move-report", method: "POST", handler: agentWorkerRoute(agentTextMoves.agentTextsMoveReportHandler) });
// The picture Tex texts beside a note's link (Tex's `worker/noteCards.ts`).
http.route({ path: "/agent-texts/note-card", method: "POST", handler: agentWorkerRoute(noteCard.agentTextsNoteCardHandler) });

/* Routines and Tex's nightly dreams: what is due now, and how each went (a code, never text). */
export const agentRoutinesDue = agentWorkerRoute(routines.agentRoutinesDueHandler);
export const agentRoutinesResult = agentWorkerRoute(routines.agentRoutinesResultHandler);
http.route({ path: "/agent-texts/routines/due", method: "POST", handler: agentRoutinesDue });
http.route({ path: "/agent-texts/routines/result", method: "POST", handler: agentRoutinesResult });
// Tex in mail: a person's waiting runs, each with a texting session of theirs (`functions/texMail.ts`).
http.route({ path: "/agent-texts/mail-runs/due", method: "POST", handler: agentWorkerRoute(noteMail.agentTexMailDueHandler) });
/* Tex's own jobs on Tex's own schedule (`functions/texJobGrants.ts`): a grant when one is due, its end, who has a linked phone, whose one is. */
http.route({ path: "/agent-texts/jobs/grant", method: "POST", handler: agentWorkerRoute(texJobGrants.agentJobGrantHandler, "userId") });
http.route({ path: "/agent-texts/jobs/end", method: "POST", handler: agentWorkerRoute(texJobGrants.agentJobEndHandler, "userId") });
http.route({ path: "/agent-texts/jobs/linked", method: "POST", handler: agentWorkerRoute(texJobGrants.agentJobLinkedHandler) });
http.route({ path: "/agent-texts/jobs/person", method: "POST", handler: agentWorkerRoute(texJobGrants.agentJobPersonHandler, "phone", { developerPhone: true }) });

/* A person's own computer, paired for Tex (`docs/decisions/texting-assistant.md`), a bot's helpers, and a person's own onboarding state for their Tex (`texOnboarding.ts`). */
for (const [path, handler] of [...TEX_MACHINE_GATEWAY_ROUTES, ...BOT_HELPER_GATEWAY_ROUTES, ...TEX_ONBOARDING_GATEWAY_ROUTES, ...sessions.STAGING_PERSONA_GATEWAY_ROUTES]) http.route({ path, method: "POST", handler: gatewayRoute(handler) });

export default withOneSignInRoutes(http); // with sign-in step 3's Google round trip, 404 unless CONTEXT_ONE_SIGNIN is on
