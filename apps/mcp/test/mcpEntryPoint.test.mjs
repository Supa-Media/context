/**
 * The timed MCP entry point (`src/mcp/mcpEntryPoint.js`, `src/http/mcpRoute.js`):
 * every step of an MCP request is a named point, indexed by workspace, with its
 * control-plane routes and store calls timed beneath it, and never a path or a
 * word anyone wrote.
 */
import "./stubSessions.mjs";
import assert from "node:assert/strict";
import { before, test } from "node:test";

import worker from "../src/index.js";
import { runnerBotOf } from "../src/http/mcpRoute.js";
import { callOf, keyClass, mcpEntry } from "../src/mcp/mcpEntryPoint.js";
import { handleMcp } from "../src/mcp/handlers.js";
import { laySavePhase, phaseResult } from "../src/mcp/phase.js";
import { CONNECTOR_CALLS, CONNECTOR_CAUSES, connectorOf, connectorResultCause } from "../src/mcp/connectorCalls.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { withNotesOnObjects } from "./objectHomes.mjs";

function dataset() {
  const points = [];
  return { points, writeDataPoint: (point) => points.push(point) };
}

function clock(start = 1_000) {
  let at = start;
  return { now: () => at, tick: (ms) => (at += ms) };
}

test("steps are held until the response, then written once, indexed by the workspace, never their values", async () => {
  const MCP_ENTRY = dataset();
  const time = clock();
  const mcp = mcpEntry({ MCP_ENTRY }, { now: time.now });
  time.tick(3);
  await mcp.step("session", async () => {
    time.tick(70);
    return { secret: "a token" };
  });
  mcp.workspace = "ws_1";
  mcp.client = "Claude";
  mcp.call = "tools/call:fetch";
  await assert.rejects(mcp.step("open_store", async () => {
    time.tick(20);
    throw new Error("boom");
  }));
  assert.equal(MCP_ENTRY.points.length, 0, "nothing is written before the response");
  const response = new Response("{}");
  assert.equal(mcp.done(response), response);
  mcp.done(response);
  assert.deepEqual(MCP_ENTRY.points, [
    { blobs: ["mcp", "tools/call:fetch", "session", "ok", "Claude", "", ""], doubles: [70, 3, 1], indexes: ["ws_1"] },
    { blobs: ["mcp", "tools/call:fetch", "open_store", "failed", "Claude", "", ""], doubles: [20, 73, 1], indexes: ["ws_1"] },
    { blobs: ["mcp", "tools/call:fetch", "to_response", "ok", "Claude", "", ""], doubles: [93, 0, 1], indexes: ["ws_1"] },
  ]);
  assert.doesNotMatch(JSON.stringify(MCP_ENTRY.points), /secret|token/);
});

test("one point per step and state for the whole request: repeated calls are summed and counted, to_response last", async () => {
  const time = clock();
  const MCP_ENTRY = dataset();
  const mcp = mcpEntry({ MCP_ENTRY }, { now: time.now });
  for (const ms of [5, 7, 9]) {
    await mcp.step("store:get", async () => {
      time.tick(ms);
    });
  }
  await assert.rejects(mcp.step("store:get", async () => {
    time.tick(2);
    throw new Error("missing");
  }));
  mcp.done(new Response("{}"));
  assert.deepEqual(MCP_ENTRY.points.map((p) => [p.blobs[2], p.blobs[3], ...p.doubles]), [
    ["store:get", "ok", 21, 0, 3],
    ["store:get", "failed", 2, 21, 1],
    ["to_response", "ok", 23, 0, 1],
  ]);
});

test("a store call is named by the kind of its key, never the key", () => {
  assert.equal(keyClass("1-projects/secret plan.md"), "note");
  assert.equal(keyClass("files/photo.png"), "file");
  assert.equal(keyClass(".context/audit/2026-11-03-x.json"), ".context/audit");
  assert.equal(keyClass(".context/collaboration/v1/state/a.json"), ".context/collaboration");
  assert.equal(keyClass(".context/Weird Name/x"), ".context/other");
  assert.equal(keyClass({ prefix: "1-projects/" }), "list");
  assert.equal(keyClass(undefined), "other");
});

