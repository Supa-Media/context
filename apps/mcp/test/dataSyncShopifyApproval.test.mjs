/**
 * One-click Shopify (`src/data/connect/shopifyApp.js`): an owner names their store, approves Context's public app on
 * Shopify's page, and comes back with a code the gateway trades for an expiring token, refreshed on each run and
 * kept sealed as it rotates. End to end through the worker over real workspace objects in memory.
 *
 * The properties with teeth: a return whose Shopify signature doesn't hold, whose state is somebody else's, stale, or
 * names another store, binds nothing; the code, tokens and refresh tokens are never answered, logged or kept outside
 * the seal; a refreshed token's new refresh token is kept before the run goes on; the privacy webhooks answer 200
 * only to Shopify's signature.
 *
 * Sabotage record (temporary local edits, reverted; the named case failed each time):
 * 1. `readShopifyReturn` skipping the hmac compare: "a return Shopify didn't sign binds nothing" fails.
 * 2. `finishShopify` skipping the store check: "a return for another store than the state names binds nothing" fails.
 * 3. `shopifyRunToken` not calling `rekey`: "a run refreshes the token and keeps the new refresh token sealed" fails.
 * 4. `shopifyWebhookResponse` answering 200 unchecked: "the privacy webhooks answer only Shopify's signature" fails.
 * 5. `redactMatcher` matching every row: "customers/redact strips that customer's rows…" fails (the other customer's
 *    code is blanked too).
 * 6. `shopifyForget` skipping its store check: "a webhook for another store touches nothing here" fails.
 * 7. `finishShopify` skipping the index write: "customers/redact strips…" and "app/uninstalled…" fail (no workspace
 *    is found for the store).
 * 8. `actOnWebhook` dropping the index on `customers/redact`: "shop/redact strips every row…" fails (its index is
 *    already empty).
 *
 * Installed from Shopify's side (`shopifyInstall.js`), the cases at the end of this file:
 * 9. `startInstall` skipping `readSignedShopifyQuery`: "a launch Shopify signed answers its approve page…" fails.
 * 10. `answerReturn` skipping the nonce compare: "…another browser's, another store's or a stale install binds
 *     nothing" fails.
 * 11. `answerReturn` treating a bad install state as Context's (`{context: true}`): the same case fails, and a stale
 *     install would reach `shopify_finish`.
 * 12. `pendingInstall` not deleting on take: "a pending install connects one workspace, once" fails (a second claim
 *     connects).
 * 13. `connect` accepting `traded` for any app: "the claim's token reaches only Shopify's source" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

import worker from "../src/index.js";
import { SYNC_EVERY_MS } from "../src/data/sync/object.js";
import { openConnection } from "../src/data/connect/seal.js";
import { readShopifyReturn, shopifyState, SHOPIFY_SCOPES } from "../src/data/connect/shopifyApp.js";
import { customerHash } from "../src/data/connect/shopify.js";
import { parseSheet } from "../src/sheets/csv.js";
import { shopIndexName } from "../src/data/sync/shopifyPrivacy.js";
import { createWorkerCtx } from "./workerCtx.mjs";
import { skip, noteId, NOW, world, send, dataObject, SECRET, roleOf } from "./dataSyncWorld.mjs";

const STORE = "test-store.myshopify.com";
const CLIENT_ID = "abcdef0123456789abcdef0123456789";
const CLIENT_SECRET = `fakeAppSecret${"Xy".repeat(10)}`;
const CODE = "oneTimeCode0123456789";
const TOKENS = ["shpat_firstFake", "shpat_secondFake", "shprt_firstFake", "shprt_secondFake"];
const ABOUT = `---\nsource: shopify\nname: "Shopify"\n---\n\nConnected by an owner.\n`;

async function withShopify(w, who) {
  w.env.SHOPIFY_DATA_CLIENT_ID = CLIENT_ID;
  w.env.SHOPIFY_DATA_CLIENT_SECRET = CLIENT_SECRET;
  w.env.APP_ORIGIN = "https://app.example.test";
  const ids = { about: noteId(50, who.pwid), orders: noteId(51, who.pwid), traffic: noteId(52, who.pwid) };
  who.object.store.rows.put([
    { id: `d-shop-${who.pwid}`, path: "data/shopify", kind: "folder", at: 10 },
    { id: `f-shop-${who.pwid}`, path: "data/shopify/about.md", kind: "file", at: 11, storageKey: `notes/${ids.about}.md`, noteId: ids.about, etag: "e-a" },
    { id: `f-orders-${who.pwid}`, path: "data/shopify/orders.csv", kind: "file", at: 12, storageKey: `files/${ids.orders}.csv`, noteId: ids.orders, etag: "e-o" },
    { id: `f-traffic-${who.pwid}`, path: "data/shopify/traffic.csv", kind: "file", at: 13, storageKey: `files/${ids.traffic}.csv`, noteId: ids.traffic, etag: "e-t" },
  ]);
  await who.object.store.objects.put(`notes/${ids.about}.md`, ABOUT);
  await who.bucket.put(`files/${ids.orders}.csv`, "");
  await who.bucket.put(`files/${ids.traffic}.csv`, "");
  return ids;
}

/** The store as it answers: the code trade, the refresh, the scopes, the shop, orders and traffic. */
function shop(w, { refreshStatus = 200, orders = [], scopes = SHOPIFY_SCOPES } = {}) {
  const seen = { trades: [], refreshes: [], tokens: [] };
  let minted = 0;
  w.net.answers.set(STORE, async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/admin/oauth/access_token") {
      const body = JSON.parse(String(init.body));
      if (body.client_id !== CLIENT_ID || body.client_secret !== CLIENT_SECRET) return Response.json({ error: "invalid_client" }, { status: 400 });
      if (body.grant_type === "refresh_token") {
        seen.refreshes.push(body.refresh_token);
        if (refreshStatus !== 200 || body.refresh_token !== TOKENS[2 + Math.min(minted - 1, 1)]) return Response.json({ error: "invalid_grant" }, { status: refreshStatus === 200 ? 400 : refreshStatus });
      } else {
        seen.trades.push(body);
        if (body.code !== CODE) return Response.json({ error: "invalid_request" }, { status: 400 });
      }
      const n = Math.min(minted, 1);
      minted += 1;
      return Response.json({ access_token: TOKENS[n], scope: SHOPIFY_SCOPES, expires_in: 3600, refresh_token: TOKENS[2 + n], refresh_token_expires_in: 7_776_000 });
    }
    const token = new Headers(init.headers).get("x-shopify-access-token");
    seen.tokens.push(token);
    if (!TOKENS.slice(0, 2).includes(token)) return Response.json({ errors: "Invalid API key or access token" }, { status: 401 });
    const { query } = JSON.parse(String(init.body));
    if (query.includes("accessScopes")) return Response.json({ data: { currentAppInstallation: { accessScopes: scopes.split(",").map((handle) => ({ handle })) } } });
    if (query.includes("shop {")) return Response.json({ data: { shop: { name: "Test store", currencyCode: "USD" } } });
    if (query.includes("shopifyqlQuery")) return Response.json({ data: { shopifyqlQuery: { parseErrors: [], tableData: { rows: [] } } } });
    return Response.json({ data: { orders: { nodes: orders, pageInfo: { hasNextPage: false, endCursor: null } } } });
  });
  return seen;
}

