/**
 * TEX'S MCP DOOR: Tex's own Worker calling Context's tools over a service binding
 * (`docs/decisions/texting-assistant/tex-service.md`).
 *
 * Tex's Worker is bound to the gateway's `TexMcp` entrypoint (`src/index.js`). A named
 * entrypoint has no public URL: only a Worker in this account that was given the binding can reach it, and the public
 * fetch handler has no route to this file. That is half of the check. The other half is the person's own grant
 * token, in an `Authorization: Bearer` header and nowhere else, resolved exactly as `/mcp` resolves it: the same
 * session, the same scope check, the same store, the same tools. The binding carries no secret of its own and no
 * shared token opens it (CLAUDE.md non-negotiable 4), so a call here can do what that token can do through `/mcp`
 * and nothing more, with one addition only Tex's Worker can reach: the Tex service's door (`callTexAction`, an action
 * only Tex's own code makes, never a model, such as `tex_asks`).
 *
 * Two paths, each one MCP `tools/call` request (JSON-RPC 2.0) answered with its result:
 *
 * - `TEX_MCP_CALL_PATH`: a tool, through `callToolForSession`, every gate a model's call meets.
 *   `params._meta.legacy` true keeps the pre-v2 tool names, as `contextMcp.js` `options.legacy` does in-process.
 *   `params._meta.turn` names the turn the call is part of and `_meta.ownRun` true says nobody is behind it: the
 *   turn's egress ledger is kept here between its calls and is the call's `session.egress` (`tools/texTurn.js`).
 *   What a texted turn may send out (`texting`, `group`, a 👍's `liked`) is set on it from Context's own records,
 *   never the call (`tools/texTurnMarks.js`), and an answer carries the asks and the offer the call raised in
 *   `_meta.asked` and `_meta.offered`, for Tex to put to the person.
 *   `params._meta.mailTurn` is who the call sends note mail as (`texMailTurnMeta.js`), as Tex's turn marks its store
 *   in-process: kept only in one of its three shapes and only from Tex's own clients' grants, null otherwise.
 *   `params._meta.search` is the turn's setup's search settings (`readTheSetup.js`), laid over this deployment's only
 *   where they narrow (`search/settings.js` `narrowSearchSettings`); an answer carries `_meta.untrusted` (and `outside`) true
 *   once the turn's ledger holds outsiders' words, for Tex's own ledger.
 *   A console grant's call (the app's own, a try or a note run) is refused unless it reads, or is part of a note run
 *   Context opened for the person's own ask (`texMcpReadOnly.js`, `tools/noteRunTurn.js`).
 *   A group chat that reads only its home is refused a call that would publish, share, change a row it holds to view,
 *   or move a note out of what it reads (`texMcpHomeOnly.js`).
 *   `params._meta.testChat` true marks a Lab test chat's turn, run in Tex's Worker on the developer's grant: its tool
 *   calls only read, and only Tex's actions that write nothing of the person's run (`texMcpReadOnly.js`).
 *   Nothing else in `_meta` is read, and nothing in it can widen what a call may do. A named turn's sharing judge
 *   reads only the words the inbound handoff kept for it (`tex_turn` op `open` with `words`), never `person_said`.
 *   A `tools/list` here is the tools that token may call, through `toolsForSession`, the filter `/mcp` lists with
 *   (scope, private tier, plugin switches, staff-only); `params._meta.shape` "v1" or "all" asks for another shape of
 *   the same list, as Tex reads it in-process.
 * - `TEX_MCP_ACTION_PATH`: the Tex service's door, through `callTexAction`, handed this deployment's env and control
 *   plane for the actions that need them (`tex_model`, a model round metered on the token's own person; `tex_turn`'s
 *   check that a turn's words are from its person), with the call's own token.
 *
 * - `TEX_MCP_BATCH_PATH`: several of one turn's calls (tools, actions, lists) in one request, on one session, one store
 *   and one turn opened and saved once (`texMcpBatch.js`, the contract's `doorBatch.cjs`): each entry meets the gates
 *   its single path meets, and a call to an outside service is answered `not_batched`, for Tex to send alone.
 *
 * - `BOT_WAKE_PATH` and `BOT_LOST_PATH` (the contract's `botRun.cjs`): the two paths with no token, because the run they
 *   are about has none left. Each does only what a record in that workspace's own object allows (`botRunner/texBots.js`):
 *   a fresh run grant for a helper that bot's own run started, and a message Tex lost, delivered once more. Production's
 *   binding alone: staging's is refused.
 * - `STORE_HAND_PATH`: a group chat's Tex store handed to the object that runs the chat (`texStoreHandDoor.js`).
 * - `PLAN_MODEL_PATH`: Tex's cloud asking to run on a person's own plan. Always answered "none" (`planModelDoor.js`).
 *
 * A refusal (no token, a token that resolves to nobody, no read scope) is an HTTP status with a fixed code, before
 * any store opens or any body is read past its call. Ids only are timed (`mcp/mcpEntryPoint.js`, surface "tex").
 */

