/**
 * `route` — every HTTP request to the gateway, in one function whose ORDER of
 * checks is the security boundary (origin, well-known, OAuth, the transport
 * and its session, then each surface). Moved verbatim out of `index.js`; it
 * is one statement, so a pure move cannot make this file shorter.
 */

import { BOT_HOOK_PATH, handleBotHookUpload } from "./botHookUpload.js";
import { BOT_HELPER_PATH, handleBotHelperClaim } from "./botHelperClaim.js";
import { MACHINE_PATHS, handleMachines } from "../machines/routes.js";
import { handleLoginOut, LOGIN_OUT_PATH } from "./loginOut.js";
import { DEVICE_PATHS, handleDeviceWorkspace } from "./deviceWorkspace.js";
import { MAC_SOCKET_PATH, handleMacSocket } from "../communications/macLink.js";
import { MACHINE_JOB_PATHS, handleMachineJob } from "../machines/jobRoutes.js";
import { MACHINE_APP_PATHS, handleMachineApp } from "../machines/appRoutes.js";
import { openaiAppsChallengeResponse } from "./openaiAppsChallenge.js";
import { SHOPIFY_WEBHOOK_PATH, shopifyWebhookResponse } from "../data/connect/shopifyApp.js";
import { SHOPIFY_INSTALL_PATH, SHOPIFY_RETURN_PATH, shopifyInstallResponse } from "../data/connect/shopifyInstall.js";
import { actorFor, contextsFor } from "../context/identity.js";
import { attachLinkCalls, matchWellKnown } from "./routing.js";
import { decorateRequestStore } from "./requestStore.js";
import { armSharingJudge, serveMcp } from "./mcpRoute.js";
import {
  authorizationServerMetadata,
  forbiddenResponse,
  handleAuthorize,
  handleRegister,
  handleRevoke,
  handleToken,
  protectedResourceMetadata,
  publicOrigin,
  unauthorizedResponse,
} from "../oauth.js";
import { isRetiredTokenPath, resolvePresentedSession, retiredTokenPathResponse } from "./presentedToken.js";
import { attachPinnedDoors } from "./pinnedDoors.js";
import { attachContextOpener, onceEach } from "./contextOpener.js";
import {
  hasScope,
  SCOPE_CAPTURE,
  SCOPE_READ,
  SCOPE_WRITE,
  sessionForContext,
  SessionRefusal,
  splitWorkspacePath,
  StorageUnavailable,
  storeForSession,
} from "../session.js";
import { noStorageWords } from "./ownMac.js";
import { corsResponse, json, RETRY_AFTER } from "./responses.js";
import { createControlPlane } from "../controlPlane.js";
import { enforceOrigin, isTransportPath } from "../origin.js";
import { APP_ROUTES } from "./appRoutes.js";
import { handleMessagesBackup, isMessagesBackupPath, isMessagesBackupRead, messagesBackupRefusal } from "../communications/messagesBackup.js";
import { MESSAGES_BACKUP_LOG_ROUTE, handleMessagesBackupFileRead, handleMessagesBackupLog } from "../communications/messagesBackupRead.js";
import { handleMessagesBackupFile } from "../communications/messagesBackupFiles.js";
import { MESSAGES_BACKUP_ROUTE, parseFileRoute } from "../../../../packages/communications/src/backup.js";
import { handleTexComputer, TEX_COMPUTER_PATHS } from "./texComputer.js";
import { handleTexPage, TEX_PAGE_PATHS } from "./texPage/serve.js";
import { APP_SEARCH_PATH, handleAppSearch } from "./appSearch.js";
import { APP_TIMINGS_PATH, handleAppTimings } from "../observability/appTimings.js";
import { handleTexPageLive, TEX_PAGE_SOCKET_PATH } from "./texPage/live.js";
import { ACCESS_SOCKET_PATH, handleAccess, handleAgentActivity, handlePresence, handleTree, TREE_SOCKET_PATH } from "../live/presenceRoute.js";
import { handleCollaboration } from "../live/collaborationRoute.js";
import { handleLocalCollaboration, isLocal } from "../live/localTyping.js";
import { recordPersonSheetRead } from "../data/sync/sheetReads.js";
import { handleNoteRead, NOTE_READ_PATH } from "../live/noteReadRoute.js";
import { handleNoteReadMany, NOTE_READ_MANY_PATH } from "../live/noteReadManyRoute.js";
import { handleNoteWrite, NOTE_WRITE_PATH } from "../live/noteWriteRoute.js";
import { handleNoteVisibility, NOTE_VISIBILITY_PATH } from "../live/noteVisibilityRoute.js";
import { FOLDER_NOTES_PATH, handleFolderNotes } from "../live/folderNotesRoute.js";
import { INDEX_PATH, handleIndex } from "../apps/indexes.js";
import { PROJECT_LIST_PATH, handleProjectList } from "../live/projectListRoute.js";
import { handleTrashList, TRASH_LIST_PATH } from "../live/trashListRoute.js";
import { BOT_STORES_PATH, handleBotStores } from "../live/botStoresRoute.js";
import { handleTreeManifest, TREE_MANIFEST_PATH } from "../live/treeManifestRoute.js";
import { PHONES_PATH, handlePhones } from "../live/phonesRoute.js";
import { MAIL_NOTES_PATH, askMailAhead, handleMailNotes } from "../live/mailNotesRoute.js";
import { ATTACHMENT_PATH, handleAttachment } from "../live/attachmentRoute.js";
import { startLaps } from "../live/laps.js";
import { tidyMailBehind } from "../live/mailTidy.js";
import { MAIL_SOCKET_PATH, handleMailSocket } from "../live/mailSocketRoute.js";
import { METRICS_PATH, handleMetrics } from "../live/metricsRoute.js";
import { SEAT_PATH, handleSeat } from "../live/seatRoute.js";
import { handleLiveTicket, LIVE_TICKET_PATH } from "../live/ticket.js";
import { FILE_OP_PATHS, handleFileOp } from "../live/fileOpsRoute.js";
import { handleInbox } from "../ingestion/inboxRoute.js";
import {
  handleMeetings,
  isMeetingPath,
  matchMeetingRoute,
  meetingScopeRefusal,
  scopeForMeetingRequest,
} from "../meetings/ingest.js";
import { MEETING_SUMMARY_PATH, handleMeetingSummary } from "../meetings/summarize.js";
import { publishMeetingNote, resolveMeetingNotePath } from "../meetings/notes.js";
import { transcriptionForwarder } from "../ingestion/transcription.js";
import { PINNED_CONTEXT_NAME } from "../orient/globalNote.js";
import { readSummarySetup } from "../meetings/summarySetup.js";
import { handleTryItDoor, TRY_IT_PATH } from "./tryItDoor.js";
import { FEEDBACK_SHARING_PATH, LINE_ROUTES_PATH, STAFF_DATA_PATH, handleFeedbackSharing, handleTexLineRoutes, handleTexStaffData } from "./texStaffDataDoor.js";
import { withSearchPassesHeld } from "../search/heldPasses.js";
import { MOVER_PAGE_PATH, handleMoverPage } from "../moves/mover.js";
import { TEX_STORE_PATH, handleTexStoreDoor } from "../texStore/door.js";
import { THREADS_BACKFILL_PATH, handleThreadsBackfill } from "./threadsBackfillDoor.js";
import { WORKSPACE_STORE_PATH, handleWorkspaceStoreDoor } from "../workspaceStore/door.js";
import { SEARCH_STORE_WIPE_PATH, TEXTS_ERASE_PATH, handleSearchStoreWipe, handleTextsErase } from "../searchStoreDoor.js";
import { ALERT_PICTURE_PATH, handleAlertPicture } from "../live/alertPicture.js";
import { SITE_PICTURE_PATH, handleSitePicture } from "./sitePicture.js";
import { SHARE_PATHS, handleShareLinks } from "./shareLinks.js";
import { IMAGE_UPLOAD_PATH, handleImageUpload } from "../notes/imageUploads.js";
import { CREDIT_REST_PATH, handleCreditRest } from "../models/creditRest.js";
import { handleSearchTestSet, isSearchTestSetPath } from "../search/testSet/door.js";
import { RED_MAIN_PATH, handleRedMain } from "../redMain/door.js";
import { isTexEvalPath, passToTexEval } from "./texEvalPass.js";
import { BENCH_PATH, handleBench } from "../searchBench/route.js";
import { handleBenchWorld, isWorldPath } from "../benchWorld/route.js";
import { setBenchGateway } from "../searchBench/plans.js";
import { landingResponse } from "./landing.js";
import { GMAIL_PUSH_PATH, handleGmailPush } from "../gmailPush/receive.js";
import { HEALTH_PATH, handleHealth } from "./health.js";

