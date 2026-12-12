/**
 * A bot's Run and Spend through the MCP door, `manage set_area { bot_run }` (`src/botRunner/mcpAct.js`, SUPA-208):
 * what the panel does, an agent does, and a key is never taken through it, only linked to.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { callTool } from "../src/tools/dispatch.js";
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
