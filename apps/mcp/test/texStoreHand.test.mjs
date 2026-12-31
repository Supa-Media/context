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
  const ran = [];
  const make = () => {
    const store = new TexStore(stateOf(), env, { dispatch: async ({ id }) => (ran.push(id), { next: null }), now: () => clock.now });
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
  const hand = (op, fields = {}, headers = { [HAND_HEADER]: "door" }) => texStoreStub(env, { chat: CHAT }).fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op, to: TO, ...fields })), ...headers } }));
  return { clock, env, store, there, passed, ran, hand, notes: () => gatewayTexStore(env)(OWNER) };
}
const say = (id) => ({ id, at: 1, kind: "text", text: `text ${id}` });

async function filled() {
  const w = world();
  await w.notes().put(NOTE, "# About", {});
  await w.notes().ledger.append(CHAT, [say("t1"), say("t2")]);
  return w;
}

test("while a store is handed over it answers reads and keeps no write; a cancel gives it back", async () => {
  const w = await filled();
  const manifest = await (await w.hand("hand_out")).json();
  assert.equal(manifest.objects.length, 1);
  assert.equal(manifest.ledger.chats[0].count, 2);
  assert.equal((await w.notes().ledger.read(CHAT, {})).entries.length, 2);
  await assert.rejects(w.notes().ledger.append(CHAT, [say("t3")]), /503/);
  assert.equal((await w.hand("hand_ledger", { after: null }).then((r) => r.json())).rows.length, 2);
  assert.equal((await w.hand("hand_cancel")).status, 200);
  await w.notes().ledger.append(CHAT, [say("t3")]);
  assert.equal((await w.notes().ledger.read(CHAT, {})).entries.length, 3);
  assert.deepEqual(w.passed, []);
});

test("a hand-over that never finished runs out, and its late end is refused", async () => {
  const w = await filled();
  await w.hand("hand_out");
  w.clock.now += HAND_MS;
  await w.notes().ledger.append(CHAT, [say("t3")]);
  assert.equal((await w.hand("hand_done")).status, 409);
  assert.equal((await w.hand("hand_page", { after: "" })).status, 409);
  await w.notes().ledger.append(CHAT, [say("t4")]);
  assert.deepEqual(w.passed, []);
});

test("once handed over, every call goes to that one object, and the old copy stays until a wipe", async () => {
  const w = await filled();
  await w.hand("hand_out");
  assert.equal((await w.hand("hand_done")).status, 200);
  assert.equal((await w.hand("hand_done")).status, 200); // its answer was lost: asked again
  await w.notes().ledger.append(CHAT, [say("t9")]);
  assert.deepEqual((await w.notes().ledger.read(CHAT, {})).entries.map(({ id }) => id), ["t9"]); // the stand-in's own
  assert.ok(w.passed.every(({ id, path, owner }) => id === TO && path.startsWith("/store/") && owner === OWNER));
  const kept = () => Number(w.store.state.storage.sql.exec("SELECT COUNT(*) AS n FROM ledger").toArray()[0].n);
  w.clock.now += 400 * 24 * 60 * 60_000;
  await w.store.alarm();
  assert.equal(kept(), 2);
  await callTexStore(texStoreStub(w.env, { chat: CHAT }), "wipe");
  assert.equal(kept(), 0);
  assert.equal((await w.there.engine.objects.ledger.chats()).length, 0);
});

test("a second object can't take a store that is going, or gone, to another", async () => {
  const w = await filled(), other = { to: "d".repeat(64) };
  await w.hand("hand_out");
  for (const op of ["hand_out", "hand_page", "hand_done", "hand_cancel"]) assert.equal((await w.hand(op, other)).status, 409, op);
  await w.hand("hand_done");
  for (const op of ["hand_out", "hand_page", "hand_done", "hand_cancel"]) assert.equal((await w.hand(op, other)).status, 409, op);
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

test("a hand-over call that didn't come through the door is no call at all", async () => {
  const w = await filled();
  assert.equal((await w.hand("hand_out", {}, {})).status, 400);
  await w.notes().ledger.append(CHAT, [say("t3")]);
});

test("the door hands over the grant's own chat only, for a staff text, and nothing else", async () => {
  const w = await filled();
  const session = { actorClientId: TEXTS_GROUP_CLIENT_ID, texChatId: CHAT, texTaggerStaff: true, scope: "context:read context:write", scopes: ["context:read", "context:write"] };
  const ask = (as, call = { op: "hand_out", to: TO }) => serveStoreHand(new Request("https://gateway/tex-mcp/store-hand", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify(call)) } }), as, w.env);
  for (const bad of [{ texTaggerStaff: undefined }, { texChatId: undefined }, { actorClientId: "someone-else" }]) assert.equal((await ask({ ...session, ...bad })).status, 403);
  for (const op of ["ledger_read", "get", "wipe", "merge_out", undefined]) assert.equal((await ask(session, { op, to: TO })).status, 400);
  assert.equal((await ask(session)).status, 200);
});