test("a control-plane fetch is timed by its route, never its query or an id in it", async () => {
  const MCP_ENTRY = dataset();
  // A still clock: a slow runner's real milliseconds between steps would add an "uncovered" point this test is not about.
  const mcp = mcpEntry({ MCP_ENTRY }, { now: () => 1_000 });
  const seen = [];
  const fetchImpl = mcp.fetchFor("cp", async (input) => (seen.push(input), new Response("ok")));
  await fetchImpl("https://cp.example.test/gateway/binding?token=abc");
  await fetchImpl(new Request("https://cp.example.test/gateway/tree/0123456789abcdef0123/rows"));
  mcp.done(new Response(null, { status: 502 }));
  assert.equal(seen.length, 2, "the real fetch still runs");
  assert.deepEqual(MCP_ENTRY.points.map((p) => p.blobs.slice(2, 4)), [
    ["cp:/gateway/binding", "ok"],
    ["cp:/gateway/tree/#/rows", "ok"],
    ["to_response", "failed"],
  ]);
});

test("a watched store's calls are timed by operation and still answer as before", async () => {
  const mcp = mcpEntry({});
  const store = { get: async (key) => `body of ${key}`, list: async () => ({ objects: [] }), name: "kept" };
  assert.equal(mcp.watch(store), store);
  assert.equal(await store.get("a.md"), "body of a.md");
  await store.list({ prefix: "" });
  assert.deepEqual(mcp.points.map((p) => p.name), ["store:get:note", "store:list:list"]);
  assert.equal(store.name, "kept");
});

test("a workspace object call is timed by its op, on a copy of env, and still answers as before", async () => {
  const mcp = mcpEntry({});
  const asked = [];
  const namespace = {
    idFromName: (name) => ({ name }),
    get: (id, options) => ({ fetch: async (request) => (asked.push([id.name, options, new URL(request.url).pathname]), Response.json({ ok: true })) }),
  };
  const env = { WORKSPACE_STORE: namespace, OTHER: "kept" };
  const watched = mcp.watchObjects(env);
  assert.notEqual(watched, env, "a copy: env is shared by every request");
  assert.equal(env.WORKSPACE_STORE, namespace, "env itself is untouched");
  assert.equal(watched.OTHER, "kept");
  const stub = watched.WORKSPACE_STORE.get(watched.WORKSPACE_STORE.idFromName("workspace:w1"), { locationHint: "enam" });
  assert.deepEqual(await (await stub.fetch(new Request("https://object.test/ws.rows.lookup", { method: "POST", headers: { "x-tex-call": "secret%20plan.md" } }))).json(), { ok: true });
  await stub.fetch(new Request("https://object.test/get"));
  await stub.fetch(new Request("https://object.test/not%20an%20op"));
  assert.deepEqual(asked, [
    ["workspace:w1", { locationHint: "enam" }, "/ws.rows.lookup"],
    ["workspace:w1", { locationHint: "enam" }, "/get"],
    ["workspace:w1", { locationHint: "enam" }, "/not%20an%20op"],
  ]);
  assert.deepEqual(mcp.points.map((p) => [p.name, p.state]), [
    ["obj:ws.rows.lookup", "ok"],
    ["obj:get", "ok"],
    ["obj:unknown", "ok"],
  ]);
  assert.equal(mcp.watchObjects({}).WORKSPACE_STORE, undefined, "no binding, nothing added");
});

