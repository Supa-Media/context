// A group chat's Tex store handed to the Tex object that runs the chat (texStore/handOut.js, http/texStoreHandDoor.js).

import { test } from "node:test";
import assert from "node:assert/strict";
import { arrivedSql, durableSql, oneAtATime } from "./texStoreFixture.mjs";
import { TexStore } from "../src/texStore.js";
import { callTexStore, gatewayTexStore, texStoreStub } from "../src/texStore/wire.js";
import { HAND_HEADER, HAND_MS } from "../src/texStore/handOut.js";
import { serveStoreHand } from "../src/http/texStoreHandDoor.js";
import { TEXTS_GROUP_CLIENT_ID } from "../src/machines/reach.js";

const CHAT = "a".repeat(64);
const OWNER = `chat:${CHAT}`;
const TO = "c".repeat(64);
const NOTE = "notes/0190a3b2-0000-7000-8000-000000000001.md";

/** The chat's store, and a stand-in for the `TexChat` it goes to: a second engine behind `/store`. */
function world() {
  const clock = { now: 1_000 };
  const env = {}, passed = [];
  const stateOf = () => {
    const storage = { sql: durableSql(), alarm: null, setAlarm: (at) => void (storage.alarm = at), deleteAlarm: () => void (storage.alarm = null), transactionSync: (work) => work() };
    return { storage, blockConcurrencyWhile: oneAtATime(), acceptWebSocket() {}, getWebSockets: () => [], getTags: () => [] };
  };
  const ran = [], during = { dispatch: null };
  const make = () => {
    const store = new TexStore(stateOf(), env, { dispatch: async ({ id }) => (ran.push(id), await during.dispatch?.(id), { next: null }), now: () => clock.now });
    store.ready();
    arrivedSql(store.state.storage.sql);
    return store;
  };
  const store = make(), there = make();
  env.TEX_STORE = { idFromName: (name) => ({ name }), get: () => store };
  env.TEX_CHAT = { idFromString: (id) => ({ id }), get: ({ id }) => ({ fetch: async (request) => {
    passed.push({ id, path: new URL(request.url).pathname, owner: request.headers.get("x-tex-owner") });
    return await there.fetch(request);
  } }) };
  let name;
  const hand = async (op, fields = {}, headers = { [HAND_HEADER]: "door" }) => {
    const answer = await call(op, { hand: name, ...fields }, headers);
    if (op === "hand_out" && answer.ok) name = (await answer.clone().json()).hand;
    return answer;
  };
  const call = (op, fields, headers) => texStoreStub(env, { chat: CHAT }).fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op, to: TO, ...fields })), ...headers } }));
  return { clock, env, store, there, passed, ran, during, hand, notes: () => gatewayTexStore(env)(OWNER) };
}
const say = (id) => ({ id, at: 1, kind: "text", text: `text ${id}` });

async function filled() {
  const w = world();
  await w.notes().put(NOTE, "# About", {});
  await w.notes().ledger.append(CHAT, [say("t1"), say("t2")]);
  return w;
}

test("while a store is handed over it answers reads and holds a write back; a cancel lets it land here", async () => {
  const w = await filled();
  const manifest = await (await w.hand("hand_out")).json();
  assert.equal(manifest.objects.length, 1);
  assert.equal(manifest.ledger.chats[0].count, 2);
  assert.equal((await w.notes().ledger.read(CHAT, {})).entries.length, 2);
  const held = w.notes().ledger.append(CHAT, [say("t3")]);
  assert.equal((await w.hand("hand_ledger", { after: null }).then((r) => r.json())).rows.length, 2);
  assert.equal((await w.hand("hand_cancel")).status, 200);
  await held;
  assert.equal((await w.notes().ledger.read(CHAT, {})).entries.length, 3);
  assert.deepEqual(w.passed, []);
});

test("many small rows go in few pages, so a long chat's writes are not held for the count of its rows", async () => {
  const w = await filled();
  for (let i = 0; i < 30; i += 1) await w.notes().ledger.append(CHAT, Array.from({ length: 50 }, (_, n) => say(`s${i}-${n}`)));
  await w.hand("hand_out");
  const page = await (await w.hand("hand_ledger", { after: null })).json();
  assert.deepEqual([page.rows.length, page.more], [1502, false]);
});

