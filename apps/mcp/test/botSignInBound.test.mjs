/**
 * Sign-in steps for Codex, Antigravity and Claude from a connection bound as one of the owner's bots (SUPA-252).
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

async function manualWorld() {
  const fixture = await world({ runner: { "/deliver": { ok: true } } });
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

async function boundWorld() {
  const fixture = await manualWorld();
  fixture.session.scope = "team";
  fixture.store.encryptionKey = { current: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } };
  fixture.store.objectReading.client.mail.bound = async () => ({ served: true, bots: [{ bot: "ledger" }] });
  const loginId = "a".repeat(32);
  fixture.store.env.BOT_RUNNER.fetch = async (url, { body }) => {
    const data = JSON.parse(body);
    if (url.endsWith("/status")) return Response.json({ state: "idle" });
    if (url.endsWith("/codex/start")) return Response.json({ loginId, code: "DEMO-DEMO", expires: Date.now() + 60000 });
    if (url.endsWith("/login/start")) return Response.json({ loginId, url: "https://claude.ai/oauth/authorize?x" });
    if (data.op === "login-start") return Response.json({ state: "pending", url: "https://accounts.google.com/o/oauth2/auth", loginId: data.loginId ?? loginId });
    return Response.json({ state: "pending" });
  };
  return { ...fixture, loginId };
}

test("a bot-bound connection of the owner can sign a bot in to Codex, Antigravity and Claude", async () => {
  const { call, loginId } = await boundWorld();
  const codex = await call({ op: "login-start", bot: "ledger", harness: "codex" });
  assert.equal(codex.isError, undefined, said(codex));
  assert.equal(answer(codex).code, "DEMO-DEMO");
  assert.equal(answer(codex).url, "https://auth.openai.com/codex/device");
  const codexPoll = await call({ op: "login-finish", bot: "ledger", harness: "codex", loginId });
  assert.equal(codexPoll.isError, undefined, said(codexPoll));
  const google = await call({ op: "login-start", bot: "ledger", harness: "antigravity" });
  assert.equal(google.isError, undefined, said(google));
  const claude = await call({ op: "login-start", bot: "ledger" });
  assert.equal(claude.isError, undefined, said(claude));
  assert.match(answer(claude).url, /claude/);
});

test("a bot-bound connection still cannot switch, test, list models or disconnect a bot", async () => {
  const { call } = await boundWorld();
  // Not sign-in: harness changes stay with the owner's own unbound connection.
  for (const ask of [
    { op: "models", harness: "codex" },
    { op: "test", harness: "codex", model: "gpt-6-luna" },
    { op: "switch", testId: "00000000-0000-0000-0000-000000000000", revision: "old" },
    { op: "disconnect", harness: "codex", revision: "old" },
    { op: "models", harness: "antigravity" },
  ]) {
    const result = await call({ bot: "ledger", ...ask });
    assert.equal(result.isError, true, JSON.stringify(ask));
  }
});

test("a bot-bound connection cannot sign in another person's bot", async () => {
  const { call } = await boundWorld();
  assert.equal((await call({ op: "login-start", bot: "money", harness: "codex" })).isError, true);
});

test("a bot-bound connection without write scope cannot start a Codex sign-in", async () => {
  const { call, session } = await boundWorld();
  session.scopes = ["context:read"];
  assert.equal((await call({ op: "login-start", bot: "ledger", harness: "codex" })).isError, true);
});
