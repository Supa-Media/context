// Every request the gateway answers and every call a workspace object answers is one Analytics Engine point, so a busy
// minute names who made it (2026-11-06: one workspace object took 18,624 requests in a minute, from nobody knew whom).
// Names only: a route this file does not know, a slug, a path or an id never reaches the dataset.
// Sabotage: drop `countInbound` from `src/index.js`, or `countObjectCall` from `src/workspaceStore.js`'s `fetch` → the
// worker and object tests here fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { clientKind, countInbound, countObjectCall, objectCaller, routeName } from "../src/observability/callCounts.js";
import { durableSqlite } from "./durableSqlite.mjs";

function dataset() {
  const points = [];
  return { points, writeDataPoint: (point) => points.push(point) };
}

test("a route is named from a fixed list, never by what the path holds", () => {
  assert.equal(routeName("/agent/machine/run"), "agent/machine/run");
  assert.equal(routeName("/agent/machine/deliver"), "agent/machine");
  assert.equal(routeName("/agent"), "agent");
  assert.equal(routeName("/agent/inbox"), "agent");
  assert.equal(routeName("/agent-activity"), "agent-activity");
  assert.equal(routeName("/internal/workspace-store"), "internal/workspace-store");
  assert.equal(routeName("/mcp"), "mcp");
  assert.equal(routeName("/mcpx"), "other");
  assert.equal(routeName("/presence/tree"), "presence/tree");
  assert.equal(routeName("/presence"), "presence");
  assert.equal(routeName("/@nora/projects/secret plan.md"), "page");
  // The app's file operations and search, bare or addressed to a workspace, are counted as themselves (2026-11-09).
  assert.equal(routeName("/files/trash"), "files");
  assert.equal(routeName("/@nora/files/trash"), "files");
  assert.equal(routeName("/app/search"), "app");
  assert.equal(routeName("/@nora/mcp"), "mcp");
  assert.equal(routeName("/@nora"), "page");
  assert.equal(routeName("/t/abc123token/mcp"), "other");
  assert.equal(routeName(undefined), "other");
});

test("a client's kind is coarse", () => {
  assert.equal(clientKind("Mozilla/5.0 (Macintosh)"), "browser");
  assert.equal(clientKind("node"), "node");
  assert.equal(clientKind("claude-code/2.1 (cli)"), "claude-code");
  assert.equal(clientKind("python-httpx/0.27"), "python");
  assert.equal(clientKind(""), "none");
  assert.equal(clientKind(null), "none");
  assert.equal(clientKind("SomeBot person@example.com"), "other");
});

test("the gateway's point names the route, the client kind and the status class, and nothing from the URL", () => {
  const CALL_COUNTS = dataset();
  const request = new Request("https://mcp.example.test/@nora/private/plan.md?token=abc", { headers: { "user-agent": "Mozilla/5.0" } });
  countInbound({ CALL_COUNTS }, request, 404, 12);
  assert.deepEqual(CALL_COUNTS.points, [{ indexes: ["page"], blobs: ["in", "page", "browser", "4xx", ""], doubles: [1, 12] }]);
  assert.doesNotMatch(JSON.stringify(CALL_COUNTS.points), /nora|plan|token|abc/);
  countInbound({}, request, 200, 1);
  countInbound({ CALL_COUNTS: { writeDataPoint: () => { throw new Error("full"); } } }, request, 200, 1);
});

test("an object's caller is the door for Convex, an upgrade for a socket, Tex for a person's Tex, else the gateway", () => {
  assert.equal(objectCaller(new Request("https://workspace-store.internal/door", { method: "POST" })), "convex");
  assert.equal(objectCaller(new Request("https://workspace-store.internal/tree", { headers: { Upgrade: "websocket" } })), "socket");
  assert.equal(objectCaller(new Request("https://tex-store.internal/ws.rows.lookup", { method: "POST" })), "gateway");
  assert.equal(objectCaller(new Request("https://tex-store.internal/get", { method: "POST" }), { tex: true }), "tex");
});

