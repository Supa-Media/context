/**
 * TEX'S DOOR, SEVERAL CALLS IN ONE REQUEST (`texMcpDoor.js` `TEX_MCP_BATCH_PATH`, the contract's
 * `texContract/doorBatch.cjs`).
 *
 * Every request to the door resolves its token, opens the workspace's storage binding (a decrypted credential, opened
 * per request and never kept: non-negotiable 1), opens the turn's ledger and saves it. Before its model a warm text
 * made about 22 such requests (2026-11-29), each paying all of it, so the calls before the model ran at four to five
 * times their Nov 13 count. Tex's Worker now sends the calls it makes together (the same turn, the same tick) as one
 * batch, and the door pays that once:
 *
 *   - One token, one session, one scope check, one store: every entry runs as the token's own person, on the store
 *     the token opens, exactly as each would alone. A batch carries no token of its own per entry and no workspace
 *     an entry can name that its call alone could not (`context: "@name"` is still the tool's own check).
 *   - One `_meta` for the whole batch (`turn`, `ownRun`, `mailTurn`, `search`): the turn is opened once and saved once,
 *     after every entry has answered. An entry's own `_meta` may carry only `legacy`.
 *   - Each entry meets every gate its single request meets: a tool through `callToolForSession` behind the console's
 *     read-only refusal and the group home's (`texMcpReadOnly.js`, `texMcpHomeOnly.js`); an action through
 *     `callTexAction`; a list through `toolsForSession`.
 *   - A call that leaves for an outside service (a connector, `mcp/connectorCalls.js`) is never batched: it is
 *     answered `not_batched`, and Tex sends it alone, so its outcome is still counted once per request.
 *   - One entry failing answers that entry's `{ error: { status, code } }`, the status and code its single request
 *     would have refused with; the others answer as they would have.
 *   - The turn's marks (`untrusted`, `outside`, and the asks and the offer raised) are read once every entry is done:
 *     the ledger marks go on every tool answer, as each single answer carries them, and what was raised goes on the
 *     last tool answer only, so Tex adds each ask once (`contextMcpBinding.js` `withContextMarks` adds by id anyway).
 *
 *   - Streamed (`params.stream`, since contract 0.10.0, `streamBatch`): each entry's answer goes as soon as it has
 *     answered and its marks are kept, so a fast call is never held back by a slow one beside it. The turn is still
 *     opened once; it is saved only when what it holds changed, one save at a time, before the answers that depend on
 *     it. Without `stream` a batch answers as one JSON body, as before, so an older caller keeps working.
 *
 * Ids only are timed: the request is `tools/batch` (`mcp/mcpEntryPoint.js`), each entry's steps summed under it.
 */

import { BATCH_METHOD, MAX_BATCH_CALLS, NOT_BATCHED } from "../../../../packages/shared/src/texContract/doorBatch.cjs";
import { armDoorMailChecker } from "../tools/doorMailChecker.js";
import { openTurnFor, unkept } from "../tools/texTurn.js";
import { heldNow, raisedSince } from "../tools/texTurnMarks.js";
import { mailTurnFromMeta } from "./texMailTurnMeta.js";
import { narrowSearchSettings } from "../search/settings.js";
import { texMcpTestChatActionRefusal, texMcpWriteRefusal } from "./texMcpReadOnly.js";
import { stagingDeveloperActionRefusal, stagingDeveloperRefusal } from "./stagingDevelopers.js";
import { texMcpHomeOnlyRefusal } from "./texMcpHomeOnly.js";
import { activityHintOf } from "../live/activityHint.js";
import { previewMarkFor } from "./texDoorPreview.js";
import { callOf } from "../mcp/mcpEntryPoint.js";
import { connectorOf } from "../mcp/connectorCalls.js";

/** A batch's body: its entries are a few kilobytes each, and a big action (a kept file) goes alone. */
export const MAX_BATCH_BODY_BYTES = 4 * 1024 * 1024;
const LIST_SHAPES = new Set(["v2", "v1", "all"]);
const KINDS = new Set(["call", "action", "list"]);

/** An entry's answer when it is refused: its single request's status and code, never a body. */
const entryError = (status, code) => ({ error: { status, code } });