import { hasScope, SCOPE_READ, SessionRefusal } from "../session.js";
import { armDoorMailChecker } from "../tools/doorMailChecker.js";
import { createControlPlane } from "../controlPlane.js";
import { resolveAgentSession } from "./agentSession.js";
import { armSharingJudge, equip, openOtherContext, storeOrRefusal } from "./mcpRoute.js";
import { namedContextsIn, onceEach, prefetchNamedContexts } from "./contextOpener.js";
import { publicOrigin } from "../oauth/discovery.js";
import { callOf, mcpEntry } from "../mcp/mcpEntryPoint.js";
import { callTexAction, callToolForSession } from "../tools/session.js";
import { openTurnFor, unkept } from "../tools/texTurn.js";
import { heldNow, raisedSince } from "../tools/texTurnMarks.js";
import { actorFor, contextsFor, stampedActor, TEX_STAGING_DEPLOYMENT } from "../context/identity.js";
import { isStagingPersonaSession, narrowedToPersona, stagingPersonaCheckFailed, STAGING_REFUSED } from "./stagingPersona.js";
import { isGroupSession, logStagingGroup, stagingGroupCheckFailed, stagingLabGroupCheckFailed } from "./stagingGroup.js";
import { isStagingDeveloperBotToolsList, isStagingDeveloperSession, stagingDeveloperActionRefusal, stagingDeveloperRefusal } from "./stagingDevelopers.js";
import { toolsForSession } from "../tools/advertised.js";
import { mailTurnFromMeta } from "./texMailTurnMeta.js";
import { noteRunSession } from "../tools/noteRunTurn.js";
import { narrowSearchSettings } from "../search/settings.js";
import { texMcpTestChatActionRefusal, texMcpWriteRefusal } from "./texMcpReadOnly.js";
import { texMcpHomeOnlyRefusal } from "./texMcpHomeOnly.js";
import { addressChatHomeWhenNamed } from "../tools/texChatHome.js";
import { activityHintOf } from "../live/activityHint.js";
import { doorControlPlane, doorSessionsFor } from "./texDoorSessions.js";
import { previewMarkFor } from "./texDoorPreview.js";
import { answerBatch, readBatch, streamBatch } from "./texMcpBatch.js";
import { serveBotLost, serveBotWake } from "../botRunner/texBots.js";
import { BOT_LOST_PATH, BOT_WAKE_PATH } from "../../../../packages/shared/src/texContract/botRun.cjs";
import { serveStoreHand } from "./texStoreHandDoor.js";
import storeHand from "../../../../packages/shared/src/texContract/storeHand.cjs";
import { servePlanModel } from "./planModelDoor.js";
import { PLAN_MODEL_PATH } from "../../../../packages/shared/src/texContract/planModel.cjs";
import { BATCH_PATH, STREAM_CONTENT_TYPE } from "../../../../packages/shared/src/texContract/doorBatch.cjs";

/** The two paths on the `TexMcp` binding (Tex's `gateway/contextMcpBinding.js` posts to them). */
export const TEX_MCP_CALL_PATH = "/tex-mcp/call";
export const TEX_MCP_ACTION_PATH = "/tex-mcp/action";
/** Several calls of one turn in one request (`texMcpBatch.js`, the contract's `doorBatch.cjs`). */
export const TEX_MCP_BATCH_PATH = BATCH_PATH;