test("an object's point keeps a plain op name only", () => {
  const CALL_COUNTS = dataset();
  countObjectCall({ CALL_COUNTS }, "objid", "ws.rows.lookup", "gateway");
  countObjectCall({ CALL_COUNTS }, "objid", "projects/secret plan.md", "gateway");
  assert.deepEqual(CALL_COUNTS.points.map((p) => p.blobs), [["object", "ws.rows.lookup", "gateway"], ["object", "other", "gateway"]]);
  assert.deepEqual(CALL_COUNTS.points.map((p) => p.indexes), [["objid"], ["objid"]]);
});

test("the gateway counts a request it answered", async () => {
  const CALL_COUNTS = dataset();
  const env = { CALL_COUNTS, CONTROL_PLANE_URL: "https://cp.example.test", GATEWAY_SECRET: "test-gateway-secret" };
  const response = await worker.fetch(new Request("https://mcp.example.test/.well-known/nothing-here"), env, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(CALL_COUNTS.points.length, 1, JSON.stringify(CALL_COUNTS.points));
  const [point] = CALL_COUNTS.points;
  assert.equal(point.blobs[0], "in");
  assert.equal(point.blobs[1], "well-known");
  assert.equal(point.blobs[3], `${Math.floor(response.status / 100)}xx`);
});

test("a workspace object counts each call it answers under its own id", async () => {
  const CALL_COUNTS = dataset();
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-id-1" },
    storage: { sql, transactionSync: transact, getAlarm: async () => null, setAlarm: async () => {} },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CALL_COUNTS });
  await object.fetch(new Request("https://tex-store.internal/ws.open", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.open" })) }, body: JSON.stringify({ userId: "user_a", workspaceId: "ws" }) }));
  assert.deepEqual(CALL_COUNTS.points[0], { indexes: ["object-id-1"], blobs: ["object", "ws.open", "gateway"], doubles: [1] });
  // And what it cost, as it ended: the rows its statements read (`observability/sqlMeter.js`).
  const cost = CALL_COUNTS.points[1];
  assert.deepEqual(cost.blobs, ["cost", "ws.open", "gateway"]);
  assert.equal(CALL_COUNTS.points.length, 2);
  assert.equal(cost.doubles.length, 4);
});

// A busy workspace object is said as busy to an AI client and to a route's caller, never answered from the control
// plane (the owner, 2026-11-06). Sabotage: drop the `WorkspaceBusy` catch in `tools/dispatch.js` → the first test throws.
test("a tool call on a busy workspace object says busy and to try again", async () => {
  const { callTool } = await import("../src/tools/dispatch.js");
  const { WorkspaceBusy } = await import("../src/store/objectLookup.js");
  const store = { get: async () => { throw new WorkspaceBusy("lookup failed"); }, list: async () => ({ objects: [] }) };
  const answer = await callTool("read_note", { path: "plans/a.md" }, store, "private");
  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /busy right now; try again in a few seconds/);
  assert.doesNotMatch(answer.content[0].text, /lookup failed/, "the reason stays in the gateway's logs");
});

test("the door's point names the op and the control plane's own label, and nothing else", async () => {
  const { countDoorCall } = await import("../src/observability/callCounts.js");
  const CALL_COUNTS = dataset();
  countDoorCall({ CALL_COUNTS }, "ws_1", "get", "file:maintainIndex");
  countDoorCall({ CALL_COUNTS }, "ws_1", "get", "Robert'); DROP");
  countDoorCall({ CALL_COUNTS }, "ws_1", "get", null);
  assert.deepEqual(CALL_COUNTS.points.map((p) => p.blobs), [["door", "get", "file:maintainIndex"], ["door", "get", "unlabelled"], ["door", "get", "unlabelled"]]);
});

