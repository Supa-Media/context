/**
 * A bot's run order (`src/botOrder/`, SUPA-359): `bot_run` `order` and `order-save`, through the agent's door and the
 * app's. The list is checked against what the real runner gate starts, one login at a time, so the two can't drift.
 * Synthetic logins only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import flagList from "../../../packages/shared/src/texShared/flags.cjs";
import { saveCredential } from "../src/botRunner/credential.js";
import { connect } from "../src/botRunner/codexVault.js";
import { restEnvironmentAccount, saveEnvironmentAntigravity, saveEnvironmentClaude, saveEnvironmentCodex } from "../src/botRunner/environmentSignIns.js";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { handleBotRunDoor } from "../src/botOrder/doors.js";
import { noteProperties } from "../src/lists/properties.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { callTool } from "../src/tools/dispatch.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const { FLAGS } = flagList;
const WS = "ws-test";
const PATH = "bots/nora/ledger/about.md";
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const claudeToken = (label) => `sk-ant-oat01-${label}-` + "c".repeat(40);
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const chat = (label) => ({ access_token: `${part({ alg: "none" })}.${part({ exp: Math.floor(Date.now() / 1000) + 86400, label })}.synthetic-signature`, refresh_token: `rt-${label}-` + "f".repeat(30), account_id: `acct-${label}` });
const google = { data: "sealed", models: [{ id: "gemini-4-neon-medium" }] };
const BASE = ["holder: Ledger", "kind: agent", "bot: claude", 'belongs_to: "@nora"', "mail_name: ledger", "runs_on: cloudflare", "harness: claude-code", "billing: subscription", "model: claude-sonnet-5-5", "environment: web"];
const cardOf = (...lines) => `---\n${[...BASE.filter((line) => !lines.some((own) => own.split(":")[0] === line.split(":")[0])), ...lines].join("\n")}\n---\n\n# Ledger\n\nKeeps the books.\n`;

async function world({ card = cardOf("fallbacks: [codex, google]"), flags = ["bots.run-order"], own = true, shared = true, name = "@nora", bots = [] } = {}) {
  const base = createMemoryStore();
  await base.put(PATH, card);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }], notes: [] },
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
  store.env = { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "team", BOT_RUNNER: { fetch: async () => Response.json({}) } };
  const session = { workspaceId: WS, workspaceSlug: "team", scope: "team", scopes: ["context:read", "context:write"], flags, actorClientId: ids.clientId, actorUserId: ids.userId, grantId: ids.grantId };
  if (own) {
    await saveCredential(store, { bot: "ledger", name: "Ledger", billing: "subscription", secret: claudeToken("own") });
    await connect(store, "ledger", chat("own"));
  }
  if (shared) {
    await saveEnvironmentClaude(store, "web", claudeToken("shared1"));
    await saveEnvironmentClaude(store, "web", claudeToken("shared2"));
    await saveEnvironmentCodex(store, "web", chat("shared"));
    await saveEnvironmentAntigravity(store, "web", "k".repeat(44), google);
  }
  const call = (ask) => callTool("set_area", { bot_run: ask }, store, "team", { session });
  /** The app's door, as the console's own client. */
  const app = async (ask, who = {}) => {
    const response = await handleBotRunDoor(new Request("https://mcp.example.invalid/app/bots/run", { method: "POST", body: JSON.stringify(ask) }), store, { ...session, actorClientId: "context_console", ...who }, store.env);
    return { status: response.status, body: await response.json() };
  };
  const text = async () => (await store.get(PATH)).text();
  void bots;
  return { store, session, call, app, text };
}
const said = (result) => result.content.map((each) => each.text).join("\n");
const answer = (result) => (assert.notEqual(result.isError, true, said(result)), JSON.parse(said(result)));