test("callOf names the call, the tool for a tool call, and nothing a caller wrote", () => {
  assert.equal(callOf({ method: "initialize" }), "initialize");
  assert.equal(callOf({ method: "tools/call", params: { name: "orient", arguments: { q: "secret" } } }), "tools/call:orient");
  assert.equal(callOf({ method: "tools/call", params: { name: "manage", arguments: { action: "archive", args: { path: "a.md" } } } }), "tools/call:manage:archive");
  assert.equal(callOf({ method: "tools/call", params: { name: "write", arguments: { action: "save" } } }), "tools/call:write:save");
  // An action no tool lists is never carried, so a caller cannot write into the timings.
  assert.equal(callOf({ method: "tools/call", params: { name: "manage", arguments: { action: "secret_words" } } }), "tools/call:manage");
  assert.equal(callOf({ method: "tools/call", params: { name: "manage", arguments: { action: "toString" } } }), "tools/call:manage");
  assert.equal(callOf({ method: "tools/call", params: { name: "constructor", arguments: { action: "save" } } }), "tools/call:constructor");
  assert.equal(callOf([{ method: "tools/list" }]), "tools/list");
  assert.equal(callOf([{ method: "a" }, { method: "b" }]), "batch");
  assert.equal(callOf(undefined), "unparsed");
  assert.equal(callOf({ method: "tools/call", params: { name: "<script>" } }), "tools/call:script");
});

test("callOf tags an orient check-in held for mail as orient:wait, and only that", () => {
  const orient = (args) => callOf({ method: "tools/call", params: { name: "orient", arguments: args } });
  assert.equal(orient({ check: true, wait: 120 }), "tools/call:orient:wait");
  assert.equal(orient({ check: "true", wait: "30" }), "tools/call:orient:wait", "as text, the way some apps send them");
  assert.equal(orient({}), "tools/call:orient", "plain orient");
  assert.equal(orient(undefined), "tools/call:orient");
  assert.equal(orient({ check: true }), "tools/call:orient", "a check-in with no wait answers at once");
  assert.equal(orient({ check: true, wait: 0 }), "tools/call:orient", "wait 0 holds nothing");
  assert.equal(orient({ check: true, wait: "soon" }), "tools/call:orient");
  assert.equal(orient({ wait: 120 }), "tools/call:orient", "wait without check:true holds nothing");
  assert.equal(orient({ check: false, wait: 120 }), "tools/call:orient");
  // Only orient: the same arguments on another tool name nothing new.
  assert.equal(callOf({ method: "tools/call", params: { name: "fetch", arguments: { check: true, wait: 120 } } }), "tools/call:fetch");
});

/* ------------------------------ through the Worker ------------------------------ */