// Sabotage: drop `countDoorCall` from `src/workspaceStore/door.js` → this test fails.
test("a control-plane call through the door is counted with its caller's label", async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const CALL_COUNTS = dataset();
  const env = { GATEWAY_SECRET: "s".repeat(32), CALL_COUNTS, WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: async () => Response.json({}) }) } };
  const request = new Request("https://gateway/internal/workspace-store", {
    method: "POST",
    headers: { authorization: `Bearer ${"s".repeat(32)}`, "x-workspace-ticket": "ticket", "x-door-caller": "file:maintainIndex", "x-tex-call": encodeURIComponent(JSON.stringify({ op: "get" })) },
    body: "",
  });
  const response = await handleWorkspaceStoreDoor(request, env, { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "w1", owners: [] }) } });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "{}");
  assert.deepEqual(CALL_COUNTS.points, [{ indexes: ["w1"], blobs: ["door", "get", "file:maintainIndex"], doubles: [1, 0, 2] }]);
});

// The door's byte meter (Finance, 2026-11-28: Convex egress over its plan, and only call counts per caller): double2
// the request's bytes as the caller sent them, double3 the response's bytes. double1 stays 1 so the count queries hold.
// Sabotage: pass 0 for either byte count in `meterDoorCall`, or drop the `pipeThrough` count → these tests fail.
test("the door's point carries the request's and the response's bytes, clamped, and nothing else", async () => {
  const { countDoorCall } = await import("../src/observability/callCounts.js");
  const CALL_COUNTS = dataset();
  countDoorCall({ CALL_COUNTS }, "ws_1", "get", "file:readMany", 12, 3400);
  countDoorCall({ CALL_COUNTS }, "ws_1", "get", "tree", -5, Number.NaN);
  countDoorCall({ CALL_COUNTS }, "ws_1", "get", "tree", Number.POSITIVE_INFINITY, "300");
  countDoorCall({ CALL_COUNTS }, "ws_1", "get", "tree", 2.7, 1e300);
  countDoorCall({ CALL_COUNTS }, "ws_1", "notes/secret plan.md", "Robert'); DROP", 1, 1);
  assert.deepEqual(CALL_COUNTS.points, [
    { indexes: ["ws_1"], blobs: ["door", "get", "file:readMany"], doubles: [1, 12, 3400] },
    { indexes: ["ws_1"], blobs: ["door", "get", "tree"], doubles: [1, 0, 0] },
    { indexes: ["ws_1"], blobs: ["door", "get", "tree"], doubles: [1, 0, 0] },
    { indexes: ["ws_1"], blobs: ["door", "get", "tree"], doubles: [1, 2, Number.MAX_SAFE_INTEGER] },
    { indexes: ["ws_1"], blobs: ["door", "other", "unlabelled"], doubles: [1, 1, 1] },
  ]);
  for (const point of CALL_COUNTS.points) {
    assert.deepEqual(Object.keys(point).sort(), ["blobs", "doubles", "indexes"]);
    assert.ok(point.doubles.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0));
  }
});

function doorEnv(answer) {
  const CALL_COUNTS = dataset();
  const sent = [];
  const env = {
    GATEWAY_SECRET: "s".repeat(32),
    CALL_COUNTS,
    WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: async (request) => { sent.push(request); return answer(); } }) },
  };
  return { env, CALL_COUNTS, sent };
}

function doorRequest(op, body, headers = {}) {
  return new Request("https://gateway/internal/workspace-store", {
    method: "POST",
    headers: { authorization: `Bearer ${"s".repeat(32)}`, "x-workspace-ticket": "ticket", "x-door-caller": "file:readMany", "x-tex-call": encodeURIComponent(JSON.stringify({ op })), ...headers },
    body,
  });
}

const ticket = { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "w1", owners: [] }) } };

