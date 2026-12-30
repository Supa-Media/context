/**
 * Context — a scoped MCP server over a customer-owned bucket of markdown notes.
 *
 * Zero npm dependencies. Every storage call goes through a ContextStore
 * adapter (`src/store/`), so the same worker serves an R2 binding or any
 * S3-compatible endpoint. Keys are the customer's own keys: nothing here
 * namespaces or rewrites a path.
 *
 * Access model — OAuth, and only OAuth:
 *
 * Every request carries an OAuth 2.1 access token, which the control plane
 * resolves to a grant, a workspace, and a set of scopes. There is no static
 * shared secret in this worker and no environment variable that grants access
 * to anything. The old `PRIVATE_TOKEN` / `TEAM_TOKEN` / `PUBLIC_TOKEN` model is
 * *gone*, not fenced: a single-tenant construct that must never be extended to
 * multiple customers is safest when there is none of it left to extend.
 *
 * A session resolves to one workspace, a privacy tier (`private` for an owner,
 * `team` for everyone else) and scopes (`context:read`, `context:write`,
 * `context:capture`). Folder defaults and exact-note overrides live in the
 * private, Obsidian-visible privacy.md manifest inside the customer's own
 * bucket; scopes.yml and .note-acl objects are read only as a migration
 * fallback.
 *
 * Endpoints:
 *   POST /mcp                  MCP streamable HTTP (Authorization: Bearer <access token>)
 *   POST /@<slug>/mcp          the same context, named in the URL — a selector, never a boundary
 *   /t/<token>/...             retired 2026-11-05: 410, token never looked up (live sockets excepted, for now)
 *   POST /inbox                drop a capture into inbox/ (needs context:capture)
 *   GET  /.well-known/oauth-protected-resource[/…]    RFC 9728
 *   GET  /.well-known/oauth-authorization-server[/…]  RFC 8414
 *   GET  /.well-known/openai-apps-challenge           ChatGPT plugin domain check (OPENAI_APPS_CHALLENGE)
 *   POST /oauth/register       RFC 7591 dynamic client registration
 *   GET  /oauth/authorize      authorization code + PKCE (S256 only)
 *   POST /oauth/token          code exchange and refresh
 *   POST /oauth/revoke         RFC 7009, one client at a time
 *
 * **Nothing here snapshots a previous version.** This gateway used to copy
 * every overwritten, moved and archived body to `.history/<path>.<stamp>.md`
 * on the premise that "object storage has no dependable versioning". It does:
 * R2, S3, B2 and Wasabi all version at the bucket, for free, capturing the
 * Obsidian and rclone writes our snapshots never saw. What the snapshots
 * actually bought was write amplification — tens of thousands of objects
 * standing for a few hundred notes, in the customer's bucket and synced down
 * to every vault — for a rollback that was never built and could not be read
 * back anyway, since `isPlumbing` refuses every dot-prefixed segment at every
 * scope, personal included.
 *
 * So versioning is the customer's to enable on a bucket they own, and this
 * gateway does not keep a second copy of their notes. The consequence is
 * stated plainly rather than dressed up: with versioning off, an overwrite is
 * final. See docs/decisions/storage-and-credentials.md.
 *
 * `.history/` remains plumbing — legacy buckets are full of it, it stays
 * unreadable and unlistable, and `deletePath` in
 * apps/convex/functions/lib/fileOps.ts still purges what is there.
 */