/** Shopify's return, signed as Shopify signs it, with the app's secret. */
function signedReturn(fields, secret = CLIENT_SECRET) {
  const pairs = Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1));
  const hmac = createHmac("sha256", secret).update(pairs.map(([k, v]) => `${k}=${v}`).join("&")).digest("hex");
  return `?${new URLSearchParams([...pairs, ["hmac", hmac]])}`;
}

async function startAndReturn(w, who, { store = STORE, tamper } = {}) {
  const started = await send(w, who, { workspaceId: who.pwid, op: "shopify_start", about: "data/shopify/about.md", store: "test-store" });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const url = new URL(started.body.url);
  const state = url.searchParams.get("state");
  const fields = { code: CODE, host: "YWRtaW4", shop: store, state, timestamp: String(Math.floor(Date.now() / 1000)) };
  let query = signedReturn(fields);
  if (tamper) query = tamper(query, fields);
  return { started, url, state, query };
}

const finish = (w, who, query) => send(w, who, { workspaceId: who.pwid, op: "shopify_finish", query });

async function logsOf(work) {
  const lines = [];
  const was = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...parts) => lines.push(parts.join(" "));
  try {
    return { result: await work(), lines };
  } finally {
    Object.assign(console, was);
  }
}

test("start answers the owner's store's approve page: read scopes only, the app's callback, a signed state", { skip }, async () => {
  const w = await world();
  await withShopify(w, w.alice);
  const { url, state } = await startAndReturn(w, w.alice);
  assert.equal(url.host, STORE);
  assert.equal(url.pathname, "/admin/oauth/authorize");
  assert.equal(url.searchParams.get("client_id"), CLIENT_ID);
  assert.equal(url.searchParams.get("scope"), SHOPIFY_SCOPES);
  assert.ok(SHOPIFY_SCOPES.split(",").every((scope) => scope.startsWith("read_")));
  // The approval page refuses a scope the app wasn't granted, so the ask is exactly the app's own config.
  const toml = readFileSync(new URL("../../../shopify.app.toml", import.meta.url), "utf8");
  assert.equal(SHOPIFY_SCOPES, /^scopes = "([^"]+)"$/m.exec(toml)?.[1]);
  assert.equal(url.searchParams.get("redirect_uri"), "https://app.example.test/data/shopify/callback");
  assert.equal(url.searchParams.has("grant_options[]"), false, "offline access, not one person's");
  assert.match(state, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const bad = await send(w, w.alice, { workspaceId: w.alice.pwid, op: "shopify_start", about: "data/shopify/about.md", store: "evil.example.com" });
  assert.equal(bad.status, 400);
});