/** A tool call's arguments are a few kilobytes; a note written whole is the largest. Its pictures are counted apart. */
const MAX_CALL_CHARS = 4 * 1024 * 1024;
/**
 * The most either path reads. An action's body may carry a kept file or picture whole (`tex_state` takes up to 24 MiB
 * for those, `texState.js` `MAX_BIG_VALUE`): below that a texted PDF past 3 MiB was refused here and never kept for a
 * later text. A write may carry its note's pictures (`MAX_UPLOADED_BYTES_PER_WRITE`, 15 MB, so 20 MB as base64): held
 * to 4 MiB with its words, one 3.2 MB picture sent in a chat could not be put on a page (2026-12-31).
 */
const MAX_BODY_BYTES = 32 * 1024 * 1024;

/** The characters of a write's own pictures (`write_note`'s `images[].data`, or the same inside `write`'s `args`). */
function pictureChars(args) {
  const images = Array.isArray(args?.images) ? args.images : Array.isArray(args?.args?.images) ? args.args.images : [];
  return images.reduce((total, image) => total + (typeof image?.data === "string" ? image.data.length : 0), 0);
}

const refusal = (status, error) => Response.json({ error }, { status });

/** The shapes a `tools/list` here may ask for (`tools/advertised.js` `toolsForSession`); none asked is `/mcp`'s. */
const LIST_SHAPES = new Set(["v2", "v1", "all"]);

/** The one `tools/call` (or, on the call path, `tools/list`) in the body, or null for anything else. */
async function readCall(request, path) {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const id = typeof body.id === "string" || Number.isInteger(body.id) ? body.id : null;
  if (body.jsonrpc === "2.0" && body.method === "tools/list" && path === TEX_MCP_CALL_PATH) {
    const shape = body.params?._meta?.shape ?? "v2";
    return LIST_SHAPES.has(shape) ? { id, body, list: shape } : null;
  }
  if (body.jsonrpc !== "2.0" || body.method !== "tools/call") return null;
  const params = body.params;
  if (params === null || typeof params !== "object" || typeof params.name !== "string" || params.name === "") return null;
  const args = params.arguments ?? {};
  if (args === null || typeof args !== "object" || Array.isArray(args)) return null;
  if (path === TEX_MCP_CALL_PATH && text.length > MAX_CALL_CHARS && text.length - pictureChars(args) > MAX_CALL_CHARS) return null;
  return { id, body, params: { name: params.name, arguments: args }, legacy: params._meta?.legacy === true, meta: params._meta };
}

/** The session the request's own bearer token resolves to, or the refusal. Never a token in the URL. */
async function sessionOrRefusal(request, controlPlane, env) {
  try {
    // A seat run's bounded token is honoured here, its every call gated by `tools/seatRun.js`. A bot's own private
    // folder opens here too, confirmed against the folder its run started from (`agentSession.js`, SUPA-367).
    return await resolveAgentSession(request, { slug: null, controlPlane, env, seatRun: true });
  } catch (error) {
    if (!(error instanceof SessionRefusal)) throw error;
    return refusal(error.status === 403 ? 403 : 401, error.status === 403 ? "forbidden" : "unauthorized");
  }
}

/**
 * The `TexMcp` entrypoint's fetch. `tools` is a seam for tests: the two dispatchers a call is answered by; `sessions`
 * the isolate's kept sessions (`texDoorSessions.js`), a test's own with a fake clock.
 */
