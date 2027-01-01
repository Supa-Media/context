/**
 * Tex's calls to Context's tools over the `TexMcp` service binding (`src/http/texMcpDoor.js`,
 * `test/recordedDoor.mjs` for the requests Tex's Worker sends, `docs/decisions/texting-assistant/tex-service.md`).
 *
 * The binding carries no secret: the person's own grant token decides what a call may do, as on `/mcp`. So these
 * checks are the attacks: another person's token, no token, a token nobody holds, a token in the URL, and the door's
 * paths asked of the public Worker (a forged binding call) are each refused, and none of them reads the other
 * person's note. The requests are the recorded ones Tex's Worker sends (`recordedDoor.mjs`), so the door answers what
 * Tex's Worker would be answered and nothing Tex's own code decides is asserted here.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   the public Worker's fetch handing `/tex-mcp/*` to `serveTexMcp`
 *     → "the public Worker has no route to the door" fails
 *   the door taking `tools/list` on the action path too
 *     → "the door takes a Bearer header and nothing else" fails
 *   `forwardToolsAction` matching a rule by its routine alone, not its person
 *     → "a standing forward's tools come from the door ..." and "another person's grant ... is refused" fail
 *   `serveTexMcp` without `store.contexts` (2026-11-29)
 *     → "the store a call runs on names every workspace the grant reaches" fails
 *   the action path bounded at the call path's 4 MiB (2026-11-29)
 *     → "an action's body may carry a kept file whole" fails
 *   a write's pictures counted against the call's own 4 MiB, as before 2026-12-31
 *     → "a write may carry its pictures past a call's own size, and nothing else may" fails
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker, { TexMcp } from "../src/index.js";
import { TEX_MCP_ACTION_PATH, TEX_MCP_CALL_PATH, serveTexMcp } from "../src/http/texMcpDoor.js";
import { mailTurnFromMeta } from "../src/http/texMailTurnMeta.js";
import { RULES_KEY } from "../src/tools/forwardRule.js";
import { toolCatalog } from "../../../packages/shared/src/texContract/toolCatalog.cjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { DoorError, doorCall, doorList } from "./recordedDoor.mjs";

const S3_ENDPOINT = "https://s3.example-tex-mcp.test";
const DEV_TOKEN = `cat_texmcp_dev_${"0".repeat(24)}`;
const EVE_TOKEN = `cat_texmcp_eve_${"1".repeat(24)}`;
const NOBODY_TOKEN = `cat_texmcp_nobody_${"2".repeat(21)}`;
// Rae: another person, a member of Dev's workspace on a read-only grant.
const READER_TOKEN = `cat_texmcp_rae_${"3".repeat(24)}`;
// Dev again, through another MCP client, and through a routine's own connection.
const OTHER_CLIENT_TOKEN = `cat_texmcp_other_${"4".repeat(22)}`;
const ROUTINE_TOKEN = `cat_texmcp_routine_${"5".repeat(20)}`;
const DEV_SECRET = "DEV-ONLY-MARKER the launch is on the ninth";
const EVE_SECRET = "EVE-ONLY-MARKER her own plans";
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLETM",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETM",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

/** The `CONTEXT_MCP` binding as Tex's Worker holds it: every request handed to the gateway's `TexMcp` entrypoint. */
function binding() {
  const seen = [];
  return {
    seen,
    async fetch(request) {
      seen.push(new URL(request.url).pathname);
      const { ctx, settle } = createWorkerCtx();
      const response = await TexMcp.fetch(request, env, ctx);
      await settle();
      return response;
    },
  };
}