test("an owner approves on Shopify and is connected: the code is traded, nothing secret is answered, logged or kept outside the seal", { skip }, async () => {
  const w = await world();
  const ids = await withShopify(w, w.alice);
  const seen = shop(w);
  const { query } = await startAndReturn(w, w.alice);
  const { result: done, lines } = await logsOf(() => finish(w, w.alice, query));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.armed, true);
  assert.equal(seen.trades.length, 1);
  assert.equal(seen.trades[0].expiring, 1, "an expiring token, as Shopify asks of public apps");
  const object = dataObject(w, "pAlice");
  for (const secret of [CODE, CLIENT_SECRET, ...TOKENS]) {
    assert.equal(JSON.stringify(done.body).includes(secret), false, secret);
    assert.equal(lines.some((line) => line.includes(secret)), false, `${secret} reached a log`);
    assert.equal(JSON.stringify([...object.storage.map.values()]).includes(secret), false, `${secret} kept in the clear`);
  }
  const kept = await openConnection(object.storage.map.get("connections").shopify.sealed, { secret: SECRET, workspaceId: "pAlice", app: "shopify" });
  assert.equal(kept.store, STORE);
  assert.equal(kept.refresh, TOKENS[2]);
  assert.ok(object.storage.map.get("sources")[ids.about]);
});

test("a return Shopify didn't sign binds nothing", { skip }, async () => {
  const w = await world();
  await withShopify(w, w.alice);
  const seen = shop(w);
  const { query } = await startAndReturn(w, w.alice, { tamper: (_q, fields) => signedReturn(fields, "not-the-app-secret-at-all") });
  const done = await finish(w, w.alice, query);
  assert.equal(done.status, 400);
  assert.equal(seen.trades.length, 0, "no code was traded");
  assert.equal(dataObject(w, "pAlice").storage.map.get("connections"), undefined);
  // A code swapped in after signing is caught the same way.
  const { query: swapped } = await startAndReturn(w, w.alice, { tamper: (q) => q.replace(`code=${CODE}`, "code=attackerCode0123") });
  assert.equal((await finish(w, w.alice, swapped)).status, 400);
});

test("a return for another store than the state names binds nothing", { skip }, async () => {
  const w = await world();
  await withShopify(w, w.alice);
  const seen = shop(w);
  const { query } = await startAndReturn(w, w.alice, { store: "other-store.myshopify.com" });
  const done = await finish(w, w.alice, query);
  assert.equal(done.status, 400);
  assert.match(done.body.message, /different store/);
  assert.equal(seen.trades.length, 0);
});

test("a state started by someone else, or gone stale, binds nothing; and only an owner starts or finishes", { skip }, async () => {
  const w = await world();
  const ids = await withShopify(w, w.alice);
  const seen = shop(w);
  const theirs = await shopifyState({ secret: SECRET, workspaceId: "pAlice", userId: "uMallory", noteId: ids.about, store: STORE, nowMs: Date.now() });
  const fields = { code: CODE, shop: STORE, state: theirs, timestamp: String(Math.floor(Date.now() / 1000)) };
  assert.equal((await finish(w, w.alice, signedReturn(fields))).status, 403);
  const stale = await shopifyState({ secret: SECRET, workspaceId: "pAlice", userId: "uAlice", noteId: ids.about, store: STORE, nowMs: Date.now() - 31 * 60_000 });
  assert.equal((await finish(w, w.alice, signedReturn({ ...fields, state: stale }))).status, 400);
  assert.equal(await readShopifyReturn({ app: { clientSecret: CLIENT_SECRET }, query: signedReturn({ ...fields, timestamp: String(Math.floor(Date.now() / 1000) - 2 * 86_400) }), nowMs: Date.now() }), null, "an old return");
  assert.equal(seen.trades.length, 0);
  await roleOf(w, w.alice, "editor");
  assert.equal((await send(w, w.alice, { workspaceId: w.alice.pwid, op: "shopify_start", about: "data/shopify/about.md", store: STORE })).status, 403);
});

test("a run refreshes the token and keeps the new refresh token sealed before it reads", { skip }, async () => {
  const w = await world();
  const ids = await withShopify(w, w.alice);
  const seen = shop(w);
  const { query } = await startAndReturn(w, w.alice);
  assert.equal((await finish(w, w.alice, query)).status, 200);
  const object = dataObject(w, "pAlice");
  await object.instance.alarm();
  assert.equal(object.storage.map.get("sources")[ids.about].last.outcome, "ok");
  assert.equal(seen.refreshes.length, 0, "a fresh token is used as it is");
  w.clock.now = NOW + SYNC_EVERY_MS;
  await object.instance.alarm();
  assert.deepEqual(seen.refreshes, [TOKENS[2]]);
  const kept = await openConnection(object.storage.map.get("connections").shopify.sealed, { secret: SECRET, workspaceId: "pAlice", app: "shopify" });
  assert.equal(kept.refresh, TOKENS[3], "the rotated refresh token is the one kept");
  assert.equal(kept.token, TOKENS[1]);
  assert.equal(seen.tokens.at(-1), TOKENS[1]);
  assert.equal(object.storage.map.get("sources")[ids.about].last.outcome, "ok");
});

