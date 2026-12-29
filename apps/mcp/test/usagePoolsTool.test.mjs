/**
 * `usage_pools` (`src/tools/usagePools.js`, SUPA-240) through the gateway's own door (`manage`), and what an applied plan
 * does to a bot's run through the real gate (`usagePools/runnerPlan.js`). Synthetic pools and logins only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONTROL_PLANE_ORIGIN, DESCRIPTOR, GATEWAY_SECRET, PRIVACY_MANIFEST, S3_ENDPOINT,
  createControlPlaneStub, createD1Backend, createS3Backend, createWorkerCtx, s3Binding, worker,
} from "./searchProjection/fixtures.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { saveEnvironmentClaude, saveEnvironmentCodex, restEnvironmentAccount } from "../src/botRunner/environmentSignIns.js";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { probeCandidate, toolUsagePools } from "../src/tools/usagePools.js";
import { callTool } from "../src/tools/dispatch.js";
import { loadPrivacyState } from "../src/privacy/state.js";
import { APPLIED_KEY, inForce, readApplied, writeApplied } from "../src/usagePools/record.js";
import { applyPlan, USAGE_CHANGES } from "../src/usagePools/actions.js";
import { USAGE_FLAG, orderForPlan } from "../src/usagePools/runnerPlan.js";
import { USAGE_SHEET_PATH, emptyUsage, readUsageSheet, writeUsageSheet } from "../src/usagePools/sheet.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { saveCredential } from "../src/botRunner/credential.js";
import { loginWorld, CLAUDE } from "./loginOutWorld.mjs";

const WS = "workspace1";
const RESET = new Date(Date.now() + 3 * 86_400_000).toISOString();
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const TOKENS = { owner: `cat_usage_${"0".repeat(28)}`, member: `cat_usage_m_${"0".repeat(26)}`, unflagged: `cat_usage_u_${"0".repeat(26)}` };
const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

async function setUp() {
  const s3 = createS3Backend(S3_ENDPOINT);
  const d1 = createD1Backend();
  const controlPlane = createControlPlaneStub();
  const restores = [s3.install(), d1.install(), controlPlane.install()];
  controlPlane.serveTreesFrom(null, { s3 });
  controlPlane.addWorkspace("ws_usage", "usage", s3Binding("usage-bucket", { ...DESCRIPTOR, state: "ready" }));
  const grant = (accessToken, more) => controlPlane.addGrant({
    accessToken, workspaceId: "ws_usage", role: "owner", scopes: ["context:read", "context:write", "context:private"], clientId: "mcp_client_usage", userId: "user_nora", flags: [USAGE_FLAG], ...more,
  });
  await grant(TOKENS.owner);
  await grant(TOKENS.member, { role: "editor", userId: "user_lin", clientId: "mcp_client_lin" });
  await grant(TOKENS.unflagged, { flags: [], clientId: "mcp_client_off" });
  const bucket = s3.bucketFor("usage-bucket");
  bucket.set("privacy.md", { body: PRIVACY_MANIFEST, etag: "p0" });
  return {
    bucket,
    controlPlane,
    restore: () => {
      for (const restore of restores.reverse()) restore();
      d1.close();
    },
  };
}

const ENV = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

async function pools(args, token = TOKENS.owner) {
  const harness = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://gateway.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "manage", arguments: { action: "usage_pools", args } } }),
    }),
    ENV,
    harness.ctx,
  );
  const body = await response.json();
  await harness.settle();
  return body.result;
}

async function ok(args) {
  const result = await pools(args);
  assert.ok(!result.isError, textOf(result));
  return textOf(result);
}

const sheetIn = (bucket) => bucket.get(USAGE_SHEET_PATH);

test("with the flag off, or from someone who is not an owner, nothing is written", async () => {
  const { bucket, restore } = await setUp();
  try {
    const off = await pools({ op: "kill", on: true }, TOKENS.unflagged);
    assert.equal(off.isError, true);
    assert.match(textOf(off), /finance\.usage-pools/);
    const editor = await pools({ op: "kill", on: true }, TOKENS.member);
    assert.equal(editor.isError, true);
    assert.match(textOf(editor), /Finance's/);
    assert.equal(sheetIn(bucket), undefined);
  } finally {
    restore();
  }
});

test("pools, ratings and readings are saved, planned and listed through manage", async () => {
  const { bucket, restore } = await setUp();
  try {
    await ok({ op: "set", pool: { id: "claude-main", harness: "claude-code", account: "account-1", models: ["opus"], bots: ["ledger"] } });
    await ok({ op: "set", pool: { id: "codex-pro", harness: "codex", account: "account-1", models: ["astra"], bots: ["ledger"] } });
    await ok({ op: "rate", bot: "ledger", model: "opus" });
    await ok({ op: "rate", bot: "ledger", model: "astra" });
    await ok({ op: "read", pool: "claude-main", window: "week", left_percent: 2, reset_at: RESET, points_per_hour: 1 });
    await ok({ op: "read", pool: "codex-pro", window: "week", left_percent: 90, reset_at: RESET, points_per_hour: 0.1 });
    const { plan, alerts } = JSON.parse((await ok({ op: "plan" })).split("\n")[0]);
    assert.equal(plan.recommendations[0].choice.poolId, "codex-pro");
    assert.ok(alerts.some((line) => line.startsWith("claude-main: runs out")));
    const whatIf = JSON.parse((await ok({ op: "what_if", changes: [{ pool: "codex-pro", window: "week", points_per_hour: 50 }] })).split("\n")[0]);
    assert.equal(whatIf.scenario.pools.find((each) => each.id === "codex-pro").pace[0].runsOutEarly, true);
    assert.equal(JSON.parse((await ok({ op: "list" })).split("\n")[0]).pools.length, 2);
    const { state } = readUsageSheet(sheetIn(bucket).body);
    assert.deepEqual([state.pools.length, state.ratings.length, state.pools[0].windows[0].pointsPerHour], [2, 2, 1]);
    // No card ranks a harness for this bot here, so the probe fails and nothing is assigned.
    const applied = JSON.parse((await ok({ op: "apply" })).split("\n")[0]);
    assert.deepEqual([applied.applied, applied.skipped[0].bot], [[], "ledger"]);
  } finally {
    restore();
  }
});

test("a broken sheet is told and never written over", async () => {
  const { bucket, restore } = await setUp();
  try {
    bucket.set(USAGE_SHEET_PATH, { body: "type,id\npool,a,extra\n", etag: "broken" });
    const result = await pools({ op: "kill", on: true });
    assert.equal(result.isError, true);
    assert.equal(sheetIn(bucket).body, "type,id\npool,a,extra\n");
  } finally {
    restore();
  }
});

/** The pure changes, applied in order to empty state. */
function changed(steps, state = emptyUsage(), now = Date.now()) {
  for (const [op, args] of steps) {
    const next = USAGE_CHANGES[op](state, args, { now });
    assert.equal(next.error, undefined, next.error);
    state = next.state;
  }
  return state;
}

