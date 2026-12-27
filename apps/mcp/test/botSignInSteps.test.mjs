/**
 * A bot's chain of sign-ins (`src/botRunner/signInSteps.js`, SUPA-300: as many backups as there are
 * accounts): its environment's accounts, its own sign-in, then the next harness on its card. Driven
 * through the real gate and a real vault, with synthetic values only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { saveCredential } from "../src/botRunner/credential.js";
import { connect } from "../src/botRunner/codexVault.js";
import { restEnvironmentAccount, saveEnvironmentAntigravity, saveEnvironmentClaude, saveEnvironmentCodex } from "../src/botRunner/environmentSignIns.js";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { stepOf } from "../src/botRunner/signInSteps.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const WS = "workspace1";
const NORA = "user_nora";
const LIN = "user_lin";
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const claudeToken = (label) => `sk-ant-oat01-${label}-` + "c".repeat(40);
const NOTE = "---\nnetwork: allowlist\nhosts: [registry.npmjs.org]\n---\n";
const CLAUDE = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", environment: "web" };

// Read once: a token rebuilt to compare with the stored one must not differ because a second passed.
const EXP = Math.floor(Date.now() / 1000) + 86400;
function jwt(label) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ exp: EXP, label })}.synthetic-signature`;
}
const chat = (label) => ({ access_token: jwt(label), refresh_token: `rt-${label}-` + "f".repeat(30), account_id: `acct-${label}` });

function vault() {
  const store = createMemoryStore();
  store.encryptionKey = KEYS;
  store.actor = { userId: NORA, workspaceId: WS, name: "@nora" };
  return store;
}
const as = (store, userId) => Object.assign(Object.create(store), { actor: { ...store.actor, userId } });

/** One start through the gate, for the bot of whoever `store` acts as: what it runs on, and everything it logged. */
async function start(store, { props = CLAUDE, body = {}, env = {} } = {}) {
  const logs = [];
  const original = console.log;
  console.log = (line) => logs.push(String(line));
  const whose = store.actor.userId.replace("user_", "");
  try {
    const response = await serveRunnerGate(
      new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: `@${whose}`, spentUsd: 0, raisedUsd: 0, inject: true, codex: true, antigravity: true, ...body }) }),
      {
        CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "team", PUBLIC_ORIGIN: "https://mcp.example.invalid",
        BOT_RUNNER: { fetch: async (_url, init) => Response.json({ accounts: [{ id: init.headers["ChatGPT-Account-Id"], workspace_backend_origin: "NO_CONSTRAINT", account_routing_override: "NO_CONSTRAINT" }] }) },
        ...env,
      },
      {
        controlPlane: { botRunGrant: async () => ({ grant: { accessToken: "cat_" + "a".repeat(64) } }), botRunEnd: async () => ({ status: "ended" }) },
        resolve: async () => ({ workspaceId: WS, workspaceSlug: "team", actorUserId: store.actor.userId, flags: [], scope: "private" }),
        openStore: async () => store,
        attach: () => {},
        findCard: async () => ({ path: `bots/${whose}/ledger/about.md`, props, name: "Ledger", owner: `@${whose}`, mine: true }),
        bind: async () => ({ ok: true }),
        callTool: async () => ({ content: [] }),
        readNote: async () => ({ content: [{ type: "text", text: `path: x\n\n${NOTE}` }] }),
        openSecrets: async () => [],
        extraSecrets: async () => [],
        fetcher: async () => new Response("{}", { status: 500 }),
      },
    );
    const { run, skip } = await response.json();
    return { run, skip, step: run?.step, more: run?.more, secret: run?.secrets?.find((each) => ["api.anthropic.com", "chatgpt.com"].includes(each.host))?.value, logs: logs.join("\n") };
  } finally {
    console.log = original;
  }
}

/** A bot with its own Claude and ChatGPT sign-ins, in an environment with two Claude, one ChatGPT and one Google account. */
async function fullHouse() {
  const store = vault();
  await saveCredential(store, { bot: "ledger", name: "Ledger", billing: "subscription", secret: claudeToken("own") });
  await connect(store, "ledger", chat("own"));
  await saveEnvironmentClaude(store, "web", claudeToken("shared1"));
  await saveEnvironmentClaude(store, "web", claudeToken("shared2"));
  await saveEnvironmentCodex(store, "web", chat("shared"));
  await saveEnvironmentAntigravity(store, "web", "k".repeat(44), { data: "sealed", models: [{ id: "gemini-4-neon-medium" }] });
  return store;
}