const S3 = "https://s3.example.test";
const MCP_URL = "https://mcp.context.test/mcp";
const TOKEN = `cat_mcp_entry_${"0".repeat(24)}`;
const MANIFEST = "---\nrole: privacy-manifest\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\nfolder_defaults:\n  index.md: team\n  1-projects: team\n\nnote_overrides:\n  # none\n```\n\n<!-- END BRAIN PRIVACY RULES -->\n";
const binding = (bucket, key) => ({ provider: "s3", endpoint: S3, region: "auto", bucket, accessKeyId: `AKIAEXAMPLEEXAMPLE${key}`, secretAccessKey: `wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLE${key}`, forcePathStyle: true, capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" }, status: "active" });

let controlPlane;
before(async () => {
  const s3 = createS3Backend(S3);
  s3.install();
  const cp = (controlPlane = createControlPlaneStub());
  cp.install();
  cp.serveTreesFrom(undefined, { s3 });
  cp.addWorkspace("ws_entry", "entry-mine", binding("b-entry", "01"));
  cp.addWorkspace("ws_other", "entry-other", binding("b-other", "02"), { kind: "shared" });
  for (const bucket of ["b-entry", "b-other"]) {
    s3.bucketFor(bucket).set("privacy.md", { body: MANIFEST, etag: "p0" });
    s3.bucketFor(bucket).set("1-projects/a.md", { body: "# a\n\nthe secret words", etag: "a0" });
  }
  await cp.addGrant({ workspaceId: "ws_entry", role: "owner", userId: "user_entry", accessToken: TOKEN, scopes: ["context:read", "context:write"], clientId: "mcp_client_entry", alsoMemberOf: [{ workspaceId: "ws_other", role: "member" }] });
});

async function post(payload, token = TOKEN, extraEnv = {}) {
  const MCP_ENTRY = dataset();
  const env = withNotesOnObjects(controlPlane, { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, MCP_ENTRY, ...extraEnv });
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request(MCP_URL, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
    env,
    ctx,
  );
  const text = await response.text();
  await settle();
  return { status: response.status, text, points: MCP_ENTRY.points };
}

test("the data center a request ran in rides on every point, and only a data center's code is kept", () => {
  for (const [given, kept] of [["IAD", "IAD"], ["iad", ""], ["IADX", ""], ["<b>", ""], [undefined, ""], [42, ""]]) {
    const MCP_ENTRY = dataset();
    const mcp = mcpEntry({ MCP_ENTRY });
    mcp.colo = given;
    mcp.done(new Response("{}"));
    // A runner that stalls past UNCOVERED_FLOOR_MS between start and done adds an "uncovered" point (`mcpEntryPoint.js`):
    // it carries the same data center, so only the request's own point is counted (CI, 2026-11-22: ['IAD', 'IAD']).
    const own = MCP_ENTRY.points.filter((p) => p.blobs[2] !== "uncovered");
    assert.deepEqual(own.map((p) => p.blobs[5]), [kept], String(given));
    assert.ok(MCP_ENTRY.points.every((p) => p.blobs[5] === kept), String(given));
  }
});

const steps = (points) => points.map((p) => p.blobs[2]);

test("a tool call through the Worker: session, body, store, answer, and the calls beneath them, one workspace index", async () => {
  const { status, text, points } = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id: "1-projects/a.md" } } });
  assert.equal(status, 200);
  assert.match(text, /the secret words/, "the call is answered as before");
  const names = steps(points);
  for (const name of ["session", "read_body", "open_store", "answer", "to_response", "cp:/gateway/session", "cp:/gateway/binding"]) {
    assert.ok(names.includes(name), `${name} in ${names.join(", ")}`);
  }
  assert.ok(names.some((name) => name.startsWith("store:get:")), `a store read in ${names.join(", ")}`);
  assert.equal(names.at(-1), "to_response");
  for (const point of points) {
    assert.equal(point.blobs[1], "tools/call:fetch");
    assert.deepEqual(point.indexes, ["ws_entry"]);
  }
  assert.doesNotMatch(JSON.stringify(points), /secret words|1-projects|a\.md|cat_mcp/);
});

test("a call naming another workspace times that open too", async () => {
  const { status, points } = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "fetch", arguments: { id: "1-projects/a.md", context: "@entry-other" } } });
  assert.equal(status, 200);
  assert.ok(steps(points).includes("open_other_context"), steps(points).join(", "));
  // And again by where its binding came from, and why: here the object holds no storage binding yet, so the control plane.
  assert.ok(steps(points).includes("open_other_context:control_plane:access_not_in_object"), steps(points).join(", "));
  assert.doesNotMatch(JSON.stringify(points), /entry-other|ws_other/);
});

test("a refused token is timed too, and its answer is the refusal it always was", async () => {
  const { status, points } = await post({ jsonrpc: "2.0", id: 3, method: "tools/list" }, `cat_wrong_${"1".repeat(28)}`);
  assert.equal(status, 401);
  // `uncovered` is there only when the machine was slow enough to leave time unexplained.
  assert.deepEqual(steps(points).filter((n) => !n.startsWith("cp:") && n !== "uncovered"), ["session", "to_response"]);
  assert.ok(!steps(points).includes("open_store"), "no store opens for a refused token");
});

test("a notification is answered 202 and still timed by its method", async () => {
  const { status, points } = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(status, 202);
  assert.equal(points.at(-1).blobs[1], "notifications/initialized");
});