test("a rate is measured only from two readings an hour apart before one reset", () => {
  const first = changed([["set", { pool: { id: "a", harness: "codex", models: ["astra"] } }], ["read", { pool: "a", window: "week", left_percent: 80, reset_at: RESET }]]);
  assert.equal(first.pools[0].windows[0].pointsPerHour, null);
  const [window] = changed([["read", { pool: "a", window: "week", left_percent: 76, metered_usd: 92 }]], first, Date.now() + 2 * 3_600_000).pools[0].windows;
  assert.ok(Math.abs(window.pointsPerHour - 2) < 0.01);
  assert.equal(window.rateSource, "measured");
  assert.equal(window.dollarsPerPoint, 23);
});

test("a failed probe or the kill switch assigns nothing", async () => {
  const state = changed([
    ["set", { pool: { id: "a", harness: "codex", models: ["astra"], bots: ["ledger"] } }],
    ["rate", { bot: "ledger", model: "astra" }],
    ["read", { pool: "a", window: "week", left_percent: 90, reset_at: RESET, points_per_hour: 0.1 }],
  ]);
  const at = { now: Date.now(), by: "user_nora" };
  assert.deepEqual((await applyPlan(state, {}, { ...at, probe: async () => false })).state.assignments, []);
  assert.deepEqual((await applyPlan({ ...state, kill: true }, {}, { ...at, probe: async () => true })).state.assignments, []);
  assert.equal((await applyPlan(state, {}, { ...at, probe: async () => true })).state.assignments.length, 1);
});

