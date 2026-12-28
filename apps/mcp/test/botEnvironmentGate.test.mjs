/**
 * Environments and injected secrets on the bot runner's door (`src/botRunner/gate.js`, `environment.js`,
 * `networkSecrets.js`; SUPA-208). A run gets its card's environment and its secrets only for its own person's bot; the
 * container's environment holds placeholders, never a value; a network secret is sealed per person and environment and
 * never listed with its value. Fake values throughout.
 *
 * Sabotage record (2026-12-12, a temporary local edit, reverted): `injectionOf` handing the real grant as
 * CONTEXT_TOKEN makes the first test here and the gateway's "placeholders in its environment" test fail.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { injectionOf } from "../src/botRunner/environment.js";
import { listNetworkSecrets, openNetworkSecrets, removeNetworkSecret, saveNetworkSecret } from "../src/botRunner/networkSecrets.js";
import { openCredential, saveCredential } from "../src/botRunner/credential.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const WS = "workspace1";
const TOKEN = "cat_" + "a".repeat(64);
const MODEL_TOKEN = "sk-ant-oat01-" + "b".repeat(40);
const NET_VALUE = "net-secret-" + "c".repeat(30);
const CLOUD = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", environment: "web" };
const FENCE = "```";
const NOTE = `---\nnetwork: allowlist\nhosts: [registry.npmjs.org]\nrepos: [acme/site]\n---\n## Setup\n${FENCE}bash\nnpm ci\n${FENCE}\n## Variables\n${FENCE}\nNODE_ENV=production\n${FENCE}\n`;
const env = { CONTEXT_BOT_RUNNER: "on", PUBLIC_ORIGIN: "https://mcp.example.invalid" };

function harness({ card = { path: "bots/nora/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@nora", mine: true }, notes = { "bots/nora/environments/web.md": NOTE } } = {}) {
  const calls = { ended: 0, read: [], opened: [], modelOpened: 0, extra: 0 };
  const deps = {
    controlPlane: { botRunGrant: async () => ({ grant: { accessToken: TOKEN } }), botRunEnd: async () => ((calls.ended += 1), { status: "ended" }) },
    resolve: async () => ({ workspaceId: WS, flags: [], scope: "private" }),
    openStore: async () => ({}),
    attach: () => {},
    findCard: async () => card,
    openKey: async () => ((calls.modelOpened += 1), { billing: "subscription", token: MODEL_TOKEN }),
    bind: async () => ({ ok: true }),
    callTool: async () => ({ content: [] }),
    readNote: async (_store, scope, path) => {
      calls.read.push({ scope, path });
      return path in notes ? { content: [{ type: "text", text: `path: ${path}\netag: e1\n\n${notes[path]}` }] } : { isError: true, content: [{ type: "text", text: "not found" }] };
    },
    openSecrets: async (_store, name) => {
      calls.opened.push(name);
      return [{ host: "registry.npmjs.org", header: "Authorization", value: `Bearer ${NET_VALUE}` }];
    },
    extraSecrets: async () => {
      calls.extra += 1;
      return [{ host: "github.com", header: "Authorization", value: "Basic gh-fake" }, { host: "api.anthropic.com", header: "Authorization", value: "Bearer hijack" }];
    },
  };
  return { calls, deps };
}

const start = (body = {}) =>
  new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", spentUsd: 0, raisedUsd: 0, inject: true, ...body }) });

test("a card's environment comes with the run, read as the person, with its network and extra secrets injected", async () => {
  const { calls, deps } = harness();
  const { run } = await (await serveRunnerGate(start(), env, deps)).json();
  assert.deepEqual(run.environment, { network: "allowlist", hosts: ["registry.npmjs.org"], repos: ["acme/site"], setup: "npm ci", variables: { NODE_ENV: "production" } });
  assert.deepEqual(calls.read, [{ scope: "private", path: "bots/nora/environments/web.md" }]);
  assert.deepEqual(calls.opened, ["web"]);
  assert.deepEqual(run.secrets.map((each) => each.host), ["api.anthropic.com", "mcp.example.invalid", "registry.npmjs.org", "github.com"]);
  // The model's host keeps the model credential: nothing added later takes its place.
  assert.equal(run.secrets[0].value, `Bearer ${MODEL_TOKEN}`);
  assert.equal(JSON.stringify(run.secrets).includes("hijack"), false);
  for (const value of [TOKEN, MODEL_TOKEN, NET_VALUE]) {
    assert.equal(JSON.stringify(run.env).includes(value), false);
    assert.equal(JSON.stringify(run.environment).includes(value), false);
  }
});

test("another person's bot gets no environment and no secret is opened", async () => {
  const { calls, deps } = harness({ card: { path: "bots/lin/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@lin", mine: false } });
  const answer = await (await serveRunnerGate(start(), env, deps)).json();
  assert.equal(answer.skip, "not their bot");
  assert.equal(answer.run, undefined);
  assert.deepEqual(calls.opened, []);
  assert.equal(calls.extra, 0);
  assert.equal(calls.read.length, 0);
});

for (const [why, notes, reason] of [
  ["a missing environment note", {}, "no environment"],
  ["an environment with a secret-shaped variable", { "bots/nora/environments/web.md": `## Variables\n${FENCE}\nDB_PASSWORD=hunter22x\n${FENCE}\n` }, "bad environment"],
]) {
  test(`${why}: nothing starts, no secret is opened, and the grant ends`, async () => {
    const { calls, deps } = harness({ notes });
    const answer = await (await serveRunnerGate(start(), env, deps)).json();
    assert.equal(answer.skip, reason);
    assert.equal(answer.run, undefined);
    assert.deepEqual(calls.opened, []);
    assert.equal(calls.modelOpened, 0);
    assert.equal(calls.ended, 1);
  });
}

test("a card with no environment opens no network secrets but still injects the model's and Context's", async () => {
  const { calls, deps } = harness({ card: { path: "bots/nora/ledger/about.md", props: { ...CLOUD, environment: undefined }, name: "Ledger", owner: "@nora", mine: true } });
  const { run } = await (await serveRunnerGate(start(), env, deps)).json();
  assert.equal(run.environment, null);
  assert.deepEqual(calls.opened, []);
  assert.deepEqual(run.secrets.map((each) => each.host), ["api.anthropic.com", "mcp.example.invalid", "github.com"]);
});

test("a runner that does not inject is refused, so no credential is ever handed for a container's environment", async () => {
  const { calls, deps } = harness();
  const answer = await (await serveRunnerGate(start({ inject: undefined }), env, deps)).json();
  assert.equal(answer.skip, "old runner");
  assert.equal(answer.run, undefined);
  assert.equal(calls.ended, 1);
});

test("injection drops malformed secrets and keeps the first per host", () => {
  const out = injectionOf({
    credential: { billing: "anthropic-key", token: "k".repeat(30) },
    model: "claude-sonnet-5-5",
    grant: { accessToken: TOKEN },
    env,
    networkSecrets: [{ host: "MCP.example.invalid", header: "Authorization", value: "Bearer other" }, { host: "x.example.com", header: 4, value: "v" }],
  });
  assert.deepEqual(out.secrets.map((each) => [each.host, each.header]), [["api.anthropic.com", "x-api-key"], ["mcp.example.invalid", "Authorization"]]);
  assert.equal(out.secrets[1].value, `Bearer ${TOKEN}`);
});

test("only the bot's own OpenRouter key is marked as its model key, never an environment's secret for that host", () => {
  const mine = `sk-or-v1-${"k".repeat(30)}`;
  const own = { host: "openrouter.ai", header: "Authorization", value: "Bearer other", openRouter: true };
  const marks = (credential) => injectionOf({ credential, model: "deepseek-flash", grant: { accessToken: TOKEN }, env, networkSecrets: [own] })
    .secrets.filter((each) => each.host === "openrouter.ai").map((each) => [each.value, each.openRouter]);
  assert.deepEqual(marks({ billing: "deepseek-key", token: mine }), [[`Bearer ${mine}`, true]]);
  assert.deepEqual(marks({ billing: "anthropic-key", token: "k".repeat(30) }), [["Bearer other", undefined]]);
});

// ── Sealed in the vault ──

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
function vaultStore(userId) {
  const store = createMemoryStore();
  store.encryptionKey = KEYS;
  store.actor = { userId, workspaceId: WS, name: "@nora" };
  return store;
}
const as = (store, userId) => Object.assign(Object.create(store), { actor: { ...store.actor, userId } });

test("a network secret is sealed per person and environment, listed without its value, opened as a header, removed", async () => {
  const store = vaultStore("user_nora");
  assert.deepEqual(await saveNetworkSecret(store, { environment: "web", host: "Registry.npmjs.org", value: NET_VALUE }), { ok: true, host: "registry.npmjs.org", header: "Authorization", scheme: "Bearer" });
  assert.equal((await saveNetworkSecret(store, { environment: "web", host: "api.example.com", header: "x-api-key", value: NET_VALUE })).scheme, "");
  // Saving the same host again replaces it.
  await saveNetworkSecret(store, { environment: "web", host: "registry.npmjs.org", value: NET_VALUE + "2" });
  const listed = await listNetworkSecrets(store, "web");
  assert.deepEqual(listed, [
    { environment: "web", host: "api.example.com", header: "x-api-key", scheme: "" },
    { environment: "web", host: "registry.npmjs.org", header: "Authorization", scheme: "Bearer" },
  ]);
  assert.equal(JSON.stringify(listed).includes(NET_VALUE), false);
  assert.deepEqual(await openNetworkSecrets(store, "web"), [
    { host: "api.example.com", header: "x-api-key", value: NET_VALUE },
    { host: "registry.npmjs.org", header: "Authorization", value: `Bearer ${NET_VALUE}2` },
  ]);
  assert.deepEqual(await openNetworkSecrets(store, "other"), []);
  // Another member of the workspace neither sees, opens nor removes them.
  const lin = as(store, "user_lin");
  assert.deepEqual(await listNetworkSecrets(lin, "web"), []);
  assert.deepEqual(await openNetworkSecrets(lin, "web"), []);
  assert.deepEqual(await removeNetworkSecret(lin, { environment: "web", host: "api.example.com" }), { ok: true, removed: false });
  assert.deepEqual(await removeNetworkSecret(store, { environment: "web", host: "api.example.com" }), { ok: true, removed: true });
  assert.deepEqual((await listNetworkSecrets(store, "web")).map((each) => each.host), ["registry.npmjs.org"]);
});

test("a network secret is never taken as the bot's model credential, nor the other way round", async () => {
  const store = vaultStore("user_nora");
  await saveNetworkSecret(store, { environment: "ledger", host: "api.example.com", value: NET_VALUE });
  assert.equal(await openCredential(store, "ledger"), null);
  await saveCredential(store, { bot: "ledger", name: "Ledger", billing: "subscription", secret: MODEL_TOKEN });
  assert.deepEqual((await openNetworkSecrets(store, "ledger")).map((each) => each.host), ["api.example.com"]);
});

for (const [why, ask] of [
  ["a wildcard host", { environment: "web", host: "*.example.com", value: NET_VALUE }],
  ["a host with a scheme", { environment: "web", host: "https://example.com", value: NET_VALUE }],
  ["a Host header", { environment: "web", host: "example.com", header: "Host", value: NET_VALUE }],
  ["a bad environment", { environment: "../web", host: "example.com", value: NET_VALUE }],
  ["a value with spaces", { environment: "web", host: "example.com", value: "two words that are long enough" }],
]) {
  test(`saving refuses ${why}`, async () => {
    const store = vaultStore("user_nora");
    assert.equal(typeof (await saveNetworkSecret(store, ask)).error, "string");
    assert.deepEqual(await listNetworkSecrets(store, "web"), []);
  });
}