function streamed(text, chunks = 3) {
  const bytes = new TextEncoder().encode(text);
  const size = Math.ceil(bytes.length / chunks);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

test("the door meters a ws.* call's request as the caller sent it, and the object's answer by its Content-Length", async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const answerText = JSON.stringify({ rows: ["a", "b", "c"] });
  const { env, CALL_COUNTS, sent } = doorEnv(() => new Response(answerText, { status: 207, statusText: "Multi", headers: { "content-type": "application/json", "content-length": String(answerText.length), "x-kept": "yes" } }));
  const posted = JSON.stringify({ ids: ["n1", "n2"] });
  const response = await handleWorkspaceStoreDoor(doorRequest("ws.rows.lookup", posted), env, ticket);
  // The op's bare name is in the address, so the heavy-call log reads no header, and the call is still Convex's.
  assert.equal(sent[0].url, "https://workspace-store.internal/door?op=ws.rows.lookup");
  assert.equal(objectCaller(sent[0]), "convex");
  // The rewrite added workspaceId on the way to the object; the meter counts what the caller sent.
  assert.ok((await sent[0].clone().arrayBuffer()).byteLength > posted.length);
  assert.equal(response.status, 207);
  assert.equal(response.statusText, "Multi");
  assert.equal(response.headers.get("x-kept"), "yes");
  assert.equal(response.headers.get("content-length"), String(answerText.length));
  assert.equal(await response.text(), answerText);
  assert.deepEqual(CALL_COUNTS.points, [{ indexes: ["w1"], blobs: ["door", "ws.rows.lookup", "file:readMany"], doubles: [1, posted.length, answerText.length] }]);
});

test("the door meters a streamed answer with no length as it passes, unchanged, and writes the point once at its end", async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const answerText = "x".repeat(1000) + "é".repeat(10);
  const { env, CALL_COUNTS } = doorEnv(() => new Response(streamed(answerText), { status: 200, headers: { "content-type": "text/markdown", "x-kept": "yes" } }));
  const posted = "a body for get";
  const response = await handleWorkspaceStoreDoor(doorRequest("get", posted), env, ticket);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/markdown");
  assert.equal(response.headers.get("x-kept"), "yes");
  assert.equal(response.headers.get("content-length"), null);
  assert.equal(CALL_COUNTS.points.length, 0, "the response's size is known only when it has been read");
  assert.equal(await response.text(), answerText);
  assert.deepEqual(CALL_COUNTS.points, [{ indexes: ["w1"], blobs: ["door", "get", "file:readMany"], doubles: [1, posted.length, new TextEncoder().encode(answerText).length] }]);
});

test("a streamed answer the caller cancels is still one point, with the bytes that passed", async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const { env, CALL_COUNTS } = doorEnv(() => new Response(streamed("y".repeat(300)), { status: 200 }));
  const response = await handleWorkspaceStoreDoor(doorRequest("get", ""), env, ticket);
  const reader = response.body.getReader();
  const first = await reader.read();
  await reader.cancel();
  assert.deepEqual(CALL_COUNTS.points, [{ indexes: ["w1"], blobs: ["door", "get", "file:readMany"], doubles: [1, 0, first.value.byteLength] }]);
});

test("the door's early exits are counted exactly as before: only after the ticket, once each", async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const cases = [
    { name: "401", request: new Request("https://gateway/internal/workspace-store", { method: "POST", body: "x" }), counted: false },
    { name: "400 no ticket", request: doorRequest("get", "x", { "x-workspace-ticket": "" }), counted: false },
    { name: "403 gateway-only", request: doorRequest("ws.open", "x"), counted: false },
    { name: "403 ticket", request: doorRequest("get", "x"), deps: { controlPlane: { openTexStoreTicket: async () => null } }, counted: false },
    { name: "503 control plane", request: doorRequest("get", "x"), deps: { controlPlane: { openTexStoreTicket: async () => { throw new Error("down"); } } }, counted: false },
    { name: "400 ws body", request: doorRequest("ws.rows.lookup", "not json"), counted: true },
  ];
  for (const { name, request, deps = ticket, counted } of cases) {
    const { env, CALL_COUNTS } = doorEnv(() => new Response("{}"));
    const response = await handleWorkspaceStoreDoor(request, env, deps);
    const text = await response.text();
    assert.equal(CALL_COUNTS.points.length, counted ? 1 : 0, name);
    if (counted) assert.deepEqual(CALL_COUNTS.points[0].doubles, [1, "not json".length, new TextEncoder().encode(text).length], name);
  }
  // No object to open (the binding missing) is a 503 after the ticket: counted, as it was.
  const { CALL_COUNTS } = doorEnv(() => new Response("{}"));
  const env = { GATEWAY_SECRET: "s".repeat(32), CALL_COUNTS };
  const response = await handleWorkspaceStoreDoor(doorRequest("get", "abc"), env, ticket);
  assert.equal(response.status, 503);
  await response.text();
  assert.equal(CALL_COUNTS.points.length, 1);
  assert.equal(CALL_COUNTS.points[0].doubles[1], 3);
});

