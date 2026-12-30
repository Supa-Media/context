/**
 * `tex_model`: one model round Tex's own Worker asks Context for, over the `TexMcp` binding (`src/tools/texModel.js`,
 * docs/decisions/texting-assistant/tex-service.md; the requests are Tex's Worker's, as `test/recordedDoor.mjs` sends them).
 *
 * The round runs on Context's own client and is metered on the person the grant token stands for, never on anything
 * the call names. These checks are the attacks: no grant, another person's grant (it meters as that person, never
 * as the one it names), a grant that is not one of Tex's texting grants, and the action asked as a model's tool
 * through `/mcp`, where it is an unknown tool.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   `texModelAction` metering on `args.workspaceId` instead of the session's
 *     → "another person's grant is metered as that person, whatever the call names" and "the action checks what it is asked" fail
 *   `texModelAction` taking any client id
 *     → "a grant that is not Tex's texting grant is refused" fails
 *   `roundRefusal` letting unknown top-level keys through
 *     → "each round is metered on the calling grant's person" and "a round's body is checked" fail
 *   `texModelAction`'s meter reading `a.workspaceId` before the session's
 *     → "each round is metered on the calling grant's person and never another's" fails (and the two `ask` checks)
 *   `roundRefusal` with no `max_tokens` ceiling (and no explicit `stream` check, which the key list also holds)
 *     → "a round's body is checked before anything is sent" fails
 *   `roundRefusal` taking any tool (a server tool included), or `mail-run` on a group chat's grant
 *     → "a round's body is checked before anything is sent" fails
 *   `texModelAction` without its per-purpose grant check (2026-11-28, note runs on the console's grant)
 *     → "each purpose only on its own grant" and "a round's body is checked" fail
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker, { TexMcp } from "../src/index.js";
import { TEX_MCP_ACTION_PATH } from "../src/http/texMcpDoor.js";
import { texModelAction } from "../src/tools/texModel.js";
import { createControlPlane } from "../src/controlPlane/index.js";
import { callToolForSession } from "../src/tools/session.js";
import { doorCall, DoorError } from "./recordedDoor.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-tex-model.test";
const DEV_TOKEN = `cat_texmodel_dev_${"0".repeat(22)}`;
const EVE_TOKEN = `cat_texmodel_eve_${"1".repeat(22)}`;
const APP_TOKEN = `cat_texmodel_app_${"2".repeat(22)}`;
const READ_TOKEN = `cat_texmodel_read_${"3".repeat(21)}`;
const DEV_CONSOLE = `cat_texmodel_devapp_${"4".repeat(19)}`;
const EVE_CONSOLE = `cat_texmodel_eveapp_${"5".repeat(19)}`;
const MODEL = "anthropic/claude-test-5";
const AI = { AI_GATEWAY_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", AI_GATEWAY_ID: "context-gw", AI_GATEWAY_TOKEN: `gw-token-${"a".repeat(20)}` };
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, ...AI };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLETX",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETX",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

/** The `CONTEXT_MCP` binding as Tex's Worker holds it. */
const binding = {
  async fetch(request) {
    const { ctx, settle } = createWorkerCtx();
    const response = await TexMcp.fetch(request, env, ctx);
    await settle();
    return response;
  },
};

/** The AI Gateway, answering every round with a verdict and its thinking; each body it was sent is kept. */
const sent = [];
const sentHeaders = [];
let failModel = false;
/** A test's own answer from the AI Gateway, as a function returning a Response, or null for the verdict above. */
let nextAnswer = null;
let controlPlane;
let restore = [];
before(async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.startsWith("https://gateway.ai.cloudflare.com/")) {
      sent.push(JSON.parse(init.body));
      sentHeaders.push(init.headers);
      if (failModel) return new Response("{}", { status: 500 });
      if (nextAnswer !== null) return nextAnswer();
      return Response.json({ content: [{ type: "thinking", thinking: "It ran the tests once." }, { type: "text", text: "VERDICT: keep_going\nADVICE: Run them ten times." }], usage: { input_tokens: 40, output_tokens: 7 }, stop_reason: "end_turn" });
    }
    return previous(input, init);
  };
  restore.push(() => (globalThis.fetch = previous));
  const s3 = createS3Backend(S3_ENDPOINT);
  restore.push(s3.install());
  controlPlane = createControlPlaneStub();
  restore.push(controlPlane.install());
  controlPlane.serveTreesFrom(null, { s3 });
  controlPlane.addWorkspace("ws_texmodel_dev", "texmodeldev", storage("texmodel-dev"));
  controlPlane.addWorkspace("ws_texmodel_eve", "texmodeleve", storage("texmodel-eve"));
  s3.bucketFor("texmodel-dev").set("index.md", { body: "# Dev", etag: "d0" });
  s3.bucketFor("texmodel-eve").set("index.md", { body: "# Eve", etag: "e0" });
  const scopes = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ workspaceId: "ws_texmodel_dev", role: "owner", userId: "user_texmodel_dev", accessToken: DEV_TOKEN, scopes, clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texmodel_eve", role: "owner", userId: "user_texmodel_eve", accessToken: EVE_TOKEN, scopes, clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texmodel_dev", role: "owner", userId: "user_texmodel_dev", accessToken: APP_TOKEN, scopes, clientId: "claude_desktop" });
  await controlPlane.addGrant({ workspaceId: "ws_texmodel_dev", role: "owner", userId: "user_texmodel_dev", accessToken: READ_TOKEN, scopes: ["context:read"], clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texmodel_dev", role: "owner", userId: "user_texmodel_dev", accessToken: DEV_CONSOLE, scopes, clientId: "context_console" });
  await controlPlane.addGrant({ workspaceId: "ws_texmodel_eve", role: "owner", userId: "user_texmodel_eve", accessToken: EVE_CONSOLE, scopes, clientId: "context_console" });
});
after(() => {
  for (const undo of restore.reverse()) undo?.();
});

