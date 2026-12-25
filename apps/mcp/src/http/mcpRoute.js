/**
 * `/mcp`: one MCP request, every step timed by the MCP entry point
 * (`mcp/mcpEntryPoint.js`). The function between the markers holds only
 * high-level steps, each `await mcp.step("name", ...)`, so where a call's time
 * goes is read off `mcp_entry` rather than guessed (Dev2, 2026-11-02).
 *
 * The checks are the ones `route.js` asks of every transport path, in the
 * same order: the session (a refusal before anything is read), the read
 * scope, then the store. Nothing here decides who may see what; the store
 * and the tools do, exactly as before.
 */

import { botOfClient, helperOfClient } from "../botRunner/runClient.js";
import { attachTurnTools } from "../machines/turnTools.js";
import { askReadAhead, dropReadAhead } from "../store/readAhead.js";
import { appOriginOf } from "../notes/appLink.js";
import { forbiddenResponse, unauthorizedResponse } from "../oauth.js";
import { resolvePresentedSession } from "./presentedToken.js";
import { attachPinnedDoors } from "./pinnedDoors.js";
import { attachContextOpener, namedContextsIn, onceEach, peekBody, prefetchNamedContexts } from "./contextOpener.js";
import { hasScope, SCOPE_READ, SessionRefusal, StorageUnavailable, storeForSession } from "../session.js";
import { json } from "./responses.js";
import { createControlPlane } from "../controlPlane.js";
import { mcpControlPlane, recheckKeptSession } from "./mcpSessions.js";
import { decorateRequestStore } from "./requestStore.js";
import { attachLinkCalls } from "./routing.js";
import { handleMcp } from "../mcp/handlers.js";
import { callOf, mcpEntry } from "../mcp/mcpEntryPoint.js";
import { batchReadsOn } from "./batchReads.js";
import { laySavePhase } from "../mcp/phase.js";
import { PINNED_CONTEXT_NAME } from "../orient/globalNote.js";
import { judgeFor } from "../privacy/judge.js";
import { countBehind, enterCall } from "./isolateLoad.js";

export async function serveMcp(request, workerEnv, ctx, { slug, origin }) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  // MCP ENTRY POINT: begin
  const mcp = mcpEntry(workerEnv);
  mcp.colo = request.cf?.colo;
  // Every workspace object call this request makes, timed as `obj:<op>` beside the control plane's `cp:` routes.
  const env = mcp.watchObjects(workerEnv);
  // A token's session is kept ten seconds per isolate (`mcpSessions.js`), keyed on the deployment's own env; the binding
  // and every other control plane call are asked every time.
  const controlPlane = mcpControlPlane(createControlPlane(env, { fetchImpl: mcp.fetchFor("cp") }), workerEnv);
  const session = await mcp.step("session", () => sessionOrRefusal(request, { slug, controlPlane, origin }));
  if (session instanceof Response) {
    const directoryPath = new URL(request.url).pathname.match(/\/mcp\/chatgpt(?:\/v2)?$/)?.[0];
    if (directoryPath && session.status === 401) {
      const headers = new Headers(session.headers);
      headers.set("WWW-Authenticate", (headers.get("WWW-Authenticate") ?? "").replace("/oauth-protected-resource/mcp", `/oauth-protected-resource${directoryPath}`));
      return mcp.done(new Response(session.body, { status: session.status, headers }));
    }
    return mcp.done(session);
  }
  mcp.workspace = session.workspaceId;
  mcp.client = session.actorClientName;
  armSharingJudge(session, env);
  const body = await mcp.step("read_body", () => peekBody(request));
  mcp.call = callOf(body);
  // Logged before the call runs, so a request the isolate's memory limit kills still names what it was: every other
  // line is written at the end, and a killed one writes none (`projects/context-mcp-memory`, 2026-12-05). The call's
  // name only (`callOf`: method, tool and a listed action), the workspace's id and, for a managed bot's run, the bot's
  // mail name from its grant (`runnerBotOf`), never what the caller wrote.
  // With what else this isolate is running (`isolateLoad.js`), since Workers show no heap figure; ended by `mcp.done`.
  const load = enterCall(mcp.call);
  const finish = mcp.done.bind(mcp);
  mcp.done = (response) => {
    load.leave();
    return finish(response);
  };
  console.log(JSON.stringify({ event: "mcp_call_start", call: mcp.call, workspace: session.workspaceId, ...runnerBotOf(session), ...load.fields }));
  const refusal = scopeRefusal(session, origin);
  if (refusal) return mcp.done(refusal);
  // A notification or a ping reads nothing from the workspace, so with batched reads on it is answered without opening
  // the workspace's store: an MCP connection's `notifications/initialized` alone was a `ws.open` on its object every
  // time (gateway object overload, 2026-12-09, `http/batchReads.js`). The session was still checked above.
  if (needsNoStore(body) && batchReadsOn(workerEnv, session)) {
    return mcp.done(await mcp.step("answer", () => handleMcp(request, {}, session)));
  }
  const openOnce = onceEach((target) => openOtherContext(mcp, target, env, controlPlane));
  prefetchNamedContexts(session, namedContextsIn(body), openOnce);
  const store = await mcp.step("open_store", () => storeOrRefusal(session, env, controlPlane, body));
  if (store instanceof Response) {
    const refused = await mcp.step("recheck_session", () => recheckKeptSession(controlPlane, () => sessionOrRefusal(request, { slug, controlPlane, origin })));
    return mcp.done(refused ?? store);
  }
  equip(mcp.watch(store), { session, env, controlPlane, ctx: countBehind(ctx), request, origin, openOnce, mcp });
  const response = await mcp.step("answer", () => handleMcp(request, store, session));
  return mcp.done(response);
  // MCP ENTRY POINT: end
}

