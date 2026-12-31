import { normalizeSession } from "../src/sessionPayload.js";
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { DEVICE_HEADER, LEASE_MS } from "../src/workspaceStore/deviceRelay.js";
import { route } from "../src/http/route.js";
import { DEVICE_PATHS } from "../src/http/deviceWorkspace.js";
import { deviceWorld } from "./deviceWorld.mjs";

const parse = async (response) => (await response).json();
const list = (world, grant) => parse(world.request("list", { grant })).then((body) => body.shares);

async function opened(opts) {
  const world = deviceWorld(opts);
  assert.equal(await (await world.request("socket")).text(), "opened");
  return world;
}

test("audience and hosting require shared workspace ownership, private write, and trusted routing", async () => {
  const { request, people, calls, config } = deviceWorld();
  const audience = await parse(request("audience"));
  assert.deepEqual(audience, { workspaces: [{ id: "ws_team", ownerAt: 1, name: "@team", readers: [
    { id: "reader", name: "@reader", readerAt: 1, editable: true }, { id: "other", name: "@other", readerAt: 1, editable: false },
  ] }] });
  assert.equal((await request("socket", { headers: { Authorization: "" } })).status, 401);
  assert.equal((await request("socket", { slug: "team" })).status, 404);
  for (const grant of [{ scopes: ["context:write"] }, { scopes: ["context:private"] }, { clientId: "context_bot" }, { actorUserId: "other" }]) {
    assert.equal((await request("socket", { grant })).status, 403);
  }
  assert.equal((await request("socket", { headers: { "x-workspace-id": "ws_other" } })).status, 403);
  assert.equal((await request("socket", { headers: { "x-reader-id": "stranger" } })).status, 403);
  assert.equal((await request("socket", { headers: { "x-reader-id": "owner" } })).status, 400);
  config.home = "dual";
  assert.deepEqual(await parse(request("audience")), { workspaces: [] });
  assert.equal((await request("socket")).status, 403);
  config.home = "object";
  config.live = false;
  assert.deepEqual(await parse(request("audience")), { workspaces: [] });
  config.live = true;
  delete people.get("reader").at;
  assert.equal((await request("socket")).status, 403);
  people.get("reader").at = 2;
  await request("socket", { headers: { "x-device-reader-at": "2", [DEVICE_HEADER]: '{"actor":"other"}' } });
  const { name, req } = calls.at(-1);
  assert.equal(name, "workspace:ws_team");
  assert.equal(req.headers.has("authorization"), false);
  assert.equal(JSON.parse(req.headers.get(DEVICE_HEADER)).actor, "owner");
});

test("only the desktop shell's own client may list the audience or host a share", async () => {
  // An owner's third-party OAuth client with context:write + context:private
  // holds the same scopes as the Mac app's grant, so scopes alone admitted it
  // as a live host. Only the registered desktop client is marked by the
  // control plane; anything else — including an answer that omits the mark —
  // is refused before the workspace object is asked anything.
  for (const grant of [
    { clientId: "mcp_third_party", clientDesktopShell: false },
    { clientId: "mcp_third_party", clientDesktopShell: undefined },
    { clientId: "mcp_third_party", clientDesktopShell: "yes" },
    { clientId: "mcp_third_party", clientDesktopShell: 1 },
  ]) {
    const w = deviceWorld();
    assert.equal((await w.request("audience", { grant })).status, 403);
    assert.equal((await w.request("socket", { grant })).status, 403);
    assert.equal(w.sockets.length, 0);
    assert.equal(w.calls.length, 0);
  }
  const desktop = deviceWorld();
  assert.equal((await desktop.request("audience", { grant: { clientDesktopShell: true } })).status, 200);
  assert.equal((await desktop.request("socket", { grant: { clientDesktopShell: true } })).status, 200);
  assert.equal(desktop.sockets.length, 1);
});