// A bench runner object asks its searches through this handler (`searchBench/plans.js`).
setBenchGateway((request, env, ctx) => route(request, env, ctx));

export async function route(request, env, ctx) {
    const url = new URL(request.url);

    // The deploy order's wait (`http/health.js`): a commit and a contract version, nothing read from a workspace.
    if (url.pathname === HEALTH_PATH) return handleHealth(request, env);
    // Gmail push's Pub/Sub delivery (`gmailPush/receive.js`): its own OIDC token is the whole authority, so no selector is read.
    if (url.pathname === GMAIL_PUSH_PATH) return await handleGmailPush(request, env, ctx);
    // The control plane's own call to the mover, on the raw path so no workspace selector is ever read off it.
    // It takes no person's token: the gateway secret and a ticket the control plane minted (`moves/mover.js`).
    if (url.pathname === MOVER_PAGE_PATH) return await handleMoverPage(request, env);
    // The control plane reaching Tex's notes (`texStore/door.js`) or a workspace object (`workspaceStore/door.js`), the same way.
    if (url.pathname === TEX_STORE_PATH) return await handleTexStoreDoor(request, env);
    if (url.pathname === WORKSPACE_STORE_PATH) return await handleWorkspaceStoreDoor(request, env);
    // The control plane wiping a deleted workspace's SearchStore copy (`searchStoreDoor.js`, SUPA-461 R4).
    if (url.pathname === SEARCH_STORE_WIPE_PATH) return await handleSearchStoreWipe(request, env);
    if (url.pathname === TEXTS_ERASE_PATH) return await handleTextsErase(request, env);
    // The control plane replaying a chat's old texts into its conversations (`threadsBackfillDoor.js`, the replay in Tex's Worker), the same way.
    if (url.pathname === THREADS_BACKFILL_PATH) return await handleThreadsBackfill(request, env);
    // An upload link's PUT (`notes/imageUploads.js`): no person's token and no
    // workspace selector; the ticket in its header is the whole authority.
    if (url.pathname === IMAGE_UPLOAD_PATH) return await handleImageUpload(request, env);
    if (url.pathname === ALERT_PICTURE_PATH) return await handleAlertPicture(request, env);
    // A published page's picture, asked for by the router (`http/sitePicture.js`): the page is the whole authority.
    if (url.pathname === SITE_PICTURE_PATH) return await handleSitePicture(request, env);
    // What a share link opens and how it looks (`http/shareLinks.js`): the link is the whole authority.
    if (SHARE_PATHS.has(url.pathname)) return await handleShareLinks(request, env, url.pathname);
    // A bot's webhook header, sent from its shell with a one-time ticket (`http/botHookUpload.js`), the same way.
    if (url.pathname === BOT_HOOK_PATH) return await handleBotHookUpload(request, env);
    // A bot's helper's config, claimed from the bot's shell with the one-time ticket start_helper gave (`http/botHelperClaim.js`).
    if (url.pathname === BOT_HELPER_PATH) return await handleBotHelperClaim(request, env);
    // The benchmark runner's view of which payer's credit is spent (`models/creditRest.js`). The gateway token is the
    // whole authority. It is matched before a workspace is read off the path.
    if (url.pathname === CREDIT_REST_PATH) return await handleCreditRest(request, env);
    // The search Test Set (`search/testSet/door.js`): main's search workflows by GitHub OIDC, the counts to anyone.
    if (isSearchTestSetPath(url.pathname)) return await handleSearchTestSet(request, env);
    // The mail when main's full checks fail (`redMain/door.js`): main's revert workflow, by GitHub OIDC.
    if (url.pathname === RED_MAIN_PATH) return await handleRedMain(request, env);
    if (isTexEvalPath(url.pathname)) return await passToTexEval(request, env);
    // Shopify's privacy webhooks for Context's public app: no person's token, Shopify's signature with the app's
    // secret is the whole authority (`data/connect/shopifyApp.js`). Matched before a workspace is read off the path.
    if (url.pathname === SHOPIFY_WEBHOOK_PATH) return await shopifyWebhookResponse(request, env);
    // The app's Shopify install and callback pages, before anyone is signed in: Shopify's signature over the query,
    // with the app's secret, is the whole authority (`data/connect/shopifyInstall.js`).
    if (url.pathname === SHOPIFY_INSTALL_PATH || url.pathname === SHOPIFY_RETURN_PATH) return await shopifyInstallResponse(request, env);

    const origin = publicOrigin(request, env);

    // The workspace selector comes off the front first, so every route below
    // sees the same path whether or not the caller named a context. The slug
    // selects; it never authorizes. See splitWorkspacePath.
    //
    // Meeting ingestion used to be lifted out of this line — `isMeetingPath` on
    // the raw pathname, before the selector — because `meetings` was not one of
    // `workspacePath.js`'s RESERVED_FIRST_SEGMENTS, so `POST /meetings/sessions` read
    // as a workspace called "meetings" selecting the path `/sessions`. That was
    // one route defending itself against a list it was missing from, and it left
    // the actual hole open: the name was still claimable, in a namespace where a
    // name is also a mailbox on the apex. `meetings` is in that list now, and in
    // the control plane's RESERVED_NAMES beside it, so this needs no exception.
    const { slug, path: afterSlug } = splitWorkspacePath(url.pathname);

    // The token-in-URL fallback (`/t/<token>/...`, `/@slug/t/<token>/...`)
    // predates OAuth and is retired (the owner, 2026-11-05;
    // docs/decisions/gateway-protocol/token-transport.md). It is refused here,
    // before the origin check and before any session is resolved, so the
    // token is never looked up and never sent to the control plane, and the
    // answer is the same bytes whatever the token.
    //
    // The live sockets were the last exception; they open on one-use tickets
    // now (`live/ticket.js`), so no route reads a token in the URL.
    const path = afterSlug;
    const pathToken = null;
    if (isRetiredTokenPath(path)) return retiredTokenPathResponse();

    // MCP says a server MUST validate `Origin` on the Streamable HTTP
    // transport, to stop a page in a victim's browser from reaching an
    // authenticated endpoint by DNS rebinding. See `src/origin.js` for what
    // counts as valid — in particular that *absence* is not an attack signal
    // and `null` is not absence.
    //
    // It runs here, above the method dispatch and above every auth path, for
    // two reasons: the preflight is refused on the same terms as the request it
    // precedes, and the refusal is produced before any token, slug, or control
    // plane answer exists to vary it.
    //
    // The meeting routes are guarded on the same terms. They are authenticated,
    // state-changing and reachable from a browser, which is the whole of
    // `isTransportPath`'s reasoning about `/inbox` — and the list itself lives
    // in `origin.js`, so this asks the question here rather than editing
    // another module's idea of what speaks the MCP transport.
    if (isTransportPath(path) || isMeetingPath(path) || path === MEETING_SUMMARY_PATH || isMessagesBackupPath(path) || DEVICE_PATHS.has(path) || path === MAC_SOCKET_PATH || MACHINE_PATHS.has(path) || path === LOGIN_OUT_PATH) {
      const refusal = enforceOrigin(request, env);
      if (refusal) return refusal;
    }

    // A run's request on its way out of its person's computer, whatever its method (`loginOut.js`): signed by that
    // computer, and never a browser's, so an OPTIONS here is the run's own and not a preflight.
    if (path === LOGIN_OUT_PATH && !slug) return await handleLoginOut(request, env);

    if (request.method === "OPTIONS") return corsResponse();

    // The staff console's Tex figures, answered by Tex's Worker (`texStaffDataDoor.js`). The bearer is the person's
    // control-plane sign-in, which Tex checks; it is no grant, so it is matched before any session is resolved.
    if (path === STAFF_DATA_PATH && !slug) return await handleTexStaffData(request, env);
    // Staff switching a Tex chat between production and staging, the same sign-in door (`texStaffDataDoor.js`).
    if (path === LINE_ROUTES_PATH && !slug) return await handleTexLineRoutes(request, env);

    const challenge = openaiAppsChallengeResponse(request, env, { slug, path });
    if (challenge) return challenge;

    const wellKnown = matchWellKnown(path);
    if (wellKnown) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(null, { status: 405 });
      }
      if (wellKnown.kind === "authorization-server") {
        return authorizationServerMetadata(origin, env.APP_ORIGIN);
      }
      // A client that was handed `https://host/@seyi/mcp` probes
      // `/.well-known/oauth-protected-resource/@seyi/mcp` before the root form,
      // so the slug can arrive in the prefix or in the suffix. Either way it
      // describes the same resource.
      const resourcePath = ["/mcp/chatgpt/v2", "/mcp/chatgpt"].find(
        (resource) => path === "/.well-known/oauth-protected-resource" + resource
      ) ?? null;
      return protectedResourceMetadata(origin, slug || wellKnown.slug, resourcePath);
    }

    if (path.startsWith("/oauth/")) {
      const controlPlane = createControlPlane(env);
      try {
        if (path === "/oauth/register" && request.method === "POST") {
          return await handleRegister(request, env, controlPlane);
        }
        if (path === "/oauth/authorize" && request.method === "GET") {
          return await handleAuthorize(request, env, controlPlane, { origin, slug });
        }
        if (path === "/oauth/token" && request.method === "POST") {
          return await handleToken(request, env, controlPlane, { origin, slug });
        }
        if (path === "/oauth/revoke" && request.method === "POST") {
          return await handleRevoke(request, env, controlPlane);
        }
      } catch {
        // Never relay a control-plane failure verbatim: its text is written for
        // operators and the caller is an AI client on the open internet.
        return json({ error: "server_error" }, 503);
      }
      return new Response(null, { status: 405 });
    }

    // Bench worlds (`benchWorld/route.js`): invented workspaces and people for Tex's replay, in the bench's environment.
    if (isWorldPath(path) && !slug) return await handleBenchWorld(request, env, ctx, { origin, gateway: (inner, benchEnv) => route(inner, benchEnv, ctx) });
    // The standing search bench objects (`searchBench/route.js`): public benchmark notes, searched here in the bench's own environment.
    if (path === BENCH_PATH && !slug) return await handleBench(request, env, ctx, { gateway: (inner, benchEnv) => route(inner, benchEnv, ctx) });

    // Who else is in this note. Its own branch rather than a line in the block
    // below, because it is the one authenticated route that is a GET, answers
    // 101 rather than JSON, and needs no queue, no usage counter and no search
    // budget — it never reads a note and never writes one.
    if (path === "/presence") return await handlePresence(request, env, { slug, pathToken, origin });
    // A one-use ticket for one of the sockets here, so none of them carries a token (`live/ticket.js`).
    if (path === LIVE_TICKET_PATH) return await handleLiveTicket(request, env, { slug, pathToken, origin });
    // The app's live file tree and access screens from the objects (`live/treeRoute.js`, `live/accessRoute.js`): sockets, likewise.
    // Agent Mail's live update (`live/mailSocketRoute.js`): a socket, likewise.
    if (path === MAIL_SOCKET_PATH) return await handleMailSocket(request, env, { slug, pathToken, origin });
    if (path === TREE_SOCKET_PATH || path === ACCESS_SOCKET_PATH) return await (path === TREE_SOCKET_PATH ? handleTree : handleAccess)(request, env, { slug, pathToken, origin });

    // Which notes agents touched lately, for the console's file tree. Its own
    // branch for the reasons `/presence` has one: a GET that reads no note,
    // writes nothing, and needs no queue, usage counter or search budget.
    if (path === "/agent-activity") {
      return await handleAgentActivity(request, env, { slug, pathToken, origin, ctx });
    }

    // The person's own look at Tex's browser, for the app's `/tex/@<handle>`
    // page. Its own branch for the reasons `/presence` has one: it reads no
    // note, writes nothing and needs no store. It takes a header token only.
    if (TEX_COMPUTER_PATHS.has(path)) {
      return await handleTexComputer(request, env, { path, origin });
    }
    // The Tex page's socket, held by the chat's Tex object (`texPage/live.js`): a GET answering 101, as `/presence`.
    if (path === TEX_PAGE_SOCKET_PATH) return await handleTexPageLive(request, env, { slug, pathToken, origin });

    // A person's own computers: pairing and the runner's socket (`machines/routes.js`). Their own grant, not a session.
    if (MACHINE_PATHS.has(path)) return await handleMachines(request, env, { path, origin });
    if (DEVICE_PATHS.has(path)) return await handleDeviceWorkspace(request, env, { path, slug, origin });
    // The person's Mac, asked for its Messages while it is online (`communications/macLink.js`).
    if (path === MAC_SOCKET_PATH) return await handleMacSocket(request, env, { slug, origin });

    // The MCP transport: every step timed by the MCP entry point (`mcpRoute.js`).
    if (path === "/mcp" || path === "/mcp/chatgpt" || path === "/mcp/chatgpt/v2") return await serveMcp(request, env, ctx, { slug, origin });

    // A meeting route resolves a session exactly as `/mcp` does — same token,
    // same grant, same clamps — so it shares this block rather than growing a
    // second copy of it. What it does not share is the method: the contract
    // reads a session back over GET, so the POST-only gate below is asked of
    // the MCP transport paths only, and `handleMeetings` answers a wrong method
    // with a meeting error naming the route.
    const meetingRoute = matchMeetingRoute(path);
    const summaryRoute = path === MEETING_SUMMARY_PATH;
    // The app's own routes (`appRoutes.js`): what the egress gate is holding,
    // and what a card in Messages shows. Each is read over GET, so the
    // POST-only gate below is not asked of them either.
    const appRoute = APP_ROUTES.get(path);
    // The Tex page (`texPage/serve.js`): POST, the console's own client, reading through the tool door.
    const texPageRoute = TEX_PAGE_PATHS.has(path);
    // The Mac app's Messages backup (`communications/messagesBackup.js`): a
    // batch, or one file. A path under the file route that is not one is
    // still this route, refused below rather than read as anything else.
    const messagesBackupRoute = isMessagesBackupPath(path);
    // The app's trash and restore, answered by the workspace's object (`live/fileOpsRoute.js`).
    const fileOpRoute = FILE_OP_PATHS.has(path);
    // The app opening a note, read in the workspace's object (`live/noteReadRoute.js`).
    const noteReadRoute = path === NOTE_READ_PATH;
    // The app's batch reads (its offline copy, a folder List), read in the workspace's object (`live/noteReadManyRoute.js`).
    const noteReadManyRoute = path === NOTE_READ_MANY_PATH;
    // The app saving a whole note, written into the workspace's object (`live/noteWriteRoute.js`).
    const noteWriteRoute = path === NOTE_WRITE_PATH;
    // The app changing a note's visibility, decided by the workspace's object (`live/noteVisibilityRoute.js`).
    const noteVisibilityRoute = path === NOTE_VISIBILITY_PATH;
    // A folder page's notes and their front matter, from the workspace's object (`live/folderNotesRoute.js`).
    const folderNotesRoute = path === FOLDER_NOTES_PATH;
    // Every project the reader may see, wherever it sits, for the Projects List (`live/projectListRoute.js`).
    const projectListRoute = path === PROJECT_LIST_PATH || path === INDEX_PATH;
    // The console's Trash list, from the workspace's object (`live/trashListRoute.js`).
    const trashListRoute = path === TRASH_LIST_PATH;
    // The bots' own chats, for Download as folders (`live/botStoresRoute.js`).
    const botStoresRoute = path === BOT_STORES_PATH;
    // The file panel's whole-tree walk, from the workspace's object (`live/treeManifestRoute.js`).
    const treeManifestRoute = path === TREE_MANIFEST_PATH;
    // The Mail page's notes: every note with mail the reader may see, from the workspace's object (`live/mailNotesRoute.js`).
    const mailNotesRoute = path === MAIL_NOTES_PATH;
    // A file attached to a message on Agent Mail, stored or opened (`live/attachmentRoute.js`).
    const attachmentRoute = path === ATTACHMENT_PATH;
    // The Areas page's metric readings, worked out from the sheets the reader may read (`live/metricsRoute.js`).
    const metricsRoute = path === METRICS_PATH;
    // The bots page's delegate bar: the reader's own seat, read and set through `personSeat.js` (`live/seatRoute.js`).
    const seatRoute = path === SEAT_PATH;
    // Alerts on the person's phone: turned on and off, and where a tapped one goes (`live/phonesRoute.js`).
    const phonesRoute = path === PHONES_PATH;
    if (
      summaryRoute ||
      path === "/inbox" ||
      path === "/agent/try" ||
      path === FEEDBACK_SHARING_PATH ||
      path === APP_SEARCH_PATH ||
      path === APP_TIMINGS_PATH ||
      MACHINE_JOB_PATHS.has(path) ||
      MACHINE_APP_PATHS.has(path) ||
      path === "/collaboration" ||
      fileOpRoute ||
      noteReadRoute ||
      noteReadManyRoute ||
      noteWriteRoute ||
      noteVisibilityRoute ||
      folderNotesRoute ||
      projectListRoute ||
      trashListRoute ||
      botStoresRoute ||
      treeManifestRoute ||
      mailNotesRoute ||
      attachmentRoute ||
      metricsRoute ||
      seatRoute ||
      phonesRoute ||
      appRoute ||
      texPageRoute ||
      messagesBackupRoute ||
      meetingRoute
    ) {
      const backupRead = messagesBackupRoute && isMessagesBackupRead(path, request.method);
      if (!meetingRoute && !appRoute && !backupRead && request.method !== "POST") return new Response(null, { status: 405 });
      const controlPlane = createControlPlane(env);
      const laps = startLaps();
      let session;
      try {
        session = await resolvePresentedSession(request, { pathToken: null, path, slug, controlPlane });
        laps.lap("session");
      } catch (error) {
        if (!(error instanceof SessionRefusal)) throw error;
        // A 403 from workspace selection deliberately drops the slug from its
        // challenge, so the refusal for "a real context you cannot reach" is
        // byte-identical to the one for a name nobody has ever registered.
        // Echoing it back would make the challenge header itself the oracle the
        // status code was careful not to be.
        return error.status === 403
          ? forbiddenResponse(origin, null, error)
          : unauthorizedResponse(origin, slug, error);
      }

      // The sharing judge (the owner, 2026-10-18): a call that lets more people
      // see something runs when the person's own words ask for it, read by a
      // small model (`privacy/judge.js`). Off unless set; on with no model, it
      // holds every such call (`armSharingJudge`).
      armSharingJudge(session, env);

      // A meeting write is a write, and it is checked here — before a store
      // exists and before any lookup — so the refusal is decided without
      // reading anything and therefore discloses nothing about what this
      // context holds. `hasScope` reads the already-clamped set, so a `member`
      // of somebody else's workspace is refused by their role and not only by the
      // grant.
      // A summary is written into the note, so it needs write like any edit.
      // `/approvals` needs only read. Answering an approval releases a write,
      // but the release is replayed through `callToolForSession`, which checks
      // write against the workspace the call actually lands in: this
      // connection's default workspace may clamp the person to `member` where
      // they are an `editor` in the one they asked to write into. Clamping
      // the route here would 403 them there, and they could never approve it.
      // `/files/write` needs only read here: a member named to edit one note saves that one (`privacy/noteEdit.js`).
      const needed = summaryRoute || messagesBackupRoute || fileOpRoute || noteVisibilityRoute
        ? SCOPE_WRITE
        : appRoute
        ? SCOPE_READ
        : meetingRoute
        ? scopeForMeetingRequest(request.method)
        : path === "/inbox"
          ? SCOPE_CAPTURE
          : SCOPE_READ;
      if (!hasScope(session, needed)) {
        // A meeting client is owed one of the contract's error codes, not the
        // OAuth challenge the MCP transport answers with; it names the one
        // missing scope for the same incremental-consent reason.
        if (meetingRoute || summaryRoute) return meetingScopeRefusal(needed);
        return forbiddenResponse(origin, null, {
          description: `This connection does not hold the ${needed} scope.`,
          // Incremental consent: name the one scope that was missing, so the
          // client can re-authorize for it rather than for everything.
          scope: [needed],
        });
      }

      // Owner, personal workspace, private tier: decided before a store opens.
      if (messagesBackupRoute) {
        const refusal = messagesBackupRefusal(session, slug);
        if (refusal) return refusal;
      }

      // How long the app made people wait (`observability/appTimings.js`): no note is read, so no store is opened.
      if (path === APP_TIMINGS_PATH) return handleAppTimings(request, env, session);

      // A person's phones are in their own object, not this session's own store, so none is opened.
      if (phonesRoute) return handlePhones(request, session, { env });

      // A note on somebody's own computer has no store here: that computer keeps its shared document (`live/localTyping.js`).
      if (path === "/collaboration" && isLocal(session)) return await handleLocalCollaboration(request, env, session, ctx);

      // A tool call that names another workspace opens it beside this one, not after (`contextOpener.js`).
      const openOnce = onceEach((target) => storeForSession(target, env, controlPlane));
      let store;
      try {
        if (mailNotesRoute) await askMailAhead(request, session, env);
        store = await storeForSession(session, env, controlPlane);
        laps.lap("store");
      } catch (error) {
        if (!(error instanceof StorageUnavailable)) throw error;
        // Authenticated, but this workspace has no bucket we can reach. A
        // refusal, never a fallback: there is no other store to serve from and
        // reaching for one would be the cross-tenant bug itself.
        // `not bound` stays 503. Convex answers `{ binding: null }` on HTTP 200 for an unknown token and for a
        // workspace with no bucket, the same bytes (`credentials.ts`), so it is not a definite auth result.
        // 401 would make the Tex page and the machines list drop a live token and call again. Retry-After is
        // what an HTTP client can honor; the app's own poll does not read it.
        if (error.reason === "not bound") {
          console.error(JSON.stringify({
            event: "storage_not_bound",
            path,
            upstream: Number.isInteger(error.upstream) ? error.upstream : null,
            code: typeof error.code === "string" && /^[a-z0-9_]{1,40}$/.test(error.code) ? error.code : null,
            ms: Number.isFinite(error.ms) ? error.ms : null,
          }));
        }
        return json(
          {
            error: "storage_unavailable",
            error_description: noStorageWords(session),
          },
          503,
          RETRY_AFTER,
        );
      }

      decorateRequestStore(store, { session, env, controlPlane, ctx, request, origin });

      if (path === "/collaboration") {
        store.actor = actorFor(session);
        return handleCollaboration(request, store, session, origin);
      }
      if (fileOpRoute) {
        // A move is recorded, and told to open editors, as this person's (`live/moveFollow.js`).
        store.actor = actorFor(session);
        return handleFileOp(request, path, store, session);
      }
      if (noteVisibilityRoute) return handleNoteVisibility(request, store, session);
      if (noteReadRoute) {
        // A Shopify source's sheet keeps a log of who opened it (`data/sync/sheetReads.js`).
        store.actor = actorFor(session);
        return handleNoteRead(request, store, session, { onRead: recordPersonSheetRead });
      }
      if (noteReadManyRoute) return handleNoteReadMany(request, store, session);
      if (folderNotesRoute) return handleFolderNotes(request, store, session, env?.CONTEXT_PROJECT_INDEX);
      if (projectListRoute) {
        store.actor = actorFor(session);
        if (path === INDEX_PATH) return handleIndex(request, store, session, env);
        return handleProjectList(request, store, session, Date.now(), env?.CONTEXT_PROJECT_INDEX);
      }
      if (trashListRoute) return handleTrashList(request, store, session);
      if (botStoresRoute) return handleBotStores(request, store, session);
      if (treeManifestRoute) return handleTreeManifest(request, store, session);
      if (mailNotesRoute) {
        const answer = handleMailNotes(request, store, session, laps);
        // Behind an owner's page, a few old threads leave their notes (off unless its switch is on).
        tidyMailBehind(answer, store, session);
        return answer;
      }
      if (attachmentRoute) return handleAttachment(request, store, session);
      if (metricsRoute) return handleMetrics(request, store, session, ctx);
      if (seatRoute) {
        // The seat is the session's own person's (`personSeat.js` reads who from the actor).
        store.actor = actorFor(session);
        return handleSeat(request, store, session);
      }
      if (noteWriteRoute) {
        // The save's change is recorded as this person's, from the app (`activity/record.js`).
        store.actor = actorFor(session);
        return handleNoteWrite(request, store, session);
      }

      // Capture is anchored to the context its grant was approved for, so the
      // inbox store is built without the opener at all rather than with one
      // nothing calls. That makes "a capture-only credential reaches exactly
      // one context" structural instead of a sentence someone has to keep true.
      if (path === "/inbox") return handleInbox(request, env, store, session);

      // Meetings are anchored to the context the request addressed, for the
      // reason capture is: the store is built without an opener, so a recorder
      // left running on a laptop reaches exactly one context and a meeting
      // cannot be filed into a workspace the URL did not name. The acting identity
      // rides on the store so the audit line for a written meeting says who,
      // and not merely at what tier.
      if (summaryRoute) {
        store.actor = actorFor(session);
        // The summary's own setup note is the one other thing this route reads:
        // `@context-lc ai/production/meeting-summaries.md`, through the
        // caller's own membership and clearance there, opened only for that
        // read. The meeting's store itself still opens nothing.
        const readSetup = () =>
          readSummarySetup({
            contexts: contextsFor(session),
            openPinned: async () => {
              const target = sessionForContext(session, PINNED_CONTEXT_NAME);
              return { session: target, store: await storeForSession(target, env, controlPlane) };
            },
          });
        return handleMeetingSummary(request, store, session, { controlPlane, env, readSetup });
      }

      if (meetingRoute) {
        store.actor = actorFor(session);
        return handleMeetings(request, path, store, session, {
          publishNote: publishMeetingNote,
          // `null` on a deployment with no transcription configured, which is
          // the ordinary state of a self-hosted install and answers 501 rather
          // than pretending. See `meetings/transcribe.js`.
          transcribe: transcriptionForwarder(env),
          transcriptionConsent: () => controlPlane.transcriptionConsent(session.accessToken, session.workspaceId), // transcription-consent.md
          // M1: resolve a session's note by id when its stored path has moved.
          // See `resolveMeetingNotePath`'s own header for why this lives here
          // rather than in `meetings/ingest.js`.
          resolveNotePath: resolveMeetingNotePath,
        });
      }

      // Other contexts, each opened at most once this request (`contextOpener.js`).
      attachContextOpener(store, session, { env, controlPlane, origin, openOnce, pinnedName: PINNED_CONTEXT_NAME });
      // A group chat's turn reads Tex's setup in the pin it may not otherwise address, and keeps its home there.
      attachPinnedDoors(store, session, (sibling) => storeForSession(sibling, env, controlPlane), (opened, sibling) => attachLinkCalls(opened, sibling, controlPlane, env));

      // The console's Try it box (`tryItDoor.js`; the try runs in Tex's Worker): one read-only turn on a
      // setup an @context-lc editor picked, then a judge turn on its rules.
      // A job's part on the person's own computer (`machines/jobRoutes.js`).
      if (MACHINE_JOB_PATHS.has(path)) return await handleMachineJob(request, env, session, { path, controlPlane, origin, store });
      // The app's screens for their computers: list, settings, disconnect (`machines/appRoutes.js`).
      if (MACHINE_APP_PATHS.has(path)) return await handleMachineApp(request, env, session, { path, controlPlane });
      if (path === TRY_IT_PATH) return await handleTryItDoor(request, env, session);
      // Settings → Feedback, kept by Tex's Worker (`texStaffDataDoor.js`), on the console's own grant.
      if (path === FEEDBACK_SHARING_PATH) return await handleFeedbackSharing(request, env, session);
      if (appRoute) return await appRoute(request, store, session, path, env, ctx);
      // The app's search bar, on the same search an AI client runs (`appSearch.js`).
      if (path === APP_SEARCH_PATH) return await withSearchPassesHeld(store, () => handleAppSearch(request, store, session));
      if (texPageRoute) return await handleTexPage(request, env, store, session, { path, controlPlane });
      if (messagesBackupRoute) {
        const file = parseFileRoute(path);
        if (backupRead) return file ? await handleMessagesBackupFileRead(store, file) : path === MESSAGES_BACKUP_LOG_ROUTE ? await handleMessagesBackupLog(request, store, session) : json({ ok: false, error: "not_found" }, 404);
        if (file) return await handleMessagesBackupFile(request, store, file);
        return path === MESSAGES_BACKUP_ROUTE ? await handleMessagesBackup(request, store) : json({ ok: false, error: "not_found" }, 404);
      }

      return json({ error: "not_found" }, 404);
    }

    // The bare hostname says where the endpoint is (`landing.js`). Last, so it can take nothing from a route above.
    if (path === "/" && !slug && (request.method === "GET" || request.method === "HEAD")) return landingResponse(request, origin, env);
    return json({ error: "not_found" }, 404);
}