/** One request straight to the entrypoint, as a binding would send it. */
async function door(path, { token, body, method = "POST" } = {}) {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request(`https://context-mcp.binding${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
      ...(method === "POST" ? { body: JSON.stringify(body ?? { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id: "projects/secret.md" } } }) } : {}),
    }),
    env,
    ctx,
  );
  const text = await response.text();
  await settle();
  return { status: response.status, text };
}

// A routine with a standing forward Dev kept, and one whose rule names no person.
const FORWARDING = "tex/routines/hourly/forward-receipts.md";
const UNOWNED = "tex/routines/hourly/forward-unowned.md";

const words = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

let restoreS3;
let restoreControlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_texmcp_dev", "texmcpdev", storage("texmcp-dev"));
  controlPlane.addWorkspace("ws_texmcp_eve", "texmcpeve", storage("texmcp-eve"));
  s3.bucketFor("texmcp-dev").set("index.md", { body: "# Dev", etag: "d0" });
  s3.bucketFor("texmcp-dev").set("projects/secret.md", { body: `# Secret\n\n${DEV_SECRET}\n`, etag: "d1" });
  s3.bucketFor("texmcp-dev").set(RULES_KEY, {
    body: JSON.stringify({
      rules: [
        { routine: FORWARDING, to: "books@receipts.example", about: "receipts", userId: "user_texmcp_dev", forwarded: [] },
        // Kept by nobody this door can name: it offers no token a send.
        { routine: UNOWNED, to: "books@receipts.example", about: "receipts", userId: null, forwarded: [] },
      ],
    }),
    etag: "d2",
  });
  s3.bucketFor("texmcp-eve").set("index.md", { body: "# Eve", etag: "e0" });
  s3.bucketFor("texmcp-eve").set("projects/secret.md", { body: `# Mine\n\n${EVE_SECRET}\n`, etag: "e1" });
  const scopes = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ workspaceId: "ws_texmcp_dev", role: "owner", userId: "user_texmcp_dev", accessToken: DEV_TOKEN, scopes, clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texmcp_eve", role: "owner", userId: "user_texmcp_eve", accessToken: EVE_TOKEN, scopes, clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texmcp_dev", role: "member", userId: "user_texmcp_rae", accessToken: READER_TOKEN, scopes: ["context:read"], clientId: "context_texts" });
  // Dev's own workspace through an MCP client that is not Tex, and through a routine's connection.
  await controlPlane.addGrant({ workspaceId: "ws_texmcp_dev", role: "owner", userId: "user_texmcp_dev", accessToken: OTHER_CLIENT_TOKEN, scopes, clientId: "some_mcp_client" });
  await controlPlane.addGrant({ workspaceId: "ws_texmcp_dev", role: "owner", userId: "user_texmcp_dev", accessToken: ROUTINE_TOKEN, scopes, clientId: "context_routines" });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

test("a tool call over the binding, with the person's own token, reads their note", async () => {
  const bound = binding();
  const result = await doorCall(bound, DEV_TOKEN, { name: "fetch", arguments: { id: "projects/secret.md" } });
  assert.equal(result.isError, undefined, words(result));
  assert.ok(words(result).includes(DEV_SECRET), words(result));
  assert.deepEqual(bound.seen, [TEX_MCP_CALL_PATH]);
});

test("another person's token reads their own note, never Dev's, and is refused Dev's workspace by name", async () => {
  const bound = binding();
  const own = await doorCall(bound, EVE_TOKEN, { name: "fetch", arguments: { id: "projects/secret.md" } });
  assert.ok(words(own).includes(EVE_SECRET));
  assert.ok(!words(own).includes(DEV_SECRET));
  const across = await doorCall(bound, EVE_TOKEN, { name: "fetch", arguments: { id: "projects/secret.md", context: "@texmcpdev" } });
  assert.equal(across.isError, true, words(across));
  assert.ok(!words(across).includes(DEV_SECRET));
  const search = await doorCall(bound, EVE_TOKEN, { name: "search", arguments: { query: "launch ninth" } });
  assert.ok(!words(search).includes(DEV_SECRET));
});

