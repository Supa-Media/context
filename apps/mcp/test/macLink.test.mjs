/**
 * Asking a person's own Mac while it is online (`src/communications/macLink.js`,
 * `src/workspaceStore/macSockets.js`; docs/decisions/communications/messages-live.md).
 *
 * What must hold, because one of the asks sends a text as the person:
 *
 *  1. Only the owner of a personal workspace, on a private write grant, opens
 *     the socket; only a store cleared for texts asks through it.
 *  2. `offline` means the Mac was never asked, `timeout` that it was.
 *  3. Nothing is asked twice.
 *  4. Nothing asked or answered is logged.
 *
 * Invented names and numbers only.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { MAC_SOCKET_PATH, askMac, handleMacSocket, macLinkFor, macState } from "../src/communications/macLink.js";
import { CLOSE_ASLEEP, CLOSE_PROTOCOL, CLOSE_REAUTH, KNOCK_MS, MAC_HEADER, MAC_SOCKET_MAX_MS, STALE_MS } from "../src/workspaceStore/macSockets.js";
import { READ_OPS } from "../src/workspaceStore/restartRetry.js";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";
import { route } from "../src/http/route.js";
import { TEXTS_GROUP_CLIENT_ID } from "../../../packages/shared/src/texContract/groupSession.cjs";
import { MAC_WORKSPACE, macWorld } from "./macWorld.mjs";

const TOKEN = `cat_mac_${"0".repeat(32)}`;
const ALL = ["context:read", "context:write", "context:private"];

/* -------------------------------- the route -------------------------------- */

const resolved = ({ role = "owner", kind = "personal", scopes = ALL, ...rest } = {}) => ({
  grantId: "grant_mac",
  clientId: "client_mac",
  actorUserId: "user_mine",
  scopes,
  defaultWorkspaceId: MAC_WORKSPACE,
  workspaces: [{ workspaceId: MAC_WORKSPACE, slug: "mine", role, kind, grantedNames: [] }],
  expiresAt: Date.now() + 60 * 60_000,
  ...rest,
});

/** Opens the socket with a control plane that resolves the token to `grant`; returns what reached the object. */
async function openSocket(grant, { slug = null, headers = {}, method = "GET", query = "" } = {}) {
  const reached = [];
  const env = { WORKSPACE_STORE: { idFromName: (name) => name, get: (name) => ({ fetch: async (request) => (reached.push({ name, request }), new Response("held")) }) } };
  const request = new Request(`https://gateway.test${MAC_SOCKET_PATH}${query}`, { method, headers: { Upgrade: "websocket", Authorization: `Bearer ${TOKEN}`, ...headers } });
  const response = await handleMacSocket(request, env, { slug, origin: "https://gateway.test" }, { controlPlane: { resolveSession: async () => grant } });
  return { response, reached };
}

test("the owner of a personal workspace on a private write grant opens the socket, on their own object", async () => {
  const { response, reached } = await openSocket(resolved(), { headers: { [MAC_HEADER]: JSON.stringify({ grantId: "grant_forged", deadline: Number.MAX_SAFE_INTEGER }) } });
  assert.equal(await response.text(), "held");
  assert.equal(reached.length, 1);
  assert.equal(reached[0].name, `workspace:${MAC_WORKSPACE}`);
  assert.equal(new URL(reached[0].request.url).pathname, "/mac");
  // The deadline is the gateway's, whatever the client sent, and the token goes no further.
  const { grantId, deadline } = JSON.parse(reached[0].request.headers.get(MAC_HEADER));
  assert.equal(grantId, "grant_mac");
  assert.ok(deadline <= Date.now() + MAC_SOCKET_MAX_MS);
  assert.equal(reached[0].request.headers.get("Authorization"), null);
});

for (const [who, grant] of [
  ["an editor", resolved({ role: "editor" })],
  ["a member", resolved({ role: "member" })],
  ["a shared workspace's owner", resolved({ kind: "shared" })],
  ["a team-tier grant", resolved({ scopes: ["context:read", "context:write"] })],
  ["a group chat's Tex", resolved({ clientId: TEXTS_GROUP_CLIENT_ID })],
  ["a read-only grant", resolved({ scopes: ["context:read", "context:private"] })],
]) {
  test(`${who} cannot be the Mac`, async () => {
    const { response, reached } = await openSocket(grant);
    assert.equal(response.status, 403);
    assert.equal(reached.length, 0);
  });
}