test("a refresh Shopify refuses (uninstalled) stops the source until an owner connects again", { skip }, async () => {
  const w = await world();
  const ids = await withShopify(w, w.alice);
  shop(w);
  const { query } = await startAndReturn(w, w.alice);
  await finish(w, w.alice, query);
  const object = dataObject(w, "pAlice");
  await object.instance.alarm();
  shop(w, { refreshStatus: 401 });
  w.clock.now = NOW + SYNC_EVERY_MS;
  await object.instance.alarm();
  const source = object.storage.map.get("sources")[ids.about];
  assert.equal(source.stopped, true);
  assert.match(source.last.said, /no longer lets Context read this store/);
});

test("the privacy webhooks answer only Shopify's signature", async () => {
  const env = { SHOPIFY_DATA_CLIENT_ID: CLIENT_ID, SHOPIFY_DATA_CLIENT_SECRET: CLIENT_SECRET, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const body = JSON.stringify({ shop_domain: STORE, customer: { id: 7001, email: "jane@example.com" } });
  const signed = createHmac("sha256", CLIENT_SECRET).update(body).digest("base64");
  const hook = (hmac, method = "POST") =>
    worker.fetch(new Request("https://mcp.example.test/shopify/webhooks", { method, headers: { "x-shopify-hmac-sha256": hmac, "x-shopify-topic": "customers/redact", "content-type": "application/json" }, ...(method === "POST" ? { body } : {}) }), env, { waitUntil() {}, passThroughOnException() {} });
  const { result: good, lines } = await logsOf(() => hook(signed));
  assert.equal(good.status, 200);
  assert.equal(lines.some((line) => line.includes("jane@example.com") || line.includes("7001")), false, "nothing from the body is logged");
  assert.equal((await hook(createHmac("sha256", "wrong-secret-entirely").update(body).digest("base64"))).status, 401);
  assert.equal((await hook("")).status, 401);
  assert.equal((await hook(signed, "GET")).status, 405);
});

/** Three orders: two of customer 7001's, one of 7002's. */
const ORDERS = [7001, 7001, 7002].map((customer, i) => ({
  id: `gid://shopify/Order/${900 + i}`,
  name: `#${1900 + i}`,
  processedAt: "2026-11-24T15:00:00Z",
  createdAt: "2026-11-24T15:00:00Z",
  updatedAt: "2026-11-24T15:00:00Z",
  cancelledAt: null,
  test: false,
  displayFinancialStatus: "PAID",
  sourceName: "web",
  currencyCode: "USD",
  currentSubtotalLineItemsQuantity: 1,
  totalPriceSet: { shopMoney: { amount: "50.00" } },
  totalDiscountsSet: { shopMoney: { amount: "0.00" } },
  totalRefundedSet: { shopMoney: { amount: "0.00" } },
  customer: { id: `gid://shopify/Customer/${customer}` },
  customerJourneySummary: { customerOrderIndex: i + 1, firstVisit: { source: "instagram" } },
}));

/** Alice connected through the app, with the three orders synced into her sheet. */
async function connectedWithOrders() {
  const w = await world();
  w.env.CONTROL_PLANE_URL = "https://control.invalid";
  const ids = await withShopify(w, w.alice);
  shop(w, { orders: ORDERS });
  const { query } = await startAndReturn(w, w.alice);
  assert.equal((await finish(w, w.alice, query)).status, 200);
  const object = dataObject(w, "pAlice");
  await object.instance.alarm();
  const rows = await ordersOf(w, ids);
  assert.equal(rows.length, 3);
  return { w, ids, object };
}

async function ordersOf(w, ids) {
  const body = await w.alice.bucket.get(`files/${ids.orders}.csv`);
  return parseSheet(await body.text()).rows;
}

/** A webhook as Shopify sends it, signed with the app's secret unless `hmac` says otherwise. */
function webhook(w, topic, payload, { hmac } = {}) {
  const body = JSON.stringify(payload);
  const signed = hmac ?? createHmac("sha256", CLIENT_SECRET).update(body).digest("base64");
  return worker.fetch(new Request("https://mcp.example.test/shopify/webhooks", { method: "POST", headers: { "x-shopify-hmac-sha256": signed, "x-shopify-topic": topic, "x-shopify-shop-domain": payload.shop_domain ?? payload.myshopify_domain ?? "", "content-type": "application/json" }, body }), w.env, createWorkerCtx());
}

const PERSON = ["customer", "order_index", "returning", "first_source"];
const blank = (row) => PERSON.every((column) => String(row[column] ?? "") === "");

test("an approval records the workspace in its store's index, and nothing else there", { skip }, async () => {
  const { w } = await connectedWithOrders();
  const index = w.data.objects.get(shopIndexName(STORE));
  assert.ok(index, "the store's index object");
  assert.deepEqual(index.storage.map.get("workspaces"), ["pAlice"]);
  assert.deepEqual([...index.storage.map.keys()].sort(), ["index", "workspaces"]);
  for (const secret of [CODE, CLIENT_SECRET, ...TOKENS]) assert.equal(JSON.stringify([...index.storage.map.values()]).includes(secret), false);
  // The index is never a workspace's object, nor a workspace's object an index.
  const asWorkspace = await index.fetch("https://data-sync.internal/", { method: "POST", body: JSON.stringify({ op: "status", workspaceId: "pAlice", noteIds: [noteId(50, "pAlice")] }) });
  assert.equal(asWorkspace.status, 403);
  const asIndex = await dataObject(w, "pAlice").fetch("https://data-sync.internal/", { method: "POST", body: JSON.stringify({ op: "shop_index_list", store: STORE }) });
  assert.equal((await asIndex.json()).error, "wrong_workspace");
});

test("customers/data_request is acknowledged and changes nothing; nothing from the payload is logged", { skip }, async () => {
  const { w, ids } = await connectedWithOrders();
  const before = await ordersOf(w, ids);
  const { result, lines } = await logsOf(() => webhook(w, "customers/data_request", { shop_domain: STORE, customer: { id: 7001, email: "jane@example.com", phone: "+15550100" }, orders_requested: [900] }));
  assert.equal(result.status, 200);
  assert.deepEqual(await ordersOf(w, ids), before);
  assert.equal(lines.some((line) => /jane@example\.com|7001|\+15550100/.test(line)), false);
});

test("customers/redact strips that customer's rows in the store's workspace and leaves the sale and everyone else", { skip }, async () => {
  const { w, ids } = await connectedWithOrders();
  const code = await customerHash(STORE, "gid://shopify/Customer/7001");
  const other = await customerHash(STORE, "gid://shopify/Customer/7002");
  assert.equal((await ordersOf(w, ids)).filter((row) => row.customer === code).length, 2);
  const { result, lines } = await logsOf(() => webhook(w, "customers/redact", { shop_id: 1, shop_domain: STORE, customer: { id: 7001, email: "jane@example.com", phone: "+15550100" }, orders_to_redact: [900] }));
  assert.equal(result.status, 200);
  const rows = await ordersOf(w, ids);
  const byId = Object.fromEntries(rows.map((row) => [String(row.id), row]));
  assert.ok(blank(byId["900"]) && blank(byId["901"]), "both of 7001's orders lose what ties them to a person");
  assert.equal(byId["902"].customer, other, "another customer's row is untouched");
  assert.equal(String(byId["902"].first_source), "instagram");
  assert.equal(rows.length, 3, "no sale is deleted");
  assert.equal(String(byId["900"].total), "50", "the store owner's own figures stay");
  assert.equal(lines.some((line) => /jane@example\.com|7001|\+15550100|instagram/.test(line) || line.includes(code)), false, "nothing from the payload or the sheet is logged");
  // The connection is untouched: a customer's redact is not an uninstall.
  assert.ok(dataObject(w, "pAlice").storage.map.get("connections").shopify);
});

test("a webhook for another store touches nothing here, and a bad signature changes nothing", { skip }, async () => {
  const { w, ids, object } = await connectedWithOrders();
  const before = await ordersOf(w, ids);
  for (const topic of ["customers/redact", "app/uninstalled", "shop/redact"]) {
    assert.equal((await webhook(w, topic, { shop_domain: "other-store.myshopify.com", myshopify_domain: "other-store.myshopify.com", customer: { id: 7001 }, orders_to_redact: [900] })).status, 200);
    assert.equal((await webhook(w, topic, { shop_domain: STORE, customer: { id: 7001 }, orders_to_redact: [900] }, { hmac: createHmac("sha256", "not-the-app-secret").update("{}").digest("base64") })).status, 401);
  }
  assert.deepEqual(await ordersOf(w, ids), before);
  assert.ok(object.storage.map.get("connections").shopify, "the connection is kept");
  assert.notEqual(object.storage.map.get("sources")[ids.about].stopped, true);
  // Even a workspace wrongly named in another store's index keeps a connection made for its own store.
  const forget = await object.fetch("https://data-sync.internal/", { method: "POST", body: JSON.stringify({ op: "shopify_forget", workspaceId: "pAlice", store: "other-store.myshopify.com" }) });
  assert.deepEqual(await forget.json(), { forgot: false });
  assert.ok(object.storage.map.get("connections").shopify);
});

test("app/uninstalled forgets the store's token and stops its source; the sheet stays the owner's", { skip }, async () => {
  const { w, ids, object } = await connectedWithOrders();
  const before = await ordersOf(w, ids);
  const { result, lines } = await logsOf(() => webhook(w, "app/uninstalled", { id: 1, name: "Test store", email: "owner@example.com", myshopify_domain: STORE }));
  assert.equal(result.status, 200);
  assert.equal(object.storage.map.get("connections").shopify, undefined, "the sealed token is gone");
  const source = object.storage.map.get("sources")[ids.about];
  assert.equal(source.stopped, true);
  assert.match(source.last.said, /removed from the Shopify store/);
  assert.deepEqual(await ordersOf(w, ids), before);
  assert.equal(lines.some((line) => line.includes("owner@example.com")), false);
  assert.deepEqual(w.data.objects.get(shopIndexName(STORE)).storage.map.get("workspaces"), ["pAlice"], "kept for shop/redact");
});

test("shop/redact strips every row of the store's sheets, forgets the token and drops the store's index", { skip }, async () => {
  const { w, ids, object } = await connectedWithOrders();
  // A customer's redact and the uninstall come first; neither drops the index shop/redact still needs.
  assert.equal((await webhook(w, "customers/redact", { shop_domain: STORE, customer: { id: 7002 }, orders_to_redact: [] })).status, 200);
  assert.equal((await webhook(w, "app/uninstalled", { myshopify_domain: STORE })).status, 200);
  const { result } = await logsOf(() => webhook(w, "shop/redact", { shop_id: 1, shop_domain: STORE }));
  assert.equal(result.status, 200);
  const rows = await ordersOf(w, ids);
  assert.equal(rows.length, 3);
  assert.ok(rows.every(blank), "no row keeps a customer's code");
  assert.equal(object.storage.map.get("connections").shopify, undefined);
  assert.equal(w.data.objects.get(shopIndexName(STORE)).storage.map.get("workspaces"), undefined);
  // Sent again (Shopify retries), it still answers 200 and finds nothing to do.
  assert.equal((await webhook(w, "shop/redact", { shop_id: 1, shop_domain: STORE })).status, 200);
});

// ---- Installed from Shopify's side: the App Store's or the admin's Install, no Context state (`shopifyInstall.js`).

const NONCE = "tabNonce0123456789abcdefghijklmnopqrstuv";
const OTHER_NONCE = "otherTab0123456789abcdefghijklmnopqrstuv";

const publicCall = async (w, path, body) => {
  const response = await worker.fetch(new Request(`https://gateway.test${path}`, { method: "POST", headers: { "content-type": "application/json", origin: "https://app.example.test" }, body: JSON.stringify(body) }), w.env, createWorkerCtx());
  return { status: response.status, body: await response.json() };
};

/** Shopify opening the app's URL after an install, signed as Shopify signs it. */
const launchQuery = (fields = {}, secret) => signedReturn({ host: "YWRtaW4", shop: STORE, timestamp: String(Math.floor(Date.now() / 1000)), ...fields }, secret).slice(1);

/** The launch, then the approve page's return with Shopify's code: `{installed, state, query}`. */
async function installAndReturn(w, { nonce = NONCE, store = STORE, secret } = {}) {
  const installed = await publicCall(w, "/shopify/install", { query: launchQuery(), nonce });
  assert.equal(installed.status, 200, JSON.stringify(installed.body));
  const state = new URL(installed.body.url).searchParams.get("state");
  const query = signedReturn({ code: CODE, host: "YWRtaW4", shop: store, state, timestamp: String(Math.floor(Date.now() / 1000)) }, secret).slice(1);
  return { installed, state, query };
}

const claim = (w, who, pending, about = "data/shopify/about.md") => send(w, who, { workspaceId: who.pwid, op: "shopify_claim", about, pending });

test("a launch Shopify signed answers its approve page, full page, with an install state; anything else is refused", { skip }, async () => {
  const w = await world();
  await withShopify(w, w.alice);
  const { installed, state } = await installAndReturn(w);
  const url = new URL(installed.body.url);
  assert.equal(url.host, STORE);
  assert.equal(url.pathname, "/admin/oauth/authorize");
  assert.equal(url.searchParams.get("scope"), SHOPIFY_SCOPES);
  assert.equal(url.searchParams.get("redirect_uri"), "https://app.example.test/data/shopify/callback");
  assert.equal(state.includes(NONCE), false, "the nonce itself never leaves the tab");
  assert.equal((await publicCall(w, "/shopify/install", { query: launchQuery({}, "not-the-app-secret-at-all"), nonce: NONCE })).status, 400);
  assert.equal((await publicCall(w, "/shopify/install", { query: launchQuery({ shop: "evil.example.com" }), nonce: NONCE })).status, 400);
  assert.equal((await publicCall(w, "/shopify/install", { query: launchQuery(), nonce: "short" })).status, 400);
  assert.equal((await publicCall(w, "/shopify/install", { query: launchQuery({ timestamp: String(Math.floor(Date.now() / 1000) - 2 * 86_400) }), nonce: NONCE })).status, 400);
});

test("installed from Shopify: the code is traded at once, the page holds only a pending install, and an owner's claim connects it", { skip }, async () => {
  const w = await world();
  const ids = await withShopify(w, w.alice);
  const seen = shop(w);
  const { query } = await installAndReturn(w);
  const { result: back, lines } = await logsOf(() => publicCall(w, "/shopify/return", { query, nonce: NONCE }));
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.store, STORE);
  assert.equal(typeof back.body.pending, "string");
  assert.equal(seen.trades.length, 1, "traded as soon as Shopify's signature held");
  const index = w.data.objects.get(shopIndexName(STORE));
  for (const secret of [CODE, CLIENT_SECRET, NONCE, ...TOKENS]) {
    assert.equal(JSON.stringify(back.body).includes(secret), false, `${secret} reached the page`);
    assert.equal(lines.some((line) => line.includes(secret)), false, `${secret} reached a log`);
    assert.equal(JSON.stringify([...index.storage.map.values()]).includes(secret), false, `${secret} kept in the clear`);
  }
  // Nothing is connected until an owner, signed in, claims it into a source of theirs.
  assert.equal(dataObject(w, "pAlice")?.storage.map.get("connections"), undefined);
  const { result: done, lines: claimLines } = await logsOf(() => claim(w, w.alice, back.body.pending));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.armed, true);
  assert.equal(seen.trades.length, 1, "the claim trades nothing again");
  for (const secret of [CODE, CLIENT_SECRET, ...TOKENS]) assert.equal(claimLines.some((line) => line.includes(secret)), false, `${secret} reached a log`);
  const object = dataObject(w, "pAlice");
  const kept = await openConnection(object.storage.map.get("connections").shopify.sealed, { secret: SECRET, workspaceId: "pAlice", app: "shopify" });
  assert.equal(kept.store, STORE);
  assert.equal(kept.refresh, TOKENS[2]);
  assert.ok(object.storage.map.get("sources")[ids.about]);
  // The store's index found the workspace, and keeps nothing of the install once it was claimed.
  assert.deepEqual(index.storage.map.get("workspaces"), ["pAlice"]);
  assert.deepEqual([...index.storage.map.keys()].sort(), ["index", "workspaces"]);
});