test("the chain: every shared account first, then its own, then the next harness's, one step at a time", async () => {
  const store = await fullHouse();
  const props = { ...CLAUDE, fallbacks: ["codex", "google"] };
  const resting = [];
  const seen = [];
  for (let i = 0; i < 6; i += 1) {
    const next = await start(store, { props, body: { resting } });
    seen.push([next.step, next.more, next.run.fallback === true]);
    resting.push(next.step);
  }
  assert.deepEqual([seen[0][0], seen[1][0]].sort(), ["claude-code/account-1", "claude-code/account-2"]);
  assert.deepEqual(seen.slice(2).map(([step]) => step), ["claude-code/own", "codex/account-1", "codex/own", "antigravity/account-1"]);
  // The last one has nothing after it; the others say there is more.
  assert.deepEqual(seen.map(([, more]) => more), [true, true, true, true, true, false]);
  assert.deepEqual(seen.map(([, , fallback]) => fallback), [false, false, false, true, true, true]);
  // Everything rests: the first is tried again rather than nothing, and it says there is nothing better to move to.
  const last = await start(store, { props, body: { resting } });
  assert.deepEqual([last.step, last.more], [seen[0][0], false]);
  // The first one's rest ends: it is used again.
  assert.equal((await start(store, { props, body: { resting: resting.slice(1) } })).step, seen[0][0]);
});

test("a card without a fallbacks list never moves a bot with its own sign-in onto a shared account", async () => {
  const store = await fullHouse();
  for (const props of [CLAUDE, { ...CLAUDE, fallbacks: "none" }, { ...CLAUDE, fallbacks: [] }]) {
    const next = await start(store, { props, body: { resting: ["claude-code/own"] } });
    assert.deepEqual([next.step, next.more], ["claude-code/own", false]);
  }
  // One `fallback:` keeps its one backup, on the bot's own sign-in.
  const one = { ...CLAUDE, fallback: "codex" };
  assert.deepEqual(await start(store, { props: one }).then((r) => [r.step, r.more]), ["claude-code/own", true]);
  assert.deepEqual(await start(store, { props: one, body: { resting: ["claude-code/own"] } }).then((r) => [r.step, r.more]), ["codex/own", false]);
  // Naming its own harness is enough to use the other accounts, and never leaves it for another harness.
  const same = { ...CLAUDE, fallbacks: ["claude"] };
  assert.match((await start(store, { props: same })).step, /^claude-code\/account-[12]$/);
  assert.deepEqual(await start(store, { props: same, body: { resting: ["claude-code/account-1", "claude-code/account-2"] } }).then((r) => [r.step, r.more]), ["claude-code/own", false]);
});

test("a shared account at its limit for everyone is passed over too", async () => {
  const store = await fullHouse();
  const props = { ...CLAUDE, fallbacks: ["claude"] };
  await restEnvironmentAccount(store, "web", "claude-code", "account-1");
  const next = await start(store, { props, body: { resting: ["claude-code/own"] } });
  assert.deepEqual([next.step, next.more], ["claude-code/account-2", false]);
  // With its own login removed the bot runs just the same.
  const bare = vault();
  await saveEnvironmentClaude(bare, "web", claudeToken("shared1"));
  assert.deepEqual(await start(bare, { props }).then((r) => [r.step, r.more]), ["claude-code/account-1", false]);
});

