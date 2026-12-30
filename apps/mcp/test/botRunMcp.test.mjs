/**
 * A bot's Run and Spend through the MCP door, `manage set_area { bot_run }` (`src/botRunner/mcpAct.js`, SUPA-208):
 * what the panel does, an agent does, and a key is never taken through it, only linked to.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { callTool } from "../src/tools/dispatch.js";
import { areaToolDefinitions } from "../src/tools/schemas/areas.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const CARD = '---\nholder: Ledger\nkind: agent\nbot: grok\nbelongs_to: "@nora"\nmail_name: ledger\nruns_on: cloudflare\n---\n';
const OTHER = '---\nholder: Money\nkind: agent\nbot: grok\nbelongs_to: "@kim"\nmail_name: money\n---\n';

async function world({ on = "on", name = "@nora", runner = {} } = {}) {
  const base = createMemoryStore();
  await base.put("bots/nora/ledger/about.md", CARD);
  await base.put("bots/kim/money/about.md", OTHER);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", role: "owner", name };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  store.appOrigin = "https://app.example.com";
  const calls = [];
  store.env = {
    CONTEXT_BOT_RUNNER: on,
    BOT_RUNNER: {
      async fetch(url, init) {
        const path = new URL(url).pathname;
        const body = JSON.parse(init.body);
        calls.push({ path, body });
        const answer = runner[path] ?? { error: "unknown" };
        return new Response(JSON.stringify(typeof answer === "function" ? answer(body) : answer));
      },
    },
  };
  const session = { workspaceId: "ws-test", workspaceSlug: "team", scopes: ["context:read", "context:write"] };
  const call = (botRun) => callTool("set_area", { bot_run: botRun }, store, "team", { session });
  return { store, calls, call, session };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const answer = (result) => JSON.parse(said(result));

test("status reads today's run from the bot's own runner", async () => {
  const { call, calls } = await world({ runner: { "/status": { state: "running", spentUsd: 1.5, raisedUsd: 0, tokensIn: 10, tokensOut: 20, runsToday: 2, lastRunAt: null, lastError: null } } });
  const result = await call({ op: "status", bot: "ledger" });
  assert.equal(result.isError, undefined, said(result));
  const body = answer(result);
  assert.equal(body.on, true);
  assert.equal(body.run.state, "running");
  assert.equal(body.run.spentUsd, 1.5);
  assert.deepEqual(calls[0], { path: "/status", body: { workspaceId: "ws-test", bot: "ledger" } });
});

test("status passes the runner's health through: ok, or why and one plain line", async () => {
  const words = "Its last 3 runs failed, the last with: the run stopped early (exit 1).";
  const { call } = await world({ runner: { "/status": { state: "idle", spentUsd: 0, raisedUsd: 0, tokensIn: 0, tokensOut: 0, runsToday: 0, lastRunAt: null, lastError: null, health: { ok: false, why: "failing", words } } } });
  assert.deepEqual(answer(await call({ op: "status", bot: "ledger" })).run.health, { ok: false, why: "failing", words });
  const quiet = await world({ runner: { "/status": { state: "idle", spentUsd: 0, raisedUsd: 0, tokensIn: 0, tokensOut: 0, runsToday: 0, lastRunAt: null, lastError: null } } });
  assert.deepEqual(answer(await quiet.call({ op: "status", bot: "ledger" })).run.health, { ok: true }, "a runner from before health reads ok");
  const odd = await world({ runner: { "/status": { state: "idle", health: { ok: false, why: 7, words: "x".repeat(900) } } } });
  const health = answer(await odd.call({ op: "status", bot: "ledger" })).run.health;
  assert.equal(health.why, "unknown");
  assert.ok(health.words.length <= 300);
});

test("raise lifts today's limit through the runner", async () => {
  const { call, calls } = await world({ runner: { "/raise": (body) => ({ raisedUsd: body.usd }) } });
  const body = answer(await call({ op: "raise", bot: "ledger" }));
  assert.equal(body.ok, true);
  assert.ok(body.raisedUsd > 0);
  assert.equal(calls[0].path, "/raise");
});

test("login-start answers the sign-in link and tells the agent to hand it over", async () => {
  const { call } = await world({ runner: { "/login/start": { loginId: "abcdefgh12", url: "https://claude.ai/oauth/authorize?x=1" } } });
  const body = answer(await call({ op: "login-start", bot: "ledger" }));
  assert.equal(body.loginId, "abcdefgh12");
  assert.equal(body.url, "https://claude.ai/oauth/authorize?x=1");
  assert.match(body.next, /login-finish/);
});

test("key answers a link to the bot's page and never takes the key itself", async () => {
  const { call, calls } = await world();
  const body = answer(await call({ op: "key", bot: "ledger" }));
  assert.equal(body.link, "https://app.example.com/note/@team/bots/nora/ledger");
  assert.match(body.next, /Keys row/);
  const handed = await call({ op: "key", bot: "ledger", billing: "anthropic-key", secret: "sk-ant-api03-" + "a".repeat(40) });
  assert.equal(handed.isError, true);
  assert.match(said(handed), /never goes through an agent/);
  assert.doesNotMatch(said(handed), /sk-ant/);
  assert.equal(calls.length, 0, "nothing reached the runner or the vault");
});

test("somebody else's bot is refused, by key link and by runner alike", async () => {
  const { call, calls } = await world();
  assert.match(said(await call({ op: "key", bot: "money" })), /only the bot's own person/i);
  assert.match(said(await call({ op: "raise", bot: "money" })), /Only the bot's own person/);
  assert.equal(calls.length, 0);
});

test("with the deployment's runner off nothing is reached and the agent is told so", async () => {
  const { call, calls } = await world({ on: "off" });
  for (const op of ["status", "raise", "key", "login-start"]) assert.equal(answer(await call({ op, bot: "ledger" })).on, false, op);
  assert.equal(calls.length, 0);
});

test("a read-only connection can't raise or sign in", async () => {
  const { store, calls } = await world({ runner: { "/raise": { raisedUsd: 5 } } });
  const session = { workspaceId: "ws-test", workspaceSlug: "team", scopes: ["context:read"] };
  const result = await callTool("set_area", { bot_run: { op: "raise", bot: "ledger" } }, store, "team", { session });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
});

test("a malformed ask is refused before anything is reached", async () => {
  const { call, calls } = await world();
  for (const bad of [null, "status", { op: "run", bot: "ledger" }, { op: "status", bot: "Not A Name" }, { op: "status", bot: "ledger", extra: 1 }, { op: "login-finish", bot: "ledger" }]) {
    assert.equal((await call(bad)).isError, true, JSON.stringify(bad));
  }
  assert.equal(calls.length, 0);
});

test("a helper can't change how its bot runs", async () => {
  const { store, call, calls } = await world();
  store.actor = { ...store.actor, helper: { name: "Claude", botName: "Ledger" } };
  assert.match(said(await call({ op: "status", bot: "ledger" })), /you are a helper/);
  assert.equal(calls.length, 0);
});

test("no session (a caller that isn't routed) is refused", async () => {
  const { store } = await world();
  const result = await callTool("set_area", { bot_run: { op: "status", bot: "ledger" } }, store, "team", {});
  assert.equal(result.isError, true);
});

test("the bot's card is found at its own path when the tree can't be listed for this session", async () => {
  const { store, call } = await world({ runner: { "/status": { state: "idle", spentUsd: 0, raisedUsd: 0, tokensIn: 0, tokensOut: 0, runsToday: 0, lastRunAt: null, lastError: null } } });
  store.treeEntries = async () => {
    throw new Error("listing refused");
  };
  const body = answer(await call({ op: "status", bot: "ledger" }));
  assert.equal(body.on, true);
  assert.equal(body.run.state, "idle");
});

test("a bot's own person sets its mail batch window on its card through set_area bot; anyone else is refused", async () => {
  const { store, session } = await world();
  const setBot = (bot) => callTool("set_area", { area: "areas/finance", create: true, bot }, store, "team", { session });
  const read = async () => (await (await store.get("bots/nora/ledger/about.md")).text());

  const set = await setBot({ name: "Ledger", batch_minutes: 5 });
  assert.equal(set.isError, undefined, said(set));
  assert.match(await read(), /^batch_minutes: "?5"?$/m);

  for (const bad of [0, 31, 2.5, "ten"]) {
    const refused = await setBot({ name: "Ledger", batch_minutes: bad });
    assert.equal(refused.isError, true, `batch_minutes ${bad}`);
    assert.match(said(refused), /1 to 30/);
  }
  assert.match(await read(), /^batch_minutes: "?5"?$/m);

  const cleared = await setBot({ name: "Ledger", batch_minutes: null });
  assert.equal(cleared.isError, undefined, said(cleared));
  assert.doesNotMatch(await read(), /batch_minutes/);

  // Kim's bot is Kim's: Nora's connection can't set its window.
  const other = await setBot({ name: "Money", batch_minutes: 5 });
  assert.equal(other.isError, true);
  assert.match(said(other), /own person/);
  assert.doesNotMatch((await (await store.get("bots/kim/money/about.md")).text()), /batch_minutes/);
});

test("an environment's network secrets: the agent lists and removes them and gets a link to add one, never a value", async () => {
  const { store, call } = await world();
  store.encryptionKey = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
  store.actor.userId = "user_nora";
  const { saveNetworkSecret } = await import("../src/botRunner/networkSecrets.js");
  const VALUE = "net-secret-" + "d".repeat(30);
  await saveNetworkSecret(store, { environment: "web", host: "api.example.com", value: VALUE });

  const listed = await call({ op: "secrets", bot: "ledger", environment: "web" });
  assert.equal(listed.isError, undefined, said(listed));
  assert.deepEqual(answer(listed).secrets, [{ environment: "web", host: "api.example.com", header: "Authorization", scheme: "Bearer" }]);
  assert.doesNotMatch(said(listed), /net-secret/);

  const link = answer(await call({ op: "secret-link", bot: "ledger", environment: "web" }));
  // The Bots page, which lists the person's environments, naming the one whose Add secret form the app opens.
  assert.equal(link.link, "https://app.example.com/note/@team/bots?environment=web");
  assert.match(link.next, /Add secret form/);
  for (const environment of ["Web", "web/../x", "web?x=1", "-web", "", 7, "about"]) {
    const refused = await call({ op: "secret-link", bot: "ledger", environment });
    assert.equal(refused.isError, true, `environment ${JSON.stringify(environment)}`);
    assert.match(said(refused), /^invalid:/);
  }

  // A value offered through the door is refused, under any op.
  for (const ask of [{ op: "secret", bot: "ledger", environment: "web", host: "x.example.com", secret: VALUE }, { op: "secret-link", bot: "ledger", environment: "web", secret: VALUE }]) {
    const refused = await call(ask);
    assert.equal(refused.isError, true);
    assert.doesNotMatch(said(refused), /net-secret/);
  }
  assert.equal((await call({ op: "secret", bot: "ledger", environment: "web", host: "x.example.com" })).isError, true);

  // Kim's bot is not a way in.
  assert.match(said(await call({ op: "secrets", bot: "money", environment: "web" })), /Only the bot's own person/);

  const removed = await call({ op: "secret-remove", bot: "ledger", environment: "web", host: "api.example.com" });
  assert.deepEqual(answer(removed), { ok: true, removed: true });
  assert.deepEqual(answer(await call({ op: "secrets", bot: "ledger", environment: "web" })).secrets, []);
});

test("a bot's own person picks its environment on its card through set_area bot; anyone else is refused", async () => {
  const { store, session } = await world();
  const setBot = (bot) => callTool("set_area", { area: "areas/finance", create: true, bot }, store, "team", { session });
  const read = async () => (await (await store.get("bots/nora/ledger/about.md")).text());

  const set = await setBot({ name: "Ledger", environment: "web" });
  assert.equal(set.isError, undefined, said(set));
  assert.match(await read(), /^environment: "?web"?$/m);
  assert.match(said(set), /environment web/);

  for (const bad of ["Web Env", "../web", "about", 5]) {
    const refused = await setBot({ name: "Ledger", environment: bad });
    assert.equal(refused.isError, true, `environment ${bad}`);
  }
  const cleared = await setBot({ name: "Ledger", environment: null });
  assert.equal(cleared.isError, undefined, said(cleared));
  assert.doesNotMatch(await read(), /environment/);

  const other = await setBot({ name: "Money", environment: "web" });
  assert.equal(other.isError, true);
  assert.match(said(other), /own person/);
  assert.doesNotMatch((await (await store.get("bots/kim/money/about.md")).text()), /environment/);
});

test("reset drops the bot's kept workspace through its own runner, and status says whether one is kept", async () => {
  const status = { state: "idle", spentUsd: 0, raisedUsd: 0, tokensIn: 0, tokensOut: 0, runsToday: 1, lastRunAt: null, lastError: null, workspace: { kept: true, at: 1234 } };
  const { call, calls } = await world({ runner: { "/reset": { ok: true, dropped: true }, "/status": status } });
  assert.deepEqual(answer(await call({ op: "status", bot: "ledger" })).run.workspace, { kept: true, at: 1234 });
  const body = answer(await call({ op: "reset", bot: "ledger" }));
  assert.equal(body.ok, true);
  assert.equal(body.dropped, true);
  assert.match(body.next, /starts fresh/);
  assert.deepEqual(calls.at(-1), { path: "/reset", body: { workspaceId: "ws-test", bot: "ledger" } });
});

test("status gives the kept days of tokens by sign-in and model, and drops what is not a count or a plain word", async () => {
  const row = { account: "team", slot: "claude-code/account-1", model: "claude-sonnet-5-6", runs: 2, fresh: 10, cacheWrite: 90, cacheRead: 900, output: 5, usd: 0.1 };
  const usageDays = { "2026-12-24": [row, { ...row, account: "ada @ example", model: "ada@example.test", fresh: "many", secret: "x" }], today: [row] };
  const { call } = await world({ runner: { "/status": { state: "idle", usageDays } } });
  const days = answer(await call({ op: "status", bot: "ledger" })).run.usageDays;
  assert.deepEqual(Object.keys(days), ["2026-12-24"]);
  assert.deepEqual(days["2026-12-24"][0], { ...row, hitRate: 0.9 });
  assert.equal(days["2026-12-24"][1].model, null);
  assert.deepEqual([days["2026-12-24"][1].account, days["2026-12-24"][1].fresh, "secret" in days["2026-12-24"][1]], [null, 0, false]);
});

test("reset: another person's bot is refused, and so is a read-only connection, before the runner is reached", async () => {
  const { store, call, calls } = await world({ runner: { "/reset": { ok: true, dropped: true } } });
  assert.match(said(await call({ op: "reset", bot: "money" })), /Only the bot's own person/);
  const readOnly = { workspaceId: "ws-test", workspaceSlug: "team", scopes: ["context:read"] };
  const result = await callTool("set_area", { bot_run: { op: "reset", bot: "ledger" } }, store, "team", { session: readOnly });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
});

test("status without a kept workspace, or from an older runner, reads as nothing kept", async () => {
  const { call } = await world({ runner: { "/status": { state: "idle", spentUsd: 0, raisedUsd: 0, tokensIn: 0, tokensOut: 0, runsToday: 0, lastRunAt: null, lastError: null, workspace: { kept: "yes", at: "x", handle: "snap-1" } } } });
  assert.deepEqual(answer(await call({ op: "status", bot: "ledger" })).run.workspace, { kept: false, at: null });
});

async function manualWorld({ name, runner = { "/deliver": { ok: true } } } = {}) {
  const fixture = await world({ name, runner });
  const { store, session } = fixture;
  store.env.CONTEXT_UNIFIED_INBOX = "team";
  Object.assign(session, { actorClientId: "client", actorUserId: "user", grantId: "grant" });
  Object.assign(store.actor, { clientId: "client", userId: "user", grantId: "grant" });
  store.objectReading = {
    home: "object", scope: "private", workspaceId: session.workspaceId, names: [],
    client: { mail: { bound: async ({ grantId }) => ({ served: grantId === "grant", bots: [] }) } },
  };
  return fixture;
}

test("an unbound owner can wake a managed bot through MCP but cannot stage a console interrupt", async () => {
  const { call, calls } = await manualWorld();
  assert.equal(answer(await call({ op: "status", bot: "ledger" })).manual, true);
  assert.equal(answer(await call({ op: "wake", bot: "ledger" })).ok, true);
  const delivery = calls.find((c) => c.path === "/deliver");
  assert.equal(delivery.body.urgent, true);
  assert.equal(delivery.body.item.type, "wake");
  assert.equal((await call({ op: "urgent", bot: "ledger" })).isError, true);
  for (const bot of ["money", "unknown"]) assert.equal((await call({ op: "wake", bot })).isError, true);
  assert.equal(calls.filter((c) => c.path === "/deliver").length, 1);
});

test("a wake of a bot on Tex's system tells one side only: never the box for one on our own models, the box for any other engine", async () => {
  const lost = async () => { throw new Error("lost"); };
  for (const [harness, wired, reached] of [["pi", lost, 0], ["pi", async () => ({ on: false }), 0], ["claude-code", lost, 1]]) {
    const { store, call, calls } = await manualWorld();
    await store.put("bots/nora/ledger/about.md", CARD.replace("---\n", `---\nsystem: tex\nharness: ${harness}\n`));
    store.env.TEXTING = { botRun: async () => ({}), runWired: wired };
    assert.equal((await call({ op: "wake", bot: "ledger" })).isError === true, reached === 0);
    assert.equal(calls.filter((c) => c.path === "/deliver").length, reached);
  }
});

test("MCP manual wake denies bots, helpers, unknown bindings, read-only grants and other workspaces", async () => {
  for (const change of [
    ({ store }) => { store.objectReading.client.mail.bound = async () => ({ served: true, bots: [{ bot: "ledger" }] }); },
    ({ store }) => { store.objectReading.client.mail.bound = async () => ({ served: false }); },
    ({ store }) => { store.objectReading.client.mail.bound = async () => { throw Error("offline"); }; },
    ({ store }) => { store.botHooks = async () => ({ bot: "bound" }); },
    ({ store }) => { delete store.objectReading; },
    ({ session, store }) => { session.actorClientId = store.actor.clientId = "context_bot_runner_ledger"; },
    ({ session }) => { session.helper = { bot: "ledger" }; },
    ({ session }) => { session.scopes = ["context:read"]; },
    ({ session }) => { session.grantId = "other"; },
    ({ store }) => { store.env.CONTEXT_UNIFIED_INBOX = "other"; },
  ]) {
    const fixture = await manualWorld();
    change(fixture);
    const { call, calls } = fixture;
    assert.equal(answer(await call({ op: "status", bot: "ledger" })).manual, undefined);
    assert.equal((await call({ op: "wake", bot: "ledger" })).isError, true);
    assert.equal(calls.some((c) => c.path === "/deliver"), false);
  }
});

test("the owner can wake every bot they can stop, whatever runs it; another member can do neither", async () => {
  const CODEX = CARD.replace("mail_name: ledger", "mail_name: tally").replace("holder: Ledger", "holder: Tally").replace("runs_on: cloudflare", "runs_on: cloudflare\nharness: codex\nmodel: gpt-5.4\nbilling: subscription\ncoordinator: on");
  const both = { "/deliver": { ok: true }, "/stop": { ok: true, stopped: true, state: "waiting" } };
  for (const [name, allowed] of [["@nora", true], ["@kim", false]]) {
    const { store, call, calls } = await manualWorld({ name, runner: both });
    await store.put("bots/nora/tally/about.md", CODEX);
    for (const bot of ["ledger", "tally"]) for (const op of ["stop", "wake"]) {
      const result = await call({ op, bot });
      assert.equal(result.isError !== true, allowed, `${name} ${op} ${bot}: ${said(result)}`);
      if (!allowed) assert.match(said(result), /Only the bot's own person/);
    }
    assert.equal(calls.length, allowed ? 4 : 0);
  }
});

test("a card that can't be read is never 'not your bot' or 'no such bot': every op says to try again and reaches nothing", async () => {
  const { store, call, calls } = await manualWorld();
  store.treeEntries = async () => { throw new Error("overloaded"); };
  store.treeFacts = async () => { throw new Error("overloaded"); };
  const get = store.get.bind(store);
  store.get = async (path, ...rest) => { if (path.startsWith("bots/")) throw new Error("overloaded"); return get(path, ...rest); };
  for (const op of ["wake", "stop", "reset", "raise", "status", "key"]) {
    const result = await call({ op, bot: "ledger" });
    assert.equal(result.isError, true, op);
    assert.match(said(result), /busy.*Try again/, op);
  }
  assert.equal(calls.length, 0);
});

test("a refused wake says why: bindings unread, signed in as a bot, run elsewhere, or no such bot", async () => {
  const unread = await manualWorld();
  unread.store.objectReading.client.mail.bound = async () => { throw new Error("overloaded"); };
  assert.match(said(await unread.call({ op: "wake", bot: "ledger" })), /busy.*Try again/);
  const bound = await manualWorld();
  bound.store.objectReading.client.mail.bound = async () => ({ served: true, bots: [{ bot: "ledger" }] });
  assert.match(said(await bound.call({ op: "wake", bot: "ledger" })), /signed in as a bot/);
  const elsewhere = await manualWorld();
  await elsewhere.store.put("bots/nora/tally/about.md", CARD.replace("mail_name: ledger", "mail_name: tally").replace("runs_on: cloudflare\n", ""));
  assert.match(said(await elsewhere.call({ op: "wake", bot: "tally" })), /runs elsewhere/);
  assert.match(said(await elsewhere.call({ op: "wake", bot: "unknown" })), /Add the bot first/);
  for (const { calls } of [unread, bound, elsewhere]) assert.equal(calls.length, 0);
});

test("only the card owner can set or clear a bot's concurrent helper limit", async () => {
  const { store, session } = await world();
  const set = (helper_limit, name = "Ledger") =>
    callTool("set_area", { area: "areas/finance", create: true, bot: { name, helper_limit } }, store, "team", { session });
  const read = async () => (await store.get("bots/nora/ledger/about.md")).text();
  for (const n of [1, 6, 10, 20]) {
    const saved = await set(n);
    assert.equal(saved.isError, undefined, said(saved));
    assert.match(await read(), new RegExp('^helper_limit: "?' + n + '"?$', "m"));
  }
  for (const invalid of [0, 21, 22, 2.5, "six", false, "4"]) {
    const refused = await set(invalid);
    assert.equal(refused.isError, true);
    assert.match(said(refused), /1 to 20/);
  }
  assert.match(await read(), /^helper_limit: "?20"?$/m);
  assert.equal((await set(null)).isError, undefined);
  assert.doesNotMatch(await read(), /helper_limit/);
  assert.match(said(await set(5, "Money")), /own person/);
  assert.doesNotMatch(await (await store.get("bots/kim/money/about.md")).text(), /helper_limit/);
});

test("run settings parse helper counts from the card, falling back to six", async () => {
  const { default: runner } = await import("../../../packages/shared/src/botRunner.cjs");
  assert.equal(runner.runSettings().helperLimit, 6);
  for (const value of ["1", 3, "6", 7, "10", 15, "20"]) assert.equal(runner.runSettings({ helper_limit: value }).helperLimit, Number(value));
  for (const value of [0, 21, 22, 3.1, true, "2e0", "1.5", null]) {
    assert.equal(runner.helperLimitOf(value), null);
    assert.equal(runner.runSettings({ helper_limit: value }).helperLimit, 6);
  }
});

test("Codex owner authorizes on OpenAI and completes through MCP without the console", async () => {
  const { call, store, session } = await manualWorld();
  session.scope = "team";
  store.encryptionKey = { current: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } };
  const loginId = "a".repeat(32);
  const args = { bot: "ledger", harness: "codex" };
  const finish = { ...args, op: "login-finish", loginId };
  const expires = Date.now() + 60000;
  const creds = { access_token: "access-example-value", refresh_token: "refresh-example-value", account_id: "owner-example" };
  const seen = [];
  let state = "pending";
  store.env.BOT_RUNNER.fetch = async (url, { body }) => {
    const data = JSON.parse(body);
    if (url.endsWith("/status")) return Response.json({ state: "idle" });
    seen.push([new URL(url).pathname, data]);
    if (url.endsWith("/codex/start")) return Response.json({ loginId, code: "DEMO-DEMO", expires, ...creds });
    return Response.json({ state, ...creds });
  };
  const ask = async (input) => {
    const result = await call(input);
    assert.equal(result.isError, undefined, said(result));
    assert.doesNotMatch(said(result), /access-example|refresh-example|owner-example/);
    return answer(result);
  };
  const start = await ask({ ...args, op: "login-start" });
  assert.equal(start.url, "https://auth.openai.com/codex/device");
  assert.equal(start.code, "DEMO-DEMO");
  assert.equal(start.loginId, loginId);
  assert.equal(start.expires, expires);
  assert.equal((await call({ ...finish, code: start.code })).isError, true);
  assert.equal((await call({ ...finish, loginId: "bad" })).isError, true);
  assert.equal((await call({ op: "device-check", bot: args.bot, loginId })).isError, true);
  assert.equal((await ask(finish)).state, "pending");
  const identity = { workspaceId: store.actor.workspaceId, bot: args.bot, owner: store.actor.userId };
  assert.deepEqual(seen, [["/codex/start", identity], ["/codex/check", { ...identity, loginId }]]);
  const status = () => ask({ ...args, op: "status" });
  assert.equal((await status()).connected, false);
  for (state of ["expired", "denied"]) {
    const failed = await call(finish);
    assert.equal(failed.isError, true);
    assert.doesNotMatch(said(failed), /access-example|refresh-example|owner-example/);
    assert.equal((await status()).connected, false);
  }
  state = "connected";
  assert.equal((await ask(finish)).state, "connected");
  assert.equal((await status()).connected, true);
  assert.equal((await status()).current.harness, "claude-code");
  state = "expired";
  assert.equal((await call(finish)).isError, true);
  assert.equal((await status()).connected, true);
});

test("Codex settings reject bot-bound grants, unknown models and malformed operations",async()=>{
  const {call,store}=await manualWorld();
  store.objectReading.client.mail.bound=async()=>({served:true,bots:[{bot:"ledger"}]});
  for(const ask of [{op:"models",harness:"codex"},{op:"test",model:"bogus",harness:"codex"},{op:"switch",testId:"fake",revision:"old"}]){
    assert.equal((await call({bot:"ledger",...ask})).isError,true);
  }
});

test("managed switch through MCP preserves the card and Claude key, rejects stale tests and revokes Codex",async t=>{
  const {call,store,session}=await manualWorld();
  session.scope="team";
  store.encryptionKey = {current:"k1",keys:{k1:Buffer.alloc(32,7).toString("base64")}};
  const {connect,openCodex}=await import("../src/botRunner/codexVault.js");
  const {saveCredential,openCredential}=await import("../src/botRunner/credential.js");
  const bot="ledger",path="bots/nora/ledger/about.md";
  const claude="example-claude-"+"x".repeat(30);
  await saveCredential(store,{bot,billing:"subscription",secret:claude});
  const access="demo."+Buffer.from(JSON.stringify({exp:Math.ceil(Date.now()/1000)+7200})).toString("base64url")+".x";
  assert.ok(await connect(store,bot,{access_token:access,refresh_token:"refresh-example-token",account_id:"example"}));
  assert.equal(await openCodex(store,"other"),null);
  const rows={models:[{slug:"gpt-6.3-astra",visibility:"list"},{slug:"gpt-5.5",visibility:"hide"}]};
  t.mock.method(globalThis,"fetch",async url=>{
    if (String(url).endsWith("/wham/accounts/check")) return Response.json({accounts:[{id:"example",workspace_backend_origin:"https://chatgpt.com",account_routing_override:"us"}]});
    assert.match(String(url),/^https:\/\/chatgpt.com\/backend-api\/codex\/models/);return Response.json(rows)});
  let pass=false;
  store.env.BOT_RUNNER.fetch=async (url,{body,headers})=>{
    if (url.startsWith("https://chatgpt.com/")) {
      assert.equal(headers.Authorization, "Bearer " + access);
      return fetch(url);
    }
    const data=JSON.parse(body);
    if(url.endsWith("/probe")){
      assert.equal(data.secret.value,"Bearer "+(data.harness==="codex"?access:claude));
      assert.doesNotMatch(JSON.stringify(data.env),/example-claude|demo\./);
      return Response.json({ok:pass});
    }
    return Response.json({state:"running",active:{harness:"claude-code",model:"claude-sonnet-5-5"}});
  };
  const ask=async data=>{
    const result=await call({bot,...data});
    assert.equal(result.isError,undefined,said(result));
    assert.doesNotMatch(said(result),/example-claude|demo\.|refresh-example/);
    return answer(result);
  };
  const test={op:"test",harness:"codex",model:"gpt-6.3-astra"};
  assert.deepEqual((await ask({op:"models",harness:"codex"})).models,["gpt-6.3-astra"]);
  assert.equal((await call({bot,...test})).isError,true);
  assert.equal(await (await store.get(path)).text(),CARD);
  pass=true;
  const apply=({revision,testId})=>({op:"switch",revision,testId});
  const stale=apply(await ask(test));
  await store.put(path,CARD+"\nKeep this.\n");
  assert.equal((await call({bot,...stale})).isError,true);
  const fresh=apply(await ask(test));
  assert.equal((await ask(fresh)).current.harness,"codex");
  assert.equal((await call({bot,...fresh})).isError,true);
  const status=await ask({op:"status",harness:"codex"});
  assert.equal(status.active.harness,"claude-code");
  assert.equal(status.current.model,"gpt-6.3-astra");
  await ask({op:"disconnect",harness:"codex",revision:status.revision});
  assert.equal(await openCodex(store,bot),null);
  const restored=await ask(apply(await ask({op:"test",harness:"claude-code",model:status.previous})));
  assert.equal(restored.current.harness,"claude-code");
  assert.equal((await openCredential(store,bot)).token,claude);
  assert.match(await (await store.get(path)).text(),/Keep this/);
});

test("disconnect erases a bot's own Claude sign-in only when its environment can take over, and nobody else's",async()=>{
  const {call,store,session}=await manualWorld();
  session.scope="team";
  store.encryptionKey={current:"k1",keys:{k1:Buffer.alloc(32,7).toString("base64")}};
  const {saveCredential,openCredential}=await import("../src/botRunner/credential.js");
  const {saveEnvironmentClaude,restEnvironmentAccount}=await import("../src/botRunner/environmentSignIns.js");
  const bot="ledger",path="bots/nora/ledger/about.md",harness="claude-code";
  const token=(label)=>"example-claude-"+label+"-"+"x".repeat(30);
  const as=(userId)=>Object.assign(Object.create(store),{actor:{...store.actor,userId}});
  const own=async(from=store,name=bot)=>(await openCredential(from,name))?.token??null;
  await saveCredential(store,{bot,billing:"subscription",secret:token("own")});
  await saveCredential(store,{bot:"other",billing:"subscription",secret:token("other")});
  await saveCredential(as("user_lin"),{bot,billing:"subscription",secret:token("lin")});
  const revisionNow=async()=>answer(await call({bot,op:"status",harness})).revision;
  const refused=async(revision)=>{
    assert.equal((await call({bot,op:"disconnect",harness,revision})).isError,true);
    assert.equal(await own(),token("own"));
  };

  await refused(await revisionNow()); // The card names no environment.
  await store.put(path,CARD.replace("\n---\n","\nenvironment: web\n---\n"));
  await refused(await revisionNow()); // The environment holds no sign-in.
  await saveEnvironmentClaude(as("user_lin"),"web",token("lin-shared"));
  await refused(await revisionNow()); // Another person's shared sign-in is not this bot's.
  await saveEnvironmentClaude(store,"web",token("shared"));
  await restEnvironmentAccount(store,"web",harness,"account-1");
  await refused(await revisionNow()); // The only shared one is resting.
  await saveEnvironmentClaude(store,"web",token("shared-2"));
  store.env.CONTEXT_BOT_ENVIRONMENT_SIGN_INS="off";
  await refused(await revisionNow());
  delete store.env.CONTEXT_BOT_ENVIRONMENT_SIGN_INS;
  await refused("an old revision");

  const done=await call({bot,op:"disconnect",harness,revision:await revisionNow()});
  assert.deepEqual(answer(done),{ok:true,removed:true});
  assert.doesNotMatch(said(done),/example-claude/);
  assert.equal(await own(),null);
  assert.equal(await own(store,"other"),token("other"));
  assert.equal(await own(as("user_lin")),token("lin"));
  assert.equal(answer(await call({bot,op:"status",harness})).connected,false);

  await saveCredential(store,{bot,billing:"anthropic-key",secret:token("key")});
  assert.deepEqual(answer(await call({bot,op:"disconnect",harness,revision:await revisionNow()})),{ok:true,removed:false});
  assert.equal(await own(),token("key"));
});

test("ChatGPT checks an early 401 once with a renewed token and never retries 403", async () => {
  const {store}=await manualWorld();
  store.encryptionKey={current:"k1",keys:{k1:Buffer.alloc(32,7).toString("base64")}};
  const {connect,openCodex}=await import("../src/botRunner/codexVault.js");
  const token="demo."+Buffer.from(JSON.stringify({exp:Date.now()/1000+7200})).toString("base64url")+".test";
  for (const statuses of [[401,200],[401,401],[403]]) {
    await connect(store,"ledger",{access_token:token,refresh_token:"example-refresh-token",account_id:"demo"});
    let checks=0, renewals=0;
    const auth=await openCodex(store,"ledger",async(url,init)=>{
      if (url.endsWith("/accounts/check")) {
        assert.equal(new Headers(init.headers).get("authorization"),"Bearer "+(checks ? "renewed-example-token" : token));
        return Response.json({accounts:[{id:"demo",workspace_backend_origin:"https://chatgpt.com",account_routing_override:"us"}]}, {status:statuses[checks++]});
      }
      assert.equal(url,"https://auth.openai.com/oauth/token");
      renewals++;
      return Response.json({access_token:"renewed-example-token",refresh_token:"updated-example-refresh"});
    });
    assert.equal(checks,statuses.length);
    assert.equal(renewals,statuses.length-1);
    assert.equal(auth?.token,statuses.at(-1)===200 ? "renewed-example-token" : undefined);
  }
});

test("ChatGPT token rotation stays sealed, isolated, and loses to disconnect", async () => {
  const {store}=await manualWorld();
  store.encryptionKey={current:"k1",keys:{k1:Buffer.alloc(32,7).toString("base64")}};
  const {connect,connection,openCodex,disconnect}=await import("../src/botRunner/codexVault.js");
  const bot="ledger", creds={access_token:"expired-example-access",refresh_token:"first-example-refresh",account_id:"demo"};
  await connect(store,bot,creds);
  const fresh="demo."+Buffer.from(JSON.stringify({exp:Math.ceil(Date.now()/1000)+7200})).toString("base64url")+".test";
  let rotations=0;
  const fetcher=async(url,init)=>{
    if(url.endsWith("/accounts/check")) return Response.json({accounts:[{id:"demo",workspace_backend_origin:"https://chatgpt.com",account_routing_override:"us"}]});
    assert.equal(JSON.parse(init.body).refresh_token,creds.refresh_token);
    rotations++;
    return Response.json({access_token:fresh,refresh_token:"new-example-refresh"});
  };
  assert.equal((await openCodex(store,bot,fetcher)).token,fresh);
  assert.equal((await openCodex(store,bot,fetcher)).route,"us");
  assert.equal(rotations,1);
  store.actor.userId="other";
  assert.equal(await openCodex(store,bot,fetcher),null);
  store.actor.userId="user";
  await connect(store,bot,creds);
  assert.equal(await openCodex(store,bot,async(...args)=>{
    await disconnect(store,await connection(store,bot));
    return fetcher(...args);
  }),null);
  assert.equal(await openCodex(store,bot,fetcher),null);
});

test("Codex accepts default ChatGPT routing and refuses ambiguous or unsupported workspaces", async () => {
  const { call, store, session } = await manualWorld();
  session.scope = "team";
  store.encryptionKey = { current: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } };
  const { connect, openCodex, availableModels } = await import("../src/botRunner/codexVault.js");
  const token = "test." + Buffer.from(JSON.stringify({exp: Date.now()/1000 + 10000})).toString("base64url") + ".example";
  await connect(store, "ledger", { account_id: "selected", access_token: token, refresh_token: "refresh-example-token" });
  const entry = { id: "selected", workspace_backend_origin: "NO_CONSTRAINT", account_routing_override: "NO_CONSTRAINT" };
  const open = (accounts) => openCodex(store, "ledger", async (url, init) => {
    assert.match(init.headers["User-Agent"], /Context-Bot-Runner.*0[.]177[.]4/);
    assert.equal(init.headers.Accept, "application/json");
    assert.equal(init.headers.originator, undefined);
    return Response.json({ accounts });
  });
  const auth = await open([{...entry, id:"other"}, entry]);
  assert.equal(auth?.route, "NO_CONSTRAINT");
  assert.deepEqual(await availableModels(auth, (url, init) => {
    assert.equal(new URL(url).origin, "https://chatgpt.com");
    assert.equal(init.headers["ChatGPT-Account-Id"], "selected");
    assert.equal(init.headers.originator, "context_bot_runner");
    assert.equal(init.headers.version, new URL(url).searchParams.get("client_version"));
    assert.match(init.headers["User-Agent"], /Context-Bot-Runner/);
    assert.equal(init.headers["x-openai-account-routing-override"], undefined);
    return Response.json({ models: [{ slug: "gpt-6.3-astra", visibility: "list" }] });
  }), ["gpt-6.3-astra"]);
  for (const accounts of [[entry, entry], [], [{ ...entry, id: "other" }], [{ ...entry, workspace_backend_origin: "https://example.org" }],
    [{ ...entry, account_routing_override: "invalid" }], [{ ...entry, is_deactivated: true }], {}]) {
    assert.equal(await open(accounts), null);
  }
  const { mock } = await import("node:test");
  const stub = mock.method(store.env.BOT_RUNNER, "fetch", async (url) => url.startsWith("https://chatgpt.com/") ? new Response("private provider body", {status:403, headers:{"cf-mitigated":"challenge"}}) : Response.json({}));
  try {
    const result = await call({op:"models", bot:"ledger", harness:"codex"});
    assert.equal(result.isError, true);
    assert.match(said(result), /workspace.*403.*browser challenge/i);
    assert.doesNotMatch(said(result), /private provider|login-start|refresh-example/);
  } finally {
    stub.mock.restore();
  }
});

test("Antigravity through MCP isolates sign-ins, preserves active runs and refuses stale or replayed switches", async () => {
  const {call,store,session}=await manualWorld();
  session.scope="team";
  store.encryptionKey={current:"k1",keys:{k1:Buffer.alloc(32,8).toString("base64")}};
  const model="unknown-Fixture.42", bot="ledger", harness="antigravity";
  const path="bots/nora/ledger/about.md";
  const setup={bot,harness};
  const active={harness:"claude-code",model:"original"};
  let approved=false;
  store.env.BOT_RUNNER.fetch=async(url,{body})=>{
    const req=JSON.parse(body);
    if(url.endsWith("/status"))return Response.json({state:"running",active});
    if(url.endsWith("/next-run"))return Response.json({ok:true});
    if(req.op==="login-start"||!approved)return Response.json({state:"pending",url:"https://accounts.google.com/o/oauth2/auth",loginId:req.loginId});
    if(req.op==="test" && req.model!==model)return Response.json({state:"failed"});
    return Response.json({state:"connected",data:"profile-fixture",key:"secret-fixture",models:[{id:model,label:"Fixture"}],quota:[]});
  };
  const ask=async data=>{
    const result=await call({...setup,...data});
    assert.equal(result.isError,undefined,said(result));
    assert.doesNotMatch(said(result),/profile-fixture|secret-fixture/);
    return answer(result);
  };
  const {loginId,link}=await ask({op:"login-start"});
  assert.equal(link,`https://app.example.com/console/@team?note=bots%2Fnora%2Fledger&connect=antigravity&loginId=${loginId}`);
  delete store.appOrigin;
  store.env.APP_ORIGIN="https://routed.example.com/";
  const poll=await ask({op:"login-finish",loginId});
  assert.equal(poll.link,link.replace("app.example.com","routed.example.com"));
  assert.equal((await ask({op:"login-finish",loginId})).state,"pending");
  assert.equal((await call({...setup,op:"login-finish",loginId,code:"example-no-chat"})).isError,true);
  approved=true;
  const {handleBotRun}=await import("../src/botRunner/appRoute.js");
  const finish=await handleBotRun(new Request("https://example.test/app/bots/run",{
    method:"POST",body:JSON.stringify({...setup,op:"login-finish",loginId,code:"4/example-approved-by-owner"}),
  }),store,{...session,actorClientId:"context_console"},store.env);
  assert.equal(finish.status,200);
  const ownerReply=await finish.json();
  assert.equal(ownerReply.state,"connected");
  assert.doesNotMatch(JSON.stringify(ownerReply),/example-approved|profile-fixture|secret-fixture/);
  const {accountRef}=await ask({op:"login-finish",loginId});
  assert.equal(ownerReply.accountRef,accountRef);
  assert.equal((await ask({op:"login-finish",loginId})).accountRef,accountRef);
  assert.equal((await ask({op:"models"})).models[0].id,model);
  assert.equal((await call({...setup,op:"test",model:"other"})).isError,true);
  const probe=async()=>{const {testId,revision}=await ask({op:"test",model});return {bot,op:"switch",testId,revision};};
  const stale=await probe();
  await store.put(path,CARD+"\nOriginal body\n");
  assert.equal((await call(stale)).isError,true);
  const fresh=await probe();
  assert.equal(answer(await call(fresh)).current.model,model);
  assert.equal((await call(fresh)).isError,true);
  const status=await ask({op:"status"});
  assert.deepEqual(status.active,active);
  assert.equal(status.current.harness,harness);
  assert.equal(status.configuredAccount,accountRef);
  assert.equal((await call({...setup,op:"disconnect",revision:status.revision,accountRef})).isError,true);
  const next=await ask({op:"login-start"});
  const replacement=await ask({op:"login-finish",loginId:next.loginId});
  assert.notEqual(replacement.accountRef,accountRef);
  assert.equal((await ask({op:"status"})).configuredAccount,accountRef);
  assert.equal((await ask({op:"restore-account",revision:status.revision,accountRef})).accountRef,accountRef);
  assert.match(await (await store.get(path)).text(),/Original body/);
  store.actor.userId="other";
  assert.equal((await call({...setup,op:"models",accountRef})).isError,true);
});

test("new Google bot creation is owner-only, paused and cannot overwrite a card",async()=>{
  const {call,store,session}=await manualWorld();
  session.scope="team";
  const ask={bot:"field",name:"Field",harness:"antigravity",op:"create"};
  const created=await call(ask);
  assert.equal(created.isError,undefined,said(created));
  const {path}=answer(created);
  assert.equal(path,"bots/nora/field/about.md");
  const content=await (await store.get(path)).text();
  assert.match(content,/paused: "?true/);
  assert.match(content,/works_in: \[\]/);
  assert.doesNotMatch(content,/model:|api-key/);
  assert.equal((await call(ask)).isError,true);
  store.actor.helper=true;
  assert.equal((await call({...ask,bot:"second",name:"Second"})).isError,true);
});

test("migration holds old mail, checks webhooks without waking and restores the same paused card",async()=>{
  const {call,store,session}=await manualWorld();
  session.scope="team";
  store.encryptionKey={current:"k1",keys:{k1:Buffer.alloc(32,4).toString("base64")}};
  const path="bots/nora/ledger/about.md",bot="ledger",harness="antigravity",model="example-model";
  const original=CARD.replace("runs_on: cloudflare","reach: mail\nworks_in: []\npaused: true\nhelper_limit: 3\ndaily_limit: 7")+"Keep existing memory.\n";
  await store.put(path,original);
  let hooked=true;
  store.botHooks=async({action})=>{
    if(action==="carried")return {bot:null};
    assert.equal(action,"list");
    return {hooks:hooked?[{bot}]:[]};
  };
  store.env.BOT_RUNNER.fetch=async(url,{body})=>{
    if(url.endsWith("/status"))return Response.json({state:"idle"});
    if(url.endsWith("/next-run"))return Response.json({ok:true});
    return Response.json({state:"connected",data:"sample",models:[{id:model,label:"Sample"}],quota:[]});
  };
  const ask=async data=>{
    const result=await call({bot,harness,...data});
    assert.equal(result.isError,undefined,said(result));
    return answer(result);
  };
  await ask({op:"login-finish",loginId:"e".repeat(32)});
  const {testId,revision}=await ask({op:"test",model});
  await ask({op:"switch",testId,revision});
  let status=await ask({op:"status"});
  assert.equal(status.webhook,"present");
  assert.ok(status.directMailSince);
  assert.equal(status.paused,true);
  assert.equal((await call({bot,harness,op:"resume",revision:status.revision})).isError,true);
  hooked=false;
  await ask({op:"resume",revision:status.revision});
  status=await ask({op:"status"});
  assert.equal(status.paused,false);
  await ask({op:"pause",revision:status.revision});
  status=await ask({op:"status"});
  await ask({op:"restore-paused",revision:status.revision});
  assert.equal(await (await store.get(path)).text(),original);
});

test("live returns bounded mid-run logs and processes from runner /live", async () => {
  const livePayload = {
    running: true,
    state: "running",
    phase: "executing",
    harness: "claude-code",
    model: "claude-opus-5-5",
    elapsedMs: 120000,
    idleMs: 5000,
    outBytes: 4096,
    errBytes: 0,
    recentEvents: [{ who: "tool", helper: false, name: "Bash", result: "ok", error: false }],
    errTail: "",
    setupTail: "",
    helpers: { started: 2, running: 1, peak: 2, failed: 0, models: {}, failures: [] },
    processes: ["42 1 120 S claude -p"],
  };
  const { call } = await world({ runner: { "/live": livePayload } });
  const res = answer(await call({ op: "live", bot: "ledger" }));
  assert.equal(res.on, true);
  assert.equal(res.live.running, true);
  assert.equal(res.live.phase, "executing");
  assert.equal(res.live.outBytes, 4096);
  assert.equal(res.live.recentEvents.length, 1);
  assert.equal(res.live.processes[0], "42 1 120 S claude -p");
});

test("status carries observed parallel helper counts without container text", async () => {
  const counts = {limit:10,running:5,peak:9,started:18,failed:1,startedAt:100,observedAt:130};
  const read = async helpers => {
    const {call} = await world({runner:{"/status":{state:"running",helpers}}});
    return answer(await call({op:"status",bot:"ledger"})).run;
  };
  assert.deepEqual((await read({...counts, report:"private"})).helpers,counts);
  assert.equal((await read({...counts, peak:11})).helpers,undefined);
});

test("an environment's sign-in steps go through the door: the handoff and status only, for the person's own environment", async () => {
  const { store, call, calls } = await world({ runner: { "/codex/start": { code: "ABCD-EFGH", loginId: "a".repeat(32) } } });
  await store.put("bots/nora/environments/web.md", "---\nnetwork: none\n---\n");
  store.actor.userId = "user_nora";
  store.encryptionKey = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
  const started = answer(await call({ op: "environment-login-start", bot: "ledger", environment: "web", harness: "codex" }));
  assert.equal(started.code, "ABCD-EFGH");
  assert.match(started.next, /loginId only/);
  assert.match(calls.at(-1).body.bot, /^env-[a-f0-9]{32}$/);
  const status = answer(await call({ op: "environment-status", bot: "ledger", environment: "web" }));
  assert.deepEqual(status.signIns.map((each) => each.connected), [false, false, false]);
  assert.match(said(await call({ op: "environment-status", bot: "ledger", environment: "api" })), /No api environment/);
  assert.match(said(await call({ op: "environment-status", bot: "money", environment: "web" })), /refused/);
});

test("stop ends the run going now through the bot's own runner, and says whether one was stopped", async () => {
  const { call, calls } = await world({ runner: { "/stop": { ok: true, stopped: true, state: "running" } } });
  const body = answer(await call({ op: "stop", bot: "ledger" }));
  assert.equal(body.ok, true);
  assert.equal(body.stopped, true);
  assert.equal(body.state, "running");
  assert.match(body.next, /stopped/);
  assert.deepEqual(calls.at(-1), { path: "/stop", body: { workspaceId: "ws-test", bot: "ledger" } });
  const idle = await world({ runner: { "/stop": { ok: true, stopped: false, state: "waiting" } } });
  const none = answer(await idle.call({ op: "stop", bot: "ledger" }));
  assert.equal(none.stopped, false);
  assert.match(none.next, /nothing was stopped/);
});

test("stop: another person's bot is refused, and so is a read-only connection, before the runner is reached", async () => {
  const { call, calls } = await world({ runner: { "/stop": { ok: true, stopped: true, state: "running" } } });
  assert.match(said(await call({ op: "stop", bot: "money" })), /Only the bot's own person/);
  const readOnly = { workspaceId: "ws-test", workspaceSlug: "team", scopes: ["context:read"] };
  const { store, calls: roCalls } = await world({ runner: { "/stop": { ok: true, stopped: true } } });
  const result = await callTool("set_area", { bot_run: { op: "stop", bot: "ledger" } }, store, "team", { session: readOnly });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
  assert.equal(roCalls.length, 0);
});

// Dec 23, 2026: stop was live in the runner and in the handler, but the schema's own list left it out, so every real
// call was refused before the handler ran. The tests above call the handler past that check.
test("every op the handler's own words name is allowed by the advertised schema, stop included", async () => {
  const { call } = await world();
  const shape = said(await call({ op: "no-such-op", bot: "ledger" }));
  const named = [...shape.slice(0, shape.indexOf(", bot:")).matchAll(/"([a-z-]+)"/g)].map((match) => match[1]);
  const { op } = areaToolDefinitions()[0].inputSchema.properties.bot_run.properties;
  assert.ok(named.includes("stop"));
  assert.deepEqual(named.filter((name) => !op.enum.includes(name)), []);
});

test("MCP restart checks permission before stopping, then wakes only after success", async () => {
  const { call, calls, store } = await manualWorld({ runner: { "/stop": { ok: true, stopped: true }, "/deliver": { ok: true } } });
  const restart = { op: "restart", bot: "ledger" };
  for (const bad of [{ bot: "money" }, { bot: "unknown" }, { extra: true }]) assert.equal((await call({ ...restart, ...bad })).isError, true);
  assert.equal(answer(await call(restart)).ok, true);
  store.objectReading.client.mail.bound = async () => ({ served: true, bots: [{ bot: "ledger" }] });
  for (const op of ["restart", "logins-status", "logins-withdraw"]) assert.equal((await call({ ...restart, op })).isError, true);
  assert.deepEqual(calls.map(c => c.path).filter(p => ["/stop", "/deliver"].includes(p)), ["/stop", "/deliver"]);
  const broken = await manualWorld({ runner: { "/stop": { ok: false } } });
  assert.equal((await broken.call(restart)).isError, true);
  assert.equal(broken.calls.some(c => c.path === "/deliver"), false);
});

test("environment model key handoff opens OpenRouter directly and never accepts credentials", async () => {
  const { call } = await world();
  const ask = { op: "key", bot: "ledger", environment: "bot-dev" };
  const handoff = answer(await call(ask));
  assert.equal(handoff.link, "https://app.example.com/note/@team/bots?environment=bot-dev&provider=openrouter");
  assert.match(handoff.next, /OpenRouter/);
  for (const changed of [{ secret: "fixture" }, { environment: "../web" }, { bot: "money" }]) {
    assert.equal((await call({ ...ask, ...changed })).isError, true);
  }
  const { askOfBody } = await import("../src/botRunner/appRoute.js");
  const save = { ...ask, billing: "openrouter-key", secret: "fixture" };
  assert.deepEqual(askOfBody(save), save);
  assert.equal(askOfBody({ ...save, billing: "anthropic-key" }), null);
  assert.equal(askOfBody({ ...save, environment: "../web" }), null);
});

test("only an authorized manual wake explains what held the bot", async () => {
  const { runAct } = await import("../src/botRunner/appRoute.js");
  const card = CARD.replace("runs_on: cloudflare", "runs_on: computer\nsystem: tex\nharness: claude-code\ncomputer: srv\nonly_my_computers: on");
  for (const name of ["@nora", "@kim"]) {
    const { store, session } = await manualWorld({ name });
    await store.put("bots/nora/ledger/about.md", card);
    for (const [hold, words] of [["computer_away", /computer.*available/i], ["login_approval", /login approval/i],
      ["daily_cap", /daily limit/i], ["bot_limit", /daily limit/i], ["daily_limit", /daily limit/i], ["unrecognized", /try again/i]]) {
      let calls = 0;
      const [body, status] = await runAct({ op: "wake", bot: "ledger" }, store, session, store.env, {
        wakeTex: async (_, __, options) => {
          calls++;
          assert.equal(options.manualWake, true);
          return { answer: "held", hold, computerFor: "private-owner" };
        },
      });
      assert.equal(status, 409);
      assert.equal(calls, name === "@nora" ? 1 : 0);
      assert.match(body.message, name === "@nora" ? words : /Only the bot's own person/);
      assert.doesNotMatch(body.message, /private-owner|unrecognized|raise/i);
    }
  }
});