// Since 2026-12-09 an object that throws is a 503 the caller's client throws on, not an unhandled Worker error.
test("an object that throws is still counted once, and the caller gets a failed call", async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const { env, CALL_COUNTS } = doorEnv(() => { throw new Error("object gone"); });
  const response = await handleWorkspaceStoreDoor(doorRequest("get", "ab"), env, ticket);
  assert.equal(response.status, 503);
  const answered = (await response.text()).length;
  assert.deepEqual(CALL_COUNTS.points, [{ indexes: ["w1"], blobs: ["door", "get", "file:readMany"], doubles: [1, 2, answered] }]);
});

test("a dataset that throws never fails or changes a door call", async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const { env } = doorEnv(() => new Response(streamed("z".repeat(50)), { status: 200 }));
  env.CALL_COUNTS = { writeDataPoint: () => { throw new Error("full"); } };
  const response = await handleWorkspaceStoreDoor(doorRequest("get", "q"), env, ticket);
  assert.equal(await response.text(), "z".repeat(50));
});

// Notes created and edited, for tex.lc/admin's basics (`apps/convex/functions/lib/adminFns/texStats.ts`).
// Sabotage: drop `onPut` from `src/workspaceStore.js`'s `texObjects` call, or the `changed` check in `countNoteWrite`
// → this test fails.
test("a workspace object counts a note created, then edited, by its id only, and skips a save of the same text", async () => {
  const { countNoteWrite } = await import("../src/observability/callCounts.js");
  const CALL_COUNTS = dataset();
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-id-2" },
    storage: { sql, transactionSync: transact, getAlarm: async () => null, setAlarm: async () => {} },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CALL_COUNTS });
  const objects = object.ready().objects;
  await objects.put("notes/abc-1.md", "# Plan\n");
  await objects.put("notes/abc-1.md", "# Plan\n");
  await objects.put("notes/abc-1.md", "# Plan\nmore\n");
  await objects.put(".context/collaboration/abc-1.bin", "x");
  assert.deepEqual(CALL_COUNTS.points, [
    { indexes: ["object-id-2"], blobs: ["note", "created", "abc-1"], doubles: [1] },
    { indexes: ["object-id-2"], blobs: ["note", "edited", "abc-1"], doubles: [1] },
  ]);
  // Never a path or a name, and a binding that throws never fails the write.
  countNoteWrite({ CALL_COUNTS: { writeDataPoint: () => { throw new Error("full"); } } }, "o", "notes/a.md", { created: true, changed: true });
  countNoteWrite({ CALL_COUNTS }, "o", "projects/secret plan.md", { created: true, changed: true });
  assert.equal(CALL_COUNTS.points.length, 2);
});