/** What the runner's gate really starts, resting each login it names until it comes round again. */
async function gateChain(store, props) {
  const steps = [];
  for (let i = 0; i < 12; i += 1) {
    const log = console.log;
    console.log = () => {};
    let run;
    try {
      const response = await serveRunnerGate(
        new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", spentUsd: 0, raisedUsd: 0, inject: true, codex: true, antigravity: true, resting: steps }) }),
        { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "team", PUBLIC_ORIGIN: "https://mcp.example.invalid", BOT_RUNNER: { fetch: async (_url, init) => Response.json({ accounts: [{ id: init.headers["ChatGPT-Account-Id"], workspace_backend_origin: "NO_CONSTRAINT", account_routing_override: "NO_CONSTRAINT" }] }) } },
        {
          controlPlane: { botRunGrant: async () => ({ grant: { accessToken: "cat_" + "a".repeat(64) } }), botRunEnd: async () => ({ status: "ended" }) },
          resolve: async () => ({ workspaceId: WS, workspaceSlug: "team", actorUserId: "user_nora", flags: [], scope: "private" }),
          openStore: async () => Object.assign(Object.create(store), { actor: { ...store.actor } }), attach: () => {},
          findCard: async () => ({ path: PATH, props, name: "Ledger", owner: "@nora", mine: true }),
          bind: async () => ({ ok: true }), callTool: async () => ({ content: [] }),
          readNote: async () => ({ content: [{ type: "text", text: "path: x\n\n---\nnetwork: full\n---\n" }] }),
          openSecrets: async () => [], extraSecrets: async () => [], fetcher: async () => new Response("{}", { status: 500 }),
        },
      );
      run = (await response.json()).run;
    } finally {
      console.log = log;
    }
    if (run === undefined || steps.includes(run.step)) break;
    steps.push(run.step);
  }
  return steps;
}
const IDS = { "claude-code": "claude", codex: "codex", antigravity: "google" };
/** A gate chain as the answer words it: `["claude: 2 shared logins, then ...", ...]`. */
function worded(steps) {
  const rows = [];
  for (const step of steps) {
    const [harness, slot] = step.split("/");
    let row = rows.find((each) => each.id === IDS[harness]);
    if (!row) rows.push((row = { id: IDS[harness], parts: [] }));
    const last = row.parts.at(-1);
    if (slot === "own") row.parts.push("this bot's own sign-in");
    else if (typeof last === "number") row.parts[row.parts.length - 1] += 1;
    else row.parts.push(1);
  }
  return rows.map(({ id, parts }) => `${id}: ${parts.map((p) => (typeof p === "number" ? `${p} shared login${p === 1 ? "" : "s"}` : p)).join(", then ")}`.toLowerCase());
}
const listed = (order) => [order.main, ...order.backups].filter((row) => row.position !== null).sort((a, b) => a.position - b.position).map((row) => `${row.id}: ${row.words}`.toLowerCase());

test("order is the gateway's own chain, for every way a card can name its backups", async () => {
  const cards = [
    ["fallbacks: [codex, google]"], ["fallbacks: [google, codex]"], ["fallbacks: [claude]"], ["fallbacks: [codex]"], [], ["fallback: codex"],
    ["fallbacks: none"], ["fallbacks: []"], ["harness: codex", "model: gpt-5.4", "fallbacks: [google, claude]"], ["harness: codex", "model: gpt-5.4", "fallback: claude"],
    ["harness: antigravity", "model: gemini-4-neon-medium"], ["harness: antigravity", "model: gemini-4-neon-medium", "fallbacks: [claude, codex]"],
    ["fallbacks: [google]", "fallback_model: gemini-none"],
    ["environment: Web", "fallbacks: [codex, google]"],
  ];
  for (const own of [true, false]) {
    for (const lines of cards) {
      const { store, call } = await world({ card: cardOf(...lines), own });
      const order = answer(await call({ op: "order", bot: "ledger" }));
      assert.deepEqual(listed(order), worded(await gateChain(store, noteProperties(cardOf(...lines)))), `${lines.join(" | ")} own=${own}`);
    }
  }
});

test("a login resting after a limit keeps its place, and no token, slot or account id is in the answer", async () => {
  const { store, call } = await world();
  await restEnvironmentAccount(store, "web", "claude-code", "account-1");
  const result = await call({ op: "order", bot: "ledger" });
  const order = answer(result);
  assert.equal(order.main.words, "2 shared logins, then this bot's own sign-in");
  assert.deepEqual([order.main.id, order.main.position, ...order.backups.map((row) => row.id)], ["claude", 1, "codex", "google"]);
  assert.doesNotMatch(said(result), /account-|acct-|sk-ant|rt-|sealed/);
});