// Gateway object overload (2026-12-09): with batched reads on, a notification or a ping opens no store (each was a
// `ws.open` on the workspace's object). Sabotage: drop the `needsNoStore` branch in `mcpRoute.js` → this fails.
test("with batched reads on, a notification or a ping is answered without opening the workspace's store", async () => {
  const on = { CONTEXT_BATCH_READS: "on" };
  const off = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.ok(steps(off.points).includes("open_store"), "off: opened as before");
  const notification = await post({ jsonrpc: "2.0", method: "notifications/initialized" }, TOKEN, on);
  assert.equal(notification.status, 202);
  assert.ok(steps(notification.points).includes("session"), "the session is still checked");
  assert.ok(!steps(notification.points).includes("open_store"), steps(notification.points).join(", "));
  const ping = await post({ jsonrpc: "2.0", id: 9, method: "ping" }, TOKEN, on);
  assert.equal(ping.status, 200);
  assert.deepEqual(JSON.parse(ping.text), { jsonrpc: "2.0", id: 9, result: {} });
  assert.ok(!steps(ping.points).includes("open_store"));
  const listed = await post({ jsonrpc: "2.0", id: 10, method: "tools/list" }, TOKEN, on);
  assert.ok(steps(listed.points).includes("open_store"), "a call that reads still opens it");
  const refused = await post({ jsonrpc: "2.0", method: "notifications/initialized" }, `cat_wrong_${"1".repeat(28)}`, on);
  assert.equal(refused.status, 401, "a refused token is still refused");
});

test("each call through the workspace object's door is timed under \"door\" by its op and workspace", async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const MCP_ENTRY = dataset();
  const env = {
    GATEWAY_SECRET: "s".repeat(32),
    MCP_ENTRY,
    WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: async () => Response.json({}) }) },
  };
  const request = new Request("https://gateway/internal/workspace-store", {
    method: "POST",
    headers: {
      authorization: `Bearer ${"s".repeat(32)}`,
      "x-workspace-ticket": "ticket",
      "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.rows.snapshot" })),
    },
    body: JSON.stringify({ rows: [{ path: "secret/plan.md" }] }),
  });
  const response = await handleWorkspaceStoreDoor(request, env, { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "w1", owners: [] }) } });
  assert.equal(response.status, 200);
  // On the real clock a slow runner can leave a millisecond between steps, which is written as its own "uncovered"
  // point (tested below with a fake clock); it is not one of the door's steps, so it is left out here.
  const doorPoints = MCP_ENTRY.points.filter((p) => p.blobs[2] !== "uncovered");
  assert.deepEqual(doorPoints.map((p) => [p.blobs[0], p.blobs[1], p.blobs[2], p.blobs[3], p.indexes[0]]), [
    ["door", "ws.rows.snapshot", "ticket", "ok", "w1"],
    ["door", "ws.rows.snapshot", "object", "ok", "w1"],
    ["door", "ws.rows.snapshot", "to_response", "ok", "w1"],
  ]);
  assert.doesNotMatch(JSON.stringify(MCP_ENTRY.points), /secret|plan\.md/);
});

test("the time no step covered is its own point, so a request's steps add up to its whole", async () => {
  const time = clock();
  const MCP_ENTRY = dataset();
  const mcp = mcpEntry({ MCP_ENTRY }, { now: time.now });
  await mcp.step("session", async () => time.tick(30));
  time.tick(40); // between steps: nothing timed
  await mcp.step("answer", async () => {
    // A step inside another covers nothing new.
    await mcp.step("obj:ws.write.move", async () => time.tick(20));
    time.tick(10);
  });
  time.tick(5);
  mcp.done(new Response("{}"));
  const byName = Object.fromEntries(MCP_ENTRY.points.map((p) => [p.blobs[2], p.doubles[0]]));
  assert.equal(byName.to_response, 105);
  assert.equal(byName.uncovered, 45);
});

test("a request whose steps cover it all writes no uncovered point", async () => {
  const time = clock();
  const MCP_ENTRY = dataset();
  const mcp = mcpEntry({ MCP_ENTRY }, { now: time.now });
  // Two steps at once, overlapping: their union is the whole request.
  await Promise.all([mcp.step("a", async () => time.tick(10)), mcp.step("b", async () => {})]);
  mcp.done(new Response("{}"));
  assert.equal(MCP_ENTRY.points.some((p) => p.blobs[2] === "uncovered"), false);
});