/*
 * Module map. This file is the Worker's entry and nothing more: the default
 * export's `fetch` and `scheduled` handlers, the presence room's
 * Durable Object class, and the names tests import from here. Everything else
 * lives by subject, and no module imports this file back:
 *
 *   http/       route.js (every request, in the order of checks that is the
 *               security boundary), responses.js, routing.js
 *   mcp/        handlers.js (legacy and modern transport), sessionInstructions.js,
 *               instructions.js, responses.js, usage.js
 *   tools/      dispatch.js (`callTool`, the switch), session.js
 *               (`callToolForSession`, the one path to it), advertised.js
 *               (tools/list, aliases, unlisted, argument validation),
 *               schemas.js (+ schemas/, one list per family), registry.js,
 *               and one module per tool family:
 *               notes/, moves/, forms/, encryption/, visibility, search,
 *               readImage, saveContext, proposalActions, meetings,
 *               communications, links, …
 *   privacy/    engine.js (privacy.md parsing, canSee, effectiveVisibility,
 *               overrides, archive roots — evaluated from its own text by the
 *               control plane's gatewayFormat.helpers.ts, so it imports
 *               nothing), state.js (loading and recording the manifest),
 *               scopeInfo.js (the write-surface text)
 *   live/       relayAuthorization, collaborationRoute, presenceRoute,
 *               collaborationHttp, presence, agentActivity
 *   activity/   record (recordChange), readActivity, changes
 *   orient/     tool, survey, frontPage, render, access
 *   notes/      visibleKeys, paths, storage, format, embeds, sealing
 *   moves/      limits, jobs, objects
 *   search/     visibleNotes, scan, budget, pacing, maintenance, writeProjection
 *   ingestion/  inboxRoute, inbox, transcription
 *   agent/      route (`/agent`), turn, providers
 *   meetings/   notes          calendar/  sync, ics     context/  identity
 *   encryptionKeys/  rotation      crypto/  bytes
 *   plugins/listPluginsTool.js
 *
 * Tests that read the gateway as text read the module that holds the code,
 * and require it to be the only one that does (test/gatewaySource.mjs): the
 * dispatch census reads tools/dispatch.js, tools/session.js and
 * tools/advertised.js; IMAGE_MIME_TYPES and MAX_INLINE_IMAGE_BYTES are scraped
 * from tools/readImage.js by the email worker's and control plane's tests.
 */
// First: a preview build sends Google and Resend calls to its emulators (`emulators.js`); otherwise a no-op.
import "./emulators.js";
import { LiveTicketObject } from "./live/ticket.js";
import { GmailPushMailboxObject } from "./gmailPush/mailbox.js";
import { renewGmailWatches } from "./gmailPush/renew.js";
import { SearchQualityKeyObject } from "./search/qualityKeyObject.js";
import { CreditRestObject } from "./models/creditRest.js";
import { openTextsSession, TEXTS_SESSION_PATH } from "./texts/session.js";
import { isStagingPersonaSession, isStagingPersonaWorkspace, STAGING_REFUSED } from "./http/stagingPersona.js";
import { isGroupSession, logStagingGroup, stagingGroupCheckFailed } from "./http/stagingGroup.js";
import { isStagingDeveloperWorkspace } from "./http/stagingDevelopers.js";
import { serveRunnerGate } from "./botRunner/gate.js";
import { serveTexBotMessage } from "./botRunner/texBots.js";
import { resolvePresentedSession } from "./http/presentedToken.js";
import { createControlPlane } from "./controlPlane.js";
import { serveTexMcp } from "./http/texMcpDoor.js";
import { TEX_STAGING_DEPLOYMENT } from "./context/identity.js";
import { hearForTexts, TEXTS_HEAR_PATH } from "./http/textsHear.js";
import { PresenceRoom as PresenceRoomDurableObject } from "./presenceRoom.js";
import { BotStore as BotStoreDurableObject } from "./botStore.js";
import { TexStore as TexStoreDurableObject } from "./texStore.js";
import { WorkspaceStore as WorkspaceStoreDurableObject } from "./workspaceStore.js";
import { UsageBatch as UsageBatchObject } from "./usage/batch.js";
import { SearchStore as SearchStoreObject } from "./searchStore.js";
import { BenchStore as BenchStoreObject } from "./searchBench/store.js";
import { SearchTestSetObject } from "./search/testSet/store.js";
import { DataSyncObject } from "./data/sync/object.js";
import { snippetLinesFor } from "./search/visible.js";
import { json } from "./http/responses.js";
import { controlPlaneSettingProblems } from "./controlPlane/client.js";
import { authorizeLiveRelay } from "./live/relayAuthorization.js";
import { route } from "./http/route.js";
import { NoteCapReached } from "./store/noteCap.js";
import { countInbound } from "./observability/callCounts.js";
import { captureGatewayError } from "./observability/errorCapture.js";
import { WorkspaceBusy } from "./store/objectLookup.js";

export { presenceClientKey } from "./live/relayAuthorization.js";
export { EXISTENCE_MASKED_TOOLS, toolDefinitions } from "./tools/advertised.js";

