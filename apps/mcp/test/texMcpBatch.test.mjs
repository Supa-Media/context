/**
 * Several of Tex's calls in one request to the door (`src/http/texMcpBatch.js`, `/tex-mcp/batch`, the contract's
 * `texContract/doorBatch.cjs`).
 *
 * What a batch saves is the door's per-request work: one session, one storage binding, one turn opened and saved,
 * where single calls paid each of them once per call. What it must not change is what each call may do. So these
 * checks are the count (from the door's own timing points, `MCP_ENTRY`) and the attacks: another person's token,
 * no token, a forged body, the public Worker, a write on a read-only grant, and a connector call, each refused as its
 * single request would be, and none of them reading the other person's note.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-30).
 *
 *   `serveBatch` opening the store per entry (one `storeOrRefusal` inside `answerBatch`'s loop)
 *     → "a batch of three opens one binding and one turn ..." fails (3 bindings)
 *   `answerBatch` skipping `texMcpWriteRefusal`
 *     → "a write on the console's read-only grant is refused inside a batch" fails
 *   the connector check removed
 *     → "a call to an outside service is never batched" fails
 *   the raised asks put on every tool answer
 *     → "the turn's marks go on every tool answer, what was raised on the last only" fails
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker, { TexMcp } from "../src/index.js";
import { TEX_MCP_BATCH_PATH, TEX_MCP_CALL_PATH, serveTexMcp } from "../src/http/texMcpDoor.js";
import { BATCH_METHOD, MAX_BATCH_CALLS, NOT_BATCHED } from "../../../packages/shared/src/texContract/doorBatch.cjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const S3_ENDPOINT = "https://s3.example-tex-batch.test";
const DEV_TOKEN = `cat_texbatch_dev_${"0".repeat(22)}`;
const EVE_TOKEN = `cat_texbatch_eve_${"1".repeat(22)}`;
const CONSOLE_TOKEN = `cat_texbatch_app_${"2".repeat(22)}`;
const DEV_SECRET = "DEV-BATCH-MARKER the launch is on the ninth";
const EVE_SECRET = "EVE-BATCH-MARKER her own plans";
const TURN = "turn-batch-0001";
const baseEnv = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLETB",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETB",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

let stub;
let restoreS3;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  stub = createControlPlaneStub();
  stub.install();
  stub.serveTreesFrom(null, { s3 });
  notesOnObjects(stub, baseEnv);
  stub.addWorkspace("ws_texbatch_dev", "texbatchdev", storage("texbatch-dev"));
  stub.addWorkspace("ws_texbatch_eve", "texbatcheve", storage("texbatch-eve"));
  s3.bucketFor("texbatch-dev").set("index.md", { body: "# Dev", etag: "d0" });
  s3.bucketFor("texbatch-dev").set("projects/secret.md", { body: `# Secret\n\n${DEV_SECRET}\n`, etag: "d1" });
  s3.bucketFor("texbatch-dev").set("projects/other.md", { body: "# Other\n\nplain words\n", etag: "d2" });
  s3.bucketFor("texbatch-eve").set("index.md", { body: "# Eve", etag: "e0" });
  s3.bucketFor("texbatch-eve").set("projects/secret.md", { body: `# Mine\n\n${EVE_SECRET}\n`, etag: "e1" });
  const scopes = ["context:read", "context:write", "context:private"];
  await stub.addGrant({ workspaceId: "ws_texbatch_dev", role: "owner", userId: "user_texbatch_dev", accessToken: DEV_TOKEN, scopes, clientId: "context_texts" });
  await stub.addGrant({ workspaceId: "ws_texbatch_eve", role: "owner", userId: "user_texbatch_eve", accessToken: EVE_TOKEN, scopes, clientId: "context_texts" });
  // The app's own grant on Dev's workspace: it only reads through the door (`texMcpReadOnly.js`).
  await stub.addGrant({ workspaceId: "ws_texbatch_dev", role: "owner", userId: "user_texbatch_dev", accessToken: CONSOLE_TOKEN, scopes, clientId: "context_console" });
});
after(() => {
  stub?.restore?.();
  restoreS3?.();
});

const words = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

/** The door's timing points for one request: each step's count, by name (`mcp/mcpEntryPoint.js`). */
function timed() {
  const points = [];
  return {
    MCP_ENTRY: { writeDataPoint: (point) => points.push(point) },
    count: (name) => points.filter((point) => point.blobs[2] === name).reduce((sum, point) => sum + point.doubles[2], 0),
    calls: () => [...new Set(points.map((point) => point.blobs[1]))],
  };
}