test("an @name address, a missing token and a plain request are refused before the object", async () => {
  const named = await openSocket(resolved(), { slug: "someone" });
  assert.equal(named.response.status, 404);
  const tokenless = await openSocket(resolved(), { headers: { Authorization: "" } });
  assert.equal(tokenless.response.status, 401);
  const plain = await openSocket(resolved(), { headers: { Upgrade: "" } });
  assert.equal(plain.response.status, 426);
  const posted = await openSocket(resolved(), { method: "POST" });
  assert.equal(posted.response.status, 405);
  for (const { reached } of [named, tokenless, plain, posted]) assert.equal(reached.length, 0);
});

test("a revoked or expired grant, and a token in the URL, open nothing", async () => {
  const expired = await openSocket(resolved({ expiresAt: Date.now() - 1 }));
  assert.equal(expired.response.status, 401);
  const revoked = await openSocket(null);
  assert.equal(revoked.response.status, 401);
  assert.deepEqual([expired.reached.length, revoked.reached.length], [0, 0]);
  const env = { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" };
  const inPath = await route(new Request(`https://gateway.test/t/${TOKEN}${MAC_SOCKET_PATH}`, { headers: { Upgrade: "websocket" } }), env, { waitUntil() {} });
  assert.equal(inPath.status, 410);
  const inQuery = await openSocket(resolved(), { headers: { Authorization: "" }, query: `?token=${TOKEN}` });
  assert.equal(inQuery.response.status, 401);
});

test("the gateway serves the path, and refuses a web page's origin on it", async () => {
  const ask = (headers) => route(new Request(`https://gateway.test${MAC_SOCKET_PATH}`, { headers }), { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" }, { waitUntil() {} });
  assert.equal((await ask({})).status, 426);
  assert.equal((await ask({ Upgrade: "websocket", Origin: "https://evil.example" })).status, 403);
});

/* --------------------------------- asking ---------------------------------- */

test("an ask reaches the Mac and comes back with its answer", async () => {
  const world = macWorld();
  const mac = world.connect({ "texts.search": async ({ query }) => ({ found: query.length }) });
  assert.deepEqual(mac.server.sent[0], { type: "welcome", forMs: MAC_SOCKET_MAX_MS });
  const answer = await askMac(world.store, { op: "texts.search", args: { query: "flight" }, timeoutMs: 9_000 });
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.value, { found: 6 });
  assert.deepEqual(mac.asks, [{ op: "texts.search", args: { query: "flight" }, timeoutMs: 9_000 }]);
  assert.equal(world.calls[0].name, `workspace:${MAC_WORKSPACE}`);
});

test("a store not cleared for texts asks nothing", async () => {
  const world = macWorld();
  const mac = world.connect({ "texts.search": async () => 1 });
  for (const store of [{}, { texts: undefined }, null]) {
    assert.deepEqual(await askMac(store, { op: "texts.search" }), { ok: false, code: "not_allowed" });
    assert.equal((await macState(store)).online, false);
  }
  assert.equal(mac.knocks, 0);
});

test("with no Mac connected an ask is offline at once, and the state says so", async () => {
  const world = macWorld();
  assert.equal((await askMac(world.store, { op: "texts.search" })).code, "offline");
  assert.deepEqual(await macState(world.store), { online: false, name: null, ops: [], macs: [] });
  // A socket that never said hello is not a Mac yet.
  world.open();
  assert.equal((await macState(world.store)).online, false);
  assert.equal("lastSeenAt" in (await askMac(world.store, { op: "texts.search" })), false);
});

test("the state names the Mac and its ops without asking it", async () => {
  const world = macWorld();
  const mac = world.connect({ "texts.search": async () => 1, "texts.read": async () => 1 }, { name: "Kitchen\nMac" });
  const { online, name, ops } = await macState(world.store);
  assert.deepEqual({ online, name, ops }, { online: true, name: "Kitchen Mac", ops: ["texts.search", "texts.read"] });
  assert.equal(mac.server.sent.length, 1);
});

test("an op the Mac does not offer is said to be so, not offline", async () => {
  const world = macWorld();
  const mac = world.connect({ "texts.search": async () => 1 });
  assert.equal((await askMac(world.store, { op: "texts.send" })).code, "not_supported");
  assert.equal(mac.knocks, 0);
});

test("a sleeping Mac is offline and was never asked, so nothing can arrive when its lid opens", async () => {
  const world = macWorld();
  const mac = world.connect({ "texts.send": async () => 1 }, { asleep: true });
  const asking = askMac(world.store, { op: "texts.send", args: { text: "invented" } });
  await world.pass(KNOCK_MS);
  assert.equal((await asking).code, "offline");
  assert.equal(mac.asks.length, 0);
  assert.equal(mac.server.sent.some((frame) => JSON.stringify(frame).includes("invented")), false);
  assert.equal(mac.server.closed.code, CLOSE_ASLEEP);
});

test("a Mac that took the ask and went quiet is a timeout, and it is asked once", async () => {
  const world = macWorld();
  const mac = world.connect({ "texts.send": async () => 1 }, { silent: true });
  const asking = askMac(world.store, { op: "texts.send", timeoutMs: 100_000 });
  await world.pass(99_000);
  await world.pass(1_000);
  assert.equal((await asking).code, "timeout");
  assert.equal(mac.asks.length, 1);
  // Its late answer finds nobody waiting and changes nothing.
  const { id } = mac.server.sent.find((frame) => frame.type === "ask");
  world.say(mac.server, { type: "answer", id, ok: true, value: 1 });
  assert.equal(mac.server.closed, null);
});

test("a connection lost after the ask is a timeout, not offline", async () => {
  const world = macWorld();
  const mac = world.connect({ "texts.send": async () => 1 }, { silent: true });
  const asking = askMac(world.store, { op: "texts.send" });
  await world.pass(10);
  assert.equal(mac.asks.length, 1);
  mac.server.readyState = 3;
  world.sockets.closed(mac.server);
  assert.equal((await asking).code, "timeout");
});

test("the object going away under an ask is a timeout, and the ask is sent once", async () => {
  let sent = 0;
  const env = { WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: async () => { sent += 1; throw Object.assign(new Error("Network connection lost."), { retryable: true }); } }) } };
  const store = { texts: { mac: macLinkFor(env, MAC_WORKSPACE) } };
  assert.equal((await askMac(store, { op: "texts.send" })).code, "timeout");
  assert.equal(sent, 1);
  assert.equal(READ_OPS.has("ws.mac.ask"), false, "an ask is never one of the calls a restart asks again");
  assert.equal((await macState(store)).online, false);
});

