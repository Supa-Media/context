/**
 * SUPA-361 (projects/backlog/bot-harness-shared-logins): a bot that runs on its environment's shared logins can test
 * and change its main provider in Harness. Synthetic logins only; never a token in an
 * answer, log or card.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { saveCredential } from "../src/botRunner/credential.js";
import { connect } from "../src/botRunner/codexVault.js";
import {
  disconnectEnvironmentSignIn,
  restEnvironmentAccount,
  saveEnvironmentAntigravity,
  saveEnvironmentClaude,
  saveEnvironmentCodex,
} from "../src/botRunner/environmentSignIns.js";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { handleBotRunDoor } from "../src/botOrder/doors.js";
import { readSharedProbe } from "../src/botRunner/sharedHarness.js";
import { noteProperties } from "../src/lists/properties.js";
import { listMeta, readMeta, writeMeta } from "../src/vault/entries.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { callTool } from "../src/tools/dispatch.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const WS = "ws-test";
const PATH = "bots/nora/ledger/about.md";
const ENV_PATH = "bots/nora/environments/web.md";
const ENV_NOTE = "---\nname: web\nnetwork: full\n---\n";
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const claudeToken = (label) => `sk-ant-oat01-${label}-` + "c".repeat(40);
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const chat = (label) => ({
  access_token: `${part({ alg: "none" })}.${part({ exp: Math.floor(Date.now() / 1000) + 86400, label })}.synthetic-signature`,
  refresh_token: `rt-${label}-` + "f".repeat(30),
  account_id: `acct-${label}`,
});
const google = { data: "sealed-profile-blob", models: [{ id: "gemini-4-neon-medium" }, { id: "gemini-3-pro" }] };
const BASE = [
  "holder: Ledger", "kind: agent", "bot: claude", 'belongs_to: "@nora"', "mail_name: ledger",
  "runs_on: cloudflare", "harness: claude-code", "billing: subscription", "model: claude-sonnet-5-5", "environment: web",
];
const cardOf = (...lines) =>
  `---\n${[...BASE.filter((line) => !lines.some((own) => own.split(":")[0] === line.split(":")[0])), ...lines].join("\n")}\n---\n\n# Ledger\n\nKeeps the books.\n`;

function runnerAnswer(url, init, calls, probe) {
  if (String(url).includes("/wham/accounts/check")) {
    return Response.json({ accounts: [{ id: init.headers["ChatGPT-Account-Id"], workspace_backend_origin: "NO_CONSTRAINT", account_routing_override: "NO_CONSTRAINT" }] });
  }
  if (String(url).includes("/backend-api/codex/models")) {
    return Response.json({ models: [{ slug: "gpt-5.4", visibility: "list" }, { slug: "gpt-5.4-mini", visibility: "list" }] });
  }
  const path = new URL(url).pathname;
  const body = init?.body ? JSON.parse(init.body) : {};
  calls?.push({ path, body });
  if (path === "/status") return Response.json({ state: "idle", active: null });
  if (path === "/probe") return Response.json({ ok: probe.ok });
  if (path === "/next-run") return Response.json({ ok: true });
  if (path === "/antigravity") {
    if (body.op === "test" && probe.ok) {
      return Response.json({ state: "connected", data: google.data, models: [{ id: body.model }], quota: [{ group: "default", buckets: [{ id: "hourly", remaining: 0.9 }] }] });
    }
    return Response.json({ state: "failed" });
  }
  return Response.json({ error: "unknown" });
}

const ADE_ENV_PATH = "bots/ade/environments/web.md";

async function world({ card = cardOf("fallbacks: [codex, google]"), own = false, shared = true, name = "@nora", sharedGoogle = true, colleague = null, duringRun = null } = {}) {
  const base = createMemoryStore();
  await base.put(PATH, card);
  await base.put(ENV_PATH, ENV_NOTE);
  if (colleague !== null && colleague.note !== "missing") {
    await base.put(ADE_ENV_PATH, colleague.note === "invalid" ? "---\nnetwork: nope\n---\n" : ENV_NOTE);
  }
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: {
      etag: "rows-v1", accessVersion: 1,
      folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }],
      notes: colleague?.note === "private" ? [{ path: ADE_ENV_PATH, visibility: "private" }] : [],
    },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.encryptionKey = KEYS;
  const ids = { clientId: "client-1", userId: name === "@nora" ? "user_nora" : "user_kim", grantId: "grant-1", workspaceId: WS };
  store.actor = { ...ids, workspaceKind: "shared", role: "owner", name };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  store.objectReading = undefined;
  const calls = [];
  const probe = { ok: true };
  store.env = {
    CONTEXT_BOT_RUNNER: "on",
    CONTEXT_UNIFIED_INBOX: "team",
    BOT_RUNNER: {
      fetch: async (url, init) => {
        if (duringRun !== null) {
          const path = new URL(url).pathname;
          if (path === "/probe" || path === "/antigravity") await duringRun();
        }
        return runnerAnswer(url, init, calls, probe);
      },
    },
    ...(colleague === null ? {} : { WORKSPACE_STORE: { idFromName: (id) => id, get: () => ({ fetch: async () => Response.json({ ok: true, userId: "user_ade" }) }) } }),
  };
  const session = { workspaceId: WS, workspaceSlug: "team", scope: "team", scopes: ["context:read", "context:write"], actorClientId: ids.clientId, actorUserId: ids.userId, grantId: ids.grantId };
  if (own) {
    await saveCredential(store, { bot: "ledger", name: "Ledger", billing: "subscription", secret: claudeToken("own") });
    if (own !== "claude") await connect(store, "ledger", chat("own"));
  }
  if (shared) {
    await saveEnvironmentClaude(store, "web", claudeToken("shared1"));
    await saveEnvironmentClaude(store, "web", claudeToken("shared2"));
    await saveEnvironmentCodex(store, "web", chat("shared"));
    if (sharedGoogle) await saveEnvironmentAntigravity(store, "web", "k".repeat(44), google);
  }
  if (colleague !== null && colleague.logins !== false) {
    const adeVault = Object.assign(Object.create(store), { actor: { ...store.actor, userId: "user_ade", name: "@ade" } });
    await saveEnvironmentClaude(adeVault, "web", claudeToken("ade1"));
    await saveEnvironmentCodex(adeVault, "web", chat("ade"));
    if (sharedGoogle) await saveEnvironmentAntigravity(adeVault, "web", "m".repeat(44), google);
  }
  const call = (ask) => callTool("set_area", { bot_run: ask }, store, "team", { session });
  const app = async (ask, who = {}) => {
    const response = await handleBotRunDoor(
      new Request("https://mcp.example.invalid/app/bots/run", { method: "POST", body: JSON.stringify(ask) }),
      store,
      { ...session, actorClientId: "context_console", ...who },
      store.env,
    );
    return { status: response.status, body: await response.json() };
  };
  const text = async () => (await store.get(PATH)).text();
  return { store, session, call, app, text, calls, probe };
}

const said = (result) => result.content.map((each) => each.text).join("\n");
const answer = (result) => (assert.notEqual(result.isError, true, said(result)), JSON.parse(said(result)));

/** What the real runner gate starts for one run, its logs silenced. */
async function nextRun(store, props) {
  const log = console.log;
  console.log = () => {};
  try {
    const response = await serveRunnerGate(
      new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", spentUsd: 0, raisedUsd: 0, inject: true, codex: true, antigravity: true }) }),
      {
        CONTEXT_BOT_RUNNER: "on",
        CONTEXT_UNIFIED_INBOX: "team",
        PUBLIC_ORIGIN: "https://mcp.example.invalid",
        BOT_RUNNER: { fetch: async (url, init) => runnerAnswer(url, init, null, { ok: true }) },
      },
      {
        controlPlane: { botRunGrant: async () => ({ grant: { accessToken: "cat_" + "a".repeat(64) } }), botRunEnd: async () => ({ status: "ended" }) },
        resolve: async () => ({ workspaceId: WS, workspaceSlug: "team", actorUserId: "user_nora", scope: "private" }),
        openStore: async () => Object.assign(Object.create(store), { actor: { ...store.actor } }),
        attach: () => {},
        findCard: async () => ({ path: PATH, props, name: "Ledger", owner: "@nora", mine: true }),
        bind: async () => ({ ok: true }),
        callTool: async () => ({ content: [] }),
        readNote: async () => ({ content: [{ type: "text", text: `path: x\n\n${ENV_NOTE}` }] }),
        openSecrets: async () => [],
        extraSecrets: async () => [],
        fetcher: async () => new Response("{}", { status: 500 }),
      },
    );
    return (await response.json()).run;
  } finally {
    console.log = log;
  }
}