/**
 * One catch around the whole request.
 *
 * An unhandled throw in a Worker is not an error response — it is a 1101 with
 * no body at all, which tells a client nothing and an operator less. Two
 * separate bugs have escaped exactly this way: a `URIError` from a malformed
 * `%` escape in the path, and a `TypeError` from a prototype-named JSON-RPC
 * method. Both were fixed at their source; both would have been a plain 500
 * rather than a dead request had this existed. Two of a kind is enough to stop
 * patching the class one instance at a time.
 *
 * It carries no detail on purpose. A thrown message here could be anything the
 * request reached — a storage error naming a key, a parser quoting its input —
 * and this response goes to an unauthenticated caller on the open internet.
 *
 * The operator gets the error's class and nothing else. Catching here removes
 * the throw from Cloudflare's exception stream, and this Worker logs nowhere
 * else, so a silent catch would trade a dead request for an invisible one — a
 * worse bargain than the bug. A class name is a fixed identifier from the
 * runtime or from our own code (`TypeError`, `ControlPlaneError`), never
 * sender-derived, which is the same line the response body draws.
 *
 * Two things make that a check rather than an audit. `instanceof Error` first,
 * because `name` and `constructor` on a thrown plain object are whatever the
 * thrower put there — every `throw` in this Worker raises an `Error` subclass
 * today, and that is a property of code somebody will edit. And its own `try`,
 * because reading a property can itself throw: a getter or a Proxy that throws
 * would escape `fetch` and restore the bodyless 1101 this guard exists to
 * remove, so the guard would un-guard itself on exactly the input it is for.
 */
/**
 * The presence room, re-exported because the runtime resolves a Durable Object
 * class off the Worker's entry module by the name its binding declares. It is
 * the only export here besides the default, and it holds no state of its own —
 * see `presenceRoom.js` for why an object with no storage is the whole design
 * rather than an omission.
 *
 * `export const` rather than `export { PresenceRoom }`. That once mattered
 * because `gatewayFormat.helpers.ts` evaluated this file's body and refuses
 * export forms that only *name* a binding; it now evaluates
 * `privacy/engine.js` alone, and the form stays because it is what the
 * Workers runtime wants either way.
 */
class AuthorizedPresenceRoom extends PresenceRoomDurableObject {
  async authorizeLiveRelay(input) {
    return authorizeLiveRelay(this.env, input);
  }
}

export const PresenceRoom = AuthorizedPresenceRoom;

/** One live-socket ticket's spent mark, one Durable Object per ticket (`live/ticket.js`). */
export const LiveTicket = LiveTicketObject;

/** Tex's notes, one Durable Object per person and per group chat (`texStore.js`). */
export const TexStore = TexStoreDurableObject;
/** One bot's own chats, one Durable Object per bot (`botStore.js`). */
export const BotStore = BotStoreDurableObject;
// Tex's live objects (each chat's `TexChat`, each job's `TexJob`) are Tex's Worker's (Supa-Media/tex): this gateway
// reaches them by `script_name` where Tex runs beside it, and exports none of them, so it imports no Tex code for them.
/** The search quality log's key root (`search/qualityKeyObject.js`), reached only from this Worker. */
export const SearchQualityKey = SearchQualityKeyObject;
/** Which AI Gateway payer's credit is spent (`models/creditRest.js`), one object for the whole gateway. */
export const CreditRest = CreditRestObject;
/** Each workspace's notes, tree rows and access rules, one Durable Object per workspace (`workspaceStore.js`). */
export const WorkspaceStore = WorkspaceStoreDurableObject;
/** Each workspace's search copy and search indexes, one Durable Object per workspace (`searchStore.js`, SUPA-461). Shadow only, off by default. */
export const SearchStore = SearchStoreObject;
export const UsageBatch = UsageBatchObject;
// The search bench's first class (`BenchStore`) was retired by wrangler.toml's `v14-bench-retired` when the bench was
// to leave with Tex; search is Context's, so the bench stayed, as `SearchBench` (`v16-search-bench`).
/** One copy of one bench workspace, public benchmark notes only (`searchBench/store.js`). */
export const SearchBench = BenchStoreObject;
/** The search Test Set's sealed cases and runs, one object for the whole gateway (`search/testSet/store.js`). */
export const SearchTestSet = SearchTestSetObject;
/** Each workspace's data sync, one Durable Object per workspace (`data/sync/object.js`): its url sources, hourly. */
export const DataSync = DataSyncObject;
/** Each Gmail mailbox's push state, one Durable Object per mailbox (`gmailPush/mailbox.js`): its connection, watch and last pull. */
export const GmailPushMailbox = GmailPushMailboxObject;
/**
 * The session one text runs under, for the texting Worker alone (`texts/session.js`). A named entrypoint has no
 * public URL: only a Worker in this account bound to it can call it. A plain object with a fetch handler, so tests can
 * import this file without the Workers runtime.
 */