test("a plan never steps a bot down to a lower-ranked model", async () => {
  const state = changed([
    ["set", { pool: { id: "low", harness: "codex", models: ["small"], free: true, bots: ["ledger"] } }],
    ["set", { pool: { id: "top", harness: "claude-code", models: ["big"], bots: ["ledger"] } }],
    ["rate", { bot: "ledger", model: "small", rank: 3 }],
    ["rate", { bot: "ledger", model: "big", rank: 1 }],
    ["read", { pool: "low", window: "week", left_percent: 90, reset_at: RESET, points_per_hour: 0.1 }],
    ["read", { pool: "top", window: "week", left_percent: 90, reset_at: RESET, points_per_hour: 0.1 }],
  ]);
  const applied = await applyPlan(state, {}, { now: Date.now(), by: "user_nora", probe: async () => true });
  assert.deepEqual(applied.state.assignments, []);
  assert.match(applied.said, /steps down/);
});

test("a card that pays per token keeps its own harness order and model", () => {
  const card = { harness: "claude-code", billing: "anthropic-key", model: "claude-haiku-5-5" };
  const assignment = { harness: "claude-code", account: "account-1", model: "claude-opus-5-6" };
  assert.deepEqual(orderForPlan({ order: [card], primary: card, assignment }), { order: [card], primary: card, prefer: null });
});

/* ------------------------------ through the gate ------------------------------ */

function world() {
  const store = createMemoryStore();
  store.encryptionKey = KEYS;
  store.actor = { userId: "user_nora", workspaceId: WS, name: "@nora" };
  return store;
}

const claudeToken = (label) => `sk-ant-oat01-${label}-` + "c".repeat(40);
const EXP = Math.floor(Date.now() / 1000) + 86400;
const jwt = (label) => `${[{ alg: "none" }, { exp: EXP, label }].map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".")}.synthetic-signature`;
const chat = (label) => ({ access_token: jwt(label), refresh_token: `rt-${label}-` + "f".repeat(30), account_id: `acct-${label}` });
const PROPS = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", environment: "web", fallbacks: ["claude", "codex"] };

async function house() {
  const store = world();
  await saveEnvironmentClaude(store, "web", claudeToken("one"));
  await saveEnvironmentClaude(store, "web", claudeToken("two"));
  await saveEnvironmentCodex(store, "web", chat("shared"));
  return store;
}

async function start(store, { flags = [USAGE_FLAG], body = {}, props = PROPS } = {}) {
  const original = console.log;
  console.log = () => {};
  try {
    const response = await serveRunnerGate(
      new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", spentUsd: 0, raisedUsd: 0, inject: true, codex: true, ...body }) }),
      { CONTEXT_BOT_RUNNER: "on", PUBLIC_ORIGIN: "https://mcp.example.invalid", BOT_RUNNER: { fetch: async (_url, init) => Response.json({ accounts: [{ id: init.headers["ChatGPT-Account-Id"], workspace_backend_origin: "NO_CONSTRAINT", account_routing_override: "NO_CONSTRAINT" }] }) } },
      {
        controlPlane: { botRunGrant: async () => ({ grant: { accessToken: "cat_" + "a".repeat(64) } }), botRunEnd: async () => ({ status: "ended" }) },
        resolve: async () => ({ workspaceId: WS, workspaceSlug: "team", actorUserId: "user_nora", flags, scope: "private" }),
        openStore: async () => store,
        attach: () => {},
        findCard: async () => ({ path: "bots/nora/ledger/about.md", props, name: "Ledger", owner: "@nora", mine: true }),
        bind: async () => ({ ok: true }),
        callTool: async () => ({ content: [] }),
        readNote: async (_store, _scope, path) => {
          const sheet = path === USAGE_SHEET_PATH ? await store.get(path) : null;
          const body = path === USAGE_SHEET_PATH ? await sheet?.text() : "---\nnetwork: allowlist\nhosts: [registry.npmjs.org]\n---\n";
          return body === undefined ? { isError: true, content: [] } : { content: [{ type: "text", text: `path: ${path}\n\n${body}` }] };
        },
        openSecrets: async () => [],
        extraSecrets: async () => [],
        fetcher: async () => new Response("{}", { status: 500 }),
      },
    );
    return (await response.json()).run;
  } finally {
    console.log = original;
  }
}