test("five saved orders each match what the gateway then runs", async () => {
  const { store, app, text } = await world();
  for (const backups of [["google", "codex"], ["codex"], [], ["google"], ["codex", "google"]]) {
    const { body: before } = await app({ op: "order", bot: "ledger" });
    const saved = await app({ op: "order-save", bot: "ledger", backups, revision: before.revision });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const props = noteProperties(await text());
    assert.deepEqual(props.fallbacks, backups.length === 0 ? ["claude"] : backups);
    assert.deepEqual(saved.body.order.backups.map((row) => row.id), backups);
    assert.deepEqual(listed(saved.body.order), worded(await gateChain(store, props)));
  }
  // One line changed, and nothing else on the card.
  assert.equal(await text(), cardOf("fallbacks: [codex, google]"));
});

test("a card without the line shows its own sign-in first, and says so to an agent before the first save", async () => {
  const { call, app, text } = await world({ card: cardOf() });
  const order = answer(await call({ op: "order", bot: "ledger" }));
  assert.deepEqual([order.sharing, order.main.words, order.backups], [false, "this bot's own sign-in", []]);
  assert.match(order.next, /count against their plans/);
  const saved = await app({ op: "order-save", bot: "ledger", backups: [], revision: order.revision });
  assert.equal(saved.body.order.sharing, true);
  assert.equal(saved.body.order.main.words, "2 shared logins, then this bot's own sign-in");
  assert.match(await text(), /^fallbacks: \[claude\]$/m);
});

test("before a first save an agent hears which backups it takes off", async () => {
  const { store, call } = await world({ card: cardOf("fallback: codex"), shared: false, own: false });
  await saveEnvironmentClaude(store, "web", claudeToken("only"));
  const order = answer(await call({ op: "order", bot: "ledger" }));
  assert.deepEqual([order.sharing, order.drops], [false, [{ id: "codex", name: "Codex" }]]);
  assert.match(order.next, /takes Codex off its backups: no login in web\./);
});

test("a backup keeps the card's own word for it, so a save never moves it to another model", async () => {
  const { app, text } = await world({ card: cardOf("harness: codex", "model: gpt-5.4", "fallbacks: [claude-haiku, google]") });
  const { body } = await app({ op: "order", bot: "ledger" });
  await app({ op: "order-save", bot: "ledger", backups: ["google", "claude"], revision: body.revision });
  assert.match(await text(), /^fallbacks: \[google, claude-haiku\]$/m);
});

test("a backup with no login is never numbered, is named before it drops, and can't be added", async () => {
  const { store, app, text } = await world({ shared: false, own: false });
  await saveEnvironmentClaude(store, "web", claudeToken("only"));
  const { body } = await app({ op: "order", bot: "ledger" });
  assert.deepEqual([body.backups, body.available, body.drops], [[], [], [{ id: "codex", name: "Codex" }, { id: "google", name: "Google" }]]);
  const refused = await app({ op: "order-save", bot: "ledger", backups: ["google"], revision: body.revision });
  assert.deepEqual([refused.status, refused.body.message], [409, "Google has no login this bot can use in web. Leave it out, or add one there first."]);
  const saved = await app({ op: "order-save", bot: "ledger", backups: [], revision: body.revision });
  assert.deepEqual(saved.body.dropped.map((each) => each.id), ["codex", "google"]);
  assert.match(await text(), /^fallbacks: \[claude\]$/m);
});

test("another environment is previewed without a change", async () => {
  const { store, app, text } = await world({ own: false });
  await saveEnvironmentClaude(store, "research", claudeToken("research"));
  const before = await text();
  const { body } = await app({ op: "order", bot: "ledger", environment: "research" });
  assert.deepEqual([body.environment, body.main.words, body.drops.map((each) => each.name)], ["research", "1 shared login", ["Codex", "Google"]]);
  assert.equal(await text(), before);
});

test("an environment typed with a capital is the one a run reads: its logins are listed, and a save goes through", async () => {
  const { app, text } = await world({ card: cardOf("environment: Web", "fallbacks: [codex, google]"), own: false });
  const { body } = await app({ op: "order", bot: "ledger" });
  assert.deepEqual([body.environment, body.main.words, body.backups.map((each) => each.id)], ["web", "2 shared logins", ["codex", "google"]]);
  const saved = await app({ op: "order-save", bot: "ledger", backups: ["google", "codex"], revision: body.revision });
  assert.deepEqual([saved.status, saved.body.order?.backups.map((each) => each.id)], [200, ["google", "codex"]]);
  assert.match(await text(), /^environment: Web$/m);
});