// Sabotage: drop `countWriter` from `src/activity/record.js`'s `recordChange`, or the action map in
// `countPersonNote` → this test fails.
test("a person's note created or changed is one point by their account id, app or ai, and nothing else is counted", async () => {
  const { countPersonNote } = await import("../src/observability/callCounts.js");
  const { recordChange } = await import("../src/activity/record.js");
  const CALL_COUNTS = dataset();
  const saved = new Map();
  const store = {
    actor: { userId: "user_a1", clientId: "context_console", workspaceId: "ws1" },
    put: async (key, value) => saved.set(key, value),
    get: async () => null,
    list: async () => ({ objects: [], truncated: false }),
    countPersonNote: (action) => countPersonNote({ CALL_COUNTS }, { userId: "user_a1", clientId: "context_console" }, action),
  };
  await recordChange(store, "create_note", "private", ["projects/plan.md"]).catch(() => {});
  assert.deepEqual(CALL_COUNTS.points[0], { indexes: ["user_a1"], blobs: ["person-note", "created", "app"], doubles: [1] });
  countPersonNote({ CALL_COUNTS }, { userId: "user_b2", clientId: "claude-abc" }, "update_note");
  assert.deepEqual(CALL_COUNTS.points.at(-1), { indexes: ["user_b2"], blobs: ["person-note", "edited", "ai"], doubles: [1] });
  const before = CALL_COUNTS.points.length;
  countPersonNote({ CALL_COUNTS }, { userId: "user_b2", clientId: "x" }, "move_note");
  countPersonNote({ CALL_COUNTS }, { userId: "bad id/with path", clientId: "x" }, "create_note");
  countPersonNote({ CALL_COUNTS }, null, "create_note");
  countPersonNote({ CALL_COUNTS: { writeDataPoint: () => { throw new Error("full"); } } }, { userId: "u" }, "create_note");
  assert.equal(CALL_COUNTS.points.length, before);
  // Never the note's path or name.
  assert.ok(!JSON.stringify(CALL_COUNTS.points).includes("plan"));
});

// Sabotage: drop `countPersonUse` from `src/search/opens.js` or `src/mcp/usage.js` → this test fails.
test("a note read and an AI client's MCP tokens are points by account id, app or ai, never a path", async () => {
  const { countPersonUse } = await import("../src/observability/callCounts.js");
  const { countAiRead, countPersonOpen } = await import("../src/search/opens.js");
  const { reportBoundaryUsage } = await import("../src/mcp/usage.js");
  const CALL_COUNTS = dataset();
  const as = (clientId) => (kind, what, n) => countPersonUse({ CALL_COUNTS }, { userId: "user_a1", clientId }, kind, what, n);
  countAiRead("read_note", { path: "projects/plan.md" }, { countPersonUse: as("claude-abc") }, { content: [] });
  countAiRead("read_note", { path: "projects/plan.md" }, { countPersonUse: as("claude-abc") }, { isError: true });
  countPersonOpen({ countPersonUse: as("context_console") }, "projects/plan.md");
  assert.deepEqual(CALL_COUNTS.points, [
    { indexes: ["user_a1"], blobs: ["person-read", "note", "ai"], doubles: [1] },
    { indexes: ["user_a1"], blobs: ["person-read", "note", "app"], doubles: [1] },
  ]);
  let report = null;
  const store = { countPersonUse: as("claude-abc"), reportUsage: (build) => (report = build) };
  reportBoundaryUsage(store, { actorClientId: "claude-abc", actorUserId: "user_a1" }, "ws1", { name: "search", arguments: { query: "hello there" } }, { content: [{ type: "text", text: "one result" }] });
  await report();
  const tokens = CALL_COUNTS.points.filter((p) => p.blobs[0] === "person-tokens");
  assert.deepEqual(tokens.map((p) => p.blobs), [["person-tokens", "in", "ai"], ["person-tokens", "out", "ai"]]);
  assert.ok(tokens.every((p) => p.doubles[0] > 0));
  const before = CALL_COUNTS.points.length;
  countPersonUse({ CALL_COUNTS }, { userId: "user_a1" }, "read", "secret.md");
  countPersonUse({ CALL_COUNTS }, { userId: "user_a1" }, "tokens", "in", 0);
  countPersonUse({ CALL_COUNTS }, { userId: "user_a1" }, "write", "note");
  assert.equal(CALL_COUNTS.points.length, before);
  assert.ok(!JSON.stringify(CALL_COUNTS.points).includes("plan"));
});