async function assigned(store, { harness, account, model }) {
  const state = changed([
    ["set", { pool: { id: "chosen", harness, account, models: [model], bots: ["ledger"] } }],
    ["rate", { bot: "ledger", model }],
    ["read", { pool: "chosen", window: "week", left_percent: 90, reset_at: RESET, points_per_hour: 0.1 }],
  ]);
  const applied = await applyPlan(state, {}, { now: Date.now(), by: "user_nora", probe: async () => true });
  assert.equal(applied.state.assignments.length, 1);
  await store.put(USAGE_SHEET_PATH, writeUsageSheet(applied.state));
  await writeApplied(store, applied.state, (await readApplied(store)).etag);
}

const sheetState = async (store) => readUsageSheet(await (await store.get(USAGE_SHEET_PATH)).text()).state;
const putSheet = (store, state) => store.put(USAGE_SHEET_PATH, writeUsageSheet(state));

test("an applied plan starts the bot on its harness, model and account; flag off or kill leaves the card's", async () => {
  const store = await house();
  const carded = await start(store);
  await assigned(store, { harness: "codex", account: "account-1", model: "gpt-planned" });
  const planned = await start(store);
  assert.deepEqual([planned.step, planned.model, planned.fallback], ["codex/account-1", "gpt-planned", true]);
  const off = await start(store, { flags: [] });
  assert.deepEqual([off.step, off.model], [carded.step, "claude-sonnet-5-5"]);
  const { state } = readUsageSheet(await (await store.get(USAGE_SHEET_PATH)).text());
  await store.put(USAGE_SHEET_PATH, writeUsageSheet({ ...state, kill: true }));
  const killed = await start(store);
  assert.deepEqual([killed.step, killed.model], [carded.step, "claude-sonnet-5-5"]);
});

test("a resting or capped assignment fails over down the card's own chain", async () => {
  const store = await house();
  await assigned(store, { harness: "claude-code", account: "account-2", model: "claude-planned" });
  const first = await start(store);
  assert.deepEqual([first.step, first.model, first.fallback], ["claude-code/account-2", "claude-planned", undefined]);
  assert.equal((await start(store, { body: { resting: ["claude-code/account-2"] } })).step, "claude-code/account-1");
  await restEnvironmentAccount(store, "web", "claude-code", "account-2");
  assert.equal((await start(store)).step, "claude-code/account-1");
  // A refresh keeps the sign-in the run started on, whatever the plan now says.
  assert.equal((await start(store, { body: { step: "codex/account-1" } })).step, "codex/account-1");
});

test("a hand edit of the sheet can stop a plan, never start or change one", async () => {
  const store = await house();
  const carded = await start(store);
  await assigned(store, { harness: "codex", account: "account-1", model: "gpt-planned" });
  const applied = await sheetState(store);
  // Changed by hand: another model, then another account. Neither was applied, so the card decides.
  for (const change of [{ model: "gpt-by-hand" }, { harness: "claude-code", account: "account-2" }]) {
    await putSheet(store, {
      ...applied,
      pools: applied.pools.map((pool) => ({ ...pool, harness: change.harness ?? pool.harness, account: change.account ?? pool.account })),
      assignments: applied.assignments.map((each) => ({ ...each, ...change })),
    });
    assert.equal((await start(store)).step, carded.step);
  }
  // Taken out by hand: stopped.
  await putSheet(store, { ...applied, assignments: [] });
  assert.equal((await start(store)).step, carded.step);
  // Written by hand with nothing applied at all: nothing.
  await putSheet(store, applied);
  await store.delete(APPLIED_KEY);
  assert.equal((await start(store)).step, carded.step);
});

