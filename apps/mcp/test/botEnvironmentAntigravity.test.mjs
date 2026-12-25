import assert from "node:assert/strict";
import test from "node:test";
import { saveAccount } from "../src/botRunner/agyVault.js";
import { askOfBody } from "../src/botRunner/appRoute.js";
import { environmentSignInAct, validEnvironmentSignInAsk } from "../src/botRunner/environmentSignInAct.js";
import {
  ENVIRONMENT_HARNESSES,
  disconnectEnvironmentSignIn,
  environmentSignInFacts,
  loginBoxOf,
  openEnvironmentAntigravity,
  ownSignInPresent,
  restEnvironmentAccount,
  saveEnvironmentAntigravity,
} from "../src/botRunner/environmentSignIns.js";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const NORA = "user_nora";
const CARD = { name: "Ledger", owner: "@nora", path: "bots/nora/ledger/about.md", mine: true, props: { runs_on: "cloudflare", harness: "antigravity", model: "gemini-3-pro", billing: "subscription", environment: "web" } };
const WEB_NOTE = "---\nname: web\nnetwork: full\n---\n";
const readNote = (notes = { "bots/nora/environments/web.md": WEB_NOTE }) => async (path) => (Object.hasOwn(notes, path) ? { content: notes[path] } : null);

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
function vaultStore(userId = NORA) {
  const store = createMemoryStore();
  store.encryptionKey = KEYS;
  store.actor = { userId, workspaceId: "ws-1", workspaceSlug: "acme", name: "@nora" };
  return store;
}

const as = (store, userId) => Object.assign(Object.create(store), { actor: { ...store.actor, userId } });
const agyResult = (data = "sealed-profile-blob", models = [{ id: "gemini-3-pro" }], remaining = 0.8) => ({
  state: "connected",
  data,
  models,
  quota: [{ group: "default", buckets: [{ id: "hourly", remaining }] }],
});

function runnerEnv(answers, calls = [], extra = {}) {
  return {
    CONTEXT_BOT_RUNNER: "on",
    ...extra,
    BOT_RUNNER: {
      fetch: async (url, init) => {
        const path = new URL(url).pathname;
        const body = JSON.parse(init.body);
        calls.push({ path, body });
        const reply = typeof answers === "function" ? answers(path, body) : answers[path];
        return new Response(JSON.stringify(reply ?? { state: "failed" }), { status: 200 });
      },
    },
  };
}