test("no logins in the environment: nothing to rank, and a save is refused", async () => {
  const { app } = await world({ shared: false, own: false });
  const { body } = await app({ op: "order", bot: "ledger" });
  assert.deepEqual([body.sharedLogins, body.main.position, body.backups], [0, null, []]);
  const saved = await app({ op: "order-save", bot: "ledger", backups: [], revision: body.revision });
  assert.match(saved.body.message, /^No logins in web yet/);
});

test("a stale save is refused and changes nothing", async () => {
  const { store, app, text } = await world();
  const { body } = await app({ op: "order", bot: "ledger" });
  await store.put(PATH, cardOf("fallbacks: [codex]", "daily_limit: 20"));
  const saved = await app({ op: "order-save", bot: "ledger", backups: ["google"], revision: body.revision });
  assert.deepEqual([saved.status, saved.body.stale], [409, true]);
  assert.equal(await text(), cardOf("fallbacks: [codex]", "daily_limit: 20"));
});

test("an edit to the card that the order doesn't depend on never refuses a save, and is kept by it", async () => {
  const { store, app, text } = await world();
  const { body } = await app({ op: "order", bot: "ledger" });
  await store.put(PATH, cardOf("model: claude-opus-5-5", "fallbacks: [codex, google]", "daily_limit: 20").replace("Keeps the books.", "Keeps the books, and the receipts."));
  const saved = await app({ op: "order-save", bot: "ledger", backups: ["google", "codex"], revision: body.revision });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const props = noteProperties(await text());
  assert.deepEqual([props.model, String(props.daily_limit), props.fallbacks], ["claude-opus-5-5", "20", ["google", "codex"]]);
  assert.match(await text(), /and the receipts/);
});

test("an edit to anything the order is read from refuses the save as stale", async () => {
  for (const line of ["harness: codex", "billing: anthropic-key", "environment: research", "fallbacks: [google, codex]", "coordinator: on", "runs_on: my-computer"]) {
    const { store, app, text } = await world();
    const { body } = await app({ op: "order", bot: "ledger" });
    const edited = cardOf(...(line.startsWith("fallbacks") ? [line] : ["fallbacks: [codex, google]", line]));
    await store.put(PATH, edited);
    const saved = await app({ op: "order-save", bot: "ledger", backups: ["google"], revision: body.revision });
    assert.deepEqual([line, saved.status, await text()], [line, 409, edited]);
  }
});

test("an edit that lands while a save is being written is never overwritten", async () => {
  const { store, app, text } = await world();
  const { body } = await app({ op: "order", bot: "ledger" });
  const landed = cardOf("fallbacks: [codex, google]", "daily_limit: 20");
  // The bot's logins are read once the card has been: the edit lands there, after the read and before the write.
  const get = store.get.bind(store);
  let first = true;
  store.get = async (key, ...rest) => {
    if (key.startsWith(".context/vault/") && first) {
      first = false;
      await store.put(PATH, landed);
    }
    return get(key, ...rest);
  };
  const saved = await app({ op: "order-save", bot: "ledger", backups: ["google"], revision: body.revision });
  assert.equal(first, false, "the edit landed part-way through the save");
  assert.equal(saved.status, 409);
  assert.equal(await text(), landed);
});

test("the main provider, a repeat, an unknown word or an extra field is refused", async () => {
  const { app, call } = await world();
  const { body } = await app({ op: "order", bot: "ledger" });
  const revision = body.revision;
  assert.match((await app({ op: "order-save", bot: "ledger", backups: ["claude"], revision })).body.message, /main provider/);
  for (const ask of [{ backups: ["codex", "codex"], revision }, { backups: ["grok"], revision }, { backups: "codex", revision }, { backups: ["codex"] }, { backups: [], revision, main: "codex" }]) {
    assert.equal((await app({ op: "order-save", bot: "ledger", ...ask })).status, 400, JSON.stringify(ask));
  }
  assert.match(said(await call({ op: "order-save", bot: "ledger", backups: ["grok"], revision })), /^invalid/);
});