test("only the invited, signed-in member can discover the share and read", async () => {
  const w = await opened();
  const ws = w.sockets[0];
  assert.deepEqual(JSON.parse(ws.sent[0]), { type: "ready", share: "share", editable: false, mcp: false });
  assert.deepEqual(await list(w), [{ deviceId: "mac", shareId: "share", editable: false }]);
  assert.deepEqual(await list(w, { actorUserId: "other" }), []);
  assert.equal((await w.request("list", { grant: { clientId: "mcp_other" } })).status, 403);
  assert.equal((await w.request("read", { grant: { actorUserId: "other" }, body: { actor: "reader" } })).status, 503);
  assert.equal((await w.request("read", { body: { workspaceId: "ws_other" } })).status, 403);
  for (const command of [{ op: "write" }, { op: "list", path: "a".repeat(65536) }, null]) {
    assert.equal((await w.request("read", { body: { command } })).status, 400);
  }
  assert.equal(ws.sent.length, 1);
  for (const command of [{ op: "list" }, { op: "read", id: "note" }, { op: "query", text: "hello" }]) {
    const answer = w.request("read", { body: { command } });
    await setImmediate();
    const frame = JSON.parse(ws.sent.at(-1));
    assert.deepEqual(frame, { type: "read", actor: "reader", workspace: "ws_team", machine: "mac", share: "share", id: frame.id, command });
    w.relay.message(ws, JSON.stringify({ type: "result", status: 200, data: { result: "hello" }, id: frame.id }));
    const response = await answer;
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { result: "hello" });
    assert.doesNotMatch(JSON.stringify(ws.data), /hello/);
  }
});

test("revoking access also drops answers already in flight", async () => {
  for (const revoke of [
    (w) => w.people.delete("reader"),
    (w) => w.people.get("reader").at++,
    (w) => w.people.get("owner").role = "member",
    (w) => w.config.live = false,
  ]) {
    const w = await opened();
    const ws = w.sockets[0];
    const answer = w.request("read");
    await setImmediate();
    const { id } = JSON.parse(ws.sent.at(-1));
    revoke(w);
    w.relay.message(ws, JSON.stringify({ type: "result", id, status: 200, data: { result: "private" } }));
    assert.equal((await answer).status, 503);
    assert.equal(ws.code, 4403);
    assert.equal((await w.request("socket")).status, 403);
  }
});

test("ping, lease renewal, stale sockets and disconnect", async () => {
  const w = await opened();
  const ws = w.sockets[0];
  w.config.time += 60_000;
  w.relay.message(ws, "device:ping");
  assert.equal(ws.sent.at(-1), "device:pong");
  w.config.time += 45_000;
  assert.deepEqual(await list(w), [{ shareId: "share", deviceId: "mac", editable: false }]);
  w.config.time += LEASE_MS + 1;
  assert.deepEqual(await list(w), []);
  assert.equal(ws.code, 4410);
  w.config.time = Date.now();
  await w.request("socket");
  w.config.time += 91_000;
  assert.deepEqual(await list(w), []);
  assert.equal(w.sockets[1].code, 4410);
  await w.request("socket");
  const answer = w.request("read");
  await setImmediate();
  w.sockets[2].readyState = 3;
  w.relay.closed(w.sockets[2]);
  assert.equal((await answer).status, 503);
});

test("incorrect socket cannot fulfill another request, timeouts fail offline", async () => {
  const w = await opened({ timeoutMs: 40 });
  await w.request("socket", { headers: { "x-share-id": "second" } });
  const answer = w.request("read");
  await setImmediate();
  const { id } = JSON.parse(w.sockets[0].sent.at(-1));
  w.relay.message(w.sockets[1], JSON.stringify({ type: "result", id, status: 200, data: { result: "wrong" } }));
  assert.equal((await answer).status, 503);
});