test("an ask id seen before is refused, so a repeated call cannot send twice", async () => {
  const world = macWorld();
  const mac = world.connect({ "texts.send": async () => "sent" });
  const ask = { id: "ask-00000001", op: "texts.send", args: {} };
  assert.equal((await world.store.texts.mac.ask(ask)).ok, true);
  assert.equal((await world.store.texts.mac.ask(ask)).code, "repeated");
  assert.equal(mac.asks.length, 1);
});

test("asks run side by side and each gets its own answer", async () => {
  const world = macWorld();
  let release;
  world.connect({ "texts.send": () => new Promise((resolve) => (release = () => resolve("sent"))), "texts.search": async () => "found" });
  const slow = askMac(world.store, { op: "texts.send", timeoutMs: 100_000 });
  await world.pass(1);
  assert.equal((await askMac(world.store, { op: "texts.search" })).value, "found");
  release();
  assert.equal((await slow).value, "sent");
});

test("the Mac's own refusal comes back with its code, and a code that is not one is dropped", async () => {
  const world = macWorld();
  world.connect({
    "texts.read": async () => { throw { code: "no_permission", message: "Full Disk Access is off" }; },
    "texts.list": async () => { throw { code: "Private words here", message: "x" }; },
  });
  const { device: _device, name: _name, ...refused } = await askMac(world.store, { op: "texts.read" });
  assert.deepEqual(refused, { ok: false, code: "no_permission", message: "Full Disk Access is off" });
  assert.equal((await askMac(world.store, { op: "texts.list" })).code, "failed");
});