/** `{bot}` for a managed bot's run or its helper's, from the client id its grant was minted with, else `{}`: which bot a busy object's calls are. */
export function runnerBotOf(session) {
  const bot = botOfClient(session?.actorClientId) ?? helperOfClient(session?.actorClientId);
  return bot === null ? {} : { bot };
}

/** One JSON-RPC message that reads nothing from the workspace: a notification (no id), or a ping. */
export function needsNoStore(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return false;
  if (typeof body.method !== "string") return false;
  return body.id === undefined || body.id === null ? body.method.startsWith("notifications/") : body.method === "ping";
}

/**
 * Another workspace's store, opened for a call that names it: timed as `open_other_context`, and again by where its
 * binding came from (`open_other_context:object`, or `open_other_context:control_plane:<why>`), so the open's median
 * can be read apart from the opens that had to ask the control plane.
 */
export function openOtherContext(mcp, target, env, controlPlane) {
  const started = Date.now();
  return mcp.step("open_other_context", () => storeForSession(target, env, controlPlane)).then((opened) => {
    const from = opened?.bindingFrom;
    if (from?.source === "object") mcp.point("open_other_context:object", Date.now() - started);
    else if (from?.source === "control_plane") mcp.point(`open_other_context:control_plane:${from.reason ?? "unknown"}`, Date.now() - started);
    return laySavePhase(mcp.watch(opened), mcp);
  });
}

/** The session this request's token resolves to, or the refusal `route.js` gives every transport path. */
async function sessionOrRefusal(request, { slug, controlPlane, origin }) {
  try {
    return await resolvePresentedSession(request, { path: "/mcp", slug, controlPlane });
  } catch (error) {
    if (!(error instanceof SessionRefusal)) throw error;
    // A 403 drops the slug from its challenge, so "a context you cannot reach"
    // and "a name nobody registered" are byte-identical (`route.js`).
    return error.status === 403 ? forbiddenResponse(origin, null, error) : unauthorizedResponse(origin, slug, error);
  }
}

/**
 * The sharing judge (the owner, 2026-10-18), on the session before any other workspace's is derived from it: off unless
 * set. Switched on with no model to ask, it fails closed (Sayo, 2026-11-29): every widening call is refused, and
 * each refusal is logged as `sharing_judge_unconfigured`.
 */
export function armSharingJudge(session, env) {
  if (env.SHARING_JUDGE !== "on") return;
  session.sharingJudge = judgeFor(env) ?? unconfiguredJudge(session);
}

/** The judge for a deployment with the judge on and no model: a no to every widening, logged by name, never a token. */
function unconfiguredJudge(session) {
  return async () => {
    console.log(JSON.stringify({ event: "sharing_judge_unconfigured", workspace: String(session.workspaceId), grant: session.grantId ?? null }));
    return { allow: false, reason: "sharing is held because this deployment has no model configured to check it" };
  };
}

/** `/mcp` asks for read; every write is checked per call by the connection's clamp. */
function scopeRefusal(session, origin) {
  if (hasScope(session, SCOPE_READ)) return null;
  return forbiddenResponse(origin, null, {
    description: `This connection does not hold the ${SCOPE_READ} scope.`,
    scope: [SCOPE_READ],
  });
}

/**
 * The session's own store, or the 503 for a workspace with no reachable storage: a refusal, never a fallback. With the
 * request's `body`, a fetch of one note is read beside the store's open, one trip to the object (`store/readAhead.js`).
 */
export async function storeOrRefusal(session, env, controlPlane, body = null) {
  if (body !== null) askReadAhead(session, body);
  try {
    return await storeForSession(session, env, controlPlane);
  } catch (error) {
    if (!(error instanceof StorageUnavailable)) throw error;
    return json(
      {
        error: "storage_unavailable",
        error_description: "This context has no reachable storage. Reconnect it from the dashboard.",
      },
      503,
    );
  } finally {
    // Nothing asked or answered for this request outlives its open (a kept session is used again).
    if (body !== null) dropReadAhead(session);
  }
}

/** Everything the request's store carries for the tools, laid on in one place; the other workspaces it opens are timed too. */
export function equip(store, { session, env, controlPlane, ctx, request, origin, openOnce, mcp }) {
  laySavePhase(store, mcp);
  // The app's origin, for the note links an MCP write or read answers with (`notes/appLink.js`).
  store.appOrigin = appOriginOf(env);
  decorateRequestStore(store, { session, env, controlPlane, ctx, request, origin });
  attachTurnTools(store, session, env);
  attachContextOpener(store, session, { env, controlPlane, origin, openOnce, pinnedName: PINNED_CONTEXT_NAME });
  attachPinnedDoors(store, session, (sibling) => mcp.step("open_pinned_context", () => storeForSession(sibling, env, controlPlane)).then((opened) => laySavePhase(mcp.watch(opened), mcp)), (opened, sibling) => attachLinkCalls(opened, sibling, controlPlane, env));
}