test("a tool that throws answers a 200 JSON-RPC error, and its to_response point says failed (Request errors counts it)", async () => {
  const MCP_ENTRY = dataset();
  const mcp = mcpEntry({ MCP_ENTRY }, { now: () => 1_000 });
  mcp.call = "tools/call:orient";
  // Every store call throws, so the tool does.
  const boom = () => {
    throw new Error("store down");
  };
  const store = new Proxy({}, { get: (target, prop) => (prop === "phase" ? target.phase : prop === "then" ? undefined : boom) });
  laySavePhase(store, mcp);
  const request = new Request("https://gateway.example.test/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "orient", arguments: {} } }),
  });
  const response = await handleMcp(request, store, { workspaceId: "ws_1", scope: "read write", actorClientName: "Claude" });
  assert.equal(response.status, 200, "the caller still gets a JSON-RPC answer");
  assert.match(await response.clone().text(), /"error"/);
  mcp.done(response);
  assert.deepEqual(MCP_ENTRY.points.map((p) => p.blobs.slice(2, 4)).filter(([name]) => name === "to_response"), [["to_response", "failed"]]);
});

test("fail() marks only its own request: a 200 with no failure stays ok", () => {
  const failing = dataset();
  const one = mcpEntry({ MCP_ENTRY: failing }, { now: () => 1_000 });
  one.fail();
  one.done(new Response("{}"));
  const fine = dataset();
  mcpEntry({ MCP_ENTRY: fine }, { now: () => 1_000 }).done(new Response("{}"));
  assert.equal(failing.points.at(-1).blobs[3], "failed");
  assert.equal(fine.points.at(-1).blobs[3], "ok");
});

// Connector calls (`connectorCalls.js`): one `connector:<action>` point per outbound call, its cause in blob7 as a fixed code.
// Sabotage record: making `connectorResultCause` return "" for a refusal fails the "refused" assertion below.

test("connectorOf maps each connector's call names to its canonical send:<action>, and nothing else", () => {
  assert.equal(connectorOf("tools/call:send:email"), "send:email");
  assert.equal(connectorOf("tools/call:send_email"), "send:email");
  assert.equal(connectorOf("tools/call:calendar_event"), "send:calendar");
  assert.equal(connectorOf("tools/call:send:google_chat"), "send:google_chat");
  for (const call of ["tools/call:send:notify", "tools/call:notify_me", "tools/call:send:answer_report", "tools/call:answer_report", "tools/call:vault_list", "tools/call:orient", "tools/call:fetch", "tools/call:write:save", "tools/call:search", "initialize", "tools/call:send", "tools/call:send:email:extra", "tools/call:"]) {
    assert.equal(connectorOf(call), null, call);
  }
  assert.equal(connectorOf(undefined), null);
  assert.deepEqual(Object.keys(CONNECTOR_CALLS).filter((name) => name.startsWith("send:")).sort(), ["send:api", "send:app", "send:calendar", "send:email", "send:email_draft", "send:forward_rule", "send:google_chat", "send:slack"]);
});