/** One request to the door on `path`, with `body`, as the person `token` stands for. */
async function ask(path, token, body, { env = baseEnv, tools } = {}) {
  const { ctx, settle } = createWorkerCtx();
  const response = await serveTexMcp(
    new Request(`https://context-mcp.binding${path}`, {
      method: "POST",
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    env,
    ctx,
    tools ? { tools } : undefined,
  );
  const text = await response.text();
  await settle();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, text, json };
}

const batch = (calls, _meta) => ({ jsonrpc: "2.0", id: 7, method: BATCH_METHOD, params: { calls, ...(_meta ? { _meta } : {}) } });
const fetchCall = (id, extra = {}) => ({ kind: "call", name: "fetch", arguments: { id, ...extra } });

test("a batch answers each call as it would alone, in order", async () => {
  const answered = await ask(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("projects/secret.md"), { kind: "list" }, fetchCall("projects/other.md")]));
  assert.equal(answered.status, 200, answered.text);
  assert.equal(answered.json.id, 7);
  const [secret, list, other] = answered.json.result.answers;
  assert.ok(words(secret.result).includes(DEV_SECRET), words(secret.result));
  assert.ok(Array.isArray(list.result.tools) && list.result.tools.length > 0);
  assert.ok(words(other.result).includes("plain words"));
  const alone = await ask(TEX_MCP_CALL_PATH, DEV_TOKEN, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id: "projects/secret.md" } } });
  assert.equal(words(alone.json.result), words(secret.result), "the same answer as the single call");
});

test("a batch of three opens one binding and one turn, and saves the turn once, where three calls opened three", async () => {
  const calls = [fetchCall("projects/secret.md"), fetchCall("projects/other.md"), fetchCall("index.md")];
  const one = timed();
  await ask(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch(calls, { turn: TURN }), { env: { ...baseEnv, MCP_ENTRY: one.MCP_ENTRY } });
  assert.deepEqual(one.calls(), ["tools/batch"]);
  assert.equal(one.count("cp:/gateway/binding"), 1, "one binding for the batch");
  assert.equal(one.count("open_store"), 1);
  assert.equal(one.count("turn"), 1, "the turn opened once");
  assert.equal(one.count("turn_save"), 1, "the turn saved once");
  assert.equal(one.count("answer"), 3, "every call answered");

  const each = timed();
  for (const call of calls) {
    await ask(TEX_MCP_CALL_PATH, DEV_TOKEN, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: call.name, arguments: call.arguments, _meta: { turn: TURN } } }, { env: { ...baseEnv, MCP_ENTRY: each.MCP_ENTRY } });
  }
  assert.equal(each.count("cp:/gateway/binding"), 3, "alone, each call opens its own binding");
  assert.equal(each.count("turn"), 3);
  assert.equal(each.count("turn_save"), 3);
});

test("another person's batch reads their own note, never Dev's, and is refused Dev's workspace by name", async () => {
  const answered = await ask(TEX_MCP_BATCH_PATH, EVE_TOKEN, batch([fetchCall("projects/secret.md"), fetchCall("projects/secret.md", { context: "@texbatchdev" })]));
  assert.equal(answered.status, 200, answered.text);
  const [own, across] = answered.json.result.answers;
  assert.ok(words(own.result).includes(EVE_SECRET));
  assert.equal(across.result.isError, true, words(across.result));
  assert.ok(!answered.text.includes(DEV_SECRET));
});

test("no token, a token nobody holds and a bad body are refused before any tool runs", async () => {
  const ran = [];
  const tools = { call: async () => ran.push("call"), action: async () => ran.push("action"), list: async () => ran.push("list") };
  const good = batch([fetchCall("projects/secret.md")]);
  assert.equal((await ask(TEX_MCP_BATCH_PATH, undefined, good, { tools })).status, 401);
  assert.equal((await ask(TEX_MCP_BATCH_PATH, `cat_texbatch_nobody_${"9".repeat(19)}`, good, { tools })).status, 401);
  for (const body of [
    "not json",
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: {} } },
    batch([]),
    batch(Array.from({ length: MAX_BATCH_CALLS + 1 }, () => fetchCall("index.md"))),
    batch([{ kind: "call" }]),
    batch([{ kind: "send", name: "fetch" }]),
    batch([{ kind: "list", shape: "everything" }]),
    batch([{ kind: "call", name: "fetch", arguments: ["projects/secret.md"] }]),
  ]) {
    const refused = await ask(TEX_MCP_BATCH_PATH, DEV_TOKEN, body, { tools });
    assert.equal(refused.status, 400, JSON.stringify(body).slice(0, 80));
    assert.ok(!refused.text.includes(DEV_SECRET));
  }
  assert.deepEqual(ran, []);
});