test("a pending install connects one workspace, once; only an owner claims it, into a Shopify source", { skip }, async () => {
  const w = await world();
  await withShopify(w, w.alice);
  shop(w);
  const { query } = await installAndReturn(w);
  const { body } = await publicCall(w, "/shopify/return", { query, nonce: NONCE });
  assert.equal((await claim(w, w.alice, body.pending, "data/status/about.md")).status, 400, "not a Shopify source");
  // A forgery that always changes the MAC itself. Changing the last character instead is flaky: it carries 2 unused
  // bits, so `xx` decodes to the same bytes as a signature ending in `xw` (about 1 run in 1,000), and the real one is let in.
  const [pendingBody, pendingMac] = body.pending.split(".");
  const mid = Math.floor(pendingMac.length / 2);
  const forgedMac = `${pendingMac.slice(0, mid)}${pendingMac[mid] === "A" ? "B" : "A"}${pendingMac.slice(mid + 1)}`;
  const forged = `${pendingBody}.${forgedMac}`;
  assert.notEqual(forged, body.pending, "the forgery differs from the pending install");
  assert.equal(Buffer.from(forgedMac, "base64url").equals(Buffer.from(pendingMac, "base64url")), false, "the forgery's MAC decodes to different bytes");
  assert.equal((await claim(w, w.alice, forged)).status, 400, "a forged pending install");
  assert.equal((await claim(w, w.alice, body.pending)).status, 200);
  const again = await claim(w, w.alice, body.pending);
  assert.equal(again.status, 400, "taken already");
  assert.match(again.body.message, /expired/);
  // A fresh install, and an editor: refused before anything is taken.
  const { query: second } = await installAndReturn(w);
  const fresh = await publicCall(w, "/shopify/return", { query: second, nonce: NONCE });
  await roleOf(w, w.alice, "editor");
  assert.equal((await claim(w, w.alice, fresh.body.pending)).status, 403, "an editor can't connect");
  assert.ok(w.data.objects.get(shopIndexName(STORE)).storage.map.get("pending"), "the editor took nothing");
});

