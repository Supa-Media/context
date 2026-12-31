/**
 * A workspace moving to a server of its owner's from the app (`machines/hostRoute.js`, `workspaceStore/machineHost.js`),
 * and the grant that server holds (`hostScope.js`): it reaches the one workspace through the hosting doors, and is
 * nobody at every other.
 *
 * Sabotage, each confirmed to fail a case here: let the grant in without `hosting`; skip `keptToOne`; skip the owner and
 * shared check in `hostRoute.js`. That a renewal can't widen it is held by `personObject.test.mjs`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { handleMachineApp } from "../src/machines/appRoutes.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { hostOn } from "../src/workspaceStore/machineHost.js";
import { opOf } from "../src/texStore/move.js";
import { protectedResourceMetadata } from "../src/oauth.js";
import { resolveSession } from "../src/session.js";
import { deviceWorld } from "./deviceWorld.mjs";
import { FACTS, machineWorld } from "./machineWorld.mjs";

const studio = { workspaceId: "ws_studio", slug: "studio", role: "owner", kind: "shared" };
const team = { workspaceId: "ws_team", slug: "devs", role: "editor", kind: "shared" };
const personal = { workspaceId: "ws_ana", slug: "ana", role: "owner", kind: "personal" };
const app = (userId, workspaces) => ({ actorClientId: "context_console", actorUserId: userId, scopes: ["context:read", "context:write"], workspaceId: "ws_team", workspaces });
const owner = app("user_owner", [team, studio, personal]);
const ANSWER = "http://127.0.0.1:41233/context-hook/callback?code=fakeCode&state=fakeState";

async function setup({ facts = { ...FACTS, hosts: true } } = {}) {
  const w = machineWorld({ workspaceId: "ws_team" });
  const store = { machines: w.machines, machineSockets: w.sockets };
  const namespace = { idFromName: (name) => name, get: () => ({ fetch: async (request) => await serveMachineCall(store, opOf(request), JSON.parse(await request.text())) }) };
  const machine = await w.add("mch_1");
  const server = await w.connect(machine, { hello: { facts } });
  const ask = async (body, who = owner) => {
    const path = "/machines/app/host";
    const request = new Request(`https://mcp.example.test${path}`, { method: "POST", body: JSON.stringify({ workspaceId: "ws_team", machineId: "mch_1", hosted: "ws_studio", ...body }) });
    return await (await handleMachineApp(request, { WORKSPACE_STORE: namespace }, who, { path, controlPlane: {} })).json();
  };
  /** Asks, and answers as the runner does. */
  const answered = async (body, reply) => {
    const before = server.sent.length;
    const asking = ask(body);
    while (server.sent.length === before) await new Promise((done) => setTimeout(done, 1));
    const frame = server.last();
    await w.frame(server, { type: "hosted", askId: frame.askId, ...reply });
    return { frame, answer: await asking };
  };
  return { w, store, server, ask, answered };
}

test("each step reaches the runner as one frame, and its answer comes back to whoever asked", async () => {
  const { w, answered } = await setup();
  const begun = await answered({ op: "begin" }, { status: 200, body: JSON.stringify({ request: "r".repeat(20) }) });
  assert.deepEqual({ ...begun.frame, askId: null }, { type: "host", askId: null, workspaceId: "ws_studio", op: "begin", slug: "studio" });
  assert.deepEqual(begun.answer, { ok: true, status: 200, body: { request: "r".repeat(20) } });
  const finished = await answered({ op: "finish", answer: ANSWER }, { status: 200 });
  assert.equal(finished.frame.answer, ANSWER);
  assert.deepEqual(finished.answer, { ok: true, status: 200, body: null });
  const approval = "ab".repeat(32);
  const step = await answered({ op: "move", move: "step", to: "mac", approval }, { status: 409, body: "{\"message\":\"Later\"}" });
  assert.deepEqual({ ...step.frame, askId: null }, { type: "host", askId: null, workspaceId: "ws_studio", op: "move", action: "step", to: "mac", approval });
  assert.deepEqual(step.answer, { ok: true, status: 409, body: { message: "Later" } });
  // Neither the sign-in's answer nor the approval stays behind on the computer's row.
  const row = JSON.stringify(w.machines.get("mch_1"));
  assert.ok(!row.includes("fakeCode") && !row.includes(approval));
});