test("a hand-written assignment is not taken into the record by a later change, and the record's kill holds", async () => {
  const { bucket, restore } = await setUp();
  try {
    await ok({ op: "set", pool: { id: "codex-pro", harness: "codex", account: "account-1", models: ["astra"], bots: ["ledger"] } });
    const { state } = readUsageSheet(sheetIn(bucket).body);
    const byHand = { bot: "ledger", pool: "codex-pro", harness: "codex", account: "account-1", model: "astra", by: "hand", at: "" };
    bucket.set(USAGE_SHEET_PATH, { body: writeUsageSheet({ ...state, assignments: [byHand] }), etag: "hand" });
    assert.deepEqual(JSON.parse((await ok({ op: "list" })).split("\n")[0]).assignments, []);
    await ok({ op: "read", pool: "codex-pro", window: "week", left_percent: 90, reset_at: RESET });
    assert.deepEqual(readUsageSheet(sheetIn(bucket).body).state.assignments, []);
    assert.deepEqual(JSON.parse(bucket.get(APPLIED_KEY).body).assignments, []);
    // A kill through the tool survives the sheet's row being turned off by hand.
    await ok({ op: "kill", on: true });
    bucket.set(USAGE_SHEET_PATH, { body: writeUsageSheet({ ...readUsageSheet(sheetIn(bucket).body).state, kill: false }), etag: "hand-2" });
    assert.equal(JSON.parse((await ok({ op: "list" })).split("\n")[0]).kill, true);
  } finally {
    restore();
  }
});

test("a plan never moves a resting card harness back ahead of its fallbacks", async () => {
  const store = await house();
  await assigned(store, { harness: "claude-code", account: "account-2", model: "claude-planned" });
  const rested = await start(store, { body: { fallback: true } });
  assert.deepEqual([rested.step, rested.fallback], ["codex/account-1", true]);
});

test("apply refuses an environment account the card's sharing rule would ignore", async () => {
  const store = await house();
  await saveCredential(store, { bot: "ledger", name: "Ledger", billing: "subscription", secret: claudeToken("own") });
  const { fallbacks, ...alone } = PROPS;
  const pool = { harness: "claude-code", account: "account-1" };
  const probe = (props, chosen = pool) => probeCandidate(store, { scope: "private" }, chosen, { botId: "ledger" }, {
    findCard: async () => ({ path: "bots/nora/ledger/about.md", props, name: "Ledger", owner: "@nora", mine: true }),
    readNote: async (_store, _scope, path) => ({ content: [{ type: "text", text: `path: ${path}\n\n---\nnetwork: allowlist\nhosts: [registry.npmjs.org]\n---\n` }] }),
  });
  assert.equal(await probe(alone), false);
  assert.equal(await probe(alone, { ...pool, account: "own" }), true);
  assert.equal(await probe(PROPS), true);
});

test("probe resolves the card owner's environment and checks that payer's same-named account", async () => {
  const w = await loginWorld({ approved: false });
  w.notes["bots/ade/environments/prod.md"] = w.notes["bots/nora/environments/prod.md"];
  const store = w.vault("nora");
  const card = { path: "bots/nora/ledger/about.md", props: { ...PROPS, environment: "ade/prod" }, name: "Ledger", owner: "@nora", mine: true };
  const probe = () => probeCandidate(store, { scope: "private" }, { harness: "claude-code", account: "account-1" }, { botId: "ledger" }, {
    findCard: async () => card,
    env: w.env,
    callWorkspace: w.callWorkspace,
    readNote: async (_store, _scope, path) => w.notes[path] === undefined
      ? { isError: true, content: [{ type: "text", text: "Note not found" }] }
      : { content: [{ type: "text", text: `path: ${path}\n\n${w.notes[path]}` }] },
  });
  await saveEnvironmentClaude(w.vault("nora"), "prod", `${CLAUDE}-nora`, { account: "account-1" });
  await saveEnvironmentClaude(w.vault("ade"), "prod", `${CLAUDE}-ade`, { account: "account-1" });
  assert.equal(await probe(), true, "the card's shared environment is Ade's and its account is available");
  await restEnvironmentAccount(w.vault("ade"), "prod", "claude-code", "account-1");
  assert.equal(await probe(), false, "Nora's same-named environment/account must not mask Ade's resting account");

  const inaccessible = await loginWorld({ approved: false, members: ["user_nora"] });
  inaccessible.notes["bots/ade/environments/prod.md"] = inaccessible.notes["bots/nora/environments/prod.md"];
  assert.equal(await probeCandidate(inaccessible.vault("nora"), { scope: "private" }, { harness: "claude-code", account: "account-1" }, { botId: "ledger" }, {
    findCard: async () => card,
    env: inaccessible.env,
    callWorkspace: inaccessible.callWorkspace,
    readNote: async (_store, _scope, path) => ({ content: [{ type: "text", text: `path: ${path}\n\n${inaccessible.notes[path] ?? ""}` }] }),
  }), false, "a payer who is no longer a workspace member cannot supply the account");
});

