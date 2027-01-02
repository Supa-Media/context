/**
 * AN AI CLIENT'S READ OF A SHOPIFY SHEET IS KEPT (`src/data/sync/sheetReads.js`), as every `read_note` already is,
 * under `.context/reads/` (`src/live/readLog.js`): who, the workspace, the path and the time, never a cell. Any other
 * sheet is not newly logged, and the hourly sync's own read of the sheet is nobody's read.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted. Counts are failing tests in this file.
 *
 *   session.js: `noteAgentActivity` without `recordSheetRead`                    1
 *   sheetReads.js: `isShopifySheet` answering yes for any about.md               1
 *
 * Fake names, paths and credentials only.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub } from "./controlPlaneStub.mjs";
import { callTool, createBucket, createLiveNamespace } from "./agentActivityFixtures.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { aboutSaysShopify, shopifyAboutPathOf } from "../src/data/sync/sheetReads.js";
import worker from "../src/index.js";
import { createWorkerCtx } from "./workerCtx.mjs";
import { readSheet } from "../src/data/sync/runParts.js";

const TOKEN = "cat_shopifysheetreads_owner_".padEnd(40, "0");
const CONSOLE = "cat_shopifysheetreads_console_".padEnd(40, "0");
const CUSTOMER_CODE = "c-5d1e8b70aa";
const ORDERS = "2-areas/data/shop/orders.csv";
const STRIPE = "2-areas/data/payments/orders.csv";
const CSV = `id:text,date:date,customer:text,total:number\n1001,2026-11-20,${CUSTOMER_CODE},42\n`;

const manifest =
  "---\nrole: privacy-manifest\nversion: 1\n---\n\n" +
  "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\nfolder_defaults:\n  index.md: team\n\nnote_overrides: {}\n```\n\n" +
  "<!-- END BRAIN PRIVACY RULES -->\n";

async function storedReads(bucket) {
  const keys = (await bucket.list({ prefix: ".context/reads/" })).objects.map((object) => object.key).filter((key) => /\/[^/]+\/.+\.json$/.test(key));
  return Promise.all(keys.map(async (key) => ({ key, text: await (await bucket.get(key)).text() })));
}

async function world() {
  const controlPlane = createControlPlaneStub();
  const restore = controlPlane.install();
  const bucket = createBucket();
  controlPlane.addWorkspace("ws_shopifyreads", "shopifyreads", {
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    status: "active",
    provider: "r2-binding",
    bindingName: "SHOP_BUCKET",
  });
  const all = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ accessToken: TOKEN, workspaceId: "ws_shopifyreads", role: "owner", scopes: all, clientId: "mcp_client_shopifyreads", clientName: "Claude", userId: "user_shopifyreads_owner" });
  await controlPlane.addGrant({ accessToken: CONSOLE, workspaceId: "ws_shopifyreads", role: "owner", scopes: all, clientId: "context_console", clientName: "Context", userId: "user_shopifyreads_owner" });
  bucket.seed("privacy.md", manifest);
  bucket.seed("index.md", "# front page");
  bucket.seed("2-areas/data/shop/about.md", "---\nsource: shopify\ndataset: orders\n---\n\n# Shop\n");
  bucket.seed(ORDERS, CSV);
  bucket.seed("2-areas/data/payments/about.md", "---\nsource: stripe\n---\n\n# Payments\n");
  bucket.seed(STRIPE, CSV);
  const env = {
    CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN,
    TEX_STORE: texStoreNamespace().namespace,
    GATEWAY_SECRET,
    NATIVE_BINDINGS: "SHOP_BUCKET",
    SHOP_BUCKET: bucket,
    PRESENCE_ROOM: createLiveNamespace(),
  };
  controlPlane.serveTreesFrom(env);
  notesOnObjects(controlPlane, env);
  return { env, bucket, restore };
}

test("an AI's read_sheet of a Shopify sheet is kept with who, workspace, path and time, and no cell", async () => {
  const { env, bucket, restore } = await world();
  try {
    const before = Date.now();
    const answer = await callTool(env, TOKEN, "read_sheet", { path: ORDERS });
    assert.match(answer, new RegExp(CUSTOMER_CODE));
    const reads = await storedReads(bucket);
    assert.equal(reads.length, 1);
    const record = JSON.parse(reads[0].text);
    assert.equal(record.path, ORDERS);
    assert.equal(record.tool, "read_sheet");
    assert.equal(record.actor_user_id, "user_shopifyreads_owner");
    assert.equal(record.actor_client_id, "mcp_client_shopifyreads");
    assert.equal(record.workspace_id, "ws_shopifyreads");
    assert.ok(Date.parse(record.at) >= before - 1000);
    assert.ok(!reads[0].text.includes(CUSTOMER_CODE) && !reads[0].text.includes("1001"));
  } finally {
    restore();
  }
});

test("another source's sheet, a refused read and the console's own read are not newly kept", async () => {
  const { env, bucket, restore } = await world();
  try {
    await callTool(env, TOKEN, "read_sheet", { path: STRIPE });
    await callTool(env, TOKEN, "read_sheet", { path: "2-areas/data/shop/missing.csv" });
    await callTool(env, TOKEN, "read_sheet", { path: "2-areas/data/shop/orders.csv", where: "not a list" });
    await callTool(env, CONSOLE, "read_sheet", { path: ORDERS });
    assert.deepEqual(await storedReads(bucket), []);
  } finally {
    restore();
  }
});

test("the hourly sync's own read of the sheet is nobody's read", async () => {
  const bucket = createBucket();
  bucket.seed("notes/n1.md", CSV);
  const store = { get: (key) => bucket.get(key), put: (...args) => bucket.put(...args), list: (options) => bucket.list(options) };
  const read = await readSheet(store, "notes/n1.md", ORDERS);
  assert.equal(read.sheet.rows.length, 1);
  assert.deepEqual(await storedReads(bucket), []);
});

test("what counts as a Shopify sheet", () => {
  assert.equal(shopifyAboutPathOf(ORDERS), "2-areas/data/shop/about.md");
  assert.equal(shopifyAboutPathOf("2-areas/data/shop/traffic.csv"), "2-areas/data/shop/about.md");
  assert.equal(shopifyAboutPathOf("2-areas/data/shop/refunds.csv"), null);
  assert.equal(shopifyAboutPathOf("2-areas/data/shop/orders.md"), null);
  assert.equal(aboutSaysShopify("---\nsource: shopify\n---\n"), true);
  assert.equal(aboutSaysShopify("---\nsource: stripe\n---\n\nsource: shopify\n"), false);
});

// The control plane's audit trail held these until 2026-12-31 (SUPA-93). Sabotage: `recordPersonSheetRead` dropped from
// `handleNoteRead` fails here.
test("a person opening a Shopify sheet in the app is kept apart from the AI reads, with no cell; a look or another sheet is not", async () => {
  const { env, bucket, restore } = await world();
  try {
    const open = async (body) => {
      const response = await worker.fetch(new Request("https://mcp.context.lc/files/read", { method: "POST", headers: { authorization: `Bearer ${CONSOLE}`, "content-type": "application/json" }, body: JSON.stringify(body) }), env, createWorkerCtx());
      assert.equal(response.status, 200);
      return await response.json();
    };
    assert.equal((await open({ path: ORDERS })).text, CSV);
    await open({ path: ORDERS, peek: true });
    await open({ path: STRIPE });
    const opens = async () => (await bucket.list({ prefix: ".context/sheet-opens/" })).objects.map((object) => object.key);
    for (let i = 0; i < 40 && (await opens()).length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    const keys = await opens();
    assert.equal(keys.length, 1, keys.join(", "));
    const text = await (await bucket.get(keys[0])).text();
    const record = JSON.parse(text);
    assert.deepEqual([record.path, record.tool, record.actor_user_id, record.workspace_id], [ORDERS, "app_open", "user_shopifyreads_owner", "ws_shopifyreads"]);
    assert.ok(!text.includes(CUSTOMER_CODE));
    assert.deepEqual(await storedReads(bucket), [], "never drawn as an AI's read");
  } finally {
    restore();
  }
});