test("a Mac that was here and left is offline since then", async () => {
  const world = macWorld();
  const mac = world.connect({ "texts.search": async () => 1 });
  await world.pass(60_000);
  mac.server.readyState = 3;
  world.sockets.closed(mac.server);
  const left = world.clock.at;
  await world.pass(60_000);
  assert.deepEqual(await askMac(world.store, { op: "texts.search" }), { ok: false, code: "offline", lastSeenAt: left });
  assert.equal((await macState(world.store)).lastSeenAt, left);
});

/* ------------------------------- connections ------------------------------- */

test("the same Mac connecting again takes over, and the older socket finishes what it was asked", async () => {
  const world = macWorld();
  let release;
  const first = world.connect({ "texts.send": () => new Promise((resolve) => (release = () => resolve("sent"))) });
  const slow = askMac(world.store, { op: "texts.send" });
  await world.pass(1);
  const second = world.connect({ "texts.send": async () => "second" });
  assert.deepEqual(first.server.last(), { type: "replaced" });
  assert.equal((await askMac(world.store, { op: "texts.send" })).value, "second");
  release();
  assert.equal((await slow).value, "sent");
  assert.deepEqual([first.asks.length, second.asks.length], [1, 1]);
});

test("two Macs do not take turns: the longest connected answers, also after it reconnects", async () => {
  const world = macWorld();
  world.connect({ "texts.search": async () => "desk" }, { device: "device-desk", name: "Desk" });
  await world.pass(1_000);
  const lap = world.connect({ "texts.search": async () => "lap" }, { device: "device-lap", name: "Lap" });
  await world.pass(1_000);
  world.connect({ "texts.search": async () => "desk again" }, { device: "device-desk", name: "Desk" });
  assert.equal((await askMac(world.store, { op: "texts.search" })).value, "desk again");
  assert.equal((await macState(world.store)).name, "Desk");
  assert.equal((await askMac(world.store, { op: "texts.search", device: "device-lap" })).value, "lap");
  assert.equal(lap.asks.length, 1);
  assert.equal((await askMac(world.store, { op: "texts.search", device: "device-gone" })).code, "offline");
});

test("when one Mac sleeps, the person's other Mac is asked instead", async () => {
  const world = macWorld();
  world.connect({ "texts.search": async () => "desk" }, { device: "device-desk", asleep: true });
  await world.pass(1_000);
  world.connect({ "texts.search": async () => "lap" }, { device: "device-lap" });
  const asking = askMac(world.store, { op: "texts.search" });
  await world.pass(KNOCK_MS);
  assert.equal((await asking).value, "lap");
});

test("a socket past its deadline or silent too long is offline", async () => {
  const world = macWorld();
  world.connect({ "texts.search": async () => 1 });
  await world.pass(STALE_MS - 1);
  assert.equal((await macState(world.store)).online, true);
  await world.pass(1);
  assert.equal((await macState(world.store)).online, false);

  const pinging = macWorld();
  const mac = pinging.connect({ "texts.search": async () => 1 });
  for (let at = 0; at < MAC_SOCKET_MAX_MS - 60_000; at += 60_000) {
    await pinging.pass(60_000);
    mac.server.send = () => {};
    pinging.say(mac.server, "mac:ping");
    assert.equal((await macState(pinging.store)).online, true);
  }
  await pinging.pass(60_000);
  assert.equal((await macState(pinging.store)).online, false, "its grant is checked again after the deadline");
});

test("nothing but a hello is read first, and an unreadable frame closes the socket", async () => {
  const world = macWorld();
  for (const frame of [{ type: "answer", id: "ask-00000001", ok: true }, { type: "hello", device: "x", name: "n", ops: [] }, { type: "hello", device: "device-one", name: "n", ops: ["rm -rf"] }, "not json", "[]"]) {
    const { server } = world.open();
    world.say(server, frame);
    assert.equal(server.closed.code, CLOSE_PROTOCOL, JSON.stringify(frame));
  }
  const mac = world.connect({ "texts.search": async () => 1 });
  world.say(mac.server, "x".repeat(1_000_001));
  assert.equal(mac.server.closed.code, CLOSE_PROTOCOL);
});