const noSecrets = (value) => assert.doesNotMatch(JSON.stringify(value), /sk-ant|rt-|acct-|sealed-profile|shared1|shared2|"key"/, "no token or account id leaves the gateway");

test("a shared-only Claude bot lists Codex models, passes the test and switches; the next run is Codex", async () => {
  const { store, app, text, calls } = await world();
  const status = (await app({ op: "status", bot: "ledger", harness: "codex" })).body;
  assert.equal(status.shared.claude.count, 2);
  assert.equal(status.shared.codex.count, 1);
  assert.equal(status.shared.google.count, 1);
  assert.deepEqual(status.own, { claude: false, codex: false, google: false });
  assert.equal(status.canChange, true);
  assert.equal(status.environment, "web");
  assert.equal(status.connected, false, "today's own-sign-in field still reports no own connection");
  noSecrets(status);

  const models = await app({ op: "models", bot: "ledger", harness: "codex" });
  assert.equal(models.status, 200, JSON.stringify(models.body));
  assert.deepEqual(models.body.models, ["gpt-5.4", "gpt-5.4-mini"]);
  noSecrets(models.body);

  const tested = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4-mini" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.deepEqual(tested.body.tries.map((row) => row.id), ["codex", "claude", "google"]);
  assert.equal(tested.body.tries[0].model, "gpt-5.4-mini");
  assert.equal(tested.body.cardHadFallbacks, true);
  assert.equal(tested.body.sharedOnly, true);
  noSecrets(tested.body);
  const probe = await readSharedProbe(store, "ledger");
  assert.ok(probe && probe.testId === tested.body.testId);
  assert.equal(probe.provider, "shared");
  assert.ok(Number.isFinite(probe.connectedAt));
  assert.equal(probe.token, undefined);
  assert.doesNotMatch(JSON.stringify(probe), /sk-ant|rt-|acct-/);

  const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.deepEqual([switched.body.current.harness, switched.body.current.model], ["codex", "gpt-5.4-mini"]);
  const props = noteProperties(await text());
  assert.deepEqual([props.harness, props.model, props.billing], ["codex", "gpt-5.4-mini", "subscription"]);
  assert.deepEqual(props.fallbacks, ["claude", "google"]);
  assert.equal(props.claude_model, "claude-sonnet-5-5");
  assert.equal(await readSharedProbe(store, "ledger"), null, "the probe is cleared after a switch");
  assert.equal((await listMeta(store, KEYS, WS)).some((entry) => entry.meta?.sharedProbe?.bot === "ledger"), false, "the probe entry is deleted, not left as an empty secret");
  noSecrets(await text());
  const run = await nextRun(store, props);
  assert.equal(run.harness, "codex");
  assert.equal(run.model, "gpt-5.4-mini");
  assert.equal(run.step, "codex/account-1");
  assert.ok(calls.some((call) => call.path === "/probe" && call.body.harness === "codex"));
});

