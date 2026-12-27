/**
 * Everyone in a workspace reads every bot's day; only its own person changes it (Dev, 2026-12-27; `botRunner/teamRead.js`,
 * docs/decisions/app-and-console/bots-are-open.md). The attacks: a teammate raising, stopping or signing in somebody
 * else's bot, reading its key, its sign-ins' names or its computer's, and a guest, a group chat or a member who may not
 * see the card reading anything. Fake names and values only.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { READS_AS_CHAT, READS_AS_GUEST } from "../src/privacy/engine.js";
import { runAct } from "../src/botRunner/appRoute.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const CLOUD = '---\nholder: Ledger\nkind: agent\nbelongs_to: "@nora"\nmail_name: ledger\nruns_on: cloudflare\n---\n';
const RUN = {
  state: "paused", spentUsd: 10.25, raisedUsd: 0, tokensIn: 10, tokensOut: 20, runsToday: 4, lastRunAt: 1_000, lastError: "secret-detail",
  health: { ok: false, why: "failing", words: "Its last 3 runs failed, the last with: secret-detail." },
  helpers: { limit: 4, started: 2, running: 0, peak: 2, failed: 1, models: { "claude-haiku-5-5": 2 }, details: [{ claims: ["secret-detail"], status: "failed" }], toolFailures: [{ name: "read", path: "secret-detail", errorMessage: "secret-detail" }] },
  usageDays: { "2026-12-27": [{ account: "noras-plan", slot: "claude-code/account-2", model: "claude-opus-5-6", runs: 4, fresh: 1, cacheWrite: 2, cacheRead: 3, output: 4, usd: 10.25 }] },
};
const LIVE = { running: true, state: "running", lastRunAt: 1, elapsedMs: 5, queueLength: 2, active: { harness: "claude-code", model: "claude-opus-5-6", account: "noras-plan" }, runId: "secret-detail" };

async function world({ name = "@kim", card = CLOUD, on = {}, visibility = "team", runner = { "/status": RUN, "/live": LIVE }, scope = "team", grantedGroups = new Set() } = {}) {
  const base = createMemoryStore();
  await base.put("bots/nora/ledger/about.md", card);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility }], notes: [] },
    setAccess: async () => ({ ok: true, version: 2 }),
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", role: "editor", name };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  const calls = [];
  const env = {
    ...on,
    CONTEXT_BOT_RUNNER: "on",
    BOT_RUNNER: { async fetch(url) {
      const path = new URL(url).pathname;
      calls.push(path);
      return runner[path] === undefined ? new Response("down", { status: 503 }) : new Response(JSON.stringify(runner[path]));
    } },
  };
  store.env = env;
  const session = { workspaceId: "ws-test", workspaceSlug: "team", scope, grantedGroups, scopes: ["context:read", "context:write"], actorClientId: "context_console" };
  const act = (ask, { as = session, ...more } = {}) => runAct({ bot: "ledger", ...ask }, store, as, env, { consoleDoor: true, ...more });
  return { act, calls, session, store };
}

test("a teammate reads what a bot spent, that it is paused, and what is wrong, with none of its person's own details", async () => {
  const { act } = await world();
  const [body, code] = await act({ op: "status" });
  assert.equal(code, 200, JSON.stringify(body));
  assert.deepEqual([body.run.state, body.run.spentUsd, body.run.raisedUsd, body.run.runsToday, body.theirs], ["paused", 10.25, 0, 4, true]);
  assert.deepEqual(body.run.health, { ok: false, why: "failing", words: "Its last 3 runs failed." });
  assert.deepEqual(body.run.helpers, { limit: 4, started: 2, running: 0, peak: 2, failed: 1, models: { "claude-haiku-5-5": 2 } });
  assert.equal(body.run.usageDays["2026-12-27"][0].usd, 10.25);
  assert.equal(body.key, undefined);
  assert.equal(body.manual, undefined);
  const [live] = await act({ op: "live" });
  assert.deepEqual(live.live, { running: true, state: "running", lastRunAt: 1, elapsedMs: 5, queueLength: 2, active: { harness: "claude-code", model: "claude-opus-5-6" } });
  assert.doesNotMatch(JSON.stringify([body, live]), /noras-plan|account-2|secret-detail/);
});

test("ATTACK: a teammate changes nothing, and signs nothing in", async () => {
  const { act, calls } = await world();
  const asks = [
    { op: "raise" }, { op: "stop" }, { op: "reset" }, { op: "wake" }, { op: "urgent" }, { op: "login-start" },
    { op: "login-finish", loginId: "abcdefgh12", code: "abcd" }, { op: "key", billing: "anthropic-key", secret: "x" },
    { op: "secrets", environment: "web" }, { op: "status", harness: "codex" }, { op: "status", harness: "codex", loginId: "abcdefgh12" },
    { op: "models", harness: "codex" }, { op: "logins-status" }, { op: "environment-status", environment: "web" },
  ];
  for (const ask of asks) {
    const [body, code] = await act(ask);
    assert.notEqual(code, 200, `${ask.op}: ${JSON.stringify(body)}`);
  }
  assert.deepEqual(calls, [], "nothing reached the runner");
});

test("ATTACK: a guest, a group chat and a member who may not see the card read nothing", async () => {
  const outside = [
    await world({ grantedGroups: new Set([READS_AS_GUEST]) }),
    await world({ grantedGroups: new Set([READS_AS_CHAT]) }),
    await world({ visibility: "private" }),
  ];
  for (const { act, calls } of outside) for (const op of ["status", "live"]) {
    assert.deepEqual(await act({ op }), await act({ op, bot: "nobody" }), "the same answer as for a name no bot has");
    assert.deepEqual(calls, []);
  }
  const { act, session, calls } = await world();
  assert.equal((await act({ op: "status", bot: "nobody" }))[0].run.unread, true, "never $0 of a day, or Turned off");
  assert.deepEqual(await act({ op: "status" }, { as: { ...session, texChatId: "chat" } }), await act({ op: "status", bot: "nobody" }));
  assert.deepEqual(calls, []);
});

test("a day nobody could read is said, never $0, to its person and to everyone", async () => {
  for (const name of ["@kim", "@nora"]) {
    const { act } = await world({ name, runner: {} });
    const [body] = await act({ op: "status" });
    assert.equal(body.run.unread, true, name);
  }
  const { act } = await world({ name: "@nora" });
  assert.equal((await act({ op: "status" }))[0].run.unread, undefined);
});

test("an error's words in any shape never reach a teammate", async () => {
  for (const words of ["secret-detail", "Its last 3 runs failed: secret-detail", "Its last 3 runs failed, the last with: secret-detail."]) for (const why of ["failing", "other"]) {
    const { act } = await world({ runner: { "/status": { ...RUN, health: { ok: false, why, words } } } });
    assert.doesNotMatch(JSON.stringify((await act({ op: "status" }))[0]), /secret-detail/);
  }
});

test("a bot on Tex whose day can't be read is unread, though the runner answers $0", async () => {
  for (const name of ["@kim", "@nora"]) {
    const { act } = await world({ name, card: CLOUD.replace("runs_on: cloudflare", "system: tex\nharness: pi") });
    const read = async (texLimit) => (await act({ op: "status" }, { openWorkspace: () => ({ texLimit }) }))[0].run;
    assert.equal((await read(async () => ({ ok: false }))).unread, true);
    assert.equal((await read(async () => { throw new Error("busy"); })).unread, true);
    const day = await read(async () => ({ ok: true, spentUsd: 3, raisedUsd: 0, over: true }));
    assert.deepEqual([day.spentUsd, day.state, day.unread], [3, "paused", undefined]);
  }
});

test("a bot on a computer says how it is doing, and never which computer", async () => {
  const { act } = await world({ card: CLOUD.replace("cloudflare", "computer"), on: { WORKSPACE_STORE: {} } });
  const computers = async () => ({ ok: true, wants: "mch_nora", chosen: { id: "mch_nora", name: "Nora's Mac" }, status: { state: "running", items: 1, computer: { id: "mch_nora", name: "Nora's Mac" }, last: { at: 9, outcome: "failed", computer: { id: "mch_nora", name: "Nora's Mac" } } } });
  const [body, code] = await act({ op: "status" }, { computers });
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.run.state, "running");
  assert.equal(body.place.last.outcome, "failed");
  assert.doesNotMatch(JSON.stringify(body), /mch_nora|Nora's Mac/);
});