test("the gateway requires a bearer for every device endpoint", async () => {
  const env = { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" };
  for (const path of DEVICE_PATHS) {
    const req = new Request("https://gateway.test" + path, {
      method: !path.endsWith("audience") && !path.endsWith("socket") ? "POST" : "GET",
      headers: path.endsWith("socket") ? { Upgrade: "websocket" } : {},
    });
    assert.equal((await route(req, env, { waitUntil() {} })).status, 401, path);
  }
});

test("reconnecting after either membership changes requires a fresh selection", async () => {
  for (const user of ["owner", "reader"]) {
    const w = await opened();
    const ws = w.sockets[0];
    ws.readyState = 3;
    w.relay.closed(ws);
    const previous = w.people.get(user);
    w.people.delete(user);
    w.people.set(user, { ...previous, at: 1735504456000 });
    assert.equal((await w.request("socket")).status, 403);
    assert.equal(w.sockets.length, 1);
    const [team] = (await parse(w.request("audience"))).workspaces;
    const reader = team.readers.find((row) => row.id === "reader");
    const headers = { "x-device-owner-at": String(team.ownerAt), "x-device-reader-at": String(reader.readerAt) };
    assert.equal((await w.request("socket", { headers })).status, 200);
    assert.equal((await w.request("socket")).status, 403);
    assert.equal(w.sockets[1].readyState, 1);
  }
});

test("malformed membership clocks never open a socket", async () => {
  const w = deviceWorld();
  for (const key of ["x-device-reader-at", "x-device-owner-at"]) {
    for (const stamp of ["", "01", "1.0", "1e0", "9007199254740992", "-1"]) {
      assert.equal((await w.request("socket", { headers: { [key]: stamp } })).status, 403);
    }
  }
  assert.equal(w.sockets.length, 0);
});

test("hosting requires separate console approval and Mac channels, owner identity, and a vacant object", async () => {
  const requests = [];
  const { request, config } = deviceWorld({ layoutWorkspace: async (_access, workspaceId, params) => {
    requests.push(params);
    return { ok: true, workspaceId, name: "Team", slug: "team", internal: "never sent" };
  } });
  const consoleGrant = { actorUserId: "owner", workspaces: [{ workspaceId: "ws_team", slug: "team", role: "owner", kind: "shared", grantedNames: [] }] };
  const mac = { ...consoleGrant, clientId: "mcp_desktop", clientDesktopShell: true, scopes: ["context:write", "context:private"] };
  const body = { approval: "a".repeat(64), serverId: "e95cfa03-6210-459b-b282-33f5b324f855" };
  assert.equal((await request("approve", { body })).status, 403);
  assert.equal((await request("host", { grant: consoleGrant, body })).status, 403);
  assert.equal((await request("host", { grant: { ...mac, clientDesktopShell: false }, body })).status, 403);
  assert.equal((await request("approve", { grant: mac, body })).status, 403);
  assert.equal((await request("host", { grant: mac, body: { ...body, workspaceId: "wrong" } })).status, 403);
  assert.equal((await request("host", { grant: mac, body: { ...body, serverId: "invalid" } })).status, 400);
  config.contentHome = "object";
  assert.equal((await request("host", { grant: mac, body })).status, 409);
  config.contentHome = "bucket";
  config.content = [{}];
  assert.equal((await request("approve", { grant: consoleGrant, body })).status, 409);
  config.content = [];
  assert.equal(requests.length, 0);
  assert.equal((await request("approve", { grant: consoleGrant, body })).status, 200);
  assert.deepEqual(await parse(request("host", { grant: mac, body })), { workspaceId: "ws_team", name: "Team", slug: "team" });
  assert.deepEqual(requests, [{ hosting: "approve", approval: body.approval }, { hosting: "local", ...body }]);
});

test("session normalization preserves only the public local hosting marker", () => {
  const row = { workspaceId: "ws_team", slug: "team", role: "owner", kind: "shared" };
  const session = normalizeSession({
    grantId: "grant", actorUserId: "owner", clientId: "context_console", scopes: ["context:read"],
    defaultWorkspaceId: row.workspaceId, workspaces: [
      { ...row, hosting: "local", localServerHash: "private" },
      { ...row, workspaceId: "ws_cloud", hosting: "other" },
    ],
  });
  assert.equal(session.workspaces[0].hosting, "local");
  assert.equal(session.workspaces[0].localServerHash, undefined);
  assert.equal(session.workspaces[1].hosting, undefined);
});