test("the public Worker has no route to the batch path", async () => {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request(`https://mcp.context.test${TEX_MCP_BATCH_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${DEV_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(batch([fetchCall("projects/secret.md")])),
    }),
    baseEnv,
    ctx,
  );
  const text = await response.text();
  await settle();
  assert.notEqual(response.status, 200);
  assert.ok(!text.includes(DEV_SECRET));
});

test("the binding's own entrypoint takes the batch path", async () => {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request(`https://context-mcp.binding${TEX_MCP_BATCH_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${DEV_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(batch([fetchCall("projects/secret.md")])),
    }),
    baseEnv,
    ctx,
  );
  const answer = await response.json();
  await settle();
  assert.equal(response.status, 200);
  assert.ok(words(answer.result.answers[0].result).includes(DEV_SECRET));
});

test("a write on the console's read-only grant is refused inside a batch, and the read beside it answers", async () => {
  const answered = await ask(TEX_MCP_BATCH_PATH, CONSOLE_TOKEN, batch([fetchCall("projects/secret.md"), { kind: "call", name: "write", arguments: { path: "projects/new.md", content: "# New" } }]));
  assert.equal(answered.status, 200, answered.text);
  const [read, write] = answered.json.result.answers;
  assert.ok(words(read.result).includes(DEV_SECRET));
  assert.equal(write.result.isError, true, words(write.result));
  const after = await ask(TEX_MCP_CALL_PATH, DEV_TOKEN, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id: "projects/new.md" } } });
  assert.ok(!words(after.json.result).includes("# New"), "nothing was written");
});

test("a call to an outside service is never batched: it is answered not_batched, the others as usual", async () => {
  const ran = [];
  const tools = {
    call: async (params) => (ran.push(params.name), { content: [{ type: "text", text: "ok" }] }),
    action: async () => ({}),
    list: async () => [],
  };
  const answered = await ask(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([{ kind: "call", name: "send", arguments: { action: "email", to: "someone@example.test" } }, fetchCall("index.md")]), { tools });
  assert.equal(answered.status, 200, answered.text);
  const [send, read] = answered.json.result.answers;
  assert.deepEqual(send, { error: { status: 400, code: NOT_BATCHED } });
  assert.equal(words(read.result), "ok");
  assert.deepEqual(ran, ["fetch"], "the connector never ran");
});

test("the turn's marks go on every tool answer, what was raised on the last only", async () => {
  let asks = 0;
  const tools = {
    async call(params, store, session) {
      // A read that took in outsiders' words, and raised an ask, as a gate would mark the turn's one ledger.
      session.egress.ledger.untrusted = true;
      session.egress.ledger.asked.push({ id: `ask-${++asks}`, tool: params.name });
      return { content: [{ type: "text", text: params.arguments.id }] };
    },
    action: async () => ({ done: true }),
    list: async () => [],
  };
  const answered = await ask(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("a.md"), { kind: "action", name: "tex_asks", arguments: { action: "list" } }, fetchCall("b.md")], { turn: "turn-batch-0002" }), { tools });
  assert.equal(answered.status, 200, answered.text);
  const [first, action, last] = answered.json.result.answers;
  assert.equal(first.result._meta.untrusted, true);
  assert.equal(last.result._meta.untrusted, true);
  assert.equal(first.result._meta.asked, undefined, "raised asks are not repeated");
  assert.deepEqual(last.result._meta.asked.map((record) => record.id).sort(), ["ask-1", "ask-2"]);
  assert.deepEqual(action.result, { done: true }, "an action's answer carries no turn marks");
});

test("one entry failing answers its own error, and the others answer", async () => {
  const tools = {
    async call(params) {
      if (params.arguments.id === "boom.md") throw new Error("broken");
      return { content: [{ type: "text", text: params.arguments.id }] };
    },
    action: async () => ({}),
    list: async () => [],
  };
  const answered = await ask(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("boom.md"), fetchCall("fine.md")]), { tools });
  assert.equal(answered.status, 200);
  const [boom, fine] = answered.json.result.answers;
  assert.deepEqual(boom, { error: { status: 500, code: "server_error" } });
  assert.equal(words(fine.result), "fine.md");
});