test("one Mac cannot answer for another", async () => {
  const world = macWorld();
  const asked = world.connect({ "texts.search": async () => 1 }, { device: "device-desk", silent: true });
  await world.pass(1);
  const other = world.connect({ "texts.search": async () => 1 }, { device: "device-lap" });
  const asking = askMac(world.store, { op: "texts.search" });
  await world.pass(1);
  const { id } = asked.server.sent.find((frame) => frame.type === "ask");
  world.say(other.server, { type: "answer", id, ok: true, value: "forged" });
  world.say(asked.server, { type: "answer", id, ok: true, value: "real" });
  assert.equal((await asking).value, "real");
});

test("an answer from a Mac's older socket never settles an ask on its newer one", async () => {
  const world = macWorld();
  const older = world.connect({ "texts.send": async () => 1 }, { silent: true });
  const newer = world.connect({ "texts.send": async () => 1 }, { silent: true });
  const asking = askMac(world.store, { op: "texts.send" });
  await world.pass(1);
  const { id } = newer.server.sent.find((frame) => frame.type === "ask");
  world.say(older.server, { type: "answer", id, ok: true, value: "older" });
  world.say(newer.server, { type: "answer", id, ok: true, value: "newer" });
  assert.equal((await asking).value, "newer");
  assert.equal(older.asks.length, 0);
});

test("taking the app's connection back closes its open socket, and only its", async () => {
  const world = macWorld();
  const { watchPerson } = await import("../src/workspaceStore/accessWatch.js");
  const connections = [{ grantId: "grant_desk", status: "active" }, { grantId: "grant_lap", status: "active" }];
  const nothing = () => {};
  const person = { live: () => connections, markSharedSeen: nothing, markActivitySeen: nothing, put: nothing, remove: nothing, snapshot: nothing, rotate: nothing, revokeToken: nothing, keepTexting: nothing, dropTexting: nothing, pin: nothing, setHome: nothing, revoke: (grantId) => { connections.find((row) => row.grantId === grantId).status = "revoked"; } };
  watchPerson({ person }, { provide: nothing, changed: nothing, lockOutWhere: nothing }, { macs: world.sockets });
  const desk = world.connect({ "texts.send": async () => 1 }, { device: "device-desk", grantId: "grant_desk", silent: true });
  await world.pass(1);
  const lap = world.connect({ "texts.send": async () => 1 }, { device: "device-lap", grantId: "grant_lap" });
  const asking = askMac(world.store, { op: "texts.send" });
  await world.pass(1);
  person.revoke("grant_desk");
  assert.equal(desk.server.closed.code, CLOSE_REAUTH);
  assert.equal(lap.server.closed, null);
  assert.equal((await asking).code, "timeout");
  assert.deepEqual((await macState(world.store)).macs.map((mac) => mac.device), ["device-lap"]);
});

/* --------------------------------- secrecy --------------------------------- */

test("an ask logs its op and code, never what was asked or answered", async () => {
  const world = macWorld();
  world.connect({ "texts.search": async () => "ANSWERWORDS", "texts.read": async () => { throw { code: "failed", message: "REFUSALWORDS" }; } });
  const lines = [];
  const { log } = console;
  console.log = (line) => lines.push(String(line));
  try {
    await askMac(world.store, { op: "texts.search", args: { query: "ASKEDWORDS" } });
    await askMac(world.store, { op: "texts.read", args: { chat: "ASKEDWORDS" } });
  } finally {
    console.log = log;
  }
  assert.equal(lines.length, 2);
  assert.doesNotMatch(lines.join("\n"), /WORDS/);
  assert.deepEqual(lines.map((line) => { const { event, op, code } = JSON.parse(line); return { event, op, code }; }), [
    { event: "mac_ask", op: "texts.search", code: "ok" },
    { event: "mac_ask", op: "texts.read", code: "failed" },
  ]);
});

test("the control plane's door cannot ask the Mac", async () => {
  const secret = "s".repeat(32);
  let reached = 0;
  const env = { GATEWAY_SECRET: secret, WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: async () => (reached += 1, Response.json({})) }) } };
  for (const op of ["ws.mac.ask", "ws.mac.state"]) {
    const request = new Request("https://gateway/internal/workspace-store", { method: "POST", headers: { authorization: `Bearer ${secret}`, "x-workspace-ticket": "ticket", "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: "{}" });
    const response = await handleWorkspaceStoreDoor(request, env, { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: MAC_WORKSPACE, owners: [] }) } });
    assert.equal(response.status, 403);
  }
  assert.equal(reached, 0);
});