/**
 * The batch in the body: `{ id, calls: [{ kind, name?, arguments?, legacy?, shape? }], meta }`, or null for anything
 * else (a refusal, as a bad single call is). At most `MAX_BATCH_CALLS` entries, at least one.
 */
export async function readBatch(request) {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > MAX_BATCH_BODY_BYTES) return null;
  const text = await request.text();
  if (text.length > MAX_BATCH_BODY_BYTES) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body) || body.jsonrpc !== "2.0" || body.method !== BATCH_METHOD) return null;
  const id = typeof body.id === "string" || Number.isInteger(body.id) ? body.id : null;
  const params = body.params;
  if (params === null || typeof params !== "object" || !Array.isArray(params.calls)) return null;
  if (params.calls.length === 0 || params.calls.length > MAX_BATCH_CALLS) return null;
  const calls = [];
  for (const entry of params.calls) {
    const read = entryOf(entry);
    if (read === null) return null;
    calls.push(read);
  }
  const meta = params._meta !== null && typeof params._meta === "object" && !Array.isArray(params._meta) ? params._meta : {};
  return { id, calls, meta, stream: params.stream === true };
}

function entryOf(entry) {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry) || !KINDS.has(entry.kind)) return null;
  if (entry.kind === "list") {
    const shape = entry.shape ?? "v2";
    return LIST_SHAPES.has(shape) ? { kind: "list", shape } : null;
  }
  if (typeof entry.name !== "string" || entry.name === "") return null;
  const args = entry.arguments ?? {};
  if (args === null || typeof args !== "object" || Array.isArray(args)) return null;
  return { kind: entry.kind, params: { name: entry.name, arguments: args }, legacy: entry.kind === "call" && entry.legacy === true };
}

/**
 * The batch's turn, opened once, and `one`, which answers one entry on the request's one store. `door` is what the
 * single path hands its call: `{ tools, store, session, env, workerEnv, controlPlane, token, mcp }`, and `acting`, who its tool calls are made as.
 */
async function openBatch(batch, { tools, store, session, acting = session, env, workerEnv, controlPlane, token, mcp }) {
  const { calls, meta } = batch;
  const toolCalls = calls.some((entry) => entry.kind === "call");
  // The turn once for the batch, only when a tool call is in it, as a lone action or list opens none.
  const turn = toolCalls ? await mcp.step("turn", () => openTurnFor(store, acting, meta, { door: { controlPlane, token } })) : null;
  if (turn && !turn.refused) session.egress = acting.egress = turn.egress;
  const mailLines = turn && !turn.refused ? armDoorMailChecker(acting, env, turn, store, meta) : () => Promise.resolve();
  store.mailTurn = mailTurnFromMeta(meta, session);
  store.searchSettings = narrowSearchSettings(store.searchSettings, meta?.search);

  const one = async (entry) => {
    try {
      if (entry.kind === "list") return { result: { tools: await mcp.step("answer", () => tools.list(session, store, { shape: entry.shape })) } };
      if (entry.kind === "action") {
        const testChat = texMcpTestChatActionRefusal(entry.params, meta, session);
        if (testChat !== null) return { result: testChat };
        const developerAction = stagingDeveloperActionRefusal(entry.params, session);
        if (developerAction !== null) return { result: developerAction };
        return { result: await mcp.step("answer", () => tools.action(entry.params, store, session, { env, controlPlane, token, meta })) };
      }
      // An outside service's call goes alone, so its outcome is one request's (`connectorCalls.js`).
      if (connectorOf(callOf({ method: "tools/call", params: entry.params })) !== null) return entryError(400, NOT_BATCHED);
      const readOnly = texMcpWriteRefusal(entry.params, store, acting, { legacy: entry.legacy, meta });
      if (readOnly !== null) return { result: readOnly };
      const developer = stagingDeveloperRefusal(entry.params, store, acting, { legacy: entry.legacy });
      if (developer !== null) return { result: developer };
      const homeOnly = await mcp.step("home_only", () => texMcpHomeOnlyRefusal(entry.params, store, acting, { legacy: entry.legacy }));
      if (homeOnly !== null) return { result: homeOnly };
      if (turn?.refused) return { result: turn.refused };
      const result = await mcp.step("answer", () => tools.call(entry.params, store, acting, entry.legacy ? { legacy: true } : undefined));
      const marks = activityHintOf(result)?.created === true ? { created: true } : {};
      const preview = await previewMarkFor(entry.params, result, session, { env: workerEnv, contexts: store.contexts });
      if (preview !== null) marks.preview = preview;
      return { result, marks, tool: true };
    } catch {
      return entryError(500, "server_error");
    }
  };
  return { live: turn && !turn.refused ? turn : null, mailLines, one };
}