test("Antigravity is in ENVIRONMENT_HARNESSES and supports login-start, idempotent finish, status, and disconnect", async () => {
  assert.deepEqual(ENVIRONMENT_HARNESSES, ["claude-code", "codex", "antigravity"]);
  const store = vaultStore();
  const calls = [];
  const env = runnerEnv((path, body) => {
    if (path !== "/antigravity") return { state: "failed" };
    if (body.op === "login-start") return { state: "pending", url: "https://accounts.google.com/o/oauth2/auth?x=1", expires: 123456 };
    if (body.op === "login-finish" && body.code === "valid-google-code-123") return agyResult("sealed-one");
    return { state: "pending" };
  }, calls);
  const act = (ask) => environmentSignInAct({ bot: "ledger", environment: "web", ...ask }, store, { scope: "private" }, env, CARD, { readNote: readNote() });

  const [started, s1] = await act({ op: "environment-login-start", harness: "antigravity", account: "account-1" });
  assert.equal(s1, 200);
  assert.equal(started.state, "pending");
  assert.equal(started.account, "account-1");
  assert.match(started.loginId, /^[a-f0-9]{32}$/);
  assert.equal(calls[0].body.owner, NORA);
  assert.equal(calls[0].body.bot, await loginBoxOf(store, "web", "antigravity", "account-1"));
  assert.match(calls[0].body.bot, /^env-[a-f0-9]{32}$/);

  // Polling without code while pending stays pending.
  const [stillPending] = await act({ op: "environment-login-finish", harness: "antigravity", account: "account-1", loginId: started.loginId });
  assert.deepEqual(stillPending, { state: "pending" });

  // Finishing with code saves sealed profile under account-1.
  const [done, s2] = await act({ op: "environment-login-finish", harness: "antigravity", account: "account-1", loginId: started.loginId, code: "valid-google-code-123" });
  assert.equal(s2, 200);
  assert.equal(done.state, "connected");
  assert.equal(done.account, "account-1");
  assert.equal(done.models[0].id, "gemini-3-pro");
  assert.equal(JSON.stringify(done).includes("sealed-one"), false);

  // Idempotent poll without code returns connected for the same loginId without calling runner.
  const before = calls.length;
  const [again] = await act({ op: "environment-login-finish", harness: "antigravity", account: "account-1", loginId: started.loginId });
  assert.equal(calls.length, before);
  assert.equal(again.state, "connected");
  assert.equal(again.account, "account-1");

  // Status shows safe fields (models, quota) and never leaks key, data, or loginId.
  const [status] = await act({ op: "environment-status" });
  const agy = status.signIns.find((each) => each.harness === "antigravity");
  assert.equal(agy.connected, true);
  assert.equal(agy.connectedCount, 1);
  assert.equal(agy.healthyCount, 1);
  assert.equal(agy.accounts[0].account, "account-1");
  assert.equal(agy.accounts[0].models[0].id, "gemini-3-pro");
  const raw = JSON.stringify(agy);
  assert.equal(raw.includes("sealed-one"), false);
  assert.equal(raw.includes(started.loginId), false);
  assert.equal(raw.includes("key"), false);

  // Disconnect tombstones the slot; open returns null and another person never sees it.
  const [disc] = await act({ op: "environment-disconnect", harness: "antigravity", account: "account-1" });
  assert.deepEqual(disc, { ok: true, removed: true, account: "account-1", removedAccounts: ["account-1"] });
  assert.equal(await openEnvironmentAntigravity(store, "web", "gemini-3-pro", { bot: "ledger" }), null);

  // Kill switch refuses Antigravity environment ops.
  const offEnv = runnerEnv({}, [], { CONTEXT_BOT_ENVIRONMENT_SIGN_INS: "off" });
  const [, offStatus] = await environmentSignInAct({ op: "environment-status", bot: "ledger", environment: "web" }, store, { scope: "private" }, offEnv, CARD, { readNote: readNote() });
  assert.equal(offStatus, 409);
});

test("Antigravity pool validates ask shapes, spreads bots across healthy slots, skips exhausted quota, and fails over", async () => {
  assert.equal(validEnvironmentSignInAsk({ op: "environment-login-finish", bot: "ledger", environment: "web", harness: "antigravity", loginId: "a".repeat(32) }), true);
  assert.equal(validEnvironmentSignInAsk({ op: "environment-login-finish", bot: "ledger", environment: "web", harness: "antigravity", loginId: "a".repeat(32), code: "bad" }), false);
  assert.equal(askOfBody({ op: "environment-login-start", bot: "ledger", environment: "web", harness: "antigravity", account: "account-2" })?.harness, "antigravity");

  const store = vaultStore();
  const key1 = btoa("1".repeat(32));
  const key2 = btoa("2".repeat(32));
  const key3 = btoa("3".repeat(32));
  await saveEnvironmentAntigravity(store, "web", key1, agyResult("data-1", [{ id: "gemini-3-pro" }], 0.9), { account: "account-1" });
  await saveEnvironmentAntigravity(store, "web", key2, agyResult("data-2", [{ id: "gemini-3-pro" }], 0.9), { account: "account-2" });
  // Account 3 has exhausted stored quota so it must be skipped.
  await saveEnvironmentAntigravity(store, "web", key3, agyResult("data-3", [{ id: "gemini-3-pro" }], 0), { account: "account-3" });
  // Another person's entry is never returned.
  await saveEnvironmentAntigravity(as(store, "user_other"), "web", btoa("9".repeat(32)), agyResult("other-data"), { account: "account-1" });

  // Bots spread across healthy accounts 1 and 2, never picking exhausted account-3.
  const picked = new Set();
  for (let i = 0; i < 20; i += 1) {
    const got = await openEnvironmentAntigravity(store, "web", "gemini-3-pro", { bot: `worker-${i}` });
    assert.ok(got);
    assert.notEqual(got.account, "account-3");
    assert.equal(got.hasOtherHealthy, true);
    picked.add(got.account);
  }
  assert.deepEqual([...picked].sort(), ["account-1", "account-2"]);

  // Model mismatch returns null.
  assert.equal(await openEnvironmentAntigravity(store, "web", "missing-model", { bot: "worker-0" }), null);

  // Resting account-1 fails over cleanly to account-2.
  const first = await restEnvironmentAccount(store, "web", "antigravity", "account-1");
  assert.equal(first.ok, true);
  const failover = await openEnvironmentAntigravity(store, "web", "gemini-3-pro", { bot: "worker-0" });
  assert.equal(failover.account, "account-2");
  assert.equal(failover.profile.data, "data-2");
  assert.equal(failover.hasOtherHealthy, false);
  const facts = (await environmentSignInFacts(store, "web")).find((f) => f.harness === "antigravity");
  assert.equal(facts.connectedCount, 3);
  assert.equal(facts.healthyCount, 2);

  // Disconnect without account removes all live slots.
  const all = await disconnectEnvironmentSignIn(store, "web", "antigravity");
  assert.deepEqual(all, { ok: true, removed: true, removedAccounts: ["account-1", "account-2", "account-3"] });
});