test("apply resolves a shared environment through the usage-pools tool, including runner dependencies", async () => {
  const w = await loginWorld({ approved: false });
  const store = w.vault("nora");
  w.notes["bots/ade/environments/prod.md"] = w.notes["bots/nora/environments/prod.md"];
  await saveEnvironmentClaude(w.vault("nora"), "prod", `${CLAUDE}-nora`, { account: "account-1" });
  await saveEnvironmentClaude(w.vault("ade"), "prod", `${CLAUDE}-ade`, { account: "account-1" });
  const session = { role: "owner", scopes: ["context:read", "context:write", "context:private"], actorUserId: "user_nora", actorClientId: "mcp_client_usage", flags: [USAGE_FLAG] };
  const state = changed([
    ["set", { pool: { id: "shared", harness: "claude-code", account: "account-1", models: ["claude-sonnet-5-5"], bots: ["ledger"] } }],
    ["rate", { bot: "ledger", model: "claude-sonnet-5-5" }],
    ["read", { pool: "shared", window: "week", left_percent: 90, reset_at: RESET, points_per_hour: 0.1 }],
  ]);
  await store.put(USAGE_SHEET_PATH, writeUsageSheet(state));
  await writeApplied(store, state, (await readApplied(store)).etag);
  const card = { path: "bots/nora/ledger/about.md", props: { ...PROPS, environment: "ade/prod" }, name: "Ledger", owner: "@nora", mine: true };
  const apply = () => callTool("usage_pools", { op: "apply" }, store, "private", {
    session,
    env: w.env,
    callWorkspace: w.callWorkspace,
    findCard: async () => card,
    readNote: async (_store, _scope, path) => w.notes[path] === undefined
      ? { isError: true, content: [{ type: "text", text: "Note not found" }] }
      : { content: [{ type: "text", text: `path: ${path}\n\n${w.notes[path]}` }] },
  });
  const available = await apply();
  assert.notEqual(available.isError, true, textOf(available));
  assert.equal((await readApplied(store)).record.assignments.length, 1, textOf(available));
  await restEnvironmentAccount(w.vault("ade"), "prod", "claude-code", "account-1");
  await writeApplied(store, state, (await readApplied(store)).etag);
  const resting = await apply();
  assert.notEqual(resting.isError, true, textOf(resting));
  assert.deepEqual((await readApplied(store)).record.assignments, [], textOf(resting));

  const inaccessible = await loginWorld({ approved: false, members: ["user_nora"] });
  inaccessible.notes["bots/ade/environments/prod.md"] = inaccessible.notes["bots/nora/environments/prod.md"];
  const hiddenStore = inaccessible.vault("nora");
  await saveEnvironmentClaude(inaccessible.vault("nora"), "prod", `${CLAUDE}-nora`, { account: "account-1" });
  await hiddenStore.put(USAGE_SHEET_PATH, writeUsageSheet(state));
  await writeApplied(hiddenStore, state, (await readApplied(hiddenStore)).etag);
  const denied = await callTool("usage_pools", { op: "apply" }, hiddenStore, "private", {
    session,
    env: inaccessible.env,
    callWorkspace: inaccessible.callWorkspace,
    findCard: async () => card,
    readNote: async (_store, _scope, path) => ({ content: [{ type: "text", text: `path: ${path}\n\n${inaccessible.notes[path] ?? ""}` }] }),
  });
  assert.notEqual(denied.isError, true, textOf(denied));
  assert.deepEqual((await readApplied(hiddenStore)).record.assignments, [], textOf(denied));
});

/** An applied assignment made through the tool's own record and sheet, on a pool and rating set through `manage`. */
async function appliedThroughManage(bucket) {
  await ok({ op: "set", pool: { id: "codex-pro", harness: "codex", account: "account-1", models: ["astra"], bots: ["ledger"] } });
  await ok({ op: "rate", bot: "ledger", model: "astra" });
  await ok({ op: "read", pool: "codex-pro", window: "week", left_percent: 90, reset_at: RESET, points_per_hour: 0.1 });
  const record = JSON.parse(bucket.get(APPLIED_KEY).body);
  const assignments = [{ bot: "ledger", pool: "codex-pro", harness: "codex", account: "account-1", model: "astra", by: "user_nora", at: "" }];
  bucket.set(APPLIED_KEY, { body: JSON.stringify({ ...record, assignments }), etag: "applied" });
  const { state } = readUsageSheet(sheetIn(bucket).body);
  bucket.set(USAGE_SHEET_PATH, { body: writeUsageSheet({ ...state, assignments }), etag: "applied-sheet" });
  assert.equal(listed(await ok({ op: "list" })).assignments.length, 1);
  return { state, assignments };
}