test("isolation: a bot is never handed a login from another person's environment, whatever its runner asks for", async () => {
  const nora = vault();
  const lin = as(nora, LIN);
  const props = { ...CLAUDE, fallbacks: ["claude", "codex"] };
  // Both have an environment of the same name in one workspace, and only their own logins in it.
  await saveEnvironmentClaude(nora, "web", claudeToken("nora"), { account: "nora-only" });
  await saveEnvironmentClaude(lin, "web", claudeToken("lin"), { account: "lin-only" });
  assert.equal((await start(nora, { props })).secret, `Bearer ${claudeToken("nora")}`);
  assert.equal((await start(lin, { props })).secret, `Bearer ${claudeToken("lin")}`);
  for (const [who, mine, theirs] of [[nora, "nora-only", "lin-only"], [lin, "lin-only", "nora-only"]]) {
    // Its own person's account rests: it gets that one back as a last resort, not the other person's.
    const rested = await start(who, { props, body: { resting: [`claude-code/${mine}`] } });
    assert.deepEqual([rested.step, rested.more], [`claude-code/${mine}`, false]);
    // Naming the other person's account opens nothing.
    const named = await start(who, { props, body: { step: `claude-code/${theirs}` } });
    assert.equal(named.run, undefined);
  }
  // With nothing of its own, the other person's is still not there for it.
  const alone = vault();
  await saveEnvironmentClaude(as(alone, LIN), "web", claudeToken("lin"));
  const none = await start(alone, { props });
  assert.deepEqual([none.run, none.skip], [undefined, "no key"]);
});

test("a refresh gets the very sign-in its run started on, resting or not, and never another", async () => {
  const store = await fullHouse();
  const props = { ...CLAUDE, fallbacks: ["claude", "codex"] };
  await restEnvironmentAccount(store, "web", "claude-code", "account-2");
  for (const [step, secret] of [["claude-code/own", claudeToken("own")], ["claude-code/account-2", claudeToken("shared2")], ["codex/account-1", chat("shared").access_token]]) {
    const again = await start(store, { props, body: { step, resting: [step] } });
    assert.equal(again.step, step);
    assert.equal(again.secret, `Bearer ${secret}`);
  }
  for (const step of ["claude-code/account-9", "grok/own", "claude-code", "claude-code/own/x", 7, null]) {
    assert.equal((await start(store, { props, body: { step } })).run, undefined, String(step));
  }
});

test("switched off, no shared account is used, and junk in the runner's list is ignored", async () => {
  const store = await fullHouse();
  const props = { ...CLAUDE, fallbacks: ["claude", "codex"] };
  assert.equal((await start(store, { props, env: { CONTEXT_BOT_ENVIRONMENT_SIGN_INS: "off" } })).step, "claude-code/own");
  const off = await start(store, { props, body: { resting: ["claude-code/own"] }, env: { CONTEXT_BOT_ENVIRONMENT_SIGN_INS: "off" } });
  assert.deepEqual([off.step, off.more], ["codex/own", false]);
  assert.equal((await start(store, { props, body: { resting: "claude-code/own" } })).step, (await start(store, { props })).step);
  assert.equal((await start(store, { props, body: { resting: [null, 4, "../own", "claude-code/"] } })).step, (await start(store, { props })).step);
  assert.equal(stepOf("constructor/own"), null);
});

test("the log names a sign-in by its slot, never by a token or a provider's account", async () => {
  const store = await fullHouse();
  const props = { ...CLAUDE, fallbacks: ["claude", "codex"] };
  for (const resting of [[], ["claude-code/own"], ["claude-code/own", "claude-code/account-1", "claude-code/account-2", "codex/own"]]) {
    const { logs } = await start(store, { props, body: { resting } });
    for (const secret of [claudeToken("own"), claudeToken("shared1"), claudeToken("shared2"), "acct-", "rt-", chat("shared").access_token]) assert.equal(logs.includes(secret), false);
  }
});

test("a card names a model for each backup, and Google can be one", () => {
  const { fallbacksOf, fallbackOf, DEFAULT_GOOGLE_FALLBACK_MODEL } = botRunner;
  const models = (props) => fallbacksOf({ ...CLAUDE, ...props }).map((each) => [each.harness, each.model]);
  assert.deepEqual(models({ fallbacks: ["codex", "google"] }), [["codex", "gpt-6.1-terra"], ["antigravity", DEFAULT_GOOGLE_FALLBACK_MODEL]]);
  assert.deepEqual(models({ fallbacks: ["google", "codex"], fallback_model: ["gpt-5.5", "gemini-4-carbon-high"] }), [["antigravity", "gemini-4-carbon-high"], ["codex", "gpt-5.5"]]);
  assert.equal(fallbackOf({ ...CLAUDE, harness: "codex", fallback: "claude", fallback_model: "[gpt-5.5, claude-sonnet-5-5]" }).model, "claude-sonnet-5-5");
});