export const TexTexts = {
  async fetch(request, env, ctx) {
    try {
      // A group's voice message, heard before the chat decides whether it is for Tex (`http/textsHear.js`).
      if (new URL(request.url).pathname === TEXTS_HEAR_PATH) return await hearForTexts(request, env);
      // Decide, the last look, a chat's day, its events, warm and the sticker look are answered in Tex's own Worker, on the
      // chat's home sign-in over `TexMcp` (`docs/decisions/texting-assistant/tex-service.md`); none of them is here.
      return await openTextsSession(request, env, ctx);
    } catch (error) {
      captureGatewayError(env, ctx, "tex-texts", error);
      // The Worker reads anything but a linked answer as "ask Convex".
      return json({ error: "server_error" }, 500);
    }
  },
};

/**
 * Tex's MCP door, for Tex's own Worker alone (`http/texMcpDoor.js`): one MCP `tools/call` as the person whose grant
 * token it carries. A named entrypoint has no public URL; the token is the person's own, never a shared one.
 */
export const TexMcp = {
  async fetch(request, env, ctx) {
    try {
      return await serveTexMcp(request, env, ctx);
    } catch (error) {
      captureGatewayError(env, ctx, "tex-mcp", error);
      return json({ error: "server_error" }, 500);
    }
  },
};

/**
 * The same door for Tex's staging Worker alone (`http/texMcpDoor.js` `TEX_STAGING_DEPLOYMENT`): every write a call here
 * makes is recorded as `tex-staging`, so staging can run against real workspaces and its writes can be found and undone
 * (`tools/texStagingUndo.js`). Which entrypoint a Worker binds is set in its own configuration, never in a call.
 */
/**
 * `TexTexts` for Tex's staging Worker alone: a text's session for the one staff test persona (`http/stagingPersona.js`)
 * and nobody else; a group's voice message is not heard here. Unset, it refuses every ask.
 */
export const TexTextsStaging = {
  async fetch(request, env, ctx) {
    try {
      if (new URL(request.url).pathname !== TEXTS_SESSION_PATH || request.method !== "POST") return STAGING_REFUSED();
      const text = await request.text();
      let ask = null;
      try {
        ask = JSON.parse(text);
      } catch {
        // Not JSON: refused below.
      }
      // The persona's, or a named developer's (`http/stagingDevelopers.js`, off until an admin names one).
      if (!isStagingPersonaWorkspace(ask?.personalWorkspaceId, env) && !isStagingDeveloperWorkspace(ask?.personalWorkspaceId, env)) return STAGING_REFUSED();
      return await openTextsSession(new Request(request.url, { method: "POST", headers: request.headers, body: text }), env, ctx);
    } catch {
      return json({ error: "server_error" }, 500);
    }
  },
};

export const TexMcpStaging = {
  async fetch(request, env, ctx) {
    try {
      return await serveTexMcp(request, env, ctx, { deployment: TEX_STAGING_DEPLOYMENT });
    } catch {
      return json({ error: "server_error" }, 500);
    }
  },
};

/**
 * A message for a bot on Tex's system (`botRunner/texBots.js`, SUPA-367), for this deployment's workspace objects alone:
 * through `ctx.exports` where this Worker holds them, and through their own Worker's `TEX_BOT_GATE` binding where it
 * does not (`scripts/workspace-store-worker.mjs`). A named entrypoint has no public URL.
 */
export const TexBotGate = {
  async fetch(request, env) {
    try {
      return await serveTexBotMessage(request, env);
    } catch {
      return json({ error: "server_error" }, 500);
    }
  },
};

/**
 * The bot runner's door (`botRunner/gate.js`), for the bot runner Worker alone (`infra/bot-runner`): a run's start,
 * with its per-run grant and its credential opened from the vault, its transcript, and its end. A named entrypoint has
 * no public URL.
 */