const listed = (said) => JSON.parse(said.split("\n")[0]);
const byHand = (bucket, state) => bucket.set(USAGE_SHEET_PATH, { body: writeUsageSheet(state), etag: `hand-${Math.random()}` });
const running = (bucket) => inForce(readUsageSheet(sheetIn(bucket).body).state, JSON.parse(bucket.get(APPLIED_KEY).body)).assignments;

test("an assignment stopped by hand stays stopped through later changes, and list agrees", async () => {
  for (const stop of [
    (state) => ({ ...state, assignments: [] }),
    (state) => ({ ...state, assignments: state.assignments.map((each) => ({ ...each, model: "by-hand" })) }),
    (state) => ({ ...state, pools: state.pools.map((pool) => ({ ...pool, enabled: false })) }),
  ]) {
    for (const later of [
      { op: "read", pool: "codex-pro", window: "week", left_percent: 80, reset_at: RESET },
      { op: "rate", bot: "other", model: "astra" },
      { op: "set", pool: { id: "spare", harness: "codex" } },
    ]) {
      const { bucket, restore } = await setUp();
      try {
        await appliedThroughManage(bucket);
        byHand(bucket, stop(readUsageSheet(sheetIn(bucket).body).state));
        assert.deepEqual(listed(await ok({ op: "list" })).assignments, []);
        await ok(later);
        assert.deepEqual(running(bucket), []);
        assert.deepEqual(listed(await ok({ op: "list" })).assignments, []);
        assert.deepEqual(JSON.parse(bucket.get(APPLIED_KEY).body).assignments, []);
      } finally {
        restore();
      }
    }
  }
});

test("a sheet edit by someone without the permission is not what an authorized apply plans from", async () => {
  const { bucket, restore } = await setUp();
  try {
    await ok({ op: "set", pool: { id: "low", harness: "codex", account: "account-1", models: ["small"], free: true, bots: ["ledger"] } });
    await ok({ op: "set", pool: { id: "top", harness: "claude-code", account: "account-1", models: ["big"], bots: ["ledger"] } });
    await ok({ op: "rate", bot: "ledger", model: "small", rank: 3 });
    await ok({ op: "rate", bot: "ledger", model: "big", rank: 1 });
    for (const pool of ["low", "top"]) await ok({ op: "read", pool, window: "week", left_percent: 90, reset_at: RESET, points_per_hour: 0.1 });
    const trusted = readUsageSheet(sheetIn(bucket).body).state;
    // Promote the worse model, drop the better one, and let another bot use the pool.
    byHand(bucket, {
      ...trusted,
      ratings: [{ bot: "ledger", model: "small", rank: 1 }],
      pools: trusted.pools.map((pool) => ({ ...pool, allowedBots: ["ledger", "intruder"] })),
    });
    const seen = listed(await ok({ op: "list" }));
    assert.deepEqual(seen.ratings.map((each) => [each.model, each.rank]).sort(), [["big", 1], ["small", 3]]);
    assert.deepEqual(seen.pools.map((pool) => pool.allowedBots), [["ledger"], ["ledger"]]);
    assert.match(seen.alerts[0], /edited by hand/);
    // Judged on the trusted ratings, the free pool's model is still a step down.
    const applied = await ok({ op: "apply" });
    assert.match(applied, /steps down/);
    assert.match(applied, /edited by hand/);
    const after = readUsageSheet(sheetIn(bucket).body).state;
    assert.deepEqual(after.ratings.map((each) => each.rank).sort(), [1, 3]);
    assert.deepEqual(after.assignments, []);
  } finally {
    restore();
  }
});

