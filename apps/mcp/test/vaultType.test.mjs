/**
 * `vault_type` (`src/tools/vaultType.js`): Tex's saved-login and card tools are
 * run by Context, which types into Tex's browser itself, so no secret passes
 * through Tex. These go through the Tex service's door (`callTexAction`), as a Tex
 * turn's call does, and prove: a model's call never reaches it; only Tex's own
 * clients do; Context types into this person's browser only; the value goes to
 * the browser and nowhere else, `_meta` included; and the question's count of
 * fills, handed back by the caller between calls, is held by Context.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-28):
 *
 * 1. `isTexClient` returning true: "another AI's connection is told there is no such tool" fails.
 * 2. `ownsBrowser` returning true: "a browser tag that is not this person's is refused" fails.
 * 4. A `vault_type` case in `dispatch.js`: "a model's call, Tex's included, is told there is no such tool" fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { browserOwner } from "../../../packages/shared/src/texContract/browserOwner.cjs";
import { MAX_FILLS_PER_TURN } from "../../../packages/shared/src/texContract/vaultTools.cjs";
import { newEntryId, writeEntry } from "../src/vault/entries.js";
import { JAR_KEY } from "../src/vault/agent/browserJar.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const PASSWORD = "hunter2-correct-horse";
const USERNAME = "nora@example.test";
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const SECRET = "test-gateway-secret";

/** The screenshot Worker, as Context posts to it: box 1 an email box, box 2 a password box, on `at`. */
function siteShots(at = "https://www.netflix.com") {
  const posted = [];
  const typed = {};
  /** The owner's generation, as the Worker's ledger keeps it. `readable` and `stops` false: it can't be read, or a browser would not stop. */
  const kept = { generation: 0, at: 0, readable: true, stops: true };
  return {
    posted,
    typed,
    kept,
    async fetch(url, init) {
      const body = JSON.parse(init.body);
      const path = new URL(url).pathname;
      if (path === "/browse/generation" || path === "/browse/retire") {
        if (!kept.readable) return Response.json({ error: "down" }, { status: 503 });
        if (path === "/browse/retire") Object.assign(kept, { generation: kept.generation + 1, at: Date.now() });
        return Response.json({ generation: kept.generation, at: kept.at, ...(path === "/browse/retire" ? { closed: kept.stops } : {}) });
      }
      posted.push(body);
      const ran = body.steps.map((step) => {
        if (step.do !== "fill") return { do: step.do, ok: true };
        if (step.origin !== at) return { do: "fill", ok: false, reason: "origin mismatch" };
        if ({ 1: "username", 2: "password" }[step.ref] !== step.field) return { do: "fill", ok: false, reason: `that is not a ${step.field} box` };
        typed[step.ref] = step.value;
        return { do: "fill", ok: true };
      });
      return Response.json({ session: body.session ?? "bb-1", ran, page: { url: at, title: "", text: "", elements: [] } });
    },
  };
}

async function texStore({ clientId = "context_texts", userId = "user_a", at } = {}) {
  const raw = createMemoryStore();
  const id = newEntryId();
  await writeEntry(raw, KEYS, "ws_1", {
    id,
    meta: { name: "Netflix", sites: ["netflix.com"], people: ["user_a"], createdBy: "user_a", createdAt: 1, updatedAt: 1 },
    secret: { username: USERNAME, password: PASSWORD },
  });
  const store = withPrivacyAuthority(withServedTree(raw), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  store.actor = { workspaceId: "ws_1", userId, clientId, workspaceKind: "personal", role: "owner" };
  store.contexts = [{ current: true, kind: "personal" }];
  const shots = siteShots(at);
  store.env = { SITE_SHOTS: shots, GATEWAY_SECRET: SECRET };
  const session = { scope: "private", scopes: ["context:read", "context:write", "context:private"], workspaceId: "ws_1", actorUserId: userId, actorClientId: clientId, role: "owner" };
  return { store, id, shots, session, tools: (name, args) => callTexAction({ name, arguments: args }, store, session) };
}

const cloudflare = (origin = "https://www.netflix.com") => ({ origin, provider: "cloudflare", session: "cf-1", password_box: 2, holder: "h1" });
const leaks = (value) => JSON.stringify(value).includes(PASSWORD) || JSON.stringify(value).includes(USERNAME);

test("Tex's call types the login into its browser, and nothing it gets back holds it", async () => {
  const { id, shots, tools } = await texStore();
  const result = await tools("vault_type", { do: "fill_login", arguments: { entry: id, username_ref: 1, password_ref: 2 }, browser: cloudflare(), state: { used: 0 } });
  assert.notEqual(result.isError, true, JSON.stringify(result));
  assert.equal(shots.typed[1], USERNAME);
  assert.equal(shots.typed[2], PASSWORD);
  assert.equal(shots.posted[0].session, "cf-1");
  assert.equal(result._meta.vault.used, 1);
  assert.equal(leaks(result), false);
});

test("a model's call, Tex's included, is told there is no such tool, so no model reads the browser's sign-ins", async () => {
  const { store, id, shots, session } = await texStore();
  for (const args of [{ do: "jar_load" }, { do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: cloudflare() }]) {
    const result = await callToolForSession({ name: "vault_type", arguments: args }, store, session);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /unknown tool/);
  }
  assert.equal(shots.posted.length, 0);
});