test("a long ledger is listed and read out in pieces, never held whole", async () => {
  const w = await filled();
  for (let i = 0; i < 80; i += 1) await w.notes().ledger.append(CHAT, [{ ...say(`l${i}`), text: `${i} `.padEnd(100_000, "x") }]);
  const digest = crypto.subtle.digest, sizes = [];
  crypto.subtle.digest = function (name, bytes) { return sizes.push(bytes.byteLength), digest.call(crypto.subtle, name, bytes); };
  const manifest = await w.hand("hand_out").then((r) => r.json()).finally(() => (crypto.subtle.digest = digest));
  assert.equal(manifest.ledger.chats[0].rows, 82);
  assert.ok(sizes.length > 6 && Math.max(...sizes) < 1_300_000, String(sizes));
  const ids = [];
  for (let after = null, pages = 1; ; pages += 1) {
    const body = await w.hand("hand_ledger", { after }).then((r) => r.text()), page = JSON.parse(body);
    assert.ok(body.length < 2_300_000);
    ids.push(...page.rows.map((row) => row.id));
    if (!page.more) { assert.ok(pages >= 4); break; }
    after = page.last;
  }
  assert.deepEqual(ids, ["t1", "t2", ...Array.from({ length: 80 }, (_, i) => `l${i}`)]);
});

test("a hand-over that never finished runs out, and its late end is refused", async () => {
  const w = await filled();
  await w.hand("hand_out");
  w.clock.now += HAND_MS;
  await w.notes().ledger.append(CHAT, [say("t3")]);
  assert.equal((await w.hand("hand_done")).status, 409);
  assert.equal((await w.hand("hand_page", { after: "" })).status, 409);
  // The same object tries again: the first try's late end is not this one's.
  const first = (await w.hand("hand_out").then((r) => r.json())).hand;
  await w.hand("hand_out");
  assert.equal((await w.hand("hand_done", { hand: first })).status, 409);
  assert.equal((await w.hand("hand_cancel")).status, 200);
  await w.notes().ledger.append(CHAT, [say("t4")]);
  assert.deepEqual(w.passed, []);
});

test("once handed over, every call goes to that one object, and the old copy stays until a wipe", async () => {
  const w = await filled();
  const sql = w.store.state.storage.sql;
  sql.exec("INSERT INTO ledger_rounds (chat, key, at, data) VALUES ('c', 'k', 1, 'x')");
  sql.exec("INSERT INTO ledger_warm (chat, at, used, day, data) VALUES ('c', 1, 1, 'd', 'x')");
  sql.exec("INSERT INTO ledger_frozen (chat, step, at, data) VALUES ('c', 's', 1, 'x')");
  await w.hand("hand_out");
  const held = w.notes().ledger.append(CHAT, [say("t9")]);
  assert.equal((await w.hand("hand_done")).status, 200);
  assert.equal((await w.hand("hand_done")).status, 200); // its answer was lost: asked again
  await held; // said while it moved: it lands in the new home, never lost
  assert.deepEqual((await w.notes().ledger.read(CHAT, {})).entries.map(({ id }) => id), ["t9"]); // the stand-in's own
  assert.ok(w.passed.every(({ id, path, owner }) => id === TO && path.startsWith("/store/") && owner === OWNER));
  const kept = () => Number(w.store.state.storage.sql.exec("SELECT COUNT(*) AS n FROM ledger").toArray()[0].n);
  w.clock.now += 400 * 24 * 60 * 60_000;
  await w.store.alarm();
  assert.equal(kept(), 2);
  await callTexStore(texStoreStub(w.env, { chat: CHAT }), "wipe");
  assert.equal(kept(), 0);
  for (const table of ["ledger_rounds", "ledger_warm", "ledger_frozen"]) assert.equal(Number(sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).toArray()[0].n), 0, table);
  assert.equal((await w.there.engine.objects.ledger.chats()).length, 0);
});