test("an apply whose sheet save fails or conflicts puts nothing in force, even over a matching row", async () => {
  const session = { role: "owner", scopes: ["context:read", "context:write", "context:private"], actorUserId: "user_nora", actorClientId: "mcp_client_usage", flags: [USAGE_FLAG] };
  const row = { bot: "ledger", pool: "codex-pro", harness: "codex", account: "account-1", model: "astra", by: "hand", at: "" };
  const state = changed([
    ["set", { pool: { id: "codex-pro", harness: "codex", account: "account-1", models: ["astra"], bots: ["ledger"] } }],
    ["rate", { bot: "ledger", model: "astra" }],
    ["read", { pool: "codex-pro", window: "week", left_percent: 90, reset_at: RESET, points_per_hour: 0.1 }],
  ]);
  for (const failure of ["error", "conflict"]) {
    const store = createMemoryStore();
    await store.put("privacy.md", PRIVACY_MANIFEST);
    await writeApplied(store, state, null);
    // The very row the apply would write, already in the sheet by hand.
    await store.put(USAGE_SHEET_PATH, writeUsageSheet({ ...state, assignments: [row] }));
    const privacy = await loadPrivacyState(store);
    const apply = () => toolUsagePools(store, "private", privacy.rules, privacy.overrides, { op: "apply" }, session, { probe: async () => true });
    const running = async () => inForce(await sheetState(store), (await readApplied(store)).record).assignments;
    assert.deepEqual(await running(), []);
    const put = store.put;
    let failed = 0;
    store.put = async (key, value, options) => {
      if (key !== USAGE_SHEET_PATH) return put(key, value, options);
      failed += 1;
      if (failure === "error") throw new Error("storage is down");
      return null;
    };
    const said = await apply();
    store.put = put;
    assert.ok(failed > 0, "the sheet save was reached");
    assert.equal(said.isError, true, textOf(said));
    assert.match(textOf(said), /Not saved/);
    assert.deepEqual(await running(), []);
    assert.deepEqual((await readApplied(store)).record.assignments, []);
    const retried = await apply();
    assert.ok(!retried.isError, textOf(retried));
    assert.equal((await running()).length, 1);
  }
});

test("changes made at the same moment lose nothing that was reported saved", async () => {
  const session = { role: "owner", scopes: ["context:read", "context:write", "context:private"], actorUserId: "user_nora", actorClientId: "mcp_client_usage", flags: [USAGE_FLAG] };
  const store = createMemoryStore();
  await store.put("privacy.md", PRIVACY_MANIFEST);
  await writeApplied(store, emptyUsage(), null);
  await store.put(USAGE_SHEET_PATH, writeUsageSheet(emptyUsage()));
  const privacy = await loadPrivacyState(store);
  const rate = (bot) => toolUsagePools(store, "private", privacy.rules, privacy.overrides, { op: "rate", bot, model: "astra" }, session);
  assert.ok(!(await rate("first")).isError);
  const said = await Promise.all(["one", "two", "three"].map(rate));
  const saved = ["one", "two", "three"].filter((_, index) => !said[index].isError);
  assert.ok(saved.length >= 1, textOf(said[0]));
  const bots = (await readApplied(store)).record.ratings.map((each) => each.bot);
  for (const bot of ["first", ...saved]) assert.ok(bots.includes(bot), `${bot} was reported saved`);
});

test("the console's usage-pools route lists pools through the same tool and refuses another client", async () => {
  const { controlPlane, restore } = await setUp();
  try {
    const token = `cat_usage_console_${"0".repeat(20)}`;
    await controlPlane.addGrant({
      accessToken: token, workspaceId: "ws_usage", role: "owner",
      scopes: ["context:read", "context:write", "context:private"],
      clientId: "context_console", userId: "user_owner_console", flags: [USAGE_FLAG],
    });
    const call = async (url, accessToken) => {
      const harness = createWorkerCtx();
      const response = await worker.fetch(new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: "ws_usage", action: "list" }),
      }), ENV, harness.ctx);
      const body = await response.json();
      await harness.settle();
      return { status: response.status, body };
    };
    const ok = await call("https://gateway.test/files/usage-pools", token);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.ok, true);
    assert.match(ok.body.result, /"kill":false/);
    const wrongClient = await call("https://gateway.test/files/usage-pools", TOKENS.owner);
    assert.equal(wrongClient.status, 403);
  } finally {
    restore();
  }
});