const ROUND = { model: MODEL, system: "You check jobs.", messages: [{ role: "user", text: "Is the job finished?" }], tools: [], cacheTail: false, display: "summarized", effort: "high" };

test("a job's check over the door: one round on Context's client, metered on the grant's person", async () => {
  sent.length = 0;
  const before = controlPlane.builtinReports.length;
  const served = await modelAt(DEV_TOKEN, { op: "ask", purpose: "job-check", ...ROUND });
  assert.equal(served.isError, undefined, served.content?.[0]?.text);
  const answer = served.structuredContent;
  assert.equal(answer.text, "VERDICT: keep_going\nADVICE: Run them ten times.");
  // The thinking comes back as the text the advisor reads it from.
  assert.equal(answer.thinking, "It ran the tests once.");
  assert.equal(answer.usage.input, 40);
  // What went to the model: the role's instructions, the brief unmarked for the cache, its thinking asked back, the effort.
  assert.equal(sent.length, 1);
  assert.equal(sent[0].system[0].text, "You check jobs.");
  assert.equal(sent[0].messages[0].content[0].cache_control, undefined);
  assert.match(sent[0].messages[0].content[0].text, /Is the job finished\?$/);
  assert.deepEqual(sent[0].thinking, { type: "adaptive", display: "summarized" });
  assert.deepEqual(sent[0].output_config, { effort: "high" });
  const reports = controlPlane.builtinReports.slice(before);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].workspaceId, "ws_texmodel_dev");
  assert.equal(reports[0].background, true);
  assert.equal(reports[0].inputTokens, 40);
  assert.equal(reports[0].failed, false);
  assert.equal(reports[0].model, MODEL);
});

test("another person's grant is metered as that person, whatever the call names", async () => {
  const before = controlPlane.builtinReports.length;
  // A forged call straight at the door on Eve's grant, naming Dev's workspace and token in its arguments: the door reads neither.
  const forged = { op: "ask", purpose: "job-check", ...ROUND, workspaceId: "ws_texmodel_dev", accessToken: DEV_TOKEN, expectedWorkspaceId: "ws_texmodel_dev" };
  const answered = await doorCall(binding, EVE_TOKEN, { name: "tex_model", arguments: forged }, { action: true });
  assert.equal(answered.isError, undefined);
  const reports = controlPlane.builtinReports.slice(before);
  assert.deepEqual(reports.map((report) => report.workspaceId), ["ws_texmodel_eve"]);
});

test("no grant is refused before anything is sent, and a failed round is metered failed and says only that it failed", async () => {
  sent.length = 0;
  await assert.rejects(modelAt(undefined, { op: "ask", purpose: "job-check", ...ROUND }), (error) => error instanceof DoorError && error.status === 401);
  // Straight at the door, with no Authorization header: 401, and no model round.
  const { ctx, settle } = createWorkerCtx();
  const refused = await TexMcp.fetch(new Request(`https://context-mcp.binding${TEX_MCP_ACTION_PATH}`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tex_model", arguments: { op: "ask", purpose: "job-check", ...ROUND } } }) }), env, ctx);
  await settle();
  assert.equal(refused.status, 401);
  assert.equal(sent.length, 0);
  failModel = true;
  try {
    const before = controlPlane.builtinReports.length;
    const failed = await modelAt(DEV_TOKEN, { op: "ask", purpose: "job-check", ...ROUND });
    assert.equal(failed.isError, true);
    assert.match(failed.content[0].text, /model round failed/);
    const reports = controlPlane.builtinReports.slice(before);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].failed, true);
  } finally {
    failModel = false;
  }
});

test("a grant that is not Tex's texting grant is refused, and nothing is sent or metered", async () => {
  sent.length = 0;
  const before = controlPlane.builtinReports.length;
  const refused = await modelAt(APP_TOKEN, { op: "ask", purpose: "job-check", ...ROUND });
  assert.equal(refused.isError, true);
  assert.equal(sent.length, 0);
  assert.equal(controlPlane.builtinReports.length, before);
});