test("a second object can't take a store that is going, or gone, to another", async () => {
  const w = await filled(), other = { to: "d".repeat(64) };
  await w.hand("hand_out");
  for (const op of ["hand_out", "hand_page", "hand_done", "hand_cancel"]) assert.equal((await w.hand(op, other)).status, 409, op);
  await w.hand("hand_done");
  for (const op of ["hand_out", "hand_page", "hand_done", "hand_cancel"]) assert.equal((await w.hand(op, other)).status, 409, op);
  assert.equal((await w.hand("hand_out", other).then((r) => r.json())).hand, undefined);
  assert.match((await w.hand("hand_out").then((r) => r.json())).hand, /^[0-9a-f-]{36}$/); // the one it went to may ask which try it was
});

test("a routine due during a hand-over waits, and one handed over runs only in its new home", async () => {
  const w = await filled();
  w.store.timers.schedule({ id: "r1", at: 2_000, payload: {} });
  await w.hand("hand_out");
  w.clock.now = 2_000;
  await w.store.alarm();
  assert.deepEqual(w.ran, []);
  assert.equal(w.store.state.storage.alarm, 1_000 + HAND_MS);
  await w.hand("hand_done");
  assert.equal(w.store.state.storage.alarm, null);
  await w.store.alarm();
  assert.deepEqual(w.ran, []);
});

test("a write held through a try that is begun again still lands", async () => {
  const w = await filled();
  await w.hand("hand_out");
  w.clock.now += HAND_MS - 20;
  const held = w.notes().ledger.append(CHAT, [say("t3")]); // held for 20 ms, when the first try would end
  await new Promise((go) => setTimeout(go, 5));
  await w.hand("hand_out");
  await new Promise((go) => setTimeout(go, 60));
  await w.hand("hand_cancel");
  await held;
  assert.equal((await w.notes().ledger.read(CHAT, {})).entries.length, 3);
});

test("a store is not handed over while one of its routines runs", async () => {
  const w = await filled();
  w.store.timers.schedule({ id: "r1", at: 500, payload: {} });
  let status;
  w.during.dispatch = async () => (status = (await w.hand("hand_out")).status);
  await w.store.alarm();
  assert.equal(status, 409);
  assert.equal((await w.hand("hand_out")).status, 200);
});

test("a gateway that can't reach the chat's object hands nothing over", async () => {
  const w = await filled();
  delete w.env.TEX_CHAT;
  assert.equal((await w.hand("hand_out")).status, 503);
  await w.notes().ledger.append(CHAT, [say("t3")]);
});

test("a page's socket is passed on with no body, and a failed wipe keeps the old copy", async () => {
  const w = await filled();
  await w.hand("hand_out");
  await w.hand("hand_done");
  const got = [];
  w.env.TEX_CHAT.get = () => ({ fetch: async (request) => (got.push(request), new Response(null, { status: 500 })) });
  await texStoreStub(w.env, { chat: CHAT }).fetch(new Request("https://tex-store.internal/page-live", { headers: { upgrade: "websocket" } }));
  assert.deepEqual([got[0].method, got[0].body, got[0].headers.get("upgrade")], ["GET", null, "websocket"]);
  await assert.rejects(callTexStore(texStoreStub(w.env, { chat: CHAT }), "wipe"));
  assert.equal(Number(w.store.state.storage.sql.exec("SELECT COUNT(*) AS n FROM ledger").toArray()[0].n), 2);
});

test("a hand-over call that didn't come through the door is no call at all", async () => {
  const w = await filled();
  assert.equal((await w.hand("hand_out", {}, {})).status, 400);
  await w.notes().ledger.append(CHAT, [say("t3")]);
});

test("the door hands over the grant's own chat only, and nothing else", async () => {
  const w = await filled();
  const session = { actorClientId: TEXTS_GROUP_CLIENT_ID, texChatId: CHAT, scope: "context:read context:write", scopes: ["context:read", "context:write"] };
  const ask = (as, call = { op: "hand_out", to: TO }) => serveStoreHand(new Request("https://gateway/tex-mcp/store-hand", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify(call)) } }), as, w.env);
  for (const bad of [{ scope: "context:read", scopes: ["context:read"] }, { texChatId: undefined }, { texChatId: "not-a-chat" }, { actorClientId: "someone-else" }]) assert.equal((await ask({ ...session, ...bad })).status, 403);
  for (const op of ["ledger_read", "get", "wipe", "merge_out", undefined]) assert.equal((await ask(session, { op, to: TO })).status, 400);
  assert.equal((await ask(session)).status, 200);
});