test("a shared-only bot switches back to Claude and to and from Google", async () => {
  const { store, app, text } = await world();
  // Claude -> Codex
  let tested = (await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" })).body;
  let switched = await app({ op: "switch", bot: "ledger", testId: tested.testId, revision: tested.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));

  // Codex -> Google
  tested = await app({ op: "test", bot: "ledger", harness: "antigravity", model: "gemini-4-neon-medium" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.match(tested.body.testId, /^agy-/);
  assert.deepEqual(tested.body.tries.map((row) => row.id), ["google", "codex", "claude"]);
  switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision, harness: "antigravity" });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  let props = noteProperties(await text());
  assert.deepEqual([props.harness, props.model, props.billing], ["antigravity", "gemini-4-neon-medium", "subscription"]);
  assert.equal(props.antigravity_account, undefined, "a shared Google login saves no account id");
  assert.deepEqual(props.fallbacks, ["codex", "claude"]);
  let run = await nextRun(store, props);
  assert.equal(run.harness, "antigravity");
  assert.equal(run.step, "antigravity/account-1");
  assert.equal(run.profile.key.length > 0, true);

  // Google -> Claude
  const status = (await app({ op: "status", bot: "ledger", harness: "codex" })).body;
  assert.equal(status.previous, "claude-sonnet-5-5");
  tested = await app({ op: "test", bot: "ledger", harness: "claude-code", model: status.previous });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.equal(tested.body.tries[0].model, "claude-sonnet-5-5");
  switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  props = noteProperties(await text());
  assert.deepEqual([props.harness, props.model, props.billing], ["claude-code", "claude-sonnet-5-5", "subscription"]);
  assert.deepEqual(props.fallbacks, ["google", "codex"]);
  run = await nextRun(store, props);
  assert.equal(run.harness, "claude-code");
  assert.equal(run.step, "claude-code/account-1");
});

test("Claude with [codex, google] moved to Google gives Google, Claude, Codex", async () => {
  const { store, app, text } = await world({ card: cardOf("fallbacks: [codex, google]") });
  const tested = await app({ op: "test", bot: "ledger", harness: "antigravity", model: "gemini-4-neon-medium" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.deepEqual(tested.body.tries.map((row) => row.id), ["google", "claude", "codex"]);
  const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision, harness: "antigravity" });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  const props = noteProperties(await text());
  assert.deepEqual(props.fallbacks, ["claude", "codex"]);
  const order = await app({ op: "order", bot: "ledger" });
  assert.equal(order.status, 200, JSON.stringify(order.body));
  assert.deepEqual([order.body.main.id, ...order.body.backups.map((row) => row.id)], ["google", "claude", "codex"]);
  const run = await nextRun(store, props);
  assert.equal(run.harness, "antigravity");
  assert.equal(run.model, "gemini-4-neon-medium");
});

test("no fallbacks line, shared only: Claude moved to Codex answers Codex then Claude, and saves that", async () => {
  const { store, app, text } = await world({ card: cardOf() });
  const tested = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.deepEqual(tested.body.tries.map((row) => row.id), ["codex", "claude"]);
  assert.equal(tested.body.cardHadFallbacks, false);
  assert.equal(tested.body.sharedOnly, true);
  assert.equal(tested.body.oldMain, "claude");
  assert.equal(tested.body.newMain, "codex");
  const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  const props = noteProperties(await text());
  assert.deepEqual(props.fallbacks, ["claude"]);
  const run = await nextRun(store, props);
  assert.equal(run.harness, "codex");
  assert.equal(run.step, "codex/account-1");
});

test("a save after a later limit on the tested login goes through", async () => {
  const { store, app } = await world();
  const tested = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  // Every shared ChatGPT login hits its limit after the test passed.
  const login = (await readSharedProbe(store, "ledger")).account;
  await restEnvironmentAccount(store, "web", "codex", login, { durationMs: 60_000 });
  const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.equal(switched.body.current.harness, "codex");
});

test("each refused save answers its own words", async () => {
  // 1. Replaced by another tab's test.
  const one = await world();
  const first = (await one.app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" })).body;
  const second = (await one.app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4-mini" })).body;
  assert.notEqual(first.testId, second.testId);
  let refused = await one.app({ op: "switch", bot: "ledger", testId: first.testId, revision: first.revision });
  assert.deepEqual([refused.status, refused.body.message], [409, "This test is no longer valid. Test again. Your bot is unchanged."]);

  // 2. Over five minutes old.
  const two = await world();
  const old = (await two.app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" })).body;
  const realNow = Date.now;
  Date.now = () => realNow() + 6 * 60 * 1000;
  try {
    refused = await two.app({ op: "switch", bot: "ledger", testId: old.testId, revision: old.revision });
    assert.deepEqual([refused.status, refused.body.message], [409, "This test is no longer valid. Test again. Your bot is unchanged."]);
  } finally {
    Date.now = realNow;
  }

  // 3. The bot changed elsewhere.
  const three = await world();
  const changed = (await three.app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" })).body;
  await three.store.put(PATH, cardOf("fallbacks: [codex, google]", "daily_limit: 20"));
  refused = await three.app({ op: "switch", bot: "ledger", testId: changed.testId, revision: changed.revision });
  assert.deepEqual([refused.status, refused.body.message], [409, "This bot’s setup changed. Check the current provider, then test again."]);

  // 4. The login was removed or reconnected.
  const four = await world();
  const gone = (await four.app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" })).body;
  await saveEnvironmentCodex(four.store, "web", chat("reconnected"), { account: "account-1" });
  refused = await four.app({ op: "switch", bot: "ledger", testId: gone.testId, revision: gone.revision });
  assert.deepEqual([refused.status, refused.body.message], [409, "The login you tested was removed or reconnected. Test again."]);

  const five = await world();
  const removed = (await five.app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" })).body;
  await disconnectEnvironmentSignIn(five.store, "web", "codex");
  refused = await five.app({ op: "switch", bot: "ledger", testId: removed.testId, revision: removed.revision });
  assert.deepEqual([refused.status, refused.body.message], [409, "The login you tested was removed or reconnected. Test again."]);

  // The same words for Google's shared path.
  const six = await world();
  const googleTest = (await six.app({ op: "test", bot: "ledger", harness: "antigravity", model: "gemini-4-neon-medium" })).body;
  await disconnectEnvironmentSignIn(six.store, "web", "antigravity");
  refused = await six.app({ op: "switch", bot: "ledger", testId: googleTest.testId, revision: googleTest.revision, harness: "antigravity" });
  assert.deepEqual([refused.status, refused.body.message], [409, "The login you tested was removed or reconnected. Test again."]);
});

test("all shared logins at their limit says when to try again and changes nothing", async () => {
  const { store, app, text, call } = await world();
  const before = await text();
  const until = Date.now() + 3_600_000;
  await restEnvironmentAccount(store, "web", "codex", "account-1", { durationMs: until - Date.now() });
  const tested = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
  assert.equal(tested.status, 409);
  assert.match(tested.body.message, /^The shared ChatGPT logins have hit their limits\./);
  assert.ok(Math.abs(tested.body.retryAt - until) < 1000);
  assert.equal(await text(), before);
  store.objectReading = { home: "object", scope: "private", workspaceId: WS, names: [], client: { mail: { bound: async () => ({ served: true, bots: [] }) } } };
  const mcp = await call({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
  assert.match(said(mcp), /Try again after \d{4}-\d{2}-\d{2}T/);
});

test("with its own sign-in and no fallbacks line, a test lists no backup for Claude moved to Codex", async () => {
  const { store, app, text } = await world({ card: cardOf(), own: true });
  const tested = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.deepEqual(tested.body.tries.map((row) => row.id), ["codex"]);
  assert.equal(tested.body.cardHadFallbacks, false);
  assert.equal(tested.body.sharedOnly, false);
  assert.equal(await readSharedProbe(store, "ledger"), null, "its own sign-in path was used");
  const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  const props = noteProperties(await text());
  assert.equal(props.harness, "codex");
  assert.equal(props.fallbacks, undefined);
  assert.equal(props.claude_model, "claude-sonnet-5-5");
});

test("with a fallbacks line, an own-sign-in bot moves its old main to the front", async () => {
  const { app, text } = await world({ card: cardOf("fallbacks: [codex, google]"), own: true });
  const tested = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.deepEqual(tested.body.tries.map((row) => row.id), ["codex", "claude", "google"]);
  const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.deepEqual(noteProperties(await text()).fallbacks, ["claude", "google"]);
});

test("a bot with only its own Claude sign-in goes to a shared login and back to its own", async () => {
  for (const [harness, model] of [["codex", "gpt-5.4"], ["antigravity", "gemini-4-neon-medium"]]) {
    const { store, app, text } = await world({ card: cardOf(), own: "claude" });
    const tested = await app({ op: "test", bot: "ledger", harness, model });
    assert.equal(tested.status, 200, JSON.stringify(tested.body));
    const went = await app({ op: "switch", bot: "ledger", ...(harness === "antigravity" ? { harness } : {}), testId: tested.body.testId, revision: tested.body.revision });
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.equal(noteProperties(await text()).harness, harness);
    const back = await app({ op: "test", bot: "ledger", harness: "claude-code", model: "claude-sonnet-5-5" });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    noSecrets(back.body);
    const wrong = await app({ op: "switch", bot: "ledger", testId: crypto.randomUUID(), revision: back.body.revision });
    assert.equal(wrong.status, 409);
    const home = await app({ op: "switch", bot: "ledger", testId: back.body.testId, revision: back.body.revision });
    assert.equal(home.status, 200, JSON.stringify(home.body));
    const props = noteProperties(await text());
    assert.deepEqual([props.harness, props.model, props.billing, props.fallbacks], ["claude-code", "claude-sonnet-5-5", "subscription", undefined]);
    assert.equal(await readSharedProbe(store, "ledger"), null, "the test is used up");
  }
});

test("a test of its own Claude nobody used never blocks the next one", async () => {
  const { store, app, text } = await world({ card: cardOf("harness: codex", "model: gpt-5.4", "claude_model: claude-sonnet-5-5", "claude_billing: subscription"), own: "claude" });
  const unused = await app({ op: "test", bot: "ledger", harness: "claude-code", model: "claude-sonnet-5-5" });
  assert.equal(unused.status, 200, JSON.stringify(unused.body));
  await connect(store, "ledger", chat("own"));
  const tested = await app({ op: "test", bot: "ledger", harness: "claude-code", model: "claude-sonnet-5-5" });
  const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.equal(noteProperties(await text()).harness, "claude-code");
});

test("an own-sign-in bot whose card says no backups is never put on the shared plans by a switch", async () => {
  for (const line of ["fallbacks: []", "fallbacks: none"]) {
    const { app, text } = await world({ card: cardOf(line), own: true });
    const tested = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
    const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
    assert.equal(switched.status, 200, JSON.stringify(switched.body));
    assert.equal((await text()).includes(line), true, line);
  }
});

test("a bot paying with its own API key never gains a backup on the shared Claude plan, there or back", async () => {
  const card = cardOf("billing: deepseek-key", "model: deepseek-flash", "fallbacks: [codex]");
  const { store, app, text } = await world({ card });
  await saveCredential(store, { bot: "ledger", name: "Ledger", billing: "deepseek-key", secret: "sk-" + "d".repeat(40) });
  await connect(store, "ledger", chat("own"));
  const move = async (harness, model) => {
    const tested = await app({ op: "test", bot: "ledger", harness, model });
    assert.equal(tested.status, 200, JSON.stringify(tested.body));
    if (harness === "codex") assert.doesNotMatch(JSON.stringify(tested.body.tries ?? []), /claude/i);
    const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
    assert.equal(switched.status, 200, JSON.stringify(switched.body));
    return text();
  };
  assert.match(await move("codex", "gpt-5.4"), /^fallbacks: \[codex\]$/m);
  const home = noteProperties(await move("claude-code", "deepseek-flash"));
  assert.deepEqual([home.harness, home.model, home.billing], ["claude-code", "deepseek-flash", "deepseek-key"]);
});

test("a Codex card that never saved a Claude model can test the one its status names on its own Claude", async () => {
  const { app } = await world({ card: cardOf("harness: codex", "model: gpt-5.4"), own: true, shared: false });
  const { body: status } = await app({ op: "status", bot: "ledger", harness: "codex" });
  const tested = await app({ op: "test", bot: "ledger", harness: "claude-code", model: status.previous });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
});

test("shared Google logins at their limit say when to try again", async () => {
  const { store, app } = await world();
  const until = Date.now() + 3_600_000;
  await restEnvironmentAccount(store, "web", "antigravity", "account-1", { durationMs: 3_600_000 });
  const tested = await app({ op: "test", bot: "ledger", harness: "antigravity", model: "gemini-4-neon-medium" });
  assert.equal(tested.status, 409);
  assert.ok(Math.abs(tested.body.retryAt - until) < 1000, JSON.stringify(tested.body));
});

test("another person's logins never open, and a bot's own connection is not switchable", async () => {
  const { store, app, text } = await world({ shared: false, own: false });
  const other = Object.assign(Object.create(store), { actor: { ...store.actor, userId: "user_kim" } });
  await saveEnvironmentClaude(other, "web", claudeToken("theirs"));
  await saveEnvironmentCodex(other, "web", chat("theirs"));
  await saveEnvironmentAntigravity(other, "web", "j".repeat(44), google);
  const status = (await app({ op: "status", bot: "ledger", harness: "codex" })).body;
  assert.deepEqual([status.shared.claude.count, status.shared.codex.count, status.shared.google.count], [0, 0, 0]);
  assert.equal(status.canChange, false);
  const models = await app({ op: "models", bot: "ledger", harness: "codex" });
  assert.equal(models.status, 409);
  assert.doesNotMatch(JSON.stringify(models.body), /sk-ant|theirs|sealed/);
  const before = await text();
  // A connection bound as one of the owner's bots cannot switch.
  store.objectReading = { home: "object", scope: "private", workspaceId: WS, names: [], client: { mail: { bound: async () => ({ served: true, bots: [{ bot: "ledger" }] }) } } };
  const result = await callTool("set_area", { bot_run: { bot: "ledger", op: "switch", testId: "00000000-0000-0000-0000-000000000000", revision: "r" } }, store, "team", { session: { ...store.actor, workspaceId: WS, workspaceSlug: "team", scopes: ["context:read", "context:write"] } });
  assert.equal(result.isError, true);
  assert.equal(await text(), before);
});

test("a card naming an absent, invalid or unreadable colleague environment reports no shared logins and refuses", async () => {
  for (const note of ["missing", "invalid", "private"]) {
    const { app, text } = await world({ card: cardOf("environment: ade/web"), shared: false, colleague: { note } });
    const before = await text();
    const status = (await app({ op: "status", bot: "ledger", harness: "codex" })).body;
    assert.equal(status.shared.claude.count, 0, note);
    assert.equal(status.shared.codex.count, 0, note);
    assert.equal(status.shared.google.count, 0, note);
    assert.equal(status.environment, null, note);
    assert.equal(status.canChange, false, note);
    const tested = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
    assert.equal(tested.status, 409, note);
    const switched = await app({ op: "switch", bot: "ledger", testId: "00000000-0000-0000-0000-000000000000", revision: status.revision });
    assert.equal(switched.status, 409, note);
    assert.equal(await text(), before, note);
  }
});

test("API-key bots stay on their own path for status, shared Google and shared Codex", async () => {
  const { store, app, text } = await world({ card: cardOf("billing: anthropic-key") });
  const before = await text();
  const status = (await app({ op: "status", bot: "ledger", harness: "codex" })).body;
  assert.equal(Object.hasOwn(status, "shared"), false);
  assert.equal(Object.hasOwn(status, "canChange"), false);
  const googleTest = await app({ op: "test", bot: "ledger", harness: "antigravity", model: "gemini-4-neon-medium" });
  assert.equal(googleTest.status, 409);
  const googleSwitch = await app({ op: "switch", bot: "ledger", harness: "antigravity", testId: "agy-00000000-0000-0000-0000-000000000000", revision: status.revision });
  assert.equal(googleSwitch.status, 409);
  const codexTest = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
  assert.equal(codexTest.status, 409);
  assert.equal(await readSharedProbe(store, "ledger"), null);
  assert.equal(await text(), before);
});

test("API-key bots keep today's previous Claude model", async () => {
  const { app } = await world({
    card: cardOf("billing: openrouter-key", "model: deepseek/deepseek-v4.1-flash-1214", "claude_model: deepseek/deepseek-v4.1-flash-1214", "claude_billing: openrouter-key"),
    shared: false,
  });
  const status = (await app({ op: "status", bot: "ledger", harness: "codex" })).body;
  assert.equal(status.previous, "deepseek/deepseek-v4.1-flash-1214");
  assert.equal(Object.hasOwn(status, "shared"), false);
});

test("legacy fallback and implicit backups keep their order on a shared-only switch", async () => {
  const legacy = await world({ card: cardOf("harness: codex", "model: gpt-5.4", "fallback: claude") });
  const legacyTest = await legacy.app({ op: "test", bot: "ledger", harness: "antigravity", model: "gemini-4-neon-medium" });
  assert.equal(legacyTest.status, 200, JSON.stringify(legacyTest.body));
  assert.deepEqual(legacyTest.body.tries.map((row) => row.id), ["google", "codex", "claude"]);
  const legacySwitch = await legacy.app({ op: "switch", bot: "ledger", testId: legacyTest.body.testId, revision: legacyTest.body.revision, harness: "antigravity" });
  assert.equal(legacySwitch.status, 200, JSON.stringify(legacySwitch.body));
  assert.deepEqual(noteProperties(await legacy.text()).fallbacks, ["codex", "claude"]);

  const implicit = await world({ card: cardOf("harness: antigravity", "model: gemini-4-neon-medium") });
  const implicitTest = await implicit.app({ op: "test", bot: "ledger", harness: "claude-code", model: "claude-sonnet-5-5" });
  assert.equal(implicitTest.status, 200, JSON.stringify(implicitTest.body));
  assert.deepEqual(implicitTest.body.tries.map((row) => row.id), ["claude", "google", "codex"]);
  const implicitSwitch = await implicit.app({ op: "switch", bot: "ledger", testId: implicitTest.body.testId, revision: implicitTest.body.revision });
  assert.equal(implicitSwitch.status, 200, JSON.stringify(implicitSwitch.body));
  assert.deepEqual(noteProperties(await implicit.text()).fallbacks, ["google", "codex"]);
});

test("a legacy environment login with no explicit connect time still saves after resting", async () => {
  const { store, app } = await world();
  const entries = await listMeta(store, KEYS, WS);
  const codexEntry = entries.find((entry) => entry.meta?.madeBy === "bot-runner" && entry.meta?.runnerEnvironment?.harness === "codex");
  assert.ok(codexEntry);
  const meta = await readMeta(store, KEYS, WS, codexEntry.id);
  delete meta.runnerEnvironment.connectedAt;
  await writeMeta(store, KEYS, WS, codexEntry.id, meta);
  const tested = await app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  const probe = await readSharedProbe(store, "ledger");
  assert.ok(probe);
  await restEnvironmentAccount(store, "web", "codex", probe.account, { durationMs: 60_000 });
  const switched = await app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.equal(switched.body.current.harness, "codex");
});

test("the remaining shared-only switches run on the provider that was tested", async () => {
  // Codex -> Claude.
  const fromCodex = await world({ card: cardOf("harness: codex", "model: gpt-5.4") });
  let tested = await fromCodex.app({ op: "test", bot: "ledger", harness: "claude-code", model: "claude-sonnet-5-5" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  let switched = await fromCodex.app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.equal((await nextRun(fromCodex.store, noteProperties(await fromCodex.text()))).harness, "claude-code");

  // Google -> Codex.
  const fromGoogle = await world({ card: cardOf("harness: antigravity", "model: gemini-4-neon-medium") });
  tested = await fromGoogle.app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4-mini" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  switched = await fromGoogle.app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  const run = await nextRun(fromGoogle.store, noteProperties(await fromGoogle.text()));
  assert.deepEqual([run.harness, run.model], ["codex", "gpt-5.4-mini"]);
});

test("shared-only bots without a saved claude_model get the Claude backup model for previous and can switch to Claude", async () => {
  const codex = await world({ card: cardOf("harness: codex", "model: gpt-5.4") });
  const status = (await codex.app({ op: "status", bot: "ledger", harness: "codex" })).body;
  assert.equal(status.previous, "claude-haiku-5-5");
  const tested = await codex.app({ op: "test", bot: "ledger", harness: "claude-code", model: status.previous });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  const switched = await codex.app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.equal(noteProperties(await codex.text()).model, "claude-haiku-5-5");

  const google = await world({ card: cardOf("harness: antigravity", "model: gemini-4-neon-medium") });
  const googleStatus = (await google.app({ op: "status", bot: "ledger", harness: "antigravity" })).body;
  assert.equal(googleStatus.previous, "claude-haiku-5-5");
});

test("order's harness-change hint follows the readable-environment gate", async () => {
  for (const note of ["missing", "private", "invalid"]) {
    const { app } = await world({ card: cardOf("environment: ade/web"), shared: false, colleague: { note } });
    const order = await app({ op: "order", bot: "ledger" });
    assert.equal(order.status, 200, note + " " + JSON.stringify(order.body));
    assert.equal(order.body.sharedLogins, 0, note);
    assert.equal(order.body.harnessChanges, false, note);
  }
  const present = await world({ card: cardOf("environment: ade/web"), shared: false, colleague: { note: "present" } });
  const order = await present.app({ op: "order", bot: "ledger" });
  assert.equal(order.status, 200, JSON.stringify(order.body));
  assert.ok(order.body.sharedLogins > 0);
  assert.equal(order.body.harnessChanges, true);
});

test("a login reconnected during the test invalidates it instead of validating the untested credential", async () => {
  let during = null;
  let codex;
  codex = await world({ duringRun: async () => { if (during !== null) await during(); } });
  during = async () => { await saveEnvironmentCodex(codex.store, "web", chat("reconnected"), { account: "account-1" }); };
  const tested = await codex.app({ op: "test", bot: "ledger", harness: "codex", model: "gpt-5.4" });
  assert.deepEqual([tested.status, tested.body.message], [409, "The login you tested was removed or reconnected. Test again."]);
  assert.equal(await readSharedProbe(codex.store, "ledger"), null);

  let googleDuring = null;
  let googleWorld;
  googleWorld = await world({ duringRun: async () => { if (googleDuring !== null) await googleDuring(); } });
  googleDuring = async () => { await saveEnvironmentAntigravity(googleWorld.store, "web", "n".repeat(44), google, { account: "account-1" }); };
  const googleTest = await googleWorld.app({ op: "test", bot: "ledger", harness: "antigravity", model: "gemini-4-neon-medium" });
  assert.deepEqual([googleTest.status, googleTest.body.message], [409, "The login you tested was removed or reconnected. Test again."]);
  assert.equal(await readSharedProbe(googleWorld.store, "ledger"), null);
});

test("API-key status does not read the shared environment", async () => {
  const { store, app } = await world({ card: cardOf("billing: anthropic-key", "environment: ade/web"), shared: false, colleague: { note: "present", logins: false } });
  store.env.WORKSPACE_STORE = { idFromName: (id) => id, get: () => ({ fetch: async () => { throw new Error("workspace busy"); } }) };
  const status = await app({ op: "status", bot: "ledger", harness: "codex" });
  assert.equal(status.status, 200, JSON.stringify(status.body));
  assert.equal(Object.hasOwn(status.body, "shared"), false);
  const google = await app({ op: "status", bot: "ledger", harness: "antigravity" });
  assert.equal(google.status, 200, JSON.stringify(google.body));
});

test("subscription cards keep a saved key-backed claude_model for previous and get a valid shared Claude target", async () => {
  const codex = await world({ card: cardOf("harness: codex", "model: gpt-5.4", "claude_model: z-ai/glm-5.4", "claude_billing: openrouter-key") });
  const status = (await codex.app({ op: "status", bot: "ledger", harness: "codex" })).body;
  assert.equal(status.previous, "z-ai/glm-5.4");
  assert.equal(status.claudeTarget, "claude-haiku-5-5");
  assert.ok(status.shared.claude.models.includes("claude-haiku-5-5"));
  const models = await codex.app({ op: "models", bot: "ledger", harness: "claude-code" });
  assert.equal(models.status, 200, JSON.stringify(models.body));
  assert.ok(models.body.models.includes("claude-haiku-5-5"));
  const tested = await codex.app({ op: "test", bot: "ledger", harness: "claude-code", model: status.claudeTarget });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  const switched = await codex.app({ op: "switch", bot: "ledger", testId: tested.body.testId, revision: tested.body.revision });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.equal(noteProperties(await codex.text()).model, "claude-haiku-5-5");

  const google = await world({ card: cardOf("harness: antigravity", "model: gemini-4-neon-medium", "claude_model: deepseek/deepseek-v4.1-flash-1214", "claude_billing: openrouter-key") });
  const googleStatus = (await google.app({ op: "status", bot: "ledger", harness: "antigravity" })).body;
  assert.equal(googleStatus.previous, "deepseek/deepseek-v4.1-flash-1214");
  assert.equal(googleStatus.claudeTarget, "claude-haiku-5-5");
  assert.ok(googleStatus.shared.claude.models.includes("claude-haiku-5-5"));
});

test("shared Google test omits a colleague environment's quota snapshot", async () => {
  const colleague = await world({ card: cardOf("environment: ade/web"), shared: false, colleague: { note: "present" } });
  const tested = await colleague.app({ op: "test", bot: "ledger", harness: "antigravity", model: "gemini-4-neon-medium" });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.equal(Object.hasOwn(tested.body, "quota"), false);
  const own = await world();
  const ownTest = await own.app({ op: "test", bot: "ledger", harness: "antigravity", model: "gemini-4-neon-medium" });
  assert.equal(ownTest.status, 200, JSON.stringify(ownTest.body));
  assert.ok(Array.isArray(ownTest.body.quota));
});

