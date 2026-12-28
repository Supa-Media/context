/**
 * The generation of Tex's browser (`src/vault/agent/browserGeneration.js`): the
 * jar and a saved login go by it. Through `vault_type`, as a Tex turn calls it;
 * every sign-in here is made up.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-12-25):
 *
 * 1. `save` sealing without comparing `under`: "a save names the generation it was read in" fails.
 * 2. The read after the write dropped: "a write that spans a sign-out leaves nothing" fails.
 * 3. `mayUseLogins` returning true: "work under way goes on without saved logins" fails.
 * 4. `signOutEverywhere` ignoring `closed`: "says so when the browser would not stop" fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolVaultType } from "../src/tools/vaultType.js";
import { newEntryId, writeEntry } from "../src/vault/entries.js";
import { JAR_KEY } from "../src/vault/agent/browserJar.js";
import { browserOwner } from "../../../packages/shared/src/texContract/browserOwner.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(5)).toString("base64") } };
const SECRET = "test-gateway-secret";
const OWNER = await browserOwner({ GATEWAY_SECRET: SECRET }, "user_a");
const jarOf = (value) => ({ cookies: [{ name: "sid", value, domain: "app.example", path: "/" }], storage: {} });

/** The screenshot Worker's ledger and one page with a password box, and the calls it had, in order. */
function worker() {
  const calls = [];
  const state = { generation: 0, at: 0, readable: true, stops: true, refuses: false };
  return {
    calls,
    state,
    async fetch(url, init) {
      const path = new URL(url).pathname;
      const body = JSON.parse(init.body);
      calls.push({ path, ...body });
      if (path !== "/browse") {
        if (!state.readable) return Response.json({ error: "down" }, { status: 503 });
        if (path === "/browse/retire") Object.assign(state, { generation: state.generation + 1, at: Date.now() });
        return Response.json({ generation: state.generation, at: state.at, closed: state.stops });
      }
      if (state.refuses) return Response.json({ retired: true }, { status: 409 });
      return Response.json({ session: "s-1", ran: [{ do: "fill", ok: true }], page: null });
    },
  };
}

async function turn() {
  const store = createMemoryStore();
  const entry = newEntryId();
  await writeEntry(store, KEYS, "ws_1", { id: entry, meta: { name: "App", sites: ["app.example"], people: ["user_a"], createdBy: "user_a", createdAt: 1, updatedAt: 1 }, secret: { username: "nora", password: "made-up" } });
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  store.actor = { workspaceId: "ws_1", userId: "user_a", clientId: "context_texts", workspaceKind: "personal", role: "owner" };
  store.contexts = [{ current: true, kind: "personal" }];
  const shots = worker();
  store.env = { SITE_SHOTS: shots, GATEWAY_SECRET: SECRET };
  const released = [];
  store.browserProfiles = { get: async () => ({ profileId: null }), forget: async (owner) => (released.push(owner), { forgotten: 1 }) };
  const session = { actorClientId: "context_texts", actorUserId: "user_a" };
  const call = async (args) => toolVaultType(store, args, { session });
  const ask = async (args) => JSON.parse((await call(args)).content[0].text);
  const fill = (what, handle) => call({ do: what, arguments: { entry, password_ref: 2 }, browser: { provider: "browser-use", owner: OWNER, origin: "https://app.example", password_box: 2, holder: "h1", ...handle }, state: {} });
  return { store, shots, released, ask, fill };
}

test("a save names the generation it was read in, and is kept only while that is the browser's", async () => {
  const { shots, ask } = await turn();
  assert.deepEqual(await ask({ do: "jar_save", jar: jarOf("one") }), { ok: true });
  assert.equal((await ask({ do: "jar_load" })).generation, 0);
  shots.state.generation = 2;
  assert.equal((await ask({ do: "jar_load" })).jar, null, "sealed in an earlier one, it does not open");
  for (const generation of [undefined, 0, 1, 3, "2", -2]) assert.deepEqual(await ask({ do: "jar_save", jar: jarOf("two"), generation }), { ok: false });
  assert.equal((await ask({ do: "jar_load" })).jar, null);
  assert.deepEqual(await ask({ do: "jar_save", jar: jarOf("three"), generation: 2 }), { ok: true });
  assert.deepEqual(await ask({ do: "jar_load" }), { jar: jarOf("three"), generation: 2 });
});

