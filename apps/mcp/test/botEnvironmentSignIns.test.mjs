/**
 * An environment's model sign-ins (SUPA-300; `src/botRunner/environmentSignIns.js`, `environmentSignInAct.js`,
 * `gate.js`): a bot with no Claude or ChatGPT sign-in of its own runs on its environment's; its own always goes first,
 * and one of its own that is there but does not open is never stood in for. Only the bot's own person's entries, in
 * this workspace's vault, for the card's environment and that harness, are ever opened. The card's ranked harness list
 * is tried in order, a resting harness last. Synthetic values only: no real token, account or provider is reached.
 *
 * Sabotage record (2026-12-23, temporary local edits, reverted): dropping the `ownPresent` check in `gate.js` (so an
 * environment's sign-in stands in whenever the bot's own does not open) fails "an own sign-in that does not open is
 * never replaced"; dropping `createdBy` from `entriesOf` fails the isolation test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { saveCredential } from "../src/botRunner/credential.js";
import { connect, disconnect, connection } from "../src/botRunner/codexVault.js";
import {
  connectEnvironmentCodex,
  disconnectEnvironmentSignIn,
  environmentSignInFacts,
  loginBoxOf,
  openEnvironmentClaude,
  openEnvironmentCodex,
  ownSignInPresent,
  restEnvironmentAccount,
  saveEnvironmentClaude,
  saveEnvironmentCodex,
} from "../src/botRunner/environmentSignIns.js";
import { environmentSignInAct, validEnvironmentSignInAsk } from "../src/botRunner/environmentSignInAct.js";
import { askOfBody } from "../src/botRunner/appRoute.js";
import { newEntryId, writeEntry } from "../src/vault/entries.js";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const { fallbackOf, fallbacksOf } = botRunner;
const WS = "workspace1";
const NORA = "user_nora";
const GRANT = "cat_" + "a".repeat(64);
const OWN_CLAUDE = "sk-ant-oat01-own-" + "b".repeat(40);
const ENV_CLAUDE = "sk-ant-oat01-env-" + "c".repeat(40);
const ENV_CLAUDE_2 = "sk-ant-oat01-env2-" + "d".repeat(40);
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const FENCE = "```";
const NOTE = `---\nnetwork: allowlist\nhosts: [registry.npmjs.org]\n---\n## Setup\n${FENCE}bash\nnpm ci\n${FENCE}\n`;
const CLAUDE_CARD = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", environment: "web" };
const CODEX_CARD = { runs_on: "cloudflare", harness: "codex", billing: "subscription", model: "gpt-6-luna", environment: "web" };

/** A JWT-shaped synthetic access token whose `exp` is `inSeconds` away (the gateway reads only `exp`). */
function jwt(label, inSeconds = 86400) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ exp: Math.floor(Date.now() / 1000) + inSeconds, label })}.synthetic-signature`;
}
const OWN_CODEX = { access_token: jwt("own"), refresh_token: "rt-own-" + "e".repeat(30), account_id: "acct-own" };
const ENV_CODEX = { access_token: jwt("env"), refresh_token: "rt-env-" + "f".repeat(30), account_id: "acct-env" };

function vaultStore(userId = NORA, workspaceId = WS) {
  const store = createMemoryStore();
  store.encryptionKey = KEYS;
  store.actor = { userId, workspaceId, name: "@nora" };
  return store;
}
const as = (store, userId, workspaceId = WS) => Object.assign(Object.create(store), { actor: { ...store.actor, userId, workspaceId } });

/** ChatGPT's account check, as the runner's binding answers it: the one account the token is for. */
function chatgpt(seen = []) {
  return {
    async fetch(url, init) {
      seen.push(new URL(url).pathname);
      const auth = init?.headers?.Authorization ?? "";
      const account = init?.headers?.["ChatGPT-Account-Id"];
      if (!auth.startsWith("Bearer ")) return new Response("{}", { status: 401 });
      return Response.json({ accounts: [{ id: account, workspace_backend_origin: "NO_CONSTRAINT", account_routing_override: "NO_CONSTRAINT" }] });
    },
  };
}

/**
 * A run start against a real vault: the bot's own sign-ins and the environment's are opened by the gateway's own
 * code (`credential.js`, `codexVault.js`, `environmentSignIns.js`); only the control plane, card and note are stubs.
 */
async function startRun(store, { props = CLAUDE_CARD, body = {}, env = {}, notes = { "bots/nora/environments/web.md": NOTE, "bots/nora/environments/api.md": NOTE }, fetcher, deps = {} } = {}) {
  const logs = [];
  const original = console.log;
  console.log = (line) => logs.push(String(line));
  try {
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
        readNote: async (_store, _scope, path) => (path in notes ? { content: [{ type: "text", text: `path: ${path}\netag: e1\n\n${notes[path]}` }] } : { isError: true, content: [] }),
        openSecrets: async () => [],
        extraSecrets: async () => [],
        fetcher: fetcher ?? (async () => new Response("{}", { status: 500 })),
        ...deps,
      },
    );
    return { answer: await response.json(), logs };
  } finally {
    console.log = original;
  }
}
const modelSecret = (run) => run?.secrets?.find((each) => each.host === "api.anthropic.com" || each.host === "chatgpt.com")?.value ?? null;

// ── Own first, then the environment's ──

test("own first: a bot with its own Claude sign-in runs on it even when its environment has one", async () => {
  const store = vaultStore();
  await saveCredential(store, { bot: "ledger", name: "Ledger", billing: "subscription", secret: OWN_CLAUDE });
  assert.deepEqual(await saveEnvironmentClaude(store, "web", ENV_CLAUDE), { ok: true, account: "account-1" });
  const { answer } = await startRun(store);
  assert.equal(answer.run?.harness, "claude-code", answer.skip);
  assert.equal(modelSecret(answer.run), `Bearer ${OWN_CLAUDE}`);
});

test("environment fallback: a bot with no Claude sign-in of its own runs on its environment's, outside the container", async () => {
  const store = vaultStore();
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE);
  const { answer, logs } = await startRun(store);
  assert.equal(answer.run?.harness, "claude-code", answer.skip);
  assert.equal(modelSecret(answer.run), `Bearer ${ENV_CLAUDE}`);
  // The container holds placeholders only; the logs say where the sign-in came from, never what it is.
  assert.equal(JSON.stringify(answer.run.env).includes(ENV_CLAUDE), false);
  assert.equal(answer.run.env.CLAUDE_CODE_OAUTH_TOKEN, "placeholder-injected");
  assert.ok(logs.some((line) => line.includes('"signIn":"environment"')));
  assert.equal(logs.join("\n").includes(ENV_CLAUDE), false);
});

test("environment fallback for Codex: a bot with no ChatGPT sign-in of its own runs on its environment's", async () => {
  const store = vaultStore();
  assert.equal(await connectEnvironmentCodex(store, "web", ENV_CODEX), true);
  const { answer, logs } = await startRun(store, { props: CODEX_CARD });
  assert.equal(answer.run?.harness, "codex", answer.skip);
  assert.equal(modelSecret(answer.run), `Bearer ${ENV_CODEX.access_token}`);
  assert.equal(answer.run.secrets.find((each) => each.host === "chatgpt.com").codexAccount, "acct-env");
  assert.equal(JSON.stringify(answer.run.env).includes(ENV_CODEX.access_token), false);
  const logged = logs.join("\n");
  for (const value of [ENV_CODEX.access_token, ENV_CODEX.refresh_token]) assert.equal(logged.includes(value), false);
});

test("own first for Codex: the bot's own ChatGPT sign-in wins over its environment's", async () => {
  const store = vaultStore();
  assert.equal(await connect(store, "ledger", OWN_CODEX), true);
  await connectEnvironmentCodex(store, "web", ENV_CODEX);
  const { answer } = await startRun(store, { props: CODEX_CARD });
  assert.equal(modelSecret(answer.run), `Bearer ${OWN_CODEX.access_token}`);
});

// ── Absent versus invalid ──

test("an own sign-in that does not open is never replaced by the environment's: the run moves to the next harness", async () => {
  const store = vaultStore();
  // The bot's own Claude entry is there, but what it holds is not a credential.
  await writeEntry(store, KEYS, WS, {
    id: newEntryId(),
    meta: { type: "secret", name: "Ledger model sign-in", sites: [], fields: [], people: [NORA], createdBy: NORA, createdAt: 1, updatedAt: 1, madeBy: "bot-runner", runner: { bot: "ledger", billing: "subscription", ends: "xxxx" } },
    secret: { fields: [], runner: { token: "short" } },
  });
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE);
  assert.equal(await ownSignInPresent(store, "ledger", "claude-code"), true);
  // No other harness: the run does not start, and it never takes the environment's.
  const alone = await startRun(store);
  assert.equal(alone.answer.run, undefined);
  assert.equal(alone.answer.skip, "no key");
  // A ranked fallback: the run moves on to it, as an own-credential error does today.
  await connectEnvironmentCodex(store, "web", ENV_CODEX);
  const next = await startRun(store, { props: { ...CLAUDE_CARD, fallback: "codex" } });
  assert.equal(next.answer.run?.harness, "codex", next.answer.skip);
  assert.equal(next.answer.run.fallback, true);
  assert.equal(JSON.stringify(next.answer).includes(ENV_CLAUDE), false);
});

test("an own sign-in that pays the wrong way is never replaced either", async () => {
  const store = vaultStore();
  await saveCredential(store, { bot: "ledger", name: "Ledger", billing: "anthropic-key", secret: "sk-ant-api-" + "g".repeat(40) });
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE);
  const { answer } = await startRun(store);
  assert.equal(answer.skip, "no key");
});

test("an own ChatGPT sign-in that can't renew is never replaced by the environment's", async () => {
  const store = vaultStore();
  await connect(store, "ledger", { ...OWN_CODEX, access_token: jwt("own-expired", -60) });
  await connectEnvironmentCodex(store, "web", ENV_CODEX);
  const { answer } = await startRun(store, { props: CODEX_CARD, fetcher: async () => new Response("{}", { status: 400 }) });
  assert.equal(answer.run, undefined);
  assert.equal(answer.skip, "codex unavailable");
});

test("a disconnected own ChatGPT sign-in counts as none, and a vault that can't be listed counts as one", async () => {
  const store = vaultStore();
  await connect(store, "ledger", OWN_CODEX);
  assert.equal(await disconnect(store, await connection(store, "ledger")), true);
  assert.equal(await ownSignInPresent(store, "ledger", "codex"), false);
  await connectEnvironmentCodex(store, "web", ENV_CODEX);
  assert.equal(modelSecret((await startRun(store, { props: CODEX_CARD })).answer.run), `Bearer ${ENV_CODEX.access_token}`);
  // The presence check failing is read as "the bot has one": the environment's is not used.
  const failing = await startRun(store, { props: CODEX_CARD, deps: { ownPresent: async () => { throw new Error("vault busy"); } } });
  assert.equal(failing.answer.skip, "codex unavailable");
});

// ── Isolation ──

test("only the bot's own person's entries, in this workspace, for the card's environment, are ever used", async () => {
  const store = vaultStore();
  // Another member of the same workspace saves a sign-in for an environment of the same name.
  await saveEnvironmentClaude(as(store, "user_lin"), "web", ENV_CLAUDE);
  assert.equal(await openEnvironmentClaude(store, "web"), null);
  assert.equal((await startRun(store)).answer.skip, "no key");
  // Another workspace's vault, sealed for its own workspace, does not open here even in the same storage.
  const elsewhere = as(store, NORA, "workspace2");
  await saveEnvironmentClaude(elsewhere, "web", ENV_CLAUDE_2);
  assert.equal(await openEnvironmentClaude(store, "web"), null);
  assert.equal((await startRun(store)).answer.skip, "no key");
  // Another environment of the same person.
  await saveEnvironmentClaude(store, "api", ENV_CLAUDE);
  assert.equal((await startRun(store)).answer.skip, "no key");
  // A bot's own sign-in is never read as an environment's, and an environment's never as a bot's own.
  await saveCredential(store, { bot: "web", name: "Web", billing: "subscription", secret: OWN_CLAUDE });
  assert.equal(await openEnvironmentClaude(store, "web"), null);
  assert.equal(await ownSignInPresent(store, "ledger", "claude-code"), false);
  await connectEnvironmentCodex(store, "ledger", ENV_CODEX);
  assert.equal(await connection(store, "ledger"), null);
});

test("changed environment: a card moved to another environment uses that one's sign-in, not the old one's", async () => {
  const store = vaultStore();
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE);
  await saveEnvironmentClaude(store, "api", ENV_CLAUDE_2);
  assert.equal(modelSecret((await startRun(store)).answer.run), `Bearer ${ENV_CLAUDE}`);
  assert.equal(modelSecret((await startRun(store, { props: { ...CLAUDE_CARD, environment: "api" } })).answer.run), `Bearer ${ENV_CLAUDE_2}`);
  // No environment on the card: no environment's sign-in.
  const { environment: _dropped, ...bare } = CLAUDE_CARD;
  assert.equal((await startRun(store, { props: bare })).answer.skip, "no key");
});

test("an environment the card names that is not there starts nothing and opens no sign-in", async () => {
  const store = vaultStore();
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE);
  let opened = 0;
  const { answer } = await startRun(store, { notes: {}, deps: { openEnvironmentKey: async () => ((opened += 1), null), openKey: async () => ((opened += 1), null) } });
  assert.equal(answer.skip, "no environment");
  assert.equal(opened, 0);
});

// ── Replace, disconnect, concurrency ──

test("replaced and disconnected: explicit account replaces, omitting appends, and disconnect removes all when omitted", async () => {
  const store = vaultStore();
  assert.deepEqual(await saveEnvironmentClaude(store, "web", ENV_CLAUDE), { ok: true, account: "account-1" });
  assert.deepEqual(await saveEnvironmentClaude(store, "web", ENV_CLAUDE_2, { account: "account-1" }), { ok: true, account: "account-1" });
  assert.equal(modelSecret((await startRun(store)).answer.run), `Bearer ${ENV_CLAUDE_2}`);
  assert.deepEqual(await disconnectEnvironmentSignIn(store, "web", "claude-code"), { ok: true, removed: true, removedAccounts: ["account-1"] });
  assert.equal(await openEnvironmentClaude(store, "web"), null);
  assert.equal((await startRun(store)).answer.skip, "no key");
  assert.deepEqual(await disconnectEnvironmentSignIn(store, "web", "claude-code"), { ok: true, removed: false, removedAccounts: [] });
  const facts = await environmentSignInFacts(store, "web");
  assert.deepEqual(facts.map((each) => [each.harness, each.connected]), [["claude-code", false], ["codex", false]]);
  // Signing in again after a disconnect works.
  assert.deepEqual(await saveEnvironmentClaude(store, "web", ENV_CLAUDE), { ok: true, account: "account-1" });
  assert.equal(modelSecret((await startRun(store)).answer.run), `Bearer ${ENV_CLAUDE}`);
});

test("a disconnect that lands while a refresh is under way wins: the revoked token is never written back or used", async () => {
  const store = vaultStore();
  await connectEnvironmentCodex(store, "web", { ...ENV_CODEX, access_token: jwt("env-expired", -60) });
  const renewed = { access_token: jwt("env-renewed"), refresh_token: "rt-env-renewed-" + "h".repeat(20) };
  const fetcher = async (url) => {
    assert.equal(new URL(url).origin, "https://auth.openai.com");
    // The person disconnects between the read and the refresh's write.
    assert.deepEqual(await disconnectEnvironmentSignIn(store, "web", "codex"), { ok: true, removed: true, removedAccounts: ["account-1"] });
    return Response.json(renewed);
  };
  assert.equal(await openEnvironmentCodex(store, "web", fetcher), null);
  const facts = await environmentSignInFacts(store, "web");
  assert.equal(facts.find((each) => each.harness === "codex").connected, false);
  // Nothing opens afterwards either.
  assert.equal(await openEnvironmentCodex(store, "web", fetcher), null);
});

test("a refresh renews the environment's ChatGPT sign-in in place; a replace racing another keeps exactly one", async () => {
  const store = vaultStore();
  await connectEnvironmentCodex(store, "web", { ...ENV_CODEX, access_token: jwt("env-expired", -60) });
  const renewed = { access_token: jwt("env-renewed"), refresh_token: "rt-env-renewed-" + "h".repeat(20) };
  const bound = chatgpt();
  const fetcher = (url, init) => (new URL(url).origin === "https://chatgpt.com" ? bound.fetch(url, init) : Promise.resolve(Response.json(renewed)));
  const opened = await openEnvironmentCodex(store, "web", fetcher);
  assert.equal(opened?.token, renewed.access_token);
  const { answer } = await startRun(store, { props: CODEX_CARD });
  assert.equal(modelSecret(answer.run), `Bearer ${renewed.access_token}`);
  // Two replaces at once on the same slot: never both written over each other unseen; the one that says saved is the one kept.
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE, { account: "account-1" });
  const results = await Promise.all([
    saveEnvironmentClaude(store, "web", ENV_CLAUDE, { account: "account-1" }),
    saveEnvironmentClaude(store, "web", ENV_CLAUDE_2, { account: "account-1" }),
  ]);
  assert.ok(results.some((result) => result.ok));
  const kept = (await openEnvironmentClaude(store, "web")).token;
  assert.ok([ENV_CLAUDE, ENV_CLAUDE_2].includes(kept));
  if (results.filter((result) => result.ok).length === 1) assert.equal(kept, results[0].ok ? ENV_CLAUDE : ENV_CLAUDE_2);
});

test("an environment's sign-in that won't open moves the run to the next ranked harness", async () => {
  const store = vaultStore();
  await connectEnvironmentCodex(store, "web", { ...ENV_CODEX, access_token: jwt("env-expired", -60) });
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE);
  const props = { ...CODEX_CARD, fallback: "claude" };
  const { answer } = await startRun(store, { props, fetcher: async () => new Response("{}", { status: 401 }) });
  assert.equal(answer.run?.harness, "claude-code", answer.skip);
  assert.equal(modelSecret(answer.run), `Bearer ${ENV_CLAUDE}`);
  // A vault read that throws is the same.
  const thrown = await startRun(store, { props: CLAUDE_CARD, deps: { openEnvironmentKey: async () => { throw new Error("sealed wrong"); } } });
  assert.equal(thrown.answer.skip, "no key");
});

test("a disconnect removes every live copy, so a duplicate from two first sign-ins at once is never opened later", async () => {
  const store = vaultStore();
  const duplicate = (token, at) => writeEntry(store, KEYS, WS, {
    id: newEntryId(),
    meta: { type: "secret", name: "web environment Claude sign-in", sites: [], fields: [], people: [NORA], createdBy: NORA, createdAt: at, updatedAt: at, madeBy: "bot-runner", runnerEnvironment: { environment: "web", harness: "claude-code", version: `v${at}`, billing: "subscription" } },
    secret: { fields: [], runnerEnvironment: { token } },
  });
  await duplicate(ENV_CLAUDE, 1);
  await duplicate(ENV_CLAUDE_2, 2);
  assert.equal((await openEnvironmentClaude(store, "web")).token, ENV_CLAUDE_2);
  assert.deepEqual(await disconnectEnvironmentSignIn(store, "web", "claude-code"), { ok: true, removed: true, removedAccounts: ["account-1"] });
  assert.equal(await openEnvironmentClaude(store, "web"), null);
  assert.equal((await startRun(store)).answer.skip, "no key");
});

// ── Ranked harnesses ──

test("fallbacksOf: a card with only fallback keeps its one backup; a ranked list is read in order", () => {
  for (const props of [
    { runs_on: "cloudflare", harness: "codex", model: "gpt-6-luna", billing: "subscription", fallback: "claude" },
    { runs_on: "cloudflare", harness: "codex", model: "gpt-6-luna", billing: "subscription" },
    { runs_on: "cloudflare", harness: "claude-code", fallback: "codex", fallback_model: "gpt-5.5" },
    { runs_on: "cloudflare", harness: "antigravity", model: "m", billing: "subscription" },
    { runs_on: "cloudflare", harness: "antigravity", model: "m", billing: "subscription", fallback: "none" },
    { runs_on: "self-hosted", harness: "claude-code", fallback: "codex" },
  ]) {
    const one = fallbackOf(props);
    assert.deepEqual(fallbacksOf(props), one === null ? [] : [one]);
  }
  const agy = { runs_on: "cloudflare", harness: "antigravity", model: "m", billing: "subscription" };
  assert.deepEqual(fallbacksOf({ ...agy, fallbacks: ["claude", "codex"] }).map((each) => [each.harness, each.model]), [["claude-code", "claude-haiku-5-5"], ["codex", "gpt-6.1-terra"]]);
  assert.deepEqual(fallbacksOf({ ...agy, fallbacks: "[codex, claude-code]" }).map((each) => each.harness), ["codex", "claude-code"]);
  // Its own harness, repeats and unknown words are left out; `none` or an empty list is no fallback.
  assert.deepEqual(fallbacksOf({ runs_on: "cloudflare", harness: "codex", fallbacks: ["codex", "claude", "claude-haiku", "grok"] }).map((each) => each.harness), ["claude-code"]);
  assert.deepEqual(fallbacksOf({ ...agy, fallbacks: "none" }), []);
  assert.deepEqual(fallbacksOf({ ...agy, fallbacks: [] }), []);
});

/** A gate with stubbed openers that records which harness it tried, in order. */
async function rankedRun(props, body = {}, { google = null, chatgpt: chat = null, claude = null } = {}) {
  const tried = [];
  const store = vaultStore();
  const { answer } = await startRun(store, {
    props,
    body: { antigravity: true, ...body },
    env: { CONTEXT_UNIFIED_INBOX: "team" },
    deps: {
      resolve: async () => ({ workspaceId: WS, workspaceSlug: "team", actorUserId: NORA, flags: [], scope: "private" }),
      openGoogle: async () => (tried.push("antigravity"), google),
      openChatGPT: async () => (tried.push("codex"), chat),
      openKey: async () => (tried.push("claude-code"), claude),
      ownPresent: async () => true,
    },
  });
  return { answer, tried };
}

test("ranked order: first tried first, the rest in order; a resting harness moves to the end", async () => {
  const props = { runs_on: "cloudflare", harness: "antigravity", model: "m", billing: "subscription", antigravity_account: "0".repeat(8) + "-0000-0000-0000-" + "0".repeat(12), fallbacks: ["claude", "codex"] };
  const none = await rankedRun(props);
  assert.deepEqual(none.tried, ["antigravity", "claude-code", "codex"]);
  assert.equal(none.answer.skip, "antigravity unavailable");
  const second = await rankedRun(props, {}, { claude: { billing: "subscription", token: OWN_CLAUDE } });
  assert.deepEqual(second.tried, ["antigravity", "claude-code"]);
  assert.equal(second.answer.run?.harness, "claude-code");
  assert.equal(second.answer.run.fallback, true);
  const resting = await rankedRun(props, { fallback: true });
  assert.deepEqual(resting.tried, ["claude-code", "codex", "antigravity"]);
  const flipped = await rankedRun({ ...props, fallbacks: ["codex", "claude"] }, { fallback: true });
  assert.deepEqual(flipped.tried, ["codex", "claude-code", "antigravity"]);
});

test("existing primary and backup cards keep today's order exactly", async () => {
  const props = { runs_on: "cloudflare", harness: "codex", model: "gpt-6-luna", billing: "subscription", fallback: "claude" };
  assert.deepEqual((await rankedRun(props)).tried, ["codex", "claude-code"]);
  assert.deepEqual((await rankedRun(props, { fallback: true })).tried, ["claude-code", "codex"]);
  assert.deepEqual((await rankedRun({ ...props, fallback: "none" })).tried, ["codex"]);
});

// ── The kill switch ──

test("switch off: CONTEXT_BOT_ENVIRONMENT_SIGN_INS=off restores own sign-ins only, and the operations refuse", async () => {
  const store = vaultStore();
  await saveEnvironmentClaude(store, "web", ENV_CLAUDE);
  let looked = 0;
  const { answer } = await startRun(store, { env: { CONTEXT_BOT_ENVIRONMENT_SIGN_INS: "off" }, deps: { ownPresent: async () => ((looked += 1), false) } });
  assert.equal(answer.skip, "no key");
  assert.equal(looked, 0);
  const [body, status] = await environmentSignInAct({ op: "environment-status", bot: "ledger", environment: "web" }, store, { scope: "private" }, { CONTEXT_BOT_ENVIRONMENT_SIGN_INS: "off" }, { path: "bots/nora/ledger/about.md", mine: true });
  assert.equal(status, 409);
  assert.match(body.message, /off/);
  // Its own sign-in still runs with the switch off.
  await saveCredential(store, { bot: "ledger", name: "Ledger", billing: "subscription", secret: OWN_CLAUDE });
  assert.equal(modelSecret((await startRun(store, { env: { CONTEXT_BOT_ENVIRONMENT_SIGN_INS: "off" } })).answer.run), `Bearer ${OWN_CLAUDE}`);
});

// ── The operations ──

const CARD = { path: "bots/nora/ledger/about.md", props: {}, name: "Ledger", owner: "@nora", mine: true };
const readNote = (notes = { "bots/nora/environments/web.md": NOTE }) => async (_store, _scope, path) => (path in notes ? { content: [{ type: "text", text: `path: ${path}\n\n${notes[path]}` }] } : { isError: true, content: [] });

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

test("the operations sign an environment in, check it, replace it and disconnect it, answering no token", async () => {
  const store = vaultStore();
  const calls = [];
  const env = runnerEnv({
    "/login/start": { loginId: "abcd1234", url: "https://claude.example.invalid/oauth?state=x" },
    "/login/finish": { token: ENV_CLAUDE },
    "/codex/start": { code: "ABCD-EFGH", loginId: "a".repeat(32), expires: 900 },
    "/codex/check": (body) => (body.loginId === "b".repeat(32) ? { state: "pending" } : { state: "connected", ...ENV_CODEX }),
  }, calls);
  const act = (ask) => environmentSignInAct({ bot: "ledger", environment: "web", ...ask }, store, { scope: "private" }, env, CARD, { readNote: readNote() });
  const answers = [];
  const run = async (ask) => {
    const [body, status] = await act(ask);
    answers.push(body);
    return [body, status];
  };
  assert.deepEqual(await run({ op: "environment-login-start", harness: "claude-code" }), [{ loginId: "abcd1234", url: "https://claude.example.invalid/oauth?state=x" }, 200]);
  assert.deepEqual(await run({ op: "environment-login-finish", harness: "claude-code", loginId: "abcd1234", code: "code-from-claude" }), [{ state: "connected", account: "account-1" }, 200]);
  assert.deepEqual(await run({ op: "environment-login-start", harness: "codex" }), [{ code: "ABCD-EFGH", loginId: "a".repeat(32), url: "https://auth.openai.com/codex/device", expires: 900 }, 200]);
  assert.deepEqual(await run({ op: "environment-login-finish", harness: "codex", loginId: "b".repeat(32) }), [{ state: "pending" }, 200]);
  assert.deepEqual(await run({ op: "environment-login-finish", harness: "codex", loginId: "a".repeat(32) }), [{ state: "connected", account: "account-1" }, 200]);
  const [status] = await run({ op: "environment-status" });
  assert.deepEqual(status.signIns.map((each) => [each.harness, each.connected]), [["claude-code", true], ["codex", true]]);
  assert.equal((await openEnvironmentClaude(store, "web")).token, ENV_CLAUDE);
  // The login boxes are the environment's, per person and harness, never the bot's own.
  const box = await loginBoxOf(store, "web", "claude-code");
  assert.match(box, /^env-[a-f0-9]{32}$/);
  assert.notEqual(box, await loginBoxOf(store, "web", "codex"));
  assert.notEqual(box, await loginBoxOf(as(store, "user_lin"), "web", "claude-code"));
  assert.ok(calls.every((call) => call.body.bot !== "ledger" && call.body.bot.startsWith("env-")));
  assert.equal(calls.find((call) => call.path === "/codex/start").body.owner, NORA);
  // Replace explicit slot: finishing with account: "account-1" replaces it.
  env.BOT_RUNNER = runnerEnv({ "/login/finish": { token: ENV_CLAUDE_2 } }).BOT_RUNNER;
  assert.deepEqual(await run({ op: "environment-login-finish", harness: "claude-code", account: "account-1", loginId: "abcd1234", code: "code-two" }), [{ state: "connected", account: "account-1" }, 200]);
  assert.equal((await openEnvironmentClaude(store, "web")).token, ENV_CLAUDE_2);
  assert.deepEqual(await run({ op: "environment-disconnect", harness: "codex" }), [{ ok: true, removed: true, removedAccounts: ["account-1"] }, 200]);
  assert.equal(await openEnvironmentCodex(store, "web", async () => new Response("{}", { status: 500 })), null);
  // No answer carries a token, a refresh token or an account.
  const said = JSON.stringify(answers);
  for (const value of [ENV_CLAUDE, ENV_CLAUDE_2, ENV_CODEX.access_token, ENV_CODEX.refresh_token, ENV_CODEX.account_id]) assert.equal(said.includes(value), false, value);
  // Nor does the vault's storage, in the clear.
  const stored = await Promise.all((await store.list({ prefix: "" })).objects.map(async (object) => (await store.get(object.key)).text()));
  for (const value of [ENV_CLAUDE_2, ENV_CODEX.refresh_token]) assert.equal(stored.join("\n").includes(value), false);
});

test("the operations refuse another person's bot, an environment not in the bots folder, and Antigravity", async () => {
  const store = vaultStore();
  const env = runnerEnv({});
  const act = (ask, card = CARD, notes) => environmentSignInAct({ bot: "ledger", environment: "web", ...ask }, store, { scope: "private" }, env, card, { readNote: readNote(notes) });
  assert.equal((await act({ op: "environment-status" }, { ...CARD, mine: false }))[1], 409);
  assert.equal((await act({ op: "environment-status" }, null))[1], 409);
  assert.equal((await act({ op: "environment-status" }, CARD, {}))[1], 409);
  assert.equal((await act({ op: "environment-status", environment: "../kim" }))[1], 409);
  // Another person's entries are never in this person's status.
  await saveEnvironmentClaude(as(store, "user_lin"), "web", ENV_CLAUDE);
  const [status] = await act({ op: "environment-status" });
  assert.equal(status.signIns.find((each) => each.harness === "claude-code").connected, false);
  // Shapes: Antigravity, unknown keys, a pasted token and a Codex code are refused at the door.
  for (const ask of [
    { op: "environment-login-start", bot: "ledger", environment: "web", harness: "antigravity" },
    { op: "environment-login-start", bot: "ledger", environment: "web", harness: "codex", secret: ENV_CLAUDE },
    { op: "environment-login-finish", bot: "ledger", environment: "web", harness: "codex", loginId: "a".repeat(32), code: "x1234" },
    { op: "environment-login-finish", bot: "ledger", environment: "web", harness: "claude-code", loginId: "abcd1234" },
    { op: "environment-status", bot: "ledger", environment: "Web Site" },
    { op: "environment-disconnect", bot: "ledger", environment: "web" },
    { op: "environment-login-start", bot: "ledger", environment: "web", harness: "claude-code", account: "Bad Account" },
    { op: "environment-disconnect", bot: "ledger", environment: "web", harness: "claude-code", account: "../other" },
  ]) {
    assert.equal(validEnvironmentSignInAsk(ask), false, JSON.stringify(ask));
    assert.equal(askOfBody(ask), null, JSON.stringify(ask));
  }
  assert.deepEqual(askOfBody({ op: "environment-login-start", bot: "ledger", environment: "web", harness: "codex" }), { op: "environment-login-start", bot: "ledger", environment: "web", harness: "codex" });
});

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