test("the claim's token reaches only Shopify's source", { skip }, async () => {
  const w = await world();
  const ids = await withShopify(w, w.alice);
  const object = dataObject(w, "pAlice") ?? (await send(w, w.alice, { workspaceId: w.alice.pwid, op: "status", about: ["data/shopify/about.md"] }), dataObject(w, "pAlice"));
  const traded = { store: STORE, token: TOKENS[0], oauth: true, scope: SHOPIFY_SCOPES };
  const asked = (fields) => object.fetch("https://data-sync.internal/", { method: "POST", body: JSON.stringify({ op: "connect", workspaceId: "pAlice", noteId: ids.about, armedBy: "uAlice", ...fields }) }).then((r) => r.json());
  assert.equal((await asked({ app: "stripe", traded, account: STORE })).error, "bad_call");
  assert.equal((await asked({ app: "shopify", traded, account: "other-store.myshopify.com" })).error, "bad_call");
  assert.equal((await asked({ app: "shopify", traded: { ...traded, oauth: false }, account: STORE })).error, "bad_call");
  assert.equal((await asked({ app: "shopify", traded, account: STORE, code: CODE })).error, "bad_call");
});

test("installed from Shopify: a return Shopify didn't sign, another browser's, another store's or a stale install binds nothing", { skip }, async () => {
  const w = await world();
  await withShopify(w, w.alice);
  const seen = shop(w);
  const unsigned = await installAndReturn(w, { secret: "not-the-app-secret-at-all" });
  assert.equal((await publicCall(w, "/shopify/return", { query: unsigned.query, nonce: NONCE })).status, 400);
  const { query } = await installAndReturn(w);
  assert.equal((await publicCall(w, "/shopify/return", { query: query.replace(`code=${CODE}`, "code=attackerCode0123"), nonce: NONCE })).status, 400, "a code swapped in after signing");
  const elsewhere = await publicCall(w, "/shopify/return", { query, nonce: OTHER_NONCE });
  assert.equal(elsewhere.status, 400);
  assert.match(elsewhere.body.message, /another browser/);
  assert.equal((await publicCall(w, "/shopify/return", { query })).status, 400, "no nonce at all");
  const { query: otherStore } = await installAndReturn(w, { store: "other-store.myshopify.com" });
  assert.equal((await publicCall(w, "/shopify/return", { query: otherStore, nonce: NONCE })).status, 400);
  const realNow = Date.now;
  const { query: later } = await installAndReturn(w);
  Date.now = () => realNow() + 11 * 60_000;
  try {
    const stale = await publicCall(w, "/shopify/return", { query: later, nonce: NONCE });
    assert.equal(stale.status, 400);
    assert.match(stale.body.message, /expired/);
  } finally {
    Date.now = realNow;
  }
  assert.equal(seen.trades.length, 0, "no code was traded");
  assert.equal(w.data.objects.get(shopIndexName(STORE))?.storage.map.get("pending"), undefined);
  assert.equal(dataObject(w, "pAlice")?.storage.map.get("connections"), undefined);
});