export async function serveTexMcp(request, workerEnv, ctx, { tools = { call: callToolForSession, action: callTexAction, list: toolsForSession }, sessions = doorSessionsFor(workerEnv), deployment = null } = {}) {
  const path = new URL(request.url).pathname;
  if (path === BOT_WAKE_PATH || path === BOT_LOST_PATH) {
    if (deployment !== null) return STAGING_REFUSED();
    return path === BOT_WAKE_PATH ? serveBotWake(request, workerEnv) : serveBotLost(request, workerEnv);
  }
  if (path !== TEX_MCP_CALL_PATH && path !== TEX_MCP_ACTION_PATH && path !== TEX_MCP_BATCH_PATH && path !== PLAN_MODEL_PATH && path !== storeHand.STORE_HAND_PATH) return new Response(null, { status: 404 });
  if (request.method !== "POST") return new Response(null, { status: 405 });
  // No token, no read of the body: the refusal decides nothing from what was sent.
  if (!/^Bearer \S/i.test(request.headers.get("Authorization") ?? "")) return refusal(401, "unauthorized");
  const mcp = mcpEntry(workerEnv, { surface: "tex" });
  const env = mcp.watchObjects(workerEnv);
  // A Tex client's session, kept a minute per token for the door's next call; its binding opened per request as
  // before (`texDoorSessions.js`).
  const controlPlane = doorControlPlane(createControlPlane(env, { fetchImpl: mcp.fetchFor("cp") }), env, sessions);
  let session = await mcp.step("session", () => sessionOrRefusal(request, controlPlane, env));
  if (session instanceof Response) return mcp.done(session);
  // Staging's door answers its one persona alone (`stagingPersona.js`), before anything is opened for the call.
  // Or a named developer, off until an admin names one (`stagingDevelopers.js`): marked, so their writes are narrowed.
  // Or a staging-only group chat's grant for that persona, reaching that chat's home and the persona's own workspace
  // alone (`stagingGroup.js`, Sayo's six conditions): its writes stay in its home (`texMcpHomeOnly.js`), stamped staging.
  // Or a named developer's Lab test chat grant in one of their group chats, reaching that chat's home alone (Dev,
  // 2026-12-14): marked, so it only reads (`texMcpReadOnly.js`).
  let stagingDeveloperToolsListOnly = false;
  if (deployment === TEX_STAGING_DEPLOYMENT && !isStagingPersonaSession(narrowedToPersona(session, workerEnv), workerEnv)) {
    if (isGroupSession(session)) {
      const failed = stagingGroupCheckFailed(session, workerEnv);
      const lab = failed === null ? "persona" : stagingLabGroupCheckFailed(session, workerEnv);
      logStagingGroup(failed === null || lab === null, "tex_mcp");
      if (failed !== null && lab !== null) return mcp.done(STAGING_REFUSED(failed));
      if (lab === null) session.stagingLabGroup = true;
    } else if (isStagingDeveloperSession(session, workerEnv)) {
      session.stagingDeveloper = true;
    } else if (path === TEX_MCP_CALL_PATH && isStagingDeveloperBotToolsList(session, workerEnv)) {
      stagingDeveloperToolsListOnly = true;
    } else {
      return mcp.done(STAGING_REFUSED(stagingPersonaCheckFailed(session, workerEnv)));
    }
  }
  mcp.workspace = session.workspaceId;
  mcp.client = session.actorClientName;
  if (!hasScope(session, SCOPE_READ)) return mcp.done(refusal(403, "forbidden"));
  if (path === TEX_MCP_BATCH_PATH) return serveBatch(request, { workerEnv, env, ctx, mcp, session, controlPlane, tools, deployment });
  if (path === storeHand.STORE_HAND_PATH) {
    mcp.call = "store-hand";
    return mcp.done(deployment === null ? await serveStoreHand(request, session, env) : STAGING_REFUSED());
  }
  if (path === PLAN_MODEL_PATH) {
    mcp.call = "plan-model";
    return mcp.done(servePlanModel(session));
  }
  const call = await mcp.step("read_body", () => readCall(request, path));
  if (call === null) return mcp.done(refusal(400, "invalid_request"));
  if (stagingDeveloperToolsListOnly && call.list === undefined) return mcp.done(STAGING_REFUSED(stagingPersonaCheckFailed(session, workerEnv)));
  mcp.call = callOf(call.body);
  armSharingJudge(session, env);
  const origin = publicOrigin(request, env);
  const openOnce = onceEach((target) => openOtherContext(mcp, target, env, controlPlane));
  prefetchNamedContexts(session, namedContextsIn(call.body), openOnce);
  const store = await mcp.step("open_store", () => storeOrRefusal(session, env, controlPlane));
  if (store instanceof Response) return mcp.done(store);
  // A tool call of a run in a note's comments is Tex's, never the app's (`tools/noteRunTurn.js`). An action never is.
  const asker = session;
  if (path === TEX_MCP_CALL_PATH) session = await noteRunSession(store, session, call.meta);
  equip(mcp.watch(store), { session, env, controlPlane, ctx, request, origin, openOnce, mcp });
  // Who acts, on every record a call raises (a held ask's `actor`, which only its own person may arm or settle), as
  // `/mcp` names it (`mcp/handlers.js`): a hold raised here with no actor matched nobody's yes.
  store.actor = stampedActor(actorFor(session), deployment);
  // Every workspace the grant reaches, as `/mcp` sets it: without it a turn's search covered only the grant's own.
  store.contexts = contextsFor(session);
  // A group chat's `@context-lc` is its own home on every call, as it was in-process once the turn opened it.
  addressChatHomeWhenNamed(store);
  const answer = (result) => mcp.done(Response.json({ jsonrpc: "2.0", id: call.id, result }));
  if (call.list !== undefined) return answer({ tools: await mcp.step("answer", () => tools.list(session, store, { shape: call.list })) });
  // The call's own token goes with the env, for an ask of the control plane about this grant alone (`tools/texTurnWords.js`).
  const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (path === TEX_MCP_ACTION_PATH) {
    // A test chat's turn makes none of Tex's actions that keep the person's records (`texMcpReadOnly.js`).
    const testChat = texMcpTestChatActionRefusal(call.params, call.meta, session);
    if (testChat !== null) return answer(testChat);
    const developerAction = stagingDeveloperActionRefusal(call.params, session);
    if (developerAction !== null) return answer(developerAction);
    return answer(await mcp.step("answer", () => tools.action(call.params, store, session, { env, controlPlane, token, meta: call.meta })));
  }
  // The app's own grant, and a Lab test chat's turn on any grant, only read here (`texMcpReadOnly.js`): a write is
  // refused before anything is routed.
  const readOnly = texMcpWriteRefusal(call.params, store, session, { legacy: call.legacy, meta: call.meta });
  if (readOnly !== null) return answer(readOnly);
  const developer = stagingDeveloperRefusal(call.params, store, session, { legacy: call.legacy });
  if (developer !== null) return answer(developer);
  // A group chat that reads only its home keeps what it writes there and never publishes (`texMcpHomeOnly.js`).
  const homeOnly = await mcp.step("home_only", () => texMcpHomeOnlyRefusal(call.params, store, session, { legacy: call.legacy }));
  if (homeOnly !== null) return answer(homeOnly);
  // The turn this call is part of (`tools/texTurn.js`): its ledger, kept here between calls, is this call's.
  // The control plane is asked with the call's own token for what the turn may send out (`tools/texTurnMarks.js`).
  const turn = await mcp.step("turn", () => openTurnFor(store, session, call.meta, { door: { controlPlane, token } }));
  if (turn?.refused) return answer(turn.refused);
  if (turn) session.egress = turn.egress;
  // The Mail checker on the words and chat turns the handoff kept for the turn (`tools/doorMailChecker.js`).
  const mailLines = turn ? armDoorMailChecker(session, env, turn, store, call.meta) : () => Promise.resolve();
  // Who this call sends note mail as (`tools/notes/mail.js`): the turn's mark, as Tex's store carries it in-process.
  store.mailTurn = mailTurnFromMeta(call.meta, session);
  // A setup's search settings for the turn (`_meta.search`): only ever a narrowing of this deployment's (`search/settings.js`).
  store.searchSettings = narrowSearchSettings(store.searchSettings, call.meta?.search);
  const before = heldNow(turn?.egress?.ledger);
  const result = await mcp.step("answer", () => tools.call(call.params, store, session, call.legacy ? { legacy: true } : undefined));
  // The tool's own answer, for a connector call's outcome: only whether it was an error or held (`connectorCalls.js`).
  mcp.result(result);
  await mailLines();
  // What it marked is kept before its answer goes back: an answer whose marks were lost is withheld.
  if (turn && !(await mcp.step("turn_save", () => turn.save().then(() => true, () => false)))) return answer(unkept());
  // What the turn's ledger holds of outsiders' words, as this side marked it (`privacy/egress.js` `recordRead`): Tex's
  // own ledger takes each as a narrowing, and never sends one back. With them, the asks and the offer this call raised,
  // which Tex puts to the person as the in-process turn does (`tools/texTurnMarks.js` `raisedSince`).
  // Whether a write made the note it names (`texContract/activityHint.cjs`, a Symbol no JSON carries): Tex's own checks
  // read it (`agent/theirNotes.js`, `pageNotice.js`), so it goes back as `_meta.created`, a fact about this call alone.
  const marks = {
    ...(turn?.egress?.ledger?.untrusted === true ? { untrusted: true } : {}),
    ...(turn?.egress?.ledger?.outside === true ? { outside: true } : {}),
    ...(activityHintOf(result)?.created === true ? { created: true } : {}),
    ...(turn ? raisedSince(turn.egress.ledger, before) : {}),
  };
  // A note link's key, signed here with this deployment's secret, which Tex's Worker never holds (`texDoorPreview.js`).
  const preview = await previewMarkFor(call.params, result, asker, { env: workerEnv, contexts: store.contexts });
  if (preview !== null) marks.preview = preview;
  return answer(Object.keys(marks).length > 0 ? { ...result, _meta: { ...(result?._meta ?? {}), ...marks } } : result);
}

