import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { deviceWorld } from "./deviceWorld.mjs";
import { route } from "../src/http/route.js";
import { resourceMatches } from "../src/oauth.js";

const path = "https://gateway.test/mcp/device";
const target = { workspaceId: "ws_team", shareId: "share" };
const workspace = { workspaceId: target.workspaceId };
const save = { op: "save", id: "note", expected: 1, markdown: "changed" };
const edit = { "x-device-access": "edit", "x-device-mcp": "allow" };
const readOnly = { scopes: ["context:read"] };
const rpc = (w, method, params = {}, grant = {}, headers = {}) => w.request("rpc", {
  body: { jsonrpc: "2.0", id: 1, method, params }, grant, headers,
});
async function opened(headers = edit, opts = {}) {
  const w = deviceWorld(opts);
  assert.equal((await w.request("socket", { headers })).status, 200);
  return w;
}
async function reply(w, command, status, result) {
  await setImmediate();
  const ws = w.sockets[0];
  const frame = JSON.parse(ws.sent.at(-1));
  assert.deepEqual(frame, { type: ["list", "read", "query"].includes(command.op) ? "read" : "write",
    command, actor: "reader", machine: "mac", workspace: "ws_team", share: "share", id: frame.id });
  w.relay.message(ws, JSON.stringify({ type: "result", id: frame.id, status, data: { result } }));
}

test("the dedicated resource negotiates Context OAuth and both MCP protocol generations", async () => {
  const env = { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" };
  const fetch = (url, init) => route(new Request(url, init), env, { waitUntil() {} });
  const unauthorized = await fetch(path, { method: "POST" });
  assert.equal(unauthorized.status, 401);
  const url = unauthorized.headers.get("WWW-Authenticate").match(/resource_metadata="([^"]+)"/)[1];
  assert.equal(url, "https://gateway.test/.well-known/oauth-protected-resource/mcp/device");
  assert.equal((await (await fetch(url)).json()).resource, path);
  assert.equal(resourceMatches(path, new URL(path).origin), true);
  assert.equal((await fetch(path, { method: "POST", headers: { Origin: "https://other.example" } })).status, 403);
  const w = deviceWorld();
  const initial = await rpc(w, "initialize", { protocolVersion: "2025-11-25" });
  assert.equal(initial.headers.get("cache-control"), "no-store");
  assert.match((await initial.json()).result.instructions, /device_shares/);
  const version = "2026-07-28";
  const modern = await rpc(w, "server/discover", { _meta: { "io.modelcontextprotocol/protocolVersion": version } }, {},
    { "Mcp-Method": "server/discover", "MCP-Protocol-Version": version });
  assert.deepEqual((await modern.json()).result.supportedVersions, [version]);
  const names = async (grant) => (await (await rpc(w, "tools/list", {}, grant)).json()).result.tools.map((item) => item.name);
  assert.deepEqual(await names(), ["device_shares", "device_read", "device_write"]);
  assert.deepEqual(await names(readOnly), ["device_shares", "device_read"]);
  assert.equal((await w.mcp("write_note", {})).isError, true);
  for (const grant of [{ clientId: "context_console" }, { clientId: "context_bot" }, { scopes: ["context:capture"] }]) {
    assert.equal((await rpc(w, "tools/list", {}, grant)).status, 403);
  }
});

test("MCP needs separate opt-in for each share and only discovers the signed-in reader's shares", async () => {
  const w = await opened({ "x-device-access": "edit" });
  assert.deepEqual((await w.mcp("device_shares", workspace)).structuredContent.shares, []);
  assert.equal((await w.mcp("device_write", { ...target, command: save })).isError, true);
  assert.equal(w.sockets[0].sent.length, 1);
  const allowed = await opened();
  const list = await allowed.mcp("device_shares", {});
  assert.equal(list.content.length, 1);
  assert.deepEqual(list.structuredContent.workspaces, [{ workspaceId: "ws_team", slug: "team", shares: [{ shareId: "share", deviceId: "mac", editable: true }] }]);
  assert.deepEqual((await allowed.mcp("device_shares", workspace, { actorUserId: "other" })).structuredContent.shares, []);
  assert.equal((await allowed.mcp("device_shares", workspace, readOnly)).structuredContent.shares[0].editable, false);
  const command = { op: "list" };
  const result = allowed.mcp("device_read", { ...target, command });
  await reply(allowed, command, 200, [{ id: "note" }]);
  assert.deepEqual((await result).structuredContent.result, [{ id: "note" }]);
});

test("console and MCP enforce grant, role, command, and the Mac's edit opt-in", async () => {
  const w = await opened();
  const body = { ...target, command: save };
  assert.deepEqual(JSON.parse(w.sockets[0].sent[0]), { type: "ready", share: "share", editable: true, mcp: true });
  const member = { workspaces: [{ workspaceId: "ws_team", role: "member", kind: "shared", slug: "team", grantedNames: [] }] };
  for (const grant of [readOnly, member]) {
    assert.equal((await w.mcp("device_write", body, grant)).isError, true);
    assert.equal((await w.request("write", { grant, body })).status, 403);
  }
  assert.equal((await w.mcp("device_read", body)).isError, true);
  assert.equal((await w.request("read", { body })).status, 400);
  for (const command of [{ ...save, expected: null }, { ...save, actor: "owner" }, { op: "list" }, { op: "patch" }, { op: "delete", id: "x" }]) {
    assert.equal((await w.request("write", { body: { command } })).status, 400);
  }
  const restricted = await opened({ "x-device-mcp": "allow" });
  assert.equal((await restricted.mcp("device_write", body)).isError, true);
  assert.equal((await restricted.request("write", { body })).status, 403);
  const old = deviceWorld();
  old.people.get("reader").role = "member";
  assert.equal((await old.request("socket", { headers: edit })).status, 403);
  w.people.get("reader").role = "member";
  assert.equal((await w.mcp("device_write", body)).isError, true);
  assert.equal(w.sockets[0].sent.length, 1);
  assert.equal(restricted.sockets[0].sent.length, 1);
});

test("console and MCP write only through one socket, return stale conflicts and never replay a timeout", async () => {
  const w = await opened();
  for (const command of [save, { op: "create", parent: "folder", kind: "note", name: "Name.md" },
    { op: "move", id: "note", parent: "folder", name: "New.md", expected: 2 }, { op: "delete", id: "note", expected: 3 }]) {
    const result = w.mcp("device_write", { ...target, command });
    await reply(w, command, 200, { id: "note" });
    assert.deepEqual((await result).structuredContent.result, { id: "note" });
  }
  const conflict = w.request("write", { body: { command: save } });
  await reply(w, save, 409);
  assert.equal((await conflict).status, 409);
  const stale = w.mcp("device_write", { ...target, command: save });
  await reply(w, save, 409);
  assert.match((await stale).content[1].text, /CONFLICT/);
  const uncertain = w.request("write", { body: { command: save } });
  await reply(w, save, 503);
  assert.equal((await uncertain).status, 503);
  const lost = await opened(edit, { timeoutMs: 5 });
  const unknown = await lost.mcp("device_write", { ...target, command: save });
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[1].text, /UNKNOWN/);
  assert.equal(lost.sockets[0].sent.length, 2);
});