test("another AI's connection is told there is no such tool, for a fill and for the jar", async () => {
  const { id, shots, tools, store } = await texStore({ clientId: "client_claude" });
  await store.put(JAR_KEY, "x");
  for (const args of [
    { do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: cloudflare() },
    { do: "jar_load" },
    { do: "saved_login_on", origin: "https://www.netflix.com" },
  ]) {
    const result = await tools("vault_type", args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /unknown tool: vault_type/);
  }
  assert.equal(shots.posted.length, 0);
});

test("a browser tag that is not this person's is refused, and nothing is typed", async () => {
  const { id, shots, tools } = await texStore();
  const theirs = await browserOwner({ GATEWAY_SECRET: SECRET }, "user_b");
  const refused = await tools("vault_type", { do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: { origin: "https://www.netflix.com", provider: "browserbase", owner: theirs } });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /their own browser/);
  assert.equal(shots.posted.length, 0);
  // Their own tag is typed into, by tag and lease, never a session Tex names.
  const mine = await browserOwner({ GATEWAY_SECRET: SECRET }, "user_a");
  const done = await tools("vault_type", { do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: { origin: "https://www.netflix.com", provider: "browserbase", owner: mine, holder: "h1" } });
  assert.notEqual(done.isError, true, JSON.stringify(done));
  assert.deepEqual({ ...shots.posted[0], steps: undefined }, { provider: "browserbase", owner: mine, holder: "h1", steps: undefined });
});

test("the site is checked against the login before anything is typed, and again by the browser", async () => {
  const { id, shots, tools } = await texStore({ at: "https://evil.example" });
  // Tex names another site than the login's: refused here, nothing posted.
  const wrong = await tools("vault_type", { do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: cloudflare("https://evil.example") });
  assert.equal(wrong.isError, true);
  assert.equal(shots.posted.length, 0);
  // Tex says netflix while the browser is elsewhere: the browser refuses at the keys.
  const lied = await tools("vault_type", { do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: cloudflare() });
  assert.equal(lied.isError, true);
  assert.deepEqual(shots.typed, {});
  assert.equal(leaks(lied), false);
  // A handle that is not an origin is refused before the vault is opened.
  const bad = await tools("vault_type", { do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: cloudflare("https://www.netflix.com/login") });
  assert.equal(bad.isError, true);
});

test("the question's fill cap holds across calls, the count handed back by the caller each time", async () => {
  const { id, shots, tools } = await texStore();
  let state = { used: 0 };
  for (let i = 0; i < MAX_FILLS_PER_TURN; i += 1) {
    const result = await tools("vault_type", { do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: cloudflare(), state });
    assert.notEqual(result.isError, true, JSON.stringify(result));
    state = { used: result._meta.vault.used };
  }
  const over = await tools("vault_type", { do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: cloudflare(), state });
  assert.equal(over.isError, true);
  assert.equal(shots.posted.length, MAX_FILLS_PER_TURN);
});

test("the browser's sign-ins are sealed by Context and come back only through the action", async () => {
  const { tools, store } = await texStore();
  const kept = { cookies: [{ name: "sid", value: "abc", domain: "netflix.com" }], storage: {} };
  assert.equal(JSON.parse((await tools("vault_type", { do: "jar_save", jar: kept })).content[0].text).ok, true);
  const raw = await (await store.get(JAR_KEY)).text();
  assert.equal(raw.includes("abc"), false, "sealed at rest");
  assert.deepEqual(JSON.parse((await tools("vault_type", { do: "jar_load" })).content[0].text).jar.cookies, kept.cookies);
  const savedOn = async (origin) => JSON.parse((await tools("vault_type", { do: "saved_login_on", origin })).content[0].text).saved;
  assert.equal(await savedOn("https://www.netflix.com"), true);
  assert.equal(await savedOn("https://elsewhere.example"), false);
  assert.equal(JSON.parse((await tools("vault_type", { do: "jar_forget" })).content[0].text).ok, true);
  assert.equal(JSON.parse((await tools("vault_type", { do: "jar_load" })).content[0].text).jar, null);
});