// Gateway object overload (2026-12-09): an object that does not answer (overloaded, reset by a deploy) escaped the
// door as the Worker's "unhandled Error". Sabotage: drop the `try` around the object step → this test fails (throws).
test("the door answers 503 when the object does not answer, logs which kind, and still counts the call", async () => {
  const { handleWorkspaceStoreDoor, objectFailureKind } = await import("../src/workspaceStore/door.js");
  const { env, CALL_COUNTS } = doorEnv(() => {
    throw new Error("Durable Object is overloaded. Requests queued for too long.");
  });
  const logged = [];
  const log = console.log;
  console.log = (line) => logged.push(line);
  let response;
  try {
    response = await handleWorkspaceStoreDoor(doorRequest("ws.rows.files", "{}"), env, ticket);
  } finally {
    console.log = log;
  }
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "5");
  assert.deepEqual(await response.json(), { error: "workspace_store_unavailable" });
  const line = logged.map((text) => { try { return JSON.parse(text); } catch { return null; } }).find((entry) => entry?.event === "door_object_failed");
  assert.deepEqual(line, { event: "door_object_failed", workspaceId: "w1", op: "ws.rows.files", kind: "overloaded" });
  assert.equal(CALL_COUNTS.points.length, 1);
  assert.equal(objectFailureKind(new Error("Durable Object reset because its code was updated.")), "reset");
  assert.equal(objectFailureKind(new Error("notes/secret plan.md exploded")), "other");
  assert.equal(objectFailureKind("nope"), "other");
});

test("an object's cost point carries its wall time and the rows its statements read and wrote", async () => {
  const { countObjectCost } = await import("../src/observability/callCounts.js");
  const { meteredSql } = await import("../src/observability/sqlMeter.js");
  const points = [];
  const env = { CALL_COUNTS: { writeDataPoint: (point) => points.push(point) } };
  const cursors = [{ rowsRead: 40, rowsWritten: 0 }, { rowsRead: 2, rowsWritten: 3 }];
  const sql = { exec: () => cursors.shift(), databaseSize: 7 };
  const meter = meteredSql(sql);
  meter.sql.exec("SELECT 1");
  meter.sql.exec("UPDATE x");
  assert.equal(meter.sql.databaseSize, 7);
  const { read, written } = meter.take();
  assert.deepEqual({ read, written }, { read: 42, written: 3 });
  assert.deepEqual(meter.take(), { read: 0, written: 0, heavy: [] });
  countObjectCost(env, "obj", "ws.rows.files", "convex", 12.7, read, written);
  countObjectCost(env, "obj", "not an op!", "gateway", -1, NaN, 0);
  assert.deepEqual(points[0], { indexes: ["obj"], blobs: ["cost", "ws.rows.files", "convex"], doubles: [1, 12, 42, 3] });
  assert.deepEqual(points[1].blobs, ["cost", "other", "gateway"]);
  assert.deepEqual(points[1].doubles, [1, 0, 0, 0]);
});

// Sabotage: drop `heavy` from `sqlMeter.js` `take()`, or the loop in `countHeavyStatements` → no `stmt` points.
test("a take names the statements that read most, by code shape and never a value, and each is a stmt point", async () => {
  const { meteredSql, statementShape, HEAVY_ROWS } = await import("../src/observability/sqlMeter.js");
  const { countHeavyStatements } = await import("../src/observability/callCounts.js");
  const reads = [HEAVY_ROWS, HEAVY_ROWS, 10, HEAVY_ROWS * 3, HEAVY_ROWS - 1];
  const meter = meteredSql({ exec: () => ({ rowsRead: reads.shift(), rowsWritten: 0 }) });
  meter.sql.exec("SELECT id FROM ws_rows WHERE path LIKE '%secret-name%'", 1);
  meter.sql.exec("SELECT  id FROM ws_rows\n WHERE path LIKE 'other'");
  meter.sql.exec("SELECT 1");
  meter.sql.exec("SELECT * FROM ws_meaning_held WHERE n > 42");
  meter.sql.exec("SELECT small FROM t");
  const { read, heavy } = meter.take();
  assert.equal(read, HEAVY_ROWS * 6 + 9);
  assert.deepEqual(heavy, [
    { shape: "SELECT * FROM ws_meaning_held WHERE n > ?", rows: HEAVY_ROWS * 3 },
    { shape: "SELECT id FROM ws_rows WHERE path LIKE ?", rows: HEAVY_ROWS * 2 },
  ]);
  assert.equal(statementShape(undefined), "unknown");
  const points = [];
  countHeavyStatements({ CALL_COUNTS: { writeDataPoint: (point) => points.push(point) } }, "obj", "ws.meaning.build", heavy);
  assert.deepEqual(points, [
    { indexes: ["obj"], blobs: ["stmt", "ws.meaning.build", "SELECT * FROM ws_meaning_held WHERE n > ?"], doubles: [1, HEAVY_ROWS * 3] },
    { indexes: ["obj"], blobs: ["stmt", "ws.meaning.build", "SELECT id FROM ws_rows WHERE path LIKE ?"], doubles: [1, HEAVY_ROWS * 2] },
  ]);
  assert.ok(!JSON.stringify(points).includes("secret-name"));
});