test("a write that spans a sign-out leaves nothing", async () => {
  const { store, shots, ask } = await turn();
  const put = store.put.bind(store);
  store.put = async (key, ...rest) => {
    if (key === JAR_KEY) shots.state.generation += 1;
    return put(key, ...rest);
  };
  assert.deepEqual(await ask({ do: "jar_save", jar: jarOf("one") }), { ok: false });
  assert.equal(await store.get(JAR_KEY), null);
});

test("a generation that can't be read opens no jar and saves none", async () => {
  const { store, shots, ask } = await turn();
  await ask({ do: "jar_save", jar: jarOf("one") });
  const before = await (await store.get(JAR_KEY)).text();
  shots.state.readable = false;
  assert.deepEqual(await ask({ do: "jar_load" }), { jar: null, generation: null });
  assert.deepEqual(await ask({ do: "jar_save", jar: jarOf("two") }), { ok: false });
  assert.equal(await (await store.get(JAR_KEY)).text(), before);
});

test("signing out starts the next generation before the jar and the profiles go, and again after", async () => {
  const { store, shots, released, ask } = await turn();
  await ask({ do: "jar_save", jar: jarOf("one") });
  const drop = store.delete.bind(store);
  const seen = [];
  store.delete = async (key) => (seen.push(shots.state.generation), drop(key));
  shots.calls.length = 0;
  assert.deepEqual(await ask({ do: "jar_forget" }), { ok: true, generation: 2 });
  assert.deepEqual(seen, [1]);
  assert.deepEqual(released, [OWNER]);
  assert.deepEqual(shots.calls.map(({ path, owner }) => [path, owner]), [["/browse/retire", OWNER], ["/browse/retire", OWNER]]);
  assert.equal(await store.get(JAR_KEY), null);
});

test("signing out says so when the browser would not stop, a profile was not released, or the generation did not move", async () => {
  const stuck = await turn();
  stuck.shots.state.stops = false;
  assert.deepEqual(await stuck.ask({ do: "jar_forget" }), { ok: false, generation: 2 });
  const held = await turn();
  held.store.browserProfiles.forget = async () => ({ profileId: null });
  assert.deepEqual(await held.ask({ do: "jar_forget" }), { ok: false, generation: 2 });
  const down = await turn();
  await down.ask({ do: "jar_save", jar: jarOf("one") });
  down.shots.state.readable = false;
  assert.deepEqual(await down.ask({ do: "jar_forget" }), { ok: false, generation: null });
  assert.equal(await down.store.get(JAR_KEY), null, "what could go, went");
});

test("work under way goes on without saved logins, used or made; what they ask next has them", async () => {
  const { shots, fill } = await turn();
  Object.assign(shots.state, { generation: 2, at: 5_000 });
  for (const what of ["fill_login", "make_login"]) {
    for (const began of [{ began_generation: 0 }, { began_generation: 1 }, { began_generation: 2, began_at: 4_000 }, { began_at: 4_000 }]) {
      const refused = await fill(what, { generation: 2, ...began });
      assert.equal(refused.isError, true);
      assert.match(refused.content[0].text, /the site needs signing in/);
    }
  }
  assert.equal(shots.calls.some((call) => call.path === "/browse"), false, "nothing was typed");
  const next = await fill("fill_login", { generation: 2, began_generation: 2, began_at: 6_000 });
  assert.notEqual(next.isError, true, JSON.stringify(next));
  assert.equal(shots.calls.at(-1).generation, 2, "the browser is told which generation it is for");
});

test("a login is not used when the generation can't be read, and a browser signed out under it says so", async () => {
  const { shots, fill } = await turn();
  shots.state.readable = false;
  assert.equal((await fill("fill_login", { began_generation: 0 })).isError, true);
  Object.assign(shots.state, { readable: true, refuses: true });
  const late = await fill("fill_login", { began_generation: 0 });
  assert.equal(late.isError, true);
  assert.match(late.content[0].text, /signed out/);
});