test("somebody else's bot reads as its card's names, and nobody but its person saves", async () => {
  const kim = await world({ name: "@kim", own: false, shared: false });
  const { body } = await kim.app({ op: "order", bot: "ledger" });
  assert.deepEqual(body, { on: true, mine: false, names: [{ id: "claude", name: "Claude" }, { id: "codex", name: "Codex" }, { id: "google", name: "Google" }] });
  const before = await kim.text();
  assert.equal((await kim.app({ op: "order-save", bot: "ledger", backups: [], revision: "x" })).status, 409);
  assert.equal((await kim.app({ op: "order", bot: "ledger", environment: "web" })).status, 409);
  // Nora's own agent, on a connection that can't be shown to be hers and unbound, reads but does not save.
  const nora = await world();
  const order = answer(await nora.call({ op: "order", bot: "ledger" }));
  assert.match(said(await nora.call({ op: "order-save", bot: "ledger", backups: [], revision: order.revision })), /Only the bot's own person/);
  // The app's route takes the app's own client alone.
  assert.equal((await nora.app({ op: "order-save", bot: "ledger", backups: [], revision: order.revision }, { actorClientId: "client-1" })).status, 409);
  // A read-only connection can't save.
  assert.equal((await nora.app({ op: "order-save", bot: "ledger", backups: [], revision: order.revision }, { scopes: ["context:read"] })).status, 403);
  assert.deepEqual([await kim.text(), await nora.text()], [before, before]);
});

test("a bot Context doesn't run, or one on an API key, has no run order", async () => {
  assert.match((await (await world({ card: cardOf("runs_on: self-hosted") })).app({ op: "order", bot: "ledger" })).body.message, /only for a bot Context runs/);
  assert.match((await (await world({ card: cardOf("billing: anthropic-key") })).app({ op: "order", bot: "ledger" })).body.message, /API key/);
});

test("Codex is not offered to a bot that coordinates threads, and stays where a card already has it", async () => {
  const { app } = await world({ card: cardOf("coordinator: on", "fallbacks: [claude]") });
  const { body } = await app({ op: "order", bot: "ledger" });
  assert.deepEqual(body.available.map((row) => row.id), ["google"]);
  assert.match((await app({ op: "order-save", bot: "ledger", backups: ["codex"], revision: body.revision })).body.message, /coordinates threads/);
  const has = await (await world({ card: cardOf("coordinator: on", "fallbacks: [codex]") })).app({ op: "order", bot: "ledger" });
  assert.deepEqual(has.body.backups.map((row) => row.id), ["codex"]);
});

test("the flag off refuses both operations, and every other bot_run ask still reaches the runner's handler", async () => {
  const { app, call, text } = await world({ flags: [] });
  // Off is what everyone has until somebody turns it on: no default, for staff either.
  assert.deepEqual([FLAGS["bots.run-order"].defaultOn, FLAGS["bots.run-order"].staff ?? false], [false, false]);
  const before = await text();
  // The revision a switched-on reader has: the refusal is the flag's, not a stale save's.
  const { revision } = (await (await world()).app({ op: "order", bot: "ledger" })).body;
  for (const ask of [{ op: "order", bot: "ledger" }, { op: "order-save", bot: "ledger", backups: ["google"], revision }]) {
    const refused = await app(ask);
    assert.equal(refused.status, 409);
    assert.match(refused.body.message, /isn't switched on/);
    assert.match(said(await call(ask)), /isn't switched on/);
  }
  assert.equal(await text(), before);
  assert.equal((await app({ op: "secrets", bot: "ledger", environment: "web" })).status, 200);
  assert.equal((await app({ op: "nonsense", bot: "ledger" })).status, 400);
});

test("an agent on its person's own connection saves; the same connection signed in as a bot does not", async () => {
  const { store, session, call, text } = await world();
  // objectReader needs the opened home; the notes themselves still come from the test's store.
  const bound = (bots) => {
    store.objectReading = { home: "object", scope: "private", workspaceId: session.workspaceId, names: [], client: { mail: { bound: async () => ({ served: true, bots }) } } };
  };
  const { revision } = answer(await call({ op: "order", bot: "ledger" }));
  bound([{ bot: "ledger" }]);
  assert.match(said(await call({ op: "order-save", bot: "ledger", backups: ["google"], revision })), /Only the bot's own person/);
  bound([]);
  const saved = answer(await call({ op: "order-save", bot: "ledger", backups: ["google"], revision }));
  assert.deepEqual([saved.ok, saved.next], [true, "Saved. The bot's next run follows this order."]);
  assert.match(await text(), /^fallbacks: \[google\]$/m);
});