test("only the computer's owner, and only for a shared workspace they own", async () => {
  const { ask, server } = await setup();
  const before = server.sent.length;
  const others = app("user_boss", [{ ...team, role: "owner" }, studio]);
  assert.equal((await ask({ op: "begin" }, others)).code, "unknown_machine");
  assert.equal((await ask({ op: "begin", hosted: "ws_team" })).code, "not_allowed");
  assert.equal((await ask({ op: "begin", hosted: "ws_ana" })).code, "not_allowed");
  assert.equal((await ask({ op: "begin", hosted: "ws_elsewhere" })).code, "unknown_workspace");
  assert.equal((await ask({ op: "leave" })).error, "invalid_request");
  assert.equal((await ask({ op: "finish", answer: "https://elsewhere.example/?code=1" })).code, "bad_message");
  assert.equal(server.sent.length, before);
});

test("an old runner, one that is away and one that never answers are told apart", async () => {
  const old = await setup({ facts: FACTS });
  assert.equal((await old.ask({ op: "begin" })).code, "not_supported");
  const { w, store, server, ask } = await setup();
  const ask1 = { id: "mch_1", ask: { workspaceId: "ws_studio", op: "move", action: "status" } };
  assert.equal((await (await hostOn(store, ask1, 5)).json()).code, "no_answer");
  // An answer to nobody's question changes nothing and keeps the connection.
  await w.frame(server, { type: "hosted", askId: "ask_other", status: 200 });
  assert.equal(server.closed, null);
  server.close(1000, "gone");
  assert.equal((await ask({ op: "begin" })).code, "offline");
});

const HOSTING = { scopes: ["context:write", "context:private", "context:host"], clientId: "mcp_server", clientDesktopShell: true };

test("a server's grant is refused at every door but hosting", async () => {
  const resolved = { grantId: "g", actorUserId: "owner", defaultWorkspaceId: "ws_studio", workspaces: [studio, personal], expiresAt: Date.now() + 3600000, ...HOSTING };
  const controlPlane = { resolveSession: async () => structuredClone(resolved) };
  const token = "cat_server_" + "0".repeat(32);
  for (const slug of [null, "studio", "ana"]) {
    await assert.rejects(resolveSession(token, slug, controlPlane), (error) => error.status === 401);
  }
  const session = await resolveSession(token, null, controlPlane, null, { hosting: true });
  assert.deepEqual(session.workspaces.map((row) => row.workspaceId), ["ws_studio", "ws_ana"]);
});

test("a server's grant hosts the workspace it was made at and no other its owner has", async () => {
  const asked = [];
  const { request } = deviceWorld({ layoutWorkspace: async (_access, workspaceId, params) => {
    asked.push(workspaceId);
    return { ok: true, workspaceId, name: "Team", slug: "team", ...params };
  } });
  const row = (workspaceId) => ({ workspaceId, slug: workspaceId.slice(3), role: "owner", kind: "shared", grantedNames: [] });
  const grant = { ...HOSTING, actorUserId: "owner", workspaces: [row("ws_team"), row("ws_other")] };
  const body = { approval: "a".repeat(64), serverId: "e95cfa03-6210-459b-b282-33f5b324f855" };
  assert.equal((await request("host", { grant, body })).status, 200);
  assert.equal((await request("host", { grant, body: { ...body, workspaceId: "ws_other" } })).status, 403);
  // The same person's own Mac gets past this check, to an object this world doesn't have.
  assert.equal((await request("host", { grant: { ...grant, scopes: HOSTING.scopes.slice(0, 2) }, body: { ...body, workspaceId: "ws_other" } })).status, 503);
  assert.deepEqual(asked, ["ws_team"]);
});

test("discovery never offers the scope, so an AI app that asks for everything keeps its reach", () => {
  assert.ok(!JSON.stringify(protectedResourceMetadata("https://mcp.example.test", null)).includes("context:host"));
});
