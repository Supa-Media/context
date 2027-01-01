// Hosting a workspace on a Mac: who may ask for it, and what the public session says of one.
import { normalizeSession } from "../src/sessionPayload.js";
import assert from "node:assert/strict";
import test from "node:test";
import { route } from "../src/http/route.js";
import { DEVICE_PATHS } from "../src/http/deviceWorkspace.js";
import { deviceWorld } from "./deviceWorld.mjs";

const parse = async (response) => (await response).json();

test("the gateway requires a bearer for every device endpoint", async () => {
  const env = { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" };
  for (const path of DEVICE_PATHS) {
    const req = new Request("https://gateway.test" + path, {
      method: !path.endsWith("socket") ? "POST" : "GET",
      headers: path.endsWith("socket") ? { Upgrade: "websocket" } : {},
    });
    assert.equal((await route(req, env, { waitUntil() {} })).status, 401, path);
  }
});

test("hosting requires separate console approval and computer channels, owner identity, and a vacant object", async () => {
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
