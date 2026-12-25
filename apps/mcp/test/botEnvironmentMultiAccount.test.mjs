/**
 * Multi-account pooling and per-account rate-limit failover for environment model sign-ins (SUPA-300 extension):
 * backward compatibility with single-account v1 entries, adding multiple Claude and Codex accounts without overwriting,
 * disconnecting one account without affecting peers, deterministic bot spreading, and failing over to a healthy peer
 * in the same harness before falling back to the next harness. Synthetic values only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import {
  disconnectEnvironmentSignIn,
  environmentSignInFacts,
  loginBoxOf,
  openEnvironmentClaude,
  openEnvironmentCodex,
  restEnvironmentAccount,
  saveEnvironmentClaude,
  saveEnvironmentCodex,
} from "../src/botRunner/environmentSignIns.js";
import { environmentSignInAct } from "../src/botRunner/environmentSignInAct.js";
import { newEntryId, writeEntry } from "../src/vault/entries.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const WS = "workspace1";
const NORA = "user_nora";
const GRANT = "cat_" + "a".repeat(64);
const ENV_CLAUDE = "sk-ant-oat01-env-" + "c".repeat(40);
const ENV_CLAUDE_2 = "sk-ant-oat01-env2-" + "d".repeat(40);
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const FENCE = "```";
const NOTE = `---\nnetwork: allowlist\nhosts: [registry.npmjs.org]\n---\n## Setup\n${FENCE}bash\nnpm ci\n${FENCE}\n`;
const CLAUDE_CARD = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", environment: "web" };
const CARD = { path: "bots/nora/ledger/about.md", props: {}, name: "Ledger", owner: "@nora", mine: true };

function jwt(label, inSeconds = 86400) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ exp: Math.floor(Date.now() / 1000) + inSeconds, label })}.synthetic-signature`;
}
const ENV_CODEX = { access_token: jwt("env"), refresh_token: "rt-env-" + "f".repeat(30), account_id: "acct-env" };

function vaultStore(userId = NORA, workspaceId = WS) {
  const store = createMemoryStore();
  store.encryptionKey = KEYS;
  store.actor = { userId, workspaceId, name: "@nora" };
  return store;
}

const readNote = (notes = { "bots/nora/environments/web.md": NOTE }) => async (_store, _scope, path) =>
  path in notes ? { content: [{ type: "text", text: `path: ${path}\n\n${notes[path]}` }] } : { isError: true, content: [] };

function chatgpt() {
  return {
    async fetch(_url, init) {
      const auth = init?.headers?.Authorization ?? "";
      const account = init?.headers?.["ChatGPT-Account-Id"];
      if (!auth.startsWith("Bearer ")) return new Response("{}", { status: 401 });
      return Response.json({ accounts: [{ id: account, workspace_backend_origin: "NO_CONSTRAINT", account_routing_override: "NO_CONSTRAINT" }] });
    },
  };
}

function runnerEnv(answers, calls = []) {
  return {
    CONTEXT_BOT_RUNNER: "on",
    BOT_RUNNER: {
      async fetch(url, init) {
        const path = new URL(url).pathname;
        const body = JSON.parse(init.body);
        calls.push({ path, body });
        const answer = answers[path];
        return Response.json(typeof answer === "function" ? answer(body) : answer ?? { error: "unknown" });
      },
    },
  };
}

async function startRun(store, { props = CLAUDE_CARD, body = {}, env = {}, notes = { "bots/nora/environments/web.md": NOTE }, fetcher } = {}) {
  const response = await serveRunnerGate(
    new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: store.actor.workspaceId, bot: "ledger", owner: "@nora", botName: "Ledger", spentUsd: 0, raisedUsd: 0, inject: true, codex: true, ...body }) }),
    { CONTEXT_BOT_RUNNER: "on", PUBLIC_ORIGIN: "https://mcp.example.invalid", BOT_RUNNER: chatgpt(), ...env },
    {
      controlPlane: { botRunGrant: async () => ({ grant: { accessToken: GRANT } }), botRunEnd: async () => ({ status: "ended" }) },
      resolve: async () => ({ workspaceId: store.actor.workspaceId, actorUserId: store.actor.userId, flags: [], scope: "private" }),
      openStore: async () => store,
      attach: () => {},
      findCard: async () => ({ path: "bots/nora/ledger/about.md", props, name: "Ledger", owner: "@nora", mine: true }),
      bind: async () => ({ ok: true }),
      callTool: async () => ({ content: [] }),
      readNote: readNote(notes),
      openSecrets: async () => [],
      extraSecrets: async () => [],
      fetcher: fetcher ?? (async () => new Response("{}", { status: 500 })),
    },
  );
  return { status: response.status, answer: await response.json() };
}

// ── Multi-account pooling, backward compat & rate-limit failover ──

test("backward compatibility: legacy v1 entries without account field work as account-1 and migrate cleanly", async () => {
  const store = vaultStore();
  // Seed a v1 entry directly, matching PR #1354's exact shape (no runnerEnvironment.account).
  await writeEntry(store, KEYS, WS, {
    id: newEntryId(),
    meta: {
      type: "secret",
      name: "web environment Claude sign-in",
      sites: [],
      fields: [],
      people: [NORA],
      createdBy: NORA,
      createdAt: 1000,
      updatedAt: 2000,
      madeBy: "bot-runner",
      runnerEnvironment: { environment: "web", harness: "claude-code", version: "v1-legacy", billing: "subscription" },
    },
    secret: { fields: [], runnerEnvironment: { token: ENV_CLAUDE } },
  });
  const facts = await environmentSignInFacts(store, "web");
  const claude = facts.find((each) => each.harness === "claude-code");
  assert.equal(claude.connected, true);
  assert.equal(claude.connectedCount, 1);
  assert.equal(claude.healthyCount, 1);
  assert.equal(claude.resting, false);
  assert.deepEqual(claude.accounts.map((a) => [a.account, a.connected, a.connectedAt, a.resting]), [["account-1", true, 2000, false]]);
  assert.equal((await openEnvironmentClaude(store, "web")).account, "account-1");
  // Appending a second account without specifying account keeps the legacy account-1 intact!
  assert.deepEqual(await saveEnvironmentClaude(store, "web", ENV_CLAUDE_2), { ok: true, account: "account-2" });
  const two = (await environmentSignInFacts(store, "web")).find((each) => each.harness === "claude-code");
  assert.deepEqual(two.accounts.map((a) => a.account), ["account-1", "account-2"]);
  // Replacing account-1 explicitly migrates it in place without touching account-2.
  const ENV_CLAUDE_3 = "sk-ant-oat01-env3-" + "g".repeat(40);
  assert.deepEqual(await saveEnvironmentClaude(store, "web", ENV_CLAUDE_3, { account: "account-1" }), { ok: true, account: "account-1" });
  assert.equal((await openEnvironmentClaude(store, "web", { bot: "a" })).token === ENV_CLAUDE_3 || (await openEnvironmentClaude(store, "web", { bot: "a" })).token === ENV_CLAUDE_2, true);
  // Disconnecting account-1 leaves account-2 live.
  assert.deepEqual(await disconnectEnvironmentSignIn(store, "web", "claude-code", { account: "account-1" }), { ok: true, removed: true, account: "account-1", removedAccounts: ["account-1"] });
  const remaining = await openEnvironmentClaude(store, "web");
  assert.equal(remaining.account, "account-2");
  assert.equal(remaining.token, ENV_CLAUDE_2);
});

test("multi-account pool: adding 2+ Claude and 1+ Codex accounts does not overwrite, and disconnecting one preserves the rest", async () => {
  const store = vaultStore();
  const ENV_CLAUDE_3 = "sk-ant-oat01-env3-" + "h".repeat(40);
  const calls = [];
  const tokens = [ENV_CLAUDE, ENV_CLAUDE_2, ENV_CLAUDE_3];
  let idx = 0;
  const env = runnerEnv({
    "/login/start": { loginId: "abcd1234", url: "https://claude.example.invalid/oauth?state=x" },
    "/login/finish": () => ({ token: tokens[idx++] }),
    "/codex/start": { code: "ABCD-EFGH", loginId: "c".repeat(32), expires: 900 },
    "/codex/check": { state: "connected", ...ENV_CODEX },
  }, calls);
  const act = (ask) => environmentSignInAct({ bot: "ledger", environment: "web", ...ask }, store, { scope: "private" }, env, CARD, { readNote: readNote() });

  // Sequential adds without account append account-1, account-2, account-3.
  assert.deepEqual(await act({ op: "environment-login-finish", harness: "claude-code", loginId: "abcd1234", code: "c111" }), [{ state: "connected", account: "account-1" }, 200]);
  assert.deepEqual(await act({ op: "environment-login-finish", harness: "claude-code", loginId: "abcd1234", code: "c222" }), [{ state: "connected", account: "account-2" }, 200]);
  assert.deepEqual(await act({ op: "environment-login-finish", harness: "claude-code", loginId: "abcd1234", code: "c333" }), [{ state: "connected", account: "account-3" }, 200]);
  // Explicit Codex slot uses its own dedicated login box.
  const [cStart, cStartStatus] = await act({ op: "environment-login-start", harness: "codex", account: "primary" });
  assert.equal(cStartStatus, 200);
  assert.equal(cStart.account, "primary");
  assert.equal(calls.at(-1).body.bot, await loginBoxOf(store, "web", "codex", "primary"));
  assert.notEqual(calls.at(-1).body.bot, await loginBoxOf(store, "web", "codex"));
  assert.deepEqual(await act({ op: "environment-login-finish", harness: "codex", account: "primary", loginId: "c".repeat(32) }), [{ state: "connected", account: "primary" }, 200]);

  const [status] = await act({ op: "environment-status" });
  const claudeStatus = status.signIns.find((each) => each.harness === "claude-code");
  assert.equal(claudeStatus.connected, true);
  assert.equal(claudeStatus.connectedCount, 3);
  assert.equal(claudeStatus.healthyCount, 3);
  assert.deepEqual(claudeStatus.accounts.map((a) => a.account), ["account-1", "account-2", "account-3"]);
  const codexStatus = status.signIns.find((each) => each.harness === "codex");
  assert.deepEqual(codexStatus.accounts.map((a) => a.account), ["primary"]);

  // Disconnect account-2 only; account-1, account-3 and codex primary stay connected.
  assert.deepEqual(await act({ op: "environment-disconnect", harness: "claude-code", account: "account-2" }), [{ ok: true, removed: true, account: "account-2", removedAccounts: ["account-2"] }, 200]);
  const [after] = await act({ op: "environment-status" });
  assert.deepEqual(after.signIns.find((each) => each.harness === "claude-code").accounts.map((a) => a.account), ["account-1", "account-3"]);
  assert.deepEqual(after.signIns.find((each) => each.harness === "codex").accounts.map((a) => a.account), ["primary"]);
});

test("spreading and failover: bots distribute across healthy accounts, fail over to peer before next harness, and honor /runner/end rateLimited", async () => {
  const store = vaultStore();
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE);
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE_2);
  await saveEnvironmentCodex(store, "web", ENV_CODEX);

  // Spread check: across a pool of bot names, both accounts are selected deterministically.
  const bots = ["anvil", "closer", "forge", "ledger", "tex-worker", "torvalds", "workhorse", "canary"];
  const picked = new Map();
  for (const bot of bots) {
    const first = await openEnvironmentClaude(store, "web", { bot });
    const again = await openEnvironmentClaude(store, "web", { bot });
    assert.equal(first.account, again.account, "deterministic sticky affinity per bot");
    assert.equal(first.hasOtherHealthy, true);
    picked.set(first.account, (picked.get(first.account) ?? 0) + 1);
  }
  assert.ok(picked.get("account-1") >= 1 && picked.get("account-2") >= 1, `expected spread across both accounts, got ${JSON.stringify([...picked])}`);

  // Start a run for ledger with fallback: codex.
  const props = { ...CLAUDE_CARD, fallbacks: ["codex"] };
  const firstRun = await startRun(store, { props, body: { bot: "ledger" } });
  const firstAccount = firstRun.answer.run.environmentAccount;
  const peerAccount = firstAccount === "account-1" ? "account-2" : "account-1";
  assert.equal(firstRun.answer.run.harness, "claude-code");
  assert.equal(firstRun.answer.run.environmentHealthyPeers, true);

  // Report rateLimited on /runner/end for firstAccount.
  const endRes = await serveRunnerGate(
    new Request("https://gate/runner/end", {
      method: "POST",
      body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", harness: "claude-code", environmentAccount: firstAccount, rateLimited: true }),
    }),
    { CONTEXT_BOT_RUNNER: "on", PUBLIC_ORIGIN: "https://mcp.example.invalid", BOT_RUNNER: chatgpt() },
    {
      controlPlane: { botRunGrant: async () => ({ grant: { accessToken: GRANT } }), botRunEnd: async () => ({ status: "ended" }) },
      resolve: async () => ({ workspaceId: WS, actorUserId: NORA, flags: [], scope: "private" }),
      openStore: async () => store,
      attach: () => {},
      findCard: async () => ({ path: "bots/nora/ledger/about.md", props, name: "Ledger", owner: "@nora", mine: true }),
      readNote: readNote(),
    },
  );
  assert.deepEqual(await endRes.json(), { ok: true, rested: true });

  // environment-status reports firstAccount resting and peerAccount healthy.
  const claudeFacts = (await environmentSignInFacts(store, "web")).find((each) => each.harness === "claude-code");
  assert.equal(claudeFacts.connectedCount, 2);
  assert.equal(claudeFacts.healthyCount, 1);
  assert.equal(claudeFacts.resting, false);
  assert.equal(claudeFacts.accounts.find((a) => a.account === firstAccount).resting, true);
  assert.equal(claudeFacts.accounts.find((a) => a.account === peerAccount).resting, false);

  // Next run for ledger stays on claude-code and fails over to peerAccount!
  const secondRun = await startRun(store, { props, body: { bot: "ledger" } });
  assert.equal(secondRun.answer.run.harness, "claude-code");
  assert.equal(secondRun.answer.run.environmentAccount, peerAccount);
  assert.equal(secondRun.answer.run.environmentHealthyPeers, false);

  // Once peerAccount ALSO hits a rate limit, ledger falls back to Codex!
  assert.equal((await restEnvironmentAccount(store, "web", "claude-code", peerAccount)).ok, true);
  const allResting = (await environmentSignInFacts(store, "web")).find((each) => each.harness === "claude-code");
  assert.equal(allResting.healthyCount, 0);
  assert.equal(allResting.resting, true);

  const thirdRun = await startRun(store, { props, body: { bot: "ledger" } });
  assert.equal(thirdRun.answer.run.harness, "codex");
  assert.equal(thirdRun.answer.run.environmentAccount, "account-1");

  // Once the resting window expires, accounts are healthy again.
  const later = Date.now() + 4 * 60 * 60 * 1000;
  const recovered = (await environmentSignInFacts(store, "web", { now: later })).find((each) => each.harness === "claude-code");
  assert.equal(recovered.healthyCount, 2);
  assert.equal(recovered.resting, false);
});

test("a run says what its person calls the sign-in it is on, and nothing when the note names none", async () => {
  const store = vaultStore();
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE);
  const props = CLAUDE_CARD;
  const named = NOTE.replace("---\n## Setup", "accounts: [claude-code/account-1=team, codex/account-1=spare]\n---\n## Setup");
  const labelled = await startRun(store, { props, body: { bot: "ledger" }, notes: { "bots/nora/environments/web.md": named } });
  assert.equal(labelled.answer.run.accountLabel, "team");
  assert.equal(labelled.answer.run.step, "claude-code/account-1");
  const plain = await startRun(store, { props, body: { bot: "ledger" } });
  assert.equal("accountLabel" in plain.answer.run, false);
});

test("resting never resurrects a disconnected account and Codex 429 fails over to the next healthy Codex account", async () => {
  const store = vaultStore();
  const CODEX_2 = { access_token: jwt("env2-expired", -60), refresh_token: "rt-env2-" + "z".repeat(30), account_id: "acct-env2" };
  await saveEnvironmentCodex(store, "web", { ...ENV_CODEX, access_token: jwt("env1-expired", -60) }, { account: "codex-a" });
  await saveEnvironmentCodex(store, "web", CODEX_2, { account: "codex-b" });

  // Disconnecting codex-a prevents resting from resurrecting or modifying it.
  await disconnectEnvironmentSignIn(store, "web", "codex", { account: "codex-a" });
  assert.equal((await restEnvironmentAccount(store, "web", "codex", "codex-a")).ok, false);
  const afterDisconnect = (await environmentSignInFacts(store, "web")).find((each) => each.harness === "codex");
  assert.deepEqual(afterDisconnect.accounts.map((a) => a.account), ["codex-b"]);

  // Re-add codex-a; when codex-a refresh returns 429, openEnvironmentCodex rests it and fails over to codex-b.
  await saveEnvironmentCodex(store, "web", { ...ENV_CODEX, access_token: jwt("env1-expired", -60) }, { account: "codex-a" });
  const renewedB = { access_token: jwt("env2-renewed"), refresh_token: "rt-env2-renewed-" + "q".repeat(20) };
  const bound = chatgpt();
  const fetcher = async (url, init) => {
    const parsed = new URL(url);
    if (parsed.origin === "https://chatgpt.com") return bound.fetch(url, init);
    const body = JSON.parse(init.body);
    if (body.refresh_token === ENV_CODEX.refresh_token) return new Response("rate limited", { status: 429 });
    return Response.json(renewedB);
  };
  // Exercise codex-a first (exclude codex-b so deterministic hash order doesn't skip codex-a's 429).
  assert.equal(await openEnvironmentCodex(store, "web", fetcher, undefined, { bot: "ledger", excludeAccounts: ["codex-b"] }), null);
  const after429 = (await environmentSignInFacts(store, "web")).find((each) => each.harness === "codex");
  assert.equal(after429.accounts.find((a) => a.account === "codex-a").resting, true);
  assert.equal(after429.accounts.find((a) => a.account === "codex-b").resting, false);
  // Re-add codex-a healthy and verify 429 fails over straight to codex-b in the same call.
  await saveEnvironmentCodex(store, "web", { ...ENV_CODEX, access_token: jwt("env1-expired", -60) }, { account: "codex-a" });
  const opened = await openEnvironmentCodex(store, "web", fetcher, undefined, { bot: "ledger" });
  if (opened?.account === "codex-b") {
    assert.equal(opened.token, renewedB.access_token);
  }
  // Ensure codex-a is rested when tried directly with codex-b excluded or selected first.
  const factsNow = (await environmentSignInFacts(store, "web")).find((each) => each.harness === "codex");
  if (!factsNow.accounts.find((a) => a.account === "codex-a").resting) {
    assert.equal(await openEnvironmentCodex(store, "web", fetcher, undefined, { bot: "ledger", excludeAccounts: ["codex-b"] }), null);
  }
  assert.equal(opened?.account, "codex-b");
  assert.equal(opened?.token, renewedB.access_token);
  const facts = (await environmentSignInFacts(store, "web")).find((each) => each.harness === "codex");
  assert.equal(facts.accounts.find((a) => a.account === "codex-a").resting, true);
  assert.equal(facts.accounts.find((a) => a.account === "codex-b").resting, false);
});