export const BotRunnerGate = {
  async fetch(request, env) {
    try {
      return await serveRunnerGate(request, env);
    } catch {
      return json({ error: "server_error" }, 500);
    }
  },
};

const gatewayWorker = {
  // The daily cron renews Gmail watches. Recurring bot work is never a cron here: it is a routine note an area or a
  // position keeps, which the workspace object runs (`workspaceStore/areaRoutines.js`). Row reads are guarded before merge (scripts/check-do-sqlite-scans.mjs) and
  // summarised once a day by the MCP Speed Budgets workflow, not by a cron here (SUPA-245).
  async scheduled(controller, env, ctx) {
    if (controller.cron === "23 9 * * *") {
      ctx.waitUntil(renewGmailWatches(env).catch((error) => console.error("gmail_push_renew_failed", String(error?.name ?? "Error").slice(0, 64))));
    }
  },
  async fetch(request, env, ctx) {
    try {
      // Before any route, so no request reaches a surface that would need the
      // control plane. The answer names the settings that are wrong, never their
      // values, and it is the same for every path. Inside the catch, because
      // reading `env` is itself the first thing that can throw.
      const missing = controlPlaneSettingProblems(env);
      if (missing.length) return json({ error: "control_plane_not_configured", settings: missing }, 503);
      // Every request counted by route and client kind, so a busy minute names who made it (`observability/callCounts.js`).
      const began = Date.now();
      let response;
      try {
        response = await route(request, env, ctx);
      } catch (error) {
        // A request that failed is counted too, as the status answered below: the slowest often end here.
        countInbound(env, request, error instanceof NoteCapReached ? 403 : error instanceof WorkspaceBusy ? 503 : 500, Date.now() - began);
        throw error;
      }
      countInbound(env, request, response?.status, Date.now() - began);
      return response;
    } catch (error) {
      // A create refused at the free tier's note cap is an answer, not a
      // fault: our own sentence and a fixed code, no key and no content.
      if (error instanceof NoteCapReached) {
        return json({ error: "note_cap_reached", cap: error.cap, message: error.message }, 403);
      }
      // The workspace's object could not answer now: a 503 its callers retry (`store/objectLookup.js` `WorkspaceBusy`).
      if (error instanceof WorkspaceBusy) {
        return new Response(JSON.stringify({ error: "workspace_busy", message: error.message }), { status: 503, headers: { "content-type": "application/json", "retry-after": "5", "access-control-allow-origin": "*" } });
      }
      try {
        console.error(
          "unhandled",
          error instanceof Error ? String(error.name).slice(0, 64) : typeof error
        );
      } catch {
        console.error("unhandled", "unknown");
      }
      captureGatewayError(env, ctx, "gateway", error);
      return json({ error: "server_error" }, 500);
    }
  },
};

/**
 * The gateway's own routes for Tex's staging Worker alone (its live objects' `GATEWAY` binding): a request passes only
 * when its own bearer token is the one staff test persona's (`http/stagingPersona.js`), or the grant of a staging-only
 * group chat of that persona's, reaching that chat's home and the persona's own workspace alone (`http/stagingGroup.js`);
 * any other token, a secret header, or no token is refused before a route runs. Unset, it refuses everything.
 */
export const GatewayStaging = {
  async fetch(request, env, ctx) {
    try {
      if (!/^Bearer \S/i.test(request.headers.get("Authorization") ?? "")) return STAGING_REFUSED();
      let session = null;
      try {
        session = await resolvePresentedSession(request, { pathToken: null, path: "/mcp", slug: null, controlPlane: createControlPlane(env) });
      } catch {
        return STAGING_REFUSED();
      }
      // The persona's own session, or a staging-only group chat's grant for it (`http/stagingGroup.js`, Sayo's six conditions).
      if (!isStagingPersonaSession(session, env)) {
        if (!isGroupSession(session)) return STAGING_REFUSED();
        const admitted = stagingGroupCheckFailed(session, env) === null;
        logStagingGroup(admitted);
        if (!admitted) return STAGING_REFUSED();
      }
      return await gatewayWorker.fetch(request, env, ctx);
    } catch {
      return json({ error: "server_error" }, 500);
    }
  },
};

export default gatewayWorker;