// Sabotage: pass no `all` to the take in `workspaceStore.js` `costed`, or drop its `countLookups` call → no `lookup` points.
test("one check-in in ten names every lookup it made, with its rows and how often it ran, and other calls name none", async (t) => {
  const { meteredSql, LOOKUP_ROWS } = await import("../src/observability/sqlMeter.js");
  const { namesLookups } = await import("../src/observability/callCounts.js");
  assert.deepEqual([0, 0.099, 0.1, 0.9].map((at) => namesLookups("ws.bots.check", () => at)), [true, true, false, false]);
  assert.equal(namesLookups("ws.open", () => 0), false);

  const reads = [LOOKUP_ROWS - 1, 1, LOOKUP_ROWS * 4, LOOKUP_ROWS - 1];
  const take = () => {
    const meter = meteredSql({ exec: () => ({ rowsRead: reads.shift(), rowsWritten: 0 }) });
    for (const query of ["SELECT a FROM t WHERE n = 'secret-name'", "SELECT a FROM t WHERE n = 'other'", "SELECT b FROM t", "SELECT c FROM t"]) meter.sql.exec(query);
    return meter;
  };
  const meter = take();
  const { lookups, heavy } = meter.take({ all: true });
  assert.deepEqual(heavy, []);
  assert.deepEqual(lookups, [{ shape: "SELECT b FROM t", rows: LOOKUP_ROWS * 4, runs: 1 }, { shape: "SELECT a FROM t WHERE n = ?", rows: LOOKUP_ROWS, runs: 2 }]);

  const CALL_COUNTS = dataset();
  const object = new WorkspaceStore({ id: { toString: () => "object-id-3" } }, { CALL_COUNTS });
  object.meter = { take: ({ all }) => ({ read: 1, written: 0, heavy: [], ...(all ? { lookups } : {}) }) };
  t.mock.method(Math, "random", () => 0);
  object.costed("ws.bots.check", "gateway", Date.now());
  object.costed("ws.open", "gateway", Date.now());
  assert.deepEqual(CALL_COUNTS.points.filter((point) => point.blobs[0] === "lookup"), [
    { indexes: ["lookup:object-id-3"], blobs: ["lookup", "ws.bots.check", "SELECT b FROM t"], doubles: [1, LOOKUP_ROWS * 4, 1] },
    { indexes: ["lookup:object-id-3"], blobs: ["lookup", "ws.bots.check", "SELECT a FROM t WHERE n = ?"], doubles: [1, LOOKUP_ROWS, 2] },
  ]);
});

// Sabotage: drop the `step(...)` calls in `workspaceStore.js` `runAlarm` → no `alarm.<step>` points.
// Only the steps that ran are counted: a job that is not due is skipped, and writes no point (`dueTimes.js`).
test("an alarm writes a cost point for each step it ran, and none for a job that was not due", async () => {
  const CALL_COUNTS = dataset();
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-id-2" },
    storage: { sql, transactionSync: transact, getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CALL_COUNTS });
  await object.alarm();
  const steps = CALL_COUNTS.points.filter((point) => point.blobs[0] === "cost").map((point) => point.blobs[1]);
  for (const name of ["alarm.tex", "alarm.arm", "alarm"]) assert.ok(steps.includes(name), name);
  // An empty workspace owes no mirror copy and has no routine, stall or index build due.
  for (const name of ["alarm.mirror", "alarm.routines", "alarm.stalls", "alarm.index"]) assert.ok(!steps.includes(name), name);
});