test("connectorResultCause reads only isError and held: ok, held, or refused, never the text", () => {
  assert.equal(connectorResultCause({ content: [{ type: "text", text: "sent" }] }), "");
  assert.equal(connectorResultCause({ isError: true, held: true, content: [] }), "held");
  assert.equal(connectorResultCause({ isError: true, content: [] }), "refused");
  assert.equal(connectorResultCause(null), "refused");
  assert.equal(connectorResultCause(undefined), "refused");
  assert.equal(connectorResultCause({ isError: true, get content() { throw new Error("text must not be read"); } }), "refused");
  assert.deepEqual(CONNECTOR_CAUSES, ["", "held", "refused", "refused:scope", "refused:approval", "refused:target", "thrown", "5xx"]);
  assert.equal(connectorResultCause({ isError: true, refusal: "scope" }), "refused:scope");
  assert.equal(connectorResultCause({ isError: true, refusal: "approval" }), "refused:approval");
  assert.equal(connectorResultCause({ isError: true, refusal: "target" }), "refused:target");
  assert.equal(connectorResultCause({ isError: true, refusal: "the person's secret text" }), "refused", "an unknown reason falls back to plain refused");
  assert.equal(connectorResultCause({ isError: true, held: true, refusal: "scope" }), "held");
  assert.equal(connectorResultCause({ refusal: "scope" }), "", "a result that did its job is ok whatever it carries");
  assert.equal(Object.isFrozen(CONNECTOR_CAUSES) && Object.isFrozen(CONNECTOR_CALLS), true);
});

test("a refused send:email writes one failed connector point, cause refused, to its own dataset; to_response keeps its meaning", () => {
  const MCP_ENTRY = dataset();
  const CONNECTOR_CALLS = dataset();
  const mcp = mcpEntry({ MCP_ENTRY, CONNECTOR_CALLS }, { now: () => 1_000 });
  mcp.call = "tools/call:send:email";
  mcp.workspace = "ws_one";
  mcp.client = "Claude";
  phaseResult(laySavePhase({}, mcp), { isError: true, content: [{ type: "text", text: "Permission denied: secret words alice@example.com" }] });
  mcp.done(new Response("{}"));
  assert.deepEqual(CONNECTOR_CALLS.points, [
    { blobs: ["mcp", "tools/call:send:email", "connector:send:email", "failed", "Claude", "", "refused"], doubles: [0, 0, 1], indexes: ["ws_one"] },
  ]);
  // Never among the timing points, which Analytics Engine samples by the request (2026-11-30: weights 1 to 6).
  assert.equal(MCP_ENTRY.points.some((p) => p.blobs[2].startsWith("connector:")), false);
  assert.equal(MCP_ENTRY.points.find((p) => p.blobs[2] === "to_response").blobs[3], "ok");
  assert.doesNotMatch(JSON.stringify([MCP_ENTRY.points, CONNECTOR_CALLS.points]), /secret|alice@example\.com/);
});

test("the connector causes: held is ok, a plain answer is ok, a throw is thrown, a 500 is 5xx, a refusal before any answer is refused", () => {
  const cause = (setup, response = new Response("{}")) => {
    const CONNECTOR_CALLS = dataset();
    const mcp = mcpEntry({ CONNECTOR_CALLS }, { now: () => 1_000 });
    mcp.call = "tools/call:send:slack";
    setup(mcp);
    mcp.done(response);
    assert.equal(CONNECTOR_CALLS.points.length, 1);
    const [point] = CONNECTOR_CALLS.points;
    assert.equal(point.blobs[2], "connector:send:slack");
    return point.blobs.slice(3, 4).concat(point.blobs[6]);
  };
  assert.deepEqual(cause((mcp) => mcp.result({ isError: true, held: true, content: [] })), ["ok", "held"]);
  assert.deepEqual(cause((mcp) => mcp.result({ content: [{ type: "text", text: "posted" }] })), ["ok", ""]);
  assert.deepEqual(cause((mcp) => mcp.fail()), ["failed", "thrown"]);
  assert.deepEqual(cause(() => {}, new Response("{}", { status: 500 })), ["failed", "5xx"]);
  assert.deepEqual(cause(() => {}, new Response("{}", { status: 401 })), ["failed", "refused"]);
  assert.deepEqual(cause(() => {}, new Response("{}", { status: 200 })), ["ok", ""], "no answer and no refusal is not a failure");
});