test("bot's own Antigravity sign-in takes priority and gate rests rate-limited environment account via /runner/end", async () => {
  const store = vaultStore();
  await saveEnvironmentAntigravity(store, "web", btoa("e".repeat(32)), agyResult("env-data"), { account: "account-1" });
  assert.equal(await ownSignInPresent(store, "ledger", "antigravity"), false);
  const ownRef = await saveAccount(store, "ledger", btoa("o".repeat(32)), agyResult("own-data"), "b".repeat(32));
  assert.ok(ownRef);
  assert.equal(await ownSignInPresent(store, "ledger", "antigravity"), true);

  // Gate starts a bot with no own Antigravity sign-in using the environment pool, passing model & bot.
  const poolStore = vaultStore();
  await saveEnvironmentAntigravity(poolStore, "web", btoa("p".repeat(32)), agyResult("pool-data"), { account: "account-1" });
  const env = { CONTEXT_BOT_RUNNER: "on", PUBLIC_ORIGIN: "https://mcp.example.invalid", CONTEXT_UNIFIED_INBOX: "on", CONTEXT_UNIFIED_INBOX_WORKSPACES: "acme" };
  const GRANT = "cat_" + "a".repeat(64);
  const ended = [];
  const controlPlane = {
    botRunGrant: async () => ({ grant: { accessToken: GRANT } }),
    botRunEnd: async (_workspace, { grants }) => (ended.push(grants), { ok: true }),
  };
  const deps = {
    controlPlane,
    openStore: async () => poolStore,
    resolve: async () => ({ workspaceId: "ws-1", workspaceSlug: "acme", actorUserId: NORA, flags: [], scope: "private" }),
    findCard: async () => CARD,
    openGoogle: async () => null,
    bind: async () => ({ ok: true }),
    callTool: async () => ({ content: [] }),
    attach: (s) => s,
    readNote: async (_s, _sc, path) => (path === "bots/nora/environments/web.md" ? { content: [{ type: "text", text: `path: ${path}\netag: e1\n\n${WEB_NOTE}` }] } : { isError: true, content: [] }),
    openSecrets: async () => [],
    extraSecrets: async () => [],
  };
  const startRes = await serveRunnerGate(
    new Request("https://gate.local/runner/start", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "ws-1", bot: "ledger", owner: "@nora", botName: "Ledger", spentUsd: 0, raisedUsd: 0, antigravity: true, inject: true }),
    }),
    env,
    deps,
  );
  const startJson = await startRes.json();
  assert.equal(startJson.run?.harness, "antigravity", JSON.stringify(startJson));
  assert.equal(startJson.run.environmentAccount, "account-1");
  assert.equal(startJson.run.profile.data, "pool-data");

  // /runner/end with rateLimited:true rests the Antigravity environment slot.
  const endRes = await serveRunnerGate(
    new Request("https://gate.local/runner/end", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "ws-1", bot: "ledger", owner: "@nora", harness: "antigravity", environmentAccount: "account-1", rateLimited: true, grants: ["f".repeat(64)] }),
    }),
    env,
    deps,
  );
  assert.deepEqual(await endRes.json(), { ok: true, rested: true });
  // The look at the card had a grant of its own, which ends beside the run's (SUPA-367).
  assert.deepEqual(ended, [[startJson.run.grant], ["f".repeat(64)]]);
  assert.equal(await openEnvironmentAntigravity(poolStore, "web", "gemini-3-pro", { bot: "ledger" }), null);
});