/**
 * A batch (`texMcpBatch.js`): the session above, then one store, equipped as a single call's is, and every entry on it.
 * The other workspaces its entries name open once each, as a single call's do.
 */
async function serveBatch(request, { workerEnv, env, ctx, mcp, session, controlPlane, tools, deployment }) {
  const batch = await mcp.step("read_body", () => readBatch(request));
  if (batch === null) return mcp.done(refusal(400, "invalid_request"));
  mcp.call = "tools/batch";
  armSharingJudge(session, env);
  const origin = publicOrigin(request, env);
  const openOnce = onceEach((target) => openOtherContext(mcp, target, env, controlPlane));
  prefetchNamedContexts(session, namedContextsIn(batch.calls.filter((entry) => entry.kind === "call").map((entry) => ({ method: "tools/call", params: entry.params }))), openOnce);
  const store = await mcp.step("open_store", () => storeOrRefusal(session, env, controlPlane));
  if (store instanceof Response) return mcp.done(store);
  // Its tool calls are Tex's when they are a note run's, as a single call's are; its actions stay the app's.
  const acting = batch.calls.some((entry) => entry.kind === "call") ? await noteRunSession(store, session, batch.meta) : session;
  equip(mcp.watch(store), { session: acting, env, controlPlane, ctx, request, origin, openOnce, mcp });
  store.actor = stampedActor(actorFor(acting), deployment);
  store.contexts = contextsFor(acting);
  // A group chat's `@context-lc` is its own home in a batch too, whichever entry names it.
  addressChatHomeWhenNamed(store);
  const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const door = { tools, store, session, acting, env, workerEnv, controlPlane, token, mcp };
  if (batch.stream) return streamedBatch(batch, door, ctx);
  const answers = await answerBatch(batch, door);
  return mcp.done(Response.json({ jsonrpc: "2.0", id: batch.id, result: { answers } }));
}

/**
 * A batch that asked for its answers as they come (`doorBatch.cjs` STREAMED ANSWERS): one JSON line each, then
 * `{ done: true }`. The response starts at once; a throw ends the stream without `done`, which the caller reads as
 * broken.
 */
function streamedBatch(batch, door, ctx) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const response = new Response(readable, { headers: { "Content-Type": STREAM_CONTENT_TYPE, "Cache-Control": "no-store" } });
  const lines = streamBatch(batch, door, (line) => {
    // Queued in order and never awaited, so a caller that stops reading holds back no entry.
    writer.write(encoder.encode(`${JSON.stringify(line)}\n`)).catch(() => {});
  })
    .catch(() => {})
    .then(() => {
      writer.close().catch(() => {});
    })
    .then(() => door.mcp.done(response));
  ctx?.waitUntil?.(lines);
  return response;
}