/** A tool answer with the turn's marks on it, as its single request's answer carries them. */
function marked(entry, marks) {
  const all = { ...marks, ...entry.marks };
  const result = entry.result;
  return Object.keys(all).length > 0 ? { ...result, _meta: { ...(result?._meta ?? {}), ...all } } : result;
}

const ledgerMarksOf = (ledger) => ({ ...(ledger?.untrusted === true ? { untrusted: true } : {}), ...(ledger?.outside === true ? { outside: true } : {}) });

/** Every entry of `batch`, answered together once the last has, in order of the calls. */
export async function answerBatch(batch, door) {
  const { live, mailLines, one } = await openBatch(batch, door);
  const before = heldNow(live?.egress?.ledger);
  const answered = await Promise.all(batch.calls.map(one));

  await mailLines();
  // What every call marked is kept before any answer goes back: a batch whose marks were lost is withheld, each tool
  // answer as its single request's would be.
  if (live && !(await door.mcp.step("turn_save", () => live.save().then(() => true, () => false)))) {
    for (const entry of answered) if (entry.tool) entry.result = unkept();
    return answered.map(({ result, error }) => (error ? { error } : { result }));
  }
  const ledger = live ? live.egress.ledger : null;
  const ledgerMarks = ledgerMarksOf(ledger);
  const raised = ledger ? raisedSince(ledger, before) : {};
  const lastTool = answered.findLastIndex((entry) => entry.tool === true);
  return answered.map((entry, at) => {
    if (entry.error) return { error: entry.error };
    if (!entry.tool) return { result: entry.result };
    return { result: marked(entry, { ...ledgerMarks, ...(at === lastTool ? raised : {}) }) };
  });
}

/**
 * Every entry of `batch`, each handed to `send(line)` as soon as it has answered (`doorBatch.cjs` STREAMED ANSWERS), so
 * a fast call is never held back by a slow one beside it. A tool answer goes only once what the turn holds is kept:
 * the marks are read, then saved when they changed since the last save (one save at a time, in the order the calls
 * finish), and the answer carries what that save kept, the asks raised since the last answer included, so each ask
 * reaches Tex once. A save that fails withholds the answers waiting on it, as a single request's would be. Once every
 * entry has answered the turn is saved as the whole batch's is, and `{ done: true }` ends it.
 */
export async function streamBatch(batch, door, send) {
  const { live, mailLines, one } = await openBatch(batch, door);
  let kept = live?.kept ?? null;
  let saved = false;
  let handed = heldNow(live?.egress?.ledger);
  let queue = Promise.resolve();
  // One keep at a time: the marks as they stand, saved when they changed. Resolves with what the answer may carry.
  const keep = () => {
    const run = queue.then(async () => {
      await mailLines();
      const ledger = live.egress.ledger;
      const state = live.state();
      const marks = ledgerMarksOf(ledger);
      const raised = raisedSince(ledger, handed);
      const held = heldNow(ledger);
      if (state !== kept) {
        await door.mcp.step("turn_save", () => live.save());
        kept = state;
        saved = true;
      }
      handed = held;
      return { ...marks, ...raised };
    });
    queue = run.catch(() => {});
    return run;
  };
  await Promise.all(
    batch.calls.map(async (call, at) => {
      const entry = await one(call);
      if (entry.error) return send({ at, error: entry.error });
      if (!entry.tool || live === null) return send({ at, result: entry.tool ? marked(entry, {}) : entry.result });
      let marks;
      try {
        marks = await keep();
      } catch {
        return send({ at, result: unkept() });
      }
      return send({ at, result: marked(entry, marks) });
    }),
  );
  await mailLines();
  // The whole turn once more, as the batch's one save would (the group, the time it lives), never holding an answer:
  // only when no answer's save already wrote what it holds now.
  if (live && (!saved || live.state() !== kept)) await door.mcp.step("turn_save", () => live.save().then(() => true, () => false));
  send({ done: true });
}