test("installed from Shopify: a store that hands back a token that can write is refused, and nothing is kept", { skip }, async () => {
  const w = await world();
  await withShopify(w, w.alice);
  shop(w, { scopes: `${SHOPIFY_SCOPES},write_orders` });
  const { query } = await installAndReturn(w);
  const back = await publicCall(w, "/shopify/return", { query, nonce: NONCE });
  assert.equal(back.status, 400);
  assert.match(back.body.message, /read scopes only/);
  assert.equal(back.body.pending, undefined);
  assert.equal(w.data.objects.get(shopIndexName(STORE))?.storage.map.get("pending"), undefined);
});

test("a Context state is never an install: the return trades nothing and says so, and shopify_finish still checks it strictly", { skip }, async () => {
  const w = await world();
  const ids = await withShopify(w, w.alice);
  const seen = shop(w);
  const { query } = await startAndReturn(w, w.alice);
  const back = await publicCall(w, "/shopify/return", { query: query.slice(1) });
  assert.deepEqual(back.body, { context: true });
  assert.equal(seen.trades.length, 0);
  // A bad Context state is refused by the owner's finish, as before, and the public return never made it an install.
  const stale = await shopifyState({ secret: SECRET, workspaceId: "pAlice", userId: "uAlice", noteId: ids.about, store: STORE, nowMs: Date.now() - 31 * 60_000 });
  const staleQuery = signedReturn({ code: CODE, shop: STORE, state: stale, timestamp: String(Math.floor(Date.now() / 1000)) });
  assert.deepEqual((await publicCall(w, "/shopify/return", { query: staleQuery.slice(1), nonce: NONCE })).body, { context: true });
  assert.equal((await finish(w, w.alice, staleQuery)).status, 400);
  // And an install's state handed to the Context finish is not a Context state.
  const installed = await installAndReturn(w);
  assert.equal((await finish(w, w.alice, `?${installed.query}`)).status, 400);
  assert.equal(seen.trades.length, 0);
  // The Context-first connect, full page now, still finishes with its own signed state.
  assert.equal((await finish(w, w.alice, query)).status, 200);
  assert.equal(seen.trades.length, 1);
});