test("a non-connector call writes no connector point, and every timing point's blob7 is empty", () => {
  const MCP_ENTRY = dataset();
  const CONNECTOR_CALLS = dataset();
  const mcp = mcpEntry({ MCP_ENTRY, CONNECTOR_CALLS }, { now: () => 1_000 });
  mcp.call = "tools/call:orient";
  mcp.result({ isError: true, content: [] });
  mcp.done(new Response("{}", { status: 500 }));
  assert.deepEqual(CONNECTOR_CALLS.points, []);
  assert.equal(MCP_ENTRY.points.some((p) => p.blobs[2].startsWith("connector:")), false);
  assert.ok(MCP_ENTRY.points.every((p) => p.blobs[6] === ""));
});

test("a connector call with 300 steps still writes its one outcome, written once however often done is called", async () => {
  const MCP_ENTRY = dataset();
  const CONNECTOR_CALLS = dataset();
  const mcp = mcpEntry({ MCP_ENTRY, CONNECTOR_CALLS }, { now: () => 1_000 });
  mcp.call = "tools/call:send:email";
  await Promise.all(Array.from({ length: 300 }, (_, i) => mcp.step(`step_${i}`, () => {})));
  mcp.result({ isError: true, content: [] });
  mcp.done(new Response("{}"));
  mcp.done(new Response("{}"));
  assert.equal(MCP_ENTRY.points.length, 240);
  assert.equal(MCP_ENTRY.points.at(-1).blobs[2], "to_response");
  assert.deepEqual(CONNECTOR_CALLS.points.map((p) => [p.blobs[2], p.blobs[6]]), [["connector:send:email", "refused"]]);
});

test("without the connector binding nothing is written for the outcome, and the timings are unchanged", () => {
  const MCP_ENTRY = dataset();
  const mcp = mcpEntry({ MCP_ENTRY }, { now: () => 1_000 });
  mcp.call = "tools/call:send:email";
  mcp.done(new Response("{}"));
  assert.deepEqual(MCP_ENTRY.points.map((p) => p.blobs[2]), ["to_response"]);
});

/**
 * A request the isolate's memory limit kills writes no line at its end, so 1,769 of one day's 2,099 kills named no tool
 * (2026-12-05, `projects/context-mcp-memory`). A start line names the call before it runs, and nothing the caller wrote.
 * Sabotage record (temporary local edit, reverted): the line removed from `serveMcp`; this test fails.
 */
test("a tool call logs its name before it runs, never its arguments", async () => {
  const logged = [];
  const log = console.log;
  console.log = (line, ...rest) => {
    logged.push(String(line));
    log(line, ...rest);
  };
  try {
    await post({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "fetch", arguments: { id: "1-projects/a.md" } } });
  } finally {
    console.log = log;
  }
  const starts = logged.filter((line) => line.includes('"mcp_call_start"')).map((line) => JSON.parse(line));
  assert.equal(starts.length, 1);
  assert.deepEqual(
    { event: starts[0].event, call: starts[0].call, workspace: starts[0].workspace },
    { event: "mcp_call_start", call: "tools/call:fetch", workspace: "ws_entry" }
  );
  // With what else the isolate runs (`isolateLoad.js`): ids and counts only.
  assert.deepEqual(Object.keys(starts[0]).sort(), ["behind", "call", "event", "isolate", "isolate_age_s", "others", "running", "seq", "workspace"]);
  const startAt = logged.findIndex((line) => line.includes('"mcp_call_start"'));
  assert.ok(startAt === 0 || !logged.slice(0, startAt).some((line) => line.includes("tree_manifest")), "logged before the call's own work");
  assert.doesNotMatch(starts.map((line) => JSON.stringify(line)).join(), /1-projects|a\.md|secret/);
});

test("a managed bot's calls are logged with its mail name, from its grant's client id, and nobody else's are", () => {
  assert.deepEqual(runnerBotOf({ actorClientId: "context_bot_runner_ledger" }), { bot: "ledger" });
  for (const actorClientId of ["client_1", "context_bot_runner_", "context_bot_runner_Not A Name", "x_context_bot_runner_ledger", undefined]) assert.deepEqual(runnerBotOf({ actorClientId }), {});
  assert.deepEqual(runnerBotOf(null), {});
});