test("tex_model is no model's tool: through /mcp, and through the tool dispatcher, it is an unknown tool", async () => {
  sent.length = 0;
  const { ctx, settle } = createWorkerCtx();
  const viaMcp = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${DEV_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tex_model", arguments: { op: "ask", purpose: "job-check", ...ROUND } } }),
    }),
    env,
    ctx,
  );
  const answer = JSON.parse(await viaMcp.text());
  await settle();
  assert.ok(answer.error || answer.result?.isError === true, JSON.stringify(answer).slice(0, 200));
  assert.equal(sent.length, 0);
  // Not listed either.
  const { ctx: listCtx, settle: listSettle } = createWorkerCtx();
  const listed = await worker.fetch(
    new Request("https://mcp.context.test/mcp", { method: "POST", headers: { Authorization: `Bearer ${DEV_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) }),
    env,
    listCtx,
  );
  const tools = JSON.parse(await listed.text());
  await listSettle();
  assert.ok(Array.isArray(tools.result?.tools));
  assert.ok(!tools.result.tools.some((tool) => tool.name === "tex_model"));
  const session = { actorClientId: "context_texts", actorUserId: "user_texmodel_dev", workspaceId: "ws_texmodel_dev", scopes: ["context:read", "context:write"] };
  const dispatched = await callToolForSession({ name: "tex_model", arguments: { op: "ask", purpose: "job-check", ...ROUND } }, { getSettings: async () => null, readFile: async () => null, get: async () => null }, session);
  assert.equal(dispatched.isError, true);
  assert.equal(sent.length, 0);
});

test("the action checks what it is asked: a known purpose and op, a model this deployment runs, one user message, no tools", async () => {
  const usage = [];
  const controlPlane = { recordBuiltinUsage: async (token, workspaceId, fields) => (usage.push({ token, workspaceId, ...fields }), true) };
  const session = { actorClientId: "context_texts", actorUserId: "u", workspaceId: "ws_a", scopes: ["context:read", "context:write"] };
  Object.defineProperty(session, "accessToken", { value: "cat_own_token_000000000", enumerable: false });
  const asked = [];
  const ask = async (call) => (asked.push(call), { text: "ok", thinking: "", usage: { input: 1, output: 1 }, stop: "end_turn" });
  const door = { env: AI, controlPlane, ask };
  const run = (args) => texModelAction({ op: "ask", purpose: "job-check", ...ROUND, ...args }, session, door);
  assert.equal((await run({ purpose: "chat" })).isError, true);
  assert.equal((await run({ op: "stream" })).isError, true);
  assert.equal((await run({ model: "@cf/some/model" })).isError, true);
  assert.equal((await run({ messages: [{ role: "user", text: "a" }, { role: "user", text: "b" }] })).isError, true);
  assert.equal((await run({ messages: [{ role: "assistant", text: "a" }] })).isError, true);
  assert.equal((await run({ tools: [{ name: "send" }] })).isError, true);
  assert.equal(asked.length, 0);
  assert.equal(usage.length, 0);
  // Read-only scope, or no door (Tex in-process in the gateway): refused.
  assert.equal((await texModelAction({ op: "ask", purpose: "job-check", ...ROUND }, { ...session, scopes: ["context:read"], accessToken: "x" }, door)).isError, true);
  assert.equal((await texModelAction({ op: "ask", purpose: "job-check", ...ROUND }, session, {})).isError, true);
  // A round Tex ran on keys of its own is metered the same way, on the session's person.
  const metered = await texModelAction({ op: "meter", purpose: "job-check", model: MODEL, usage: { input: 9, output: 3 }, failed: false, ms: 120, workspaceId: "ws_other" }, session, door);
  assert.equal(metered.isError, undefined);
  assert.deepEqual(usage, [{ token: "cat_own_token_000000000", workspaceId: "ws_a", input: 9, output: 3, cacheRead: 0, cacheWrite: 0, model: MODEL, decision: 0, failed: false, ms: 120, background: true }]);
});

test("share: the run's spend by model, asked of the control plane on the session's own grant, never the one it names", async () => {
  const asked = [];
  const controlPlane = { recordBuiltinUsage: async () => true, builtinSpendShare: async (token, workspaceId, parts) => (asked.push({ token, workspaceId, parts }), { used: 3 }) };
  const session = { actorClientId: "context_texts", actorUserId: "u", workspaceId: "ws_a", scopes: ["context:read"] };
  Object.defineProperty(session, "accessToken", { value: "cat_own_token_000000000", enumerable: false });
  const door = { env: AI, controlPlane };
  // A read-only texting grant's turn may ask, as it may start and meter.
  const shared = await texModelAction({ op: "share", purpose: "texted-turn", usage: [{ model: MODEL, input: 10, output: 2, cacheRead: 4 }, { model: "", input: 9 }], workspaceId: "ws_other" }, session, door);
  assert.deepEqual(shared.structuredContent, { used: 3 });
  assert.deepEqual(asked, [{ token: "cat_own_token_000000000", workspaceId: "ws_a", parts: [{ model: MODEL, input: 10, output: 2, cacheRead: 4, cacheWrite: 0 }] }]);
  // No usage, or a meter that cannot be read, is an error, never a made-up percent.
  assert.equal((await texModelAction({ op: "share", purpose: "texted-turn", usage: [] }, session, door)).isError, true);
  const down = { env: AI, controlPlane: { ...controlPlane, builtinSpendShare: async () => null } };
  assert.equal((await texModelAction({ op: "share", purpose: "texted-turn", usage: [{ model: MODEL, input: 1 }] }, session, down)).isError, true);
});

/* ---- op `round`: one round of a tool-using turn, its body built by Tex's road and sent by Context. ---- */

const TOOLS = [{ name: "search", description: "Search the person's notes.", inputSchema: { type: "object", properties: { query: { type: "string" } } } }];
const TURN = { model: MODEL, system: "You are Tex.", messages: [{ role: "user", text: "What is on today?" }], tools: TOOLS };
const toolAnswer = () => Response.json({ content: [{ type: "tool_use", id: "toolu_1", name: "search", input: { query: "today" } }], usage: { input_tokens: 50, output_tokens: 4, cache_read_input_tokens: 10 }, stop_reason: "tool_use" });

/** One `tex_model` call over the door as `token`: the result (`structuredContent` is the answer). */
const modelAt = (token, args) => doorCall(binding, token, { name: "tex_model", arguments: args }, { action: true });
/** The round body Tex's Worker sends for one round of a tool-using turn: the Messages body, as Tex builds it. */
const roundBodyOf = (turn) => ({
  model: "claude-test-5",
  max_tokens: 1024,
  system: [{ type: "text", text: turn.system }],
  messages: [{ role: "user", content: [{ type: "text", text: turn.messages[0].text }] }],
  tools: turn.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema })),
});

test("a round of a tool-using turn goes over the door: the body as Tex builds it, sent on Context's keys, its answer as Tex reads it", async () => {
  sent.length = 0;
  sentHeaders.length = 0;
  nextAnswer = toolAnswer;
  try {
    const before = controlPlane.builtinReports.length;
    const answered = await modelAt(DEV_TOKEN, { op: "round", purpose: "mail-run", body: roundBodyOf(TURN) });
    assert.equal(answered.isError, undefined, answered.content?.[0]?.text);
    const served = answered.structuredContent;
    assert.equal(served.status, 200);
    assert.equal(served.refusal, null);
    assert.deepEqual(JSON.parse(served.body).content.filter((block) => block.type === "tool_use").map((block) => [block.id, block.name, block.input]), [["toolu_1", "search", { query: "today" }]]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].model, "claude-test-5");
    assert.equal(sent[0].tools[0].name, "search");
    assert.match(sent[0].messages[0].content[0].text, /What is on today\?$/);
    // Context's own gateway token went with it, and nothing of Tex's config.
    assert.equal(sentHeaders[0]["cf-aig-authorization"], `Bearer ${AI.AI_GATEWAY_TOKEN}`);
    const reports = controlPlane.builtinReports.slice(before);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].workspaceId, "ws_texmodel_dev");
    assert.equal(reports[0].noteRun, true);
    assert.equal(reports[0].background, undefined);
    assert.equal(reports[0].inputTokens, 50);
    assert.equal(reports[0].cacheReadTokens, 10);
    assert.equal(reports[0].model, MODEL);
    assert.equal(reports[0].failed, false);
  } finally {
    nextAnswer = null;
  }
});

test("each round is metered on the calling grant's person and never another's", async () => {
  nextAnswer = toolAnswer;
  try {
    const before = controlPlane.builtinReports.length;
    await modelAt(DEV_TOKEN, { op: "round", purpose: "mail-run", body: roundBodyOf(TURN) });
    await modelAt(EVE_TOKEN, { op: "round", purpose: "mail-run", body: roundBodyOf(TURN) });
    await modelAt(EVE_TOKEN, { op: "round", purpose: "mail-run", body: roundBodyOf(TURN) });
    await modelAt(DEV_TOKEN, { op: "round", purpose: "mail-run", body: roundBodyOf(TURN) });
    assert.deepEqual(controlPlane.builtinReports.slice(before).map((report) => report.workspaceId), ["ws_texmodel_dev", "ws_texmodel_eve", "ws_texmodel_eve", "ws_texmodel_dev"]);
    // Naming someone else in the call: the arguments' workspace is never read, and a body that names one is refused.
    const named = await modelAt(EVE_TOKEN, { op: "round", purpose: "mail-run", workspaceId: "ws_texmodel_dev", accessToken: DEV_TOKEN, body: { model: "claude-test-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] } });
    assert.equal(named.isError, undefined);
    const forged = await modelAt(EVE_TOKEN, { op: "round", purpose: "mail-run", body: { model: "claude-test-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }], metadata: { workspace: "ws_texmodel_dev" } } });
    assert.equal(forged.isError, true);
    assert.deepEqual(controlPlane.builtinReports.slice(before + 4).map((report) => report.workspaceId), ["ws_texmodel_eve"]);
  } finally {
    nextAnswer = null;
  }
});

test("a round on a grant that is not Tex's texting grant, a read-only grant, or no grant is refused: nothing sent, nothing metered", async () => {
  sent.length = 0;
  const before = controlPlane.builtinReports.length;
  for (const grantToken of [APP_TOKEN, READ_TOKEN]) {
    assert.equal((await modelAt(grantToken, { op: "round", purpose: "mail-run", body: roundBodyOf(TURN) })).isError, true, grantToken);
  }
  await assert.rejects(modelAt(undefined, { op: "round", purpose: "mail-run", body: roundBodyOf(TURN) }), (error) => error instanceof DoorError && error.status === 401);
  assert.equal(sent.length, 0);
  assert.equal(controlPlane.builtinReports.length, before);
});

test("a refused round says only what the 400 was about, and the thinking refusal reaches Tex as it would on its own keys", async () => {
  nextAnswer = () => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "messages.1.content.0: Invalid signature in thinking block, quoting what the person wrote" } }), { status: 400 });
  try {
    const before = controlPlane.builtinReports.length;
    const first = await modelAt(DEV_TOKEN, { op: "round", purpose: "mail-run", body: roundBodyOf(TURN) });
    assert.deepEqual(first.structuredContent, { status: 400, refusal: "thinking" });
    assert.doesNotMatch(JSON.stringify(first), /quoting/);
    const second = await modelAt(DEV_TOKEN, { op: "round", purpose: "mail-run", body: roundBodyOf(TURN) });
    assert.equal(second.structuredContent?.refusal, "thinking");
    const reports = controlPlane.builtinReports.slice(before);
    assert.deepEqual(reports.map((report) => [report.workspaceId, report.failed]), [["ws_texmodel_dev", true], ["ws_texmodel_dev", true]]);
  } finally {
    nextAnswer = null;
  }
});

test("a round's body is checked before anything is sent: size, stream, its keys, the model, max_tokens", async () => {
  const usage = [];
  const controlPlane = { recordBuiltinUsage: async (token, workspaceId, fields) => (usage.push({ token, workspaceId, ...fields }), true), startBuiltinTurn: async () => ({ allowed: true, remaining: 1 }) };
  const session = { actorClientId: "context_texts", actorUserId: "u", workspaceId: "ws_a", scopes: ["context:read", "context:write"] };
  Object.defineProperty(session, "accessToken", { value: "cat_own_token_000000000", enumerable: false });
  const group = { ...session, actorClientId: "context_texts_group" };
  Object.defineProperty(group, "accessToken", { value: "cat_group_token_00000000", enumerable: false });
  const bodies = [];
  let reply = { status: 200, text: JSON.stringify({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 3, output_tokens: 2 } }), refusal: null };
  const send = async (body) => (bodies.push(body), reply);
  const door = { env: AI, controlPlane, send };
  const good = { model: "claude-test-5", max_tokens: 1024, system: [{ type: "text", text: "You are Tex." }], messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], tools: [], output_config: { effort: "low" } };
  const run = (body, purpose = "mail-run") => texModelAction({ op: "round", purpose, body }, session, door);
  const refusals = [
    { ...good, messages: [{ role: "user", content: [{ type: "text", text: "x".repeat(3_000_001) }] }] },
    { ...good, stream: true },
    { ...good, stream: false },
    { ...good, metadata: { user_id: "someone" } },
    { ...good, workspaceId: "ws_other" },
    { ...good, model: "gpt-something" },
    { ...good, model: "anthropic/claude-test-5" },
    { ...good, max_tokens: 128_001 },
    { ...good, max_tokens: undefined },
    { ...good, messages: [] },
    { ...good, thinking: "on" },
    // A server tool (one the provider runs, on our bill) or a tool with keys `gatewayBody` never writes.
    { ...good, tools: [{ type: "web_search_20250305", name: "web_search" }] },
    { ...good, tools: [{ name: "search", input_schema: { type: "object" }, type: "custom" }] },
    "not an object",
  ];
  for (const body of refusals) {
    const answer = await run(body);
    assert.equal(answer.isError, true, JSON.stringify(body).slice(0, 120));
  }
  // Each purpose on its own grant only: a note's comments are the console's, never a texting grant's.
  assert.equal((await run(good, "note-run")).isError, true);
  // A mail run is the person's own texting grant's, never a group chat's.
  assert.equal((await texModelAction({ op: "round", purpose: "mail-run", body: good }, group, door)).isError, true);
  assert.equal(bodies.length, 0);
  assert.equal(usage.length, 0);
  // A good body goes as it is, and is metered once on the session's own person.
  const served = await run(good);
  assert.equal(served.isError, undefined, served.content?.[0]?.text);
  assert.deepEqual(bodies, [good]);
  assert.deepEqual(served.structuredContent, { status: 200, refusal: null, body: reply.text });
  assert.deepEqual(usage, [{ token: "cat_own_token_000000000", workspaceId: "ws_a", input: 3, output: 2, cacheRead: 0, cacheWrite: 0, model: MODEL, decision: 0, failed: false, ms: usage[0].ms, background: false, noteRun: true }]);
  // A refusal comes back with no body, and is metered failed.
  reply = { status: 500, text: "{\"error\":{\"message\":\"what the person wrote\"}}", refusal: null };
  const failed = await run(good);
  assert.deepEqual(failed.structuredContent, { status: 500, refusal: null });
  assert.equal(usage[1].failed, true);
});

/* ---- Tex in a note's comments, run in Tex's Worker on the console's grant (`agent/noteRunWorker.js`). ---- */

test("a note run's rounds and its start go over the door on the console grant, each on that grant's own person", async () => {
  nextAnswer = toolAnswer;
  controlPlane.resetBuiltinRuns();
  controlPlane.setBuiltinVerdict("ws_texmodel_dev", { allowed: true, remaining: 9 });
  controlPlane.setBuiltinVerdict("ws_texmodel_eve", { allowed: false, reason: "daily_cap" });
  try {
    const reports = controlPlane.builtinReports.length;
    const starts = controlPlane.builtinStarts.length;
    const roundsBefore = controlPlane.builtinRounds.length;
    assert.deepEqual((await modelAt(DEV_CONSOLE, { op: "start", purpose: "note-run" })).structuredContent, { allowed: true, reason: null });
    assert.deepEqual((await modelAt(EVE_CONSOLE, { op: "start", purpose: "note-run" })).structuredContent, { allowed: false, reason: "daily_cap" });
    assert.deepEqual(controlPlane.builtinStarts.slice(starts), [{ workspaceId: "ws_texmodel_dev", tryIt: false, noteRun: true }, { workspaceId: "ws_texmodel_eve", tryIt: false, noteRun: true }]);
    assert.equal((await modelAt(DEV_CONSOLE, { op: "round", purpose: "note-run", body: roundBodyOf(TURN) })).isError, undefined);
    // Over the cap, a round is refused too, never sent or metered: before, it ran whatever its start said.
    assert.equal((await modelAt(EVE_CONSOLE, { op: "round", purpose: "note-run", body: roundBodyOf(TURN) })).isError, true);
    const metered = controlPlane.builtinReports.slice(reports);
    assert.deepEqual(metered.map((report) => [report.workspaceId, report.noteRun, report.background]), [["ws_texmodel_dev", true, undefined]]);
    // Dev's round was counted with its start: once, not again.
    const rounds = controlPlane.builtinRounds.slice(roundsBefore).map((round) => [round.workspaceId, round.counted]);
    assert.ok(rounds.some(([ws, counted]) => ws === "ws_texmodel_dev" && counted), "dev's round was its start's run");
    assert.ok(rounds.filter(([ws]) => ws === "ws_texmodel_eve").every(([, counted]) => !counted), "eve's rounds had no counted start");
  } finally {
    nextAnswer = null;
    controlPlane.setBuiltinVerdict("ws_texmodel_dev", undefined);
    controlPlane.setBuiltinVerdict("ws_texmodel_eve", undefined);
  }
});

test("each purpose only on its own grant: a note run is the console's, a mail run and a job's check never are", async () => {
  sent.length = 0;
  const reports = controlPlane.builtinReports.length;
  const starts = controlPlane.builtinStarts.length;
  for (const [grantToken, purpose] of [[DEV_TOKEN, "note-run"], [DEV_CONSOLE, "mail-run"], [DEV_CONSOLE, "job-check"], [APP_TOKEN, "note-run"], [null, "note-run"]]) {
    for (const args of [{ op: "round", purpose, body: roundBodyOf(TURN) }, { op: "start", purpose }]) {
      const refused = await modelAt(grantToken, args).catch((error) => error);
      assert.ok(refused instanceof DoorError || refused?.isError === true, `${purpose} ${args.op} on ${grantToken}`);
    }
  }
  // A job's check is never on the daily cap, so it has no start.
  assert.equal((await modelAt(DEV_TOKEN, { op: "start", purpose: "job-check" })).isError, true);
  assert.equal(sent.length, 0);
  assert.equal(controlPlane.builtinReports.length, reports);
  assert.equal(controlPlane.builtinStarts.length, starts);
});

/* ---- Each run counted once on the daily cap, a round included (Finance's option (a)). ---- */

/** A control plane that counts runs by token, as `builtinModel.ts` does, with `cap` runs left today. */
function countingPlane({ cap = 1, down = false } = {}) {
  const counted = new Set();
  const plane = { counts: [], usage: [] };
  plane.startBuiltinTurn = async (token, workspaceId, options = {}) => {
    if (down) throw new Error("unreachable");
    if (options.round === true && counted.has(token)) return { allowed: true, remaining: 0 };
    if (plane.counts.length >= cap) return { allowed: false, reason: "daily_cap" };
    plane.counts.push({ token, background: options.background === true, round: options.round === true });
    counted.add(token);
    return { allowed: true, remaining: cap - plane.counts.length };
  };
  plane.recordBuiltinUsage = async (token, workspaceId, fields) => {
    if (down) throw new Error("unreachable");
    plane.usage.push({ token, ...fields });
    return true;
  };
  return plane;
}

function texting(token, clientId = "context_texts") {
  const session = { actorClientId: clientId, actorUserId: "u", workspaceId: "ws_a", scopes: ["context:read", "context:write"] };
  Object.defineProperty(session, "accessToken", { value: token, enumerable: false });
  return session;
}

const CAPPED_BODY = { model: "claude-test-5", max_tokens: 64, messages: [{ role: "user", content: "hi" }] };
const SERVED = { status: 200, text: JSON.stringify({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } }), refusal: null };

test("a round without a start is refused once over the cap, for a mail run and a job's check alike", async () => {
  const sentBodies = [];
  const plane = countingPlane({ cap: 1 });
  const door = { env: AI, controlPlane: plane, send: async (body) => (sentBodies.push(body), SERVED) };
  // The day's one run: a mail run's round with no start is counted now.
  const first = await texModelAction({ op: "round", purpose: "mail-run", body: CAPPED_BODY }, texting("cat_run_one_000000000"), door);
  assert.equal(first.isError, undefined);
  // Another run, with no start: over the cap, nothing sent.
  const second = await texModelAction({ op: "round", purpose: "mail-run", body: CAPPED_BODY }, texting("cat_run_two_000000000"), door);
  assert.equal(second.isError, true);
  assert.match(second.content[0].text, /used up/);
  // A job's check is never exempt: it asks the cap too, as a background turn.
  const check = await texModelAction({ op: "round", purpose: "job-check", body: CAPPED_BODY }, texting("cat_run_job_000000000"), door);
  assert.equal(check.isError, true);
  assert.deepEqual(plane.counts.map((each) => [each.round, each.background]), [[true, false]]);
  assert.equal(sentBodies.length, 1);
});

test("a start followed by its rounds counts the run once", async () => {
  const plane = countingPlane({ cap: 5 });
  const door = { env: AI, controlPlane: plane, send: async () => SERVED };
  const session = texting("cat_run_turn_00000000");
  assert.equal((await texModelAction({ op: "start", purpose: "texted-turn" }, session, door)).structuredContent.allowed, true);
  for (let i = 0; i < 3; i += 1) assert.equal((await texModelAction({ op: "round", purpose: "texted-turn", body: CAPPED_BODY }, session, door)).isError, undefined);
  assert.equal(plane.counts.length, 1);
  assert.equal(plane.usage.length, 3);
});

test("a meter that cannot be reached refuses the round, and says so", async () => {
  const sentBodies = [];
  const door = { env: AI, controlPlane: countingPlane({ down: true }), send: async (body) => (sentBodies.push(body), SERVED) };
  const logged = [];
  const log = console.log;
  console.log = (line) => logged.push(String(line));
  try {
    const answer = await texModelAction({ op: "round", purpose: "mail-run", body: CAPPED_BODY }, texting("cat_run_down_00000000"), door);
    assert.equal(answer.isError, true);
    assert.match(answer.content[0].text, /meter could not be reached/);
    assert.equal(sentBodies.length, 0, "nothing is spent with no meter");
    // The gate answered but the report after the round could not be taken: the answer is not handed back either.
    const half = countingPlane({ cap: 5 });
    half.recordBuiltinUsage = async () => {
      throw new Error("unreachable");
    };
    const late = await texModelAction({ op: "round", purpose: "mail-run", body: CAPPED_BODY }, texting("cat_run_half_00000000"), { env: AI, controlPlane: half, send: async () => SERVED });
    assert.equal(late.isError, true);
    assert.match(late.content[0].text, /meter could not be reached/);
  } finally {
    console.log = log;
  }
  assert.equal(logged.filter((line) => line.includes("tex_model_meter_unreachable")).length, 2);
  assert.ok(logged.every((line) => !line.includes("cat_run_")), "no token in a log line");
});

test("a meter that answers not recorded, or nothing, refuses the round, and says so", async () => {
  const plane = countingPlane({ cap: 5 });
  const logged = [];
  const log = console.log;
  console.log = (line) => logged.push(String(line));
  try {
    for (const recordBuiltinUsage of [async () => false, async () => undefined]) {
      plane.recordBuiltinUsage = recordBuiltinUsage;
      const answer = await texModelAction({ op: "round", purpose: "mail-run", body: CAPPED_BODY }, texting("cat_run_refused_0000000"), { env: AI, controlPlane: plane, send: async () => SERVED });
      assert.equal(answer.isError, true);
      assert.match(answer.content[0].text, /meter could not be reached/);
    }
  } finally {
    console.log = log;
  }
  assert.equal(logged.filter((line) => line.includes("tex_model_meter_unreachable")).length, 2);
  assert.ok(logged.every((line) => !line.includes("cat_run_refused")), "no token in a log line");
});

test("the control plane client answers whether the meter recorded the report, from the route's `recorded`", async () => {
  const answers = [{ recorded: false }, { recorded: true }, { ok: true }];
  const asked = [];
  const env = { CONTROL_PLANE_URL: "https://control.invalid", GATEWAY_SECRET: "x".repeat(40) };
  const fetchImpl = async (url, init) => (asked.push(url), new Response(JSON.stringify(answers.shift()), { status: 200 }));
  const controlPlane = createControlPlane(env, { fetchImpl });
  const report = { input: 1, output: 1, model: "claude-test-5", failed: false, ms: 3 };
  assert.equal(await controlPlane.recordBuiltinUsage("cat_meter_refused_000000", "ws_a", report), false);
  assert.equal(await controlPlane.recordBuiltinUsage("cat_meter_recorded_00000", "ws_a", report), true);
  // No `recorded` at all is not a yes: it throws, and the meter refuses the round.
  await assert.rejects(controlPlane.recordBuiltinUsage("cat_meter_bare_0000000000", "ws_a", report));
  assert.equal(asked.length, 3);
  assert.ok(asked.every((url) => url === "https://control.invalid/gateway/builtin-model/usage"));
});

/* ---- An ask is gated and metered like a round: op "ask" skipped both, and answered with the meter down (Finance). ---- */

test("an ask without a start is refused once over the cap, nothing asked, and the refusal is logged", async () => {
  const asked = [];
  const door = { env: AI, controlPlane: countingPlane({ cap: 1 }), ask: async () => (asked.push(1), { text: "ok", usage: { input: 1, output: 1 } }) };
  const args = { op: "ask", purpose: "mail-run", ...ROUND };
  const first = await texModelAction(args, texting("cat_ask_one_000000000"), door);
  assert.equal(first.isError, undefined);
  const logged = [];
  const log = console.log;
  console.log = (line) => logged.push(String(line));
  try {
    const second = await texModelAction(args, texting("cat_ask_two_000000000"), door);
    assert.equal(second.isError, true);
    assert.match(second.content[0].text, /used up/);
  } finally {
    console.log = log;
  }
  assert.equal(asked.length, 1, "the refused ask is never sent");
  assert.equal(logged.filter((line) => line.includes("tex_model_cap_refused")).length, 1);
  assert.ok(logged.every((line) => !line.includes("cat_ask_")), "no token in a log line");
});

test("an ask with no meter is refused, nothing asked; an ask whose report fails is not handed back", async () => {
  const asked = [];
  const ask = async () => (asked.push(1), { text: "ok", usage: { input: 1, output: 1 } });
  const logged = [];
  const log = console.log;
  console.log = (line) => logged.push(String(line));
  try {
    const down = await texModelAction({ op: "ask", purpose: "mail-run", ...ROUND }, texting("cat_ask_down_000000000"), { env: AI, controlPlane: countingPlane({ down: true }), ask });
    assert.equal(down.isError, true);
    assert.match(down.content[0].text, /meter could not be reached/);
    assert.equal(asked.length, 0, "nothing is spent with no meter");
    const half = countingPlane({ cap: 5 });
    half.recordBuiltinUsage = async () => {
      throw new Error("unreachable");
    };
    const late = await texModelAction({ op: "ask", purpose: "mail-run", ...ROUND }, texting("cat_ask_half_000000000"), { env: AI, controlPlane: half, ask });
    assert.equal(late.isError, true);
    assert.match(late.content[0].text, /meter could not be reached/);
    assert.equal(asked.length, 1, "the late ask was spent, then refused to the caller");
  } finally {
    console.log = log;
  }
  assert.ok(logged.every((line) => !line.includes("cat_ask_")), "no token in a log line");
});

/* ---- A self-review is counted and metered like a mail run: no purpose string buys an exemption (Finance). ---- */

test("a self-review round with no start is refused once over the cap, nothing sent", async () => {
  const sentBodies = [];
  const plane = countingPlane({ cap: 1 });
  const door = { env: AI, controlPlane: plane, send: async (body) => (sentBodies.push(body), SERVED) };
  const first = await texModelAction({ op: "round", purpose: "self-review", body: CAPPED_BODY }, texting("cat_rev_one_000000000"), door);
  assert.equal(first.isError, undefined);
  // The texting grant's own person paid for it: counted on the cap and metered, never as background.
  assert.deepEqual(plane.counts.map((each) => [each.round, each.background]), [[true, false]]);
  assert.equal(plane.usage.length, 1);
  assert.equal(plane.usage[0].token, "cat_rev_one_000000000");
  assert.equal(plane.usage[0].background, false);
  // A group chat's grant reaches it too, and is held to the same cap.
  const second = await texModelAction({ op: "round", purpose: "self-review", body: CAPPED_BODY }, texting("cat_rev_two_000000000", "context_texts_group"), door);
  assert.equal(second.isError, true);
  assert.match(second.content[0].text, /used up/);
  assert.equal(sentBodies.length, 1);
  assert.equal(plane.usage.length, 1);
});

test("a self-review's start and its rounds count the run once", async () => {
  const plane = countingPlane({ cap: 5 });
  const door = { env: AI, controlPlane: plane, send: async () => SERVED };
  const session = texting("cat_rev_start_0000000");
  const start = await texModelAction({ op: "start", purpose: "self-review" }, session, door);
  assert.deepEqual(start.structuredContent, { allowed: true, reason: null });
  for (let i = 0; i < 2; i += 1) assert.equal((await texModelAction({ op: "round", purpose: "self-review", body: CAPPED_BODY }, session, door)).isError, undefined);
  assert.equal(plane.counts.length, 1);
  assert.equal(plane.usage.length, 2);
  // Over the cap, the start says so.
  const full = countingPlane({ cap: 0 });
  const refused = await texModelAction({ op: "start", purpose: "self-review" }, texting("cat_rev_full_00000000"), { env: AI, controlPlane: full, send: async () => SERVED });
  assert.deepEqual(refused.structuredContent, { allowed: false, reason: "daily_cap" });
});

test("a self-review with no meter is refused, nothing sent, and logged without its token", async () => {
  const sentBodies = [];
  const logged = [];
  const log = console.log;
  console.log = (line) => logged.push(String(line));
  try {
    const door = { env: AI, controlPlane: countingPlane({ down: true }), send: async (body) => (sentBodies.push(body), SERVED) };
    const answer = await texModelAction({ op: "round", purpose: "self-review", body: CAPPED_BODY }, texting("cat_rev_down_00000000"), door);
    assert.equal(answer.isError, true);
    assert.match(answer.content[0].text, /meter could not be reached/);
  } finally {
    console.log = log;
  }
  assert.equal(sentBodies.length, 0);
  assert.equal(logged.filter((line) => line.includes("tex_model_meter_unreachable") && line.includes("self-review")).length, 1);
  assert.ok(logged.every((line) => !line.includes("cat_rev_")), "no token in a log line");
});

test("a job's check still counts, as a background turn, and is metered", async () => {
  const plane = countingPlane({ cap: 5 });
  const door = { env: AI, controlPlane: plane, send: async () => SERVED };
  assert.equal((await texModelAction({ op: "round", purpose: "job-check", body: CAPPED_BODY }, texting("cat_run_bg_0000000000"), door)).isError, undefined);
  assert.deepEqual(plane.counts.map((each) => [each.round, each.background]), [[true, true]]);
  assert.deepEqual(plane.usage.map((each) => each.background), [true]);
});

test("Tex can report OpenRouter Flash usage only as a text meter", async () => {
  const plane = countingPlane();
  const door = { env: AI, controlPlane: plane };
  const session = texting("cat_run_turn_00000000");
  const report = { op: "meter", purpose: "texted-turn", model: "deepseek/deepseek-v4.1-flash-1214", usage: { input: 11, cacheRead: 89, output: 10 } };
  assert.equal((await texModelAction(report, session, door)).isError, undefined);
  assert.equal((await texModelAction({ ...report, purpose: "job-check" }, session, door)).isError, true);
  assert.equal((await texModelAction({ ...report, model: "deepseek/other" }, session, door)).isError, true);
  assert.equal(plane.usage.length, 1);
  assert.equal(plane.usage[0].cacheRead, 89);
  assert.equal(plane.usage[0].model, report.model);
});