test("no token is refused: the caller sends nothing, the door answers 401 and reads no note", async () => {
  const bound = binding();
  await assert.rejects(doorCall(bound, undefined, { name: "fetch", arguments: { id: "projects/secret.md" } }), (error) => error instanceof DoorError && error.status === 401);
  assert.deepEqual(bound.seen, [], "nothing went over the binding");
  const refused = await door(TEX_MCP_CALL_PATH);
  assert.equal(refused.status, 401);
  assert.ok(!refused.text.includes(DEV_SECRET));
  const action = await door(TEX_MCP_ACTION_PATH, { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tex_asks", arguments: { action: "list" } } } });
  assert.equal(action.status, 401);
});

test("a token nobody holds, and a non-Bearer header, are refused before any tool runs", async () => {
  const ran = [];
  const tools = { call: async () => ran.push("call"), action: async () => ran.push("action") };
  const ask = (headers) => serveTexMcp(new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, { method: "POST", headers, body: "{}" }), env, createWorkerCtx().ctx, { tools });
  assert.equal((await ask({ Authorization: `Bearer ${NOBODY_TOKEN}` })).status, 401);
  assert.equal((await ask({ Authorization: `Basic ${btoa(`x:${DEV_TOKEN}`)}` })).status, 401);
  assert.equal((await ask({ "X-Context-Token": DEV_TOKEN })).status, 401);
  await assert.rejects(doorCall(binding(), NOBODY_TOKEN, { name: "fetch", arguments: { id: "projects/secret.md" } }), (error) => error instanceof DoorError && error.status === 401);
  assert.deepEqual(ran, []);
});

test("the public Worker has no route to the door: a forged binding call reads nothing", async () => {
  for (const path of [TEX_MCP_CALL_PATH, TEX_MCP_ACTION_PATH, `/@texmcpdev${TEX_MCP_CALL_PATH}`]) {
    const { ctx, settle } = createWorkerCtx();
    const response = await worker.fetch(
      new Request(`https://mcp.context.test${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${DEV_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id: "projects/secret.md" } } }),
      }),
      env,
      ctx,
    );
    const text = await response.text();
    await settle();
    assert.notEqual(response.status, 200, `${path} answered on the public Worker`);
    assert.ok(!text.includes(DEV_SECRET), path);
  }
  // The Tex service's door is only on the binding: through `/mcp` its action is an unknown tool.
  const { ctx, settle } = createWorkerCtx();
  const viaMcp = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${DEV_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tex_asks", arguments: { action: "list" } } }),
    }),
    env,
    ctx,
  );
  const answer = JSON.parse(await viaMcp.text());
  await settle();
  assert.ok(answer.error || answer.result?.isError === true, JSON.stringify(answer).slice(0, 200));
});

test("the door takes a Bearer header and nothing else: a token in the URL, another path or a GET is refused", async () => {
  assert.equal((await door(`/t/${DEV_TOKEN}${TEX_MCP_CALL_PATH}`)).status, 404);
  assert.equal((await door("/mcp", { token: DEV_TOKEN })).status, 404);
  assert.equal((await door(TEX_MCP_CALL_PATH, { token: DEV_TOKEN, method: "GET" })).status, 405);
  for (const body of [
    { jsonrpc: "2.0", id: 1, method: "resources/list" },
    { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { shape: "everything" } } },
  ]) {
    const notACall = await door(TEX_MCP_CALL_PATH, { token: DEV_TOKEN, body });
    assert.equal(notACall.status, 400, body.method);
    assert.ok(!notACall.text.includes(DEV_SECRET));
  }
  // The action door lists nothing: it is Tex's own actions, never the tools.
  assert.equal((await door(TEX_MCP_ACTION_PATH, { token: DEV_TOKEN, body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status, 400);
});

/** `tools/list` straight to the entrypoint, as Tex's Worker sends it. */
const listAtDoor = (token, shape) => door(TEX_MCP_CALL_PATH, { token, body: { jsonrpc: "2.0", id: 4, method: "tools/list", ...(shape ? { params: { _meta: { shape } } } : {}) } });
const namesOf = (tools) => tools.map((tool) => tool.name).sort();

/** `/mcp`'s own `tools/list` for `token`, on the public Worker. */
async function listAtMcp(token) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
    env,
    ctx,
  );
  const answer = JSON.parse(await response.text());
  await settle();
  return answer.result.tools;
}

test("tools/list over the binding is what /mcp lists that grant, in every shape the turn reads", async () => {
  for (const token of [DEV_TOKEN, READER_TOKEN]) {
    const overBinding = await doorList(binding(), token, { shape: "v2" });
    assert.ok(overBinding.length > 0);
    assert.deepEqual(namesOf(overBinding), namesOf(await listAtMcp(token)));
  }
  // The older shapes are the same list read the gateway's way: v1 and all as listed for this grant.
  const v1 = await doorList(binding(), DEV_TOKEN, { shape: "v1" });
  const all = await doorList(binding(), DEV_TOKEN, { shape: "all" });
  assert.deepEqual(namesOf(v1), namesOf(JSON.parse((await listAtDoor(DEV_TOKEN, "v1")).text).result.tools));
  assert.deepEqual(namesOf(all), namesOf(JSON.parse((await listAtDoor(DEV_TOKEN, "all")).text).result.tools));
  assert.ok(v1.some((tool) => tool.name === "write_note") && all.length > v1.length);
});

test("a read-only grant's list over the binding holds no tool that writes, in any shape", async () => {
  for (const shape of ["v2", "v1", "all"]) {
    const tools = await doorList(binding(), READER_TOKEN, { shape });
    assert.ok(tools.length > 0, shape);
    const writing = tools.filter((tool) => tool.annotations?.readOnlyHint !== true || toolCatalog.toolIsWriting(tool.name)).map((tool) => tool.name);
    assert.deepEqual(writing, [], shape);
    assert.ok(!tools.some((tool) => ["write", "manage", "send", "write_note", "delete_note"].includes(tool.name)), shape);
  }
});

test("another person's token lists only what their grant offers; no token, a token nobody holds, a token in the URL are refused", async () => {
  const seen = [];
  const lists = [];
  const tools = { call: async () => seen.push("call"), action: async () => seen.push("action"), list: async (session, _store, options) => (lists.push([session.workspaceId, options.shape]), []) };
  const ask = (path, headers, shape) => serveTexMcp(new Request(`https://context-mcp.binding${path}`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", ...(shape ? { params: { _meta: { shape } } } : {}) }) }), env, createWorkerCtx().ctx, { tools });
  assert.equal((await ask(TEX_MCP_CALL_PATH, { Authorization: `Bearer ${EVE_TOKEN}` }, "all")).status, 200);
  assert.deepEqual(lists, [["ws_texmcp_eve", "all"]], "Eve's list is asked for Eve's grant, never Dev's");
  assert.equal((await ask(TEX_MCP_CALL_PATH, {})).status, 401);
  assert.equal((await ask(TEX_MCP_CALL_PATH, { Authorization: `Bearer ${NOBODY_TOKEN}` })).status, 401);
  assert.equal((await ask(`/t/${DEV_TOKEN}${TEX_MCP_CALL_PATH}`, {})).status, 404);
  assert.equal((await ask(`${TEX_MCP_CALL_PATH}?token=${DEV_TOKEN}`, {})).status, 401);
  assert.deepEqual(lists, [["ws_texmcp_eve", "all"]]);
  assert.deepEqual(seen, []);
  // The caller sends nothing without a token; one nobody holds is refused by the gateway.
  const bound = binding();
  await assert.rejects(doorList(bound, undefined), (error) => error instanceof DoorError && error.status === 401);
  assert.deepEqual(bound.seen, []);
  await assert.rejects(doorList(binding(), NOBODY_TOKEN), (error) => error instanceof DoorError && error.status === 401);
  // Rae, in Dev's own workspace, is listed her read-only grant's tools, never Dev's writing ones, over one binding.
  const shared = binding();
  const devList = namesOf(await doorList(shared, DEV_TOKEN, { shape: "all" }));
  const raeList = namesOf(await doorList(shared, READER_TOKEN, { shape: "all" }));
  assert.ok(devList.includes("write_note") && !raeList.includes("write_note"));
  assert.ok(raeList.every((name) => devList.includes(name)) && raeList.length < devList.length);
  // Eve's own list, for real, is her grant's: the same names /mcp gives her.
  assert.deepEqual(namesOf(await doorList(binding(), EVE_TOKEN)), namesOf(await listAtMcp(EVE_TOKEN)));
});

test("each path reaches its own dispatcher: tools with every gate, the action door for Tex's own actions", async () => {
  const ran = [];
  const tools = {
    call: async (params, _store, session, options) => (ran.push(["call", params.name, session.workspaceId, options?.legacy === true]), { content: [] }),
    action: async (params, _store, session) => (ran.push(["action", params.name, session.workspaceId]), { content: [] }),
  };
  const send = (path, params) => serveTexMcp(
    new Request(`https://context-mcp.binding${path}`, { method: "POST", headers: { Authorization: `Bearer ${DEV_TOKEN}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params }) }),
    env,
    createWorkerCtx().ctx,
    { tools },
  );
  const answered = await (await send(TEX_MCP_CALL_PATH, { name: "read_note", arguments: {}, _meta: { legacy: true } })).json();
  assert.deepEqual(answered, { jsonrpc: "2.0", id: 7, result: { content: [] } });
  await send(TEX_MCP_ACTION_PATH, { name: "tex_asks", arguments: { action: "list" } });
  assert.deepEqual(ran, [["call", "read_note", "ws_texmcp_dev", true], ["action", "tex_asks", "ws_texmcp_dev"]]);
});

test("the store a call runs on names every workspace the grant reaches, as /mcp's does", async () => {
  const seen = [];
  const tools = { call: async (_params, store) => (seen.push(store.contexts), { content: [] }), action: async () => ({ content: [] }) };
  await serveTexMcp(
    new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, { method: "POST", headers: { Authorization: `Bearer ${DEV_TOKEN}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search", arguments: { query: "x" } } }) }),
    env,
    createWorkerCtx().ctx,
    { tools },
  );
  assert.equal(seen.length, 1);
  assert.ok(Array.isArray(seen[0]), "a search over the door ranges as far as the grant does, not its own workspace alone");
  assert.deepEqual(seen[0].map((entry) => entry.name), ["@texmcpdev"]);
});

test("an action's body may carry a kept file whole; a tool call's stays bounded", async () => {
  const ran = [];
  const tools = { call: async () => (ran.push("call"), { content: [] }), action: async () => (ran.push("action"), { content: [] }) };
  const big = "A".repeat(6 * 1024 * 1024);
  const send = (path, params) => serveTexMcp(
    new Request(`https://context-mcp.binding${path}`, { method: "POST", headers: { Authorization: `Bearer ${DEV_TOKEN}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) }),
    env,
    createWorkerCtx().ctx,
    { tools },
  );
  const kept = await send(TEX_MCP_ACTION_PATH, { name: "tex_state", arguments: { op: "put", key: ".context/agent/downloads/x.json", value: big } });
  assert.equal(kept.status, 200, "a texted PDF past 4 MiB reaches tex_state, to be kept for later texts");
  const called = await send(TEX_MCP_CALL_PATH, { name: "write_note", arguments: { path: "a.md", content: big } });
  assert.equal(called.status, 400);
  const tooBig = await send(TEX_MCP_ACTION_PATH, { name: "tex_state", arguments: { op: "put", key: "k", value: "A".repeat(33 * 1024 * 1024) } });
  assert.equal(tooBig.status, 400);
  assert.deepEqual(ran, ["action"]);
});

// Tex for KC, 2026-12-31: three pictures sent in a chat, 2.0 to 3.3 MB each, had to go onto a website page.
test("a write may carry its pictures past a call's own size, and nothing else may", async () => {
  const ran = [];
  const tools = { call: async (params) => (ran.push(params.name), { content: [] }), action: async () => ({ content: [] }) };
  const picture = `data:image/png;base64,${"A".repeat(5 * 1024 * 1024)}`;
  const send = async (params) => (await serveTexMcp(
    new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, { method: "POST", headers: { Authorization: `Bearer ${DEV_TOKEN}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) }),
    env,
    createWorkerCtx().ctx,
    { tools },
  )).status;
  const images = [{ name: "a.png", data: picture }, { name: "b.png", data: picture }];
  assert.equal(await send({ name: "write_note", arguments: { path: "website/a.md", content: "![[a.png]]", images } }), 200);
  assert.equal(await send({ name: "write", arguments: { path: "website/a.md", content: "![[a.png]]", args: { images } } }), 200);
  assert.deepEqual(ran, ["write_note", "write"]);
  const words = "A".repeat(5 * 1024 * 1024);
  assert.equal(await send({ name: "write_note", arguments: { path: "a.md", content: words, images } }), 400, "the note's own words stay bounded");
  assert.equal(await send({ name: "write_note", arguments: { path: "a.md", content: "x", images: [{ name: words, data: "AAAA" }] } }), 400);
  assert.equal(await send({ name: "write_note", arguments: { path: "a.md", content: "x", images: Array(7).fill({ name: "a.png", data: picture }) } }), 400, "a whole body stays bounded");
  assert.equal(ran.length, 2);
});

test("the action door runs only Tex's own actions: a tool's name there is refused", async () => {
  const result = await doorCall(binding(), DEV_TOKEN, { name: "fetch", arguments: { id: "projects/secret.md" } }, { action: true });
  assert.equal(result.isError, true);
  assert.ok(!words(result).includes(DEV_SECRET));
});

test("a standing forward's rule is read from the door, for the grant's own person's rule only", async () => {
  const bound = binding();
  const kept = (token, routine) => doorCall(bound, token, { name: "tex_forward_tools", arguments: { routine } }, { action: true });
  assert.deepEqual((await kept(DEV_TOKEN, FORWARDING)).structuredContent, { send_email: true });
  assert.deepEqual((await kept(DEV_TOKEN, "tex/routines/hourly/other.md")).structuredContent, { send_email: false });
  assert.deepEqual((await kept(DEV_TOKEN, UNOWNED)).structuredContent, { send_email: false });
  assert.ok(bound.seen.every((path) => path === TEX_MCP_ACTION_PATH), bound.seen.join());
});

test("another person's grant on the same workspace is refused the owner's forward rules", async () => {
  const bound = binding();
  const asked = await doorCall(bound, READER_TOKEN, { name: "tex_forward_tools", arguments: { routine: FORWARDING } }, { action: true });
  assert.deepEqual(asked.structuredContent, { send_email: false }, words(asked));
  assert.ok(!words(asked).includes("books@receipts.example"));
  // A person in another workspace reads their own (empty) rules, never Dev's.
  const eve = await doorCall(bound, EVE_TOKEN, { name: "tex_forward_tools", arguments: { routine: FORWARDING } }, { action: true });
  assert.deepEqual(eve.structuredContent, { send_email: false });
  // A tool's door is not this action's: a model's call of the name is an unknown tool.
  const viaTools = await doorCall(bound, DEV_TOKEN, { name: "tex_forward_tools", arguments: { routine: FORWARDING } });
  assert.equal(viaTools.isError, true);
});

/*
 * THE SNAPSHOT OF CONTEXT'S CATALOG THAT TEX CARRIES (`texContract/toolCatalog.cjs`, `scripts/tex-tool-catalog.mjs`).
 * The door is the gate either way: whatever a snapshot says, every call is validated and canonicalised here, and what
 * a person is offered is their own list.
 *
 * Sabotage: drop `canonicalToolName` from `callToolForSession` and "an alias Tex sends is canonicalised at the door"
 * fails; make `toolIsWriting` in `toolCatalog.cjs` answer false for an unknown name and "a tool the snapshot lacks"
 * fails.
 */
test("the snapshot is the gateway's catalog today", async () => {
  const { liveCatalog, render, SNAPSHOT } = await import("../../../scripts/tex-tool-catalog.mjs");
  const { readFileSync } = await import("node:fs");
  assert.equal(readFileSync(new URL(`../../../${SNAPSHOT}`, import.meta.url), "utf8"), render(await liveCatalog()));
});

test("a tool the snapshot names that the gateway has since removed or renamed is refused cleanly at the door", async () => {
  const bound = binding();
  const gone = await doorCall(bound, DEV_TOKEN, { name: "read_note_v0_removed", arguments: { path: "projects/secret.md" } });
  assert.equal(gone.isError, true, words(gone));
  assert.ok(!words(gone).includes(DEV_SECRET), words(gone));
  // A call whose arguments are not what the gateway advertises now is refused there too, whatever the snapshot showed.
  const stale = await doorCall(bound, DEV_TOKEN, { name: "fetch", arguments: { id: "projects/secret.md", shape_from_an_old_catalog: true } });
  assert.equal(stale.isError, true, words(stale));
  assert.ok(!words(stale).includes(DEV_SECRET), words(stale));
  assert.deepEqual(bound.seen, [TEX_MCP_CALL_PATH, TEX_MCP_CALL_PATH]);
});

test("an alias the snapshot carries is canonicalised at the door, not trusted from the caller's side", async () => {
  const [alias, canonical] = Object.entries(JSON.parse((await import("node:fs")).readFileSync(new URL("../../../packages/shared/src/texContract/toolCatalog.generated.json", import.meta.url), "utf8")).aliases)[0];
  assert.equal(toolCatalog.canonicalToolName(alias), canonical);
  const bound = binding();
  const viaAlias = await doorCall(bound, READER_TOKEN, { name: alias, arguments: {} });
  const viaName = await doorCall(bound, READER_TOKEN, { name: canonical, arguments: {} });
  // The gateway answers the alias exactly as the name it stands for: a read-only grant is refused both the same way.
  assert.equal(viaAlias.isError, viaName.isError);
  assert.equal(words(viaAlias), words(viaName));
});

test("a tool the gateway added that the snapshot lacks is not known by name, and nothing breaks", async () => {
  const { catalogOf } = await import("../../../packages/shared/src/texContract/toolCatalog.cjs");
  const { liveCatalog } = await import("../../../scripts/tex-tool-catalog.mjs");
  const live = await liveCatalog();
  const added = live.definitions.find((tool) => tool.name === "search_notes");
  const behind = catalogOf({ ...live, definitions: live.definitions.filter((tool) => tool !== added) });
  assert.equal(behind.definitionOf(added.name), null);
  // An unknown tool counts as writing: a group chat's write gate never fails open on a name it has not seen.
  assert.equal(behind.toolIsWriting(added.name), true);
  assert.ok(behind.toolDefinitions().every((tool) => tool.name !== added.name));
  // What the person is offered is still their own list over the door, which has it.
  const listed = await doorList(binding(), DEV_TOKEN, { shape: "all" });
  assert.ok(listed.some((tool) => tool.name === added.name));
});

/*
 * WHO A CALL SENDS NOTE MAIL AS TRAVELS WITH IT (`src/http/texMailTurnMeta.js`). The turn's mark goes in `_meta`
 * (`_meta.mailTurn`), and the door lays it on the store, strictly, and only for Tex's own grants: role "tex" is what
 * lets mail interrupt an agent (`tools/notes/mailGuard.js`), so no other client may claim it.
 *
 * Sabotage (temporary local edits, reverted): make `mailTurnFromMeta` return `meta.mailTurn` as sent → "a
 * malformed mark is dropped" and "a client that is not Tex" fail; drop the client check alone → "a client that is
 * not Tex" and "a Tex grant's well-formed mark" (the routine's job claim) fail.
 */

/** A binding to the real door whose dispatcher records the mail mark on the store each call is answered with. */
function markingBinding() {
  const marks = [];
  const tools = { call: async (_params, store) => (marks.push(store.mailTurn), { content: [] }), action: async () => ({ content: [] }), list: async () => [] };
  return {
    marks,
    async fetch(request) {
      const { ctx, settle } = createWorkerCtx();
      const response = await serveTexMcp(request, env, ctx, { tools });
      await settle();
      return response;
    },
  };
}

/** One call to the door as `token` with `_meta.mailTurn` exactly `mark` (or the `raw` body); the mark it ran with. */
async function markAtDoor(token, mark, { args = {}, raw = null } = {}) {
  const bound = markingBinding();
  const params = { name: "read_note", arguments: { path: "index.md", ...args }, _meta: { mailTurn: mark } };
  const body = raw ?? JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params });
  const response = await bound.fetch(new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body }));
  assert.equal(response.status, 200);
  assert.equal(bound.marks.length, 1);
  return bound.marks[0];
}

test("the turn's mark arrives over the binding: Tex's own turn and a job's, from the store it was set on", async () => {
  for (const mark of [{ role: "tex" }, { role: "job", job: "job_abc12345" }]) {
    const bound = markingBinding();
    await doorCall(bound, DEV_TOKEN, { name: "read_note", arguments: { path: "index.md" } }, { meta: { mailTurn: mark } });
    assert.deepEqual(bound.marks, [mark]);
  }
  // No mark sent is no mark at the door.
  const bound = markingBinding();
  await doorCall(bound, DEV_TOKEN, { name: "read_note", arguments: { path: "index.md" } });
  await doorCall(bound, DEV_TOKEN, { name: "read_note", arguments: { path: "index.md" } }, { meta: { mailTurn: null } });
  assert.deepEqual(bound.marks, [null, null]);
});

test("a Tex grant's well-formed mark is kept: role tex from a texted or routine turn, a job's from a texted one", async () => {
  assert.deepEqual(await markAtDoor(DEV_TOKEN, { role: "tex" }), { role: "tex" });
  assert.deepEqual(await markAtDoor(DEV_TOKEN, { role: "job", job: "Ab_-1234" }), { role: "job", job: "Ab_-1234" });
  assert.deepEqual(await markAtDoor(ROUTINE_TOKEN, { role: "tex" }), { role: "tex" });
  // A routine never runs a job: its grant claiming one is dropped.
  assert.equal(await markAtDoor(ROUTINE_TOKEN, { role: "job", job: "job_abc12345" }), null);
  // The group client is decided the same way, by the grant's client.
  assert.deepEqual(mailTurnFromMeta({ mailTurn: { role: "tex" } }, { actorClientId: "context_texts_group" }), { role: "tex" });
  assert.deepEqual(mailTurnFromMeta({ mailTurn: { role: "job", job: "job_abc12345" } }, { actorClientId: "context_texts_group" }), { role: "job", job: "job_abc12345" });
});

test("a malformed mark is dropped: the call runs with no mark at all", async () => {
  const malformed = [
    "tex",
    ["tex"],
    7,
    true,
    {},
    { role: "TEX" },
    { role: "advisor" },
    { role: "tex", job: "job_abc12345" },
    { role: "tex", interrupt: true },
    { role: "job" },
    { role: "job", job: "" },
    { role: "job", job: "short" },
    { role: "job", job: "a".repeat(65) },
    { role: "job", job: "../../job_abc12345" },
    { role: "job", job: "job abc 12345" },
    { role: "job", job: 12345678 },
    { role: "job", job: { id: "job_abc12345" } },
    { role: ["tex"] },
  ];
  for (const mark of malformed) assert.equal(await markAtDoor(DEV_TOKEN, mark), null, JSON.stringify(mark));
  // A key that would reach the prototype is only a key here, and the shape is not one of the three.
  const raw = `{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"read_note","arguments":{"path":"index.md"},"_meta":{"mailTurn":{"role":"tex","__proto__":{"job":"job_abc12345"}}}}}`;
  assert.equal(await markAtDoor(DEV_TOKEN, null, { raw }), null);
  // And a mark in the arguments, where a model writes, is never read as one.
  assert.equal(await markAtDoor(DEV_TOKEN, null, { args: { mailTurn: { role: "tex" } } }), null);
});

test("a client that is not Tex claiming Tex's mark gets none, over the real door, whatever it sends", async () => {
  for (const mark of [{ role: "tex" }, { role: "job", job: "job_abc12345" }]) {
    assert.equal(await markAtDoor(OTHER_CLIENT_TOKEN, mark), null, JSON.stringify(mark));
    for (const session of [{ actorClientId: "context_tex_machine_run" }, { actorClientId: "context_dreams" }, {}, null]) {
      assert.equal(mailTurnFromMeta({ mailTurn: mark }, session), null, JSON.stringify(session));
    }
  }
});

// Call success counts Tex's connector calls by their outcome point (`mcp/connectorCalls.js`), written alone to
// `CONNECTOR_CALLS` (2026-11-30: a point riding in `mcp_entry` was sampled away, as Tex's google_chat call of 2026-11-29
// was). Tex's Worker sends both shapes: a legacy tool name with `_meta.legacy` true, and v2 `send` with its action.
test("a door connector call, legacy name or v2 send, writes exactly one connector point with surface tex, none in mcp_entry", async () => {
  const dataset = () => {
    const points = [];
    return { points, writeDataPoint: (point) => points.push(point) };
  };
  const tools = { call: async () => ({ isError: true, content: [{ type: "text", text: "Not changed: secret words" }] }), action: async () => ({ content: [] }) };
  const send = async (params) => {
    const MCP_ENTRY = dataset();
    const CONNECTOR_CALLS = dataset();
    const response = await serveTexMcp(
      new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, { method: "POST", headers: { Authorization: `Bearer ${DEV_TOKEN}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params }) }),
      { ...env, MCP_ENTRY, CONNECTOR_CALLS },
      createWorkerCtx().ctx,
      { tools },
    );
    assert.equal(response.status, 200);
    assert.equal(MCP_ENTRY.points.some((p) => p.blobs[2].startsWith("connector:")), false);
    assert.doesNotMatch(JSON.stringify(CONNECTOR_CALLS.points), /secret|Rowan/);
    return CONNECTOR_CALLS.points.map((p) => [p.blobs[0], p.blobs[1], p.blobs[2], p.blobs[3], p.blobs[6], p.indexes[0]]);
  };
  assert.deepEqual(await send({ name: "calendar_event", arguments: { action: "create", title: "Coffee with Rowan" }, _meta: { legacy: true } }), [
    ["tex", "tools/call:calendar_event", "connector:send:calendar", "failed", "refused", "ws_texmcp_dev"],
  ]);
  assert.deepEqual(await send({ name: "send", arguments: { action: "calendar", title: "Coffee with Rowan" } }), [
    ["tex", "tools/call:send:calendar", "connector:send:calendar", "failed", "refused", "ws_texmcp_dev"],
  ]);
  assert.deepEqual(await send({ name: "send_email", arguments: { to: "x@example.com" }, _meta: { legacy: true } }), [
    ["tex", "tools/call:send_email", "connector:send:email", "failed", "refused", "ws_texmcp_dev"],
  ]);
  // A non-connector call through the door writes none.
  assert.deepEqual(await send({ name: "search", arguments: { query: "x" } }), []);
});
