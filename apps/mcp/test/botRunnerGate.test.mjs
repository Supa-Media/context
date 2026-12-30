/**
 * The bot runner's door and its mail hand-off (`src/botRunner/gate.js`, `src/botRunner/deliver.js`; SUPA-208). A run
 * starts only for the bot's own person, with the flag on, a card that says runs_on: cloudflare, spend under its limit
 * and a credential of the card's billing; every refusal ends the grant it minted. What goes to the runner on mail
 * carries no text. Fake values throughout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { itemOf, urgentOf, viaRunner } from "../src/botRunner/deliver.js";
import { harnessInjection, credentialShaped, INJECTED_PLACEHOLDER } from "../src/botRunner/credential.js";
import { runAskOf } from "../src/botRunner/appRoute.js";
import { runnerCard } from "../src/botRunner/cards.js";
import { ControlPlaneError } from "../src/controlPlane/client.js";
import { resolveSession } from "../src/session.js";

const WS = "workspace1";
const TOKEN = "cat_" + "a".repeat(64);
const CLOUD = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", daily_limit: "10" };

function harness({ card = { path: "bots/nora/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@nora", mine: true }, flags = ["bots.runner"], key = { billing: "subscription", token: "sk-ant-oat01-" + "b".repeat(40) }, grant = { accessToken: TOKEN, grantId: "g1", expiresAt: 1 }, bound = { ok: true } } = {}) {
  const calls = { ended: 0, minted: 0, mailed: [], bound: [] };
  const deps = {
    controlPlane: {
      botRunGrant: async () => {
        calls.minted += 1;
        return { grant };
      },
      botRunEnd: async () => {
        calls.ended += 1;
        return { status: "ended" };
      },
    },
    resolve: async () => ({ workspaceId: WS, flags }),
    openStore: async () => ({}),
    attach: (store, session) => {
      calls.attached = { store, session };
      store.treeFacts = async () => ({ served: true, props: [] });
    },
    findCard: async () => card,
    botsTotal: async () => null,
    openKey: async () => key,
    bind: async (_store, what) => {
      calls.bound.push(what);
      return bound;
    },
    callTool: async (params) => {
      calls.mailed.push(params);
      return { content: [] };
    },
  };
  return { calls, deps };
}

const start = (body) =>
  new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", spentUsd: 0, raisedUsd: 0, inject: true, ...body }) });
const env = { CONTEXT_BOT_RUNNER: "on", PUBLIC_ORIGIN: "https://mcp.example.invalid" };

test("a mail wake finds the owner's renamed card through the session manifest", async () => {
  const { deps } = harness();
  const path = "bots/nora/new-folder/about.md";
  const asked = [];
  deps.findCard = runnerCard;
  deps.openStore = async () => ({
    treeManifest: async ({ folder }) => {
      asked.push(folder);
      return { served: true, entries: folder === "bots" ? [{ path }] : [], cursor: null };
    },
  });
  deps.attach = (store) => {
    store.treeFacts = async ({ ask, paths }) => ask === "jobs"
      ? { served: true, jobs: { areas: "areas" }, roots: [] }
      : { served: true, props: paths.filter((p) => p === path).map((p) => ({ path: p, props: JSON.stringify({ properties: { ...CLOUD, bot: "Ledger", mail_name: "ledger", belongs_to: "@nora" } }) })) };
  };
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.equal(answer.skip, undefined);
  assert.equal(answer.run.model, "claude-sonnet-5-5");
  assert.ok(asked.includes("bots"));
  assert.ok(!asked.includes(undefined), "lookup does not list the whole workspace");
});

test("an unavailable card listing is retried rather than mistaken for another person's bot", async () => {
  const { deps } = harness();
  deps.findCard = runnerCard;
  deps.openStore = async () => ({ treeManifest: async () => ({ served: false }) });
  deps.attach = (store) => { store.treeFacts = async () => ({ served: true, jobs: {}, roots: [] }); };
  assert.equal((await (await serveRunnerGate(start({}), env, deps)).json()).skip, "workspace busy");
});

test("a run starts with placeholders in its environment and the credential and per-run grant as injected secrets, bound as the bot", async () => {
  const { calls, deps } = harness();
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.equal(answer.run.model, "claude-sonnet-5-5");
  assert.equal(answer.run.limitUsd, 10);
  assert.equal(answer.run.helperLimit, 6);
  assert.equal(answer.run.warmMinutes, 0, "no box is kept warm unless the card asks");
  // Helpers start on the harness's small, medium and large models, capped at the card's own tier unless helper_models says otherwise.
  assert.deepEqual(answer.run.modelClasses, { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-sonnet-5-5" });
  assert.equal(answer.run.mcpUrl, "https://mcp.example.invalid/mcp");
  assert.deepEqual(answer.run.env, { CLAUDE_CODE_OAUTH_TOKEN: INJECTED_PLACEHOLDER, CONTEXT_TOKEN: INJECTED_PLACEHOLDER });
  assert.deepEqual(answer.run.secrets, [
    { host: "api.anthropic.com", header: "Authorization", value: "Bearer sk-ant-oat01-" + "b".repeat(40) },
    { host: "mcp.example.invalid", header: "Authorization", value: `Bearer ${TOKEN}` },
  ]);
  assert.equal(answer.run.environment, null);
  // Nothing secret anywhere in what the container's environment is built from.
  assert.equal(JSON.stringify(answer.run.env).includes(TOKEN), false);
  assert.equal(JSON.stringify(answer.run.env).includes("b".repeat(40)), false);
  assert.deepEqual(calls.bound, [{ bot: "ledger", name: "Ledger" }]);
  assert.equal(calls.ended, 0);
});

test("a session with no personal workspace (one its person object resolves) still runs as the handle the grant was minted for", async () => {
  const { deps } = harness();
  const seen = [];
  deps.findCard = async (store) => {
    seen.push(store.actor.name);
    return { path: "bots/nora/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@nora", mine: store.actor.name === "@nora" };
  };
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.equal(answer.skip, undefined);
  assert.equal(answer.run.model, "claude-sonnet-5-5");
  assert.deepEqual(seen, ["@nora"]);

  // A session that names its own person keeps that name: the handle in the ask never replaces it.
  deps.resolve = async () => ({ workspaceId: WS, flags: [], workspaces: [{ kind: "personal", role: "owner", slug: "lin" }] });
  seen.length = 0;
  assert.equal((await (await serveRunnerGate(start({}), env, deps)).json()).skip, "not their bot");
  assert.deepEqual(seen, ["@lin"]);
});

test("a skip for another person's bot logs which check failed and the lookup's counts, never a path or name", async () => {
  const { deps } = harness();
  deps.findCard = async (_store, _bot, trace) => {
    Object.assign(trace, { speakers: 1, listed: false, paths: 4, facts: true, cards: 0, path: "bots/nora/ledger/about.md" });
    return null;
  };
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    assert.equal((await (await serveRunnerGate(start({}), env, deps)).json()).skip, "not their bot");
  } finally {
    console.log = original;
  }
  const logged = lines.map((line) => JSON.parse(line)).find((each) => each.event === "not_their_bot");
  assert.deepEqual({ ...logged }, { ...logged, why: "no_card", speakers: 1, listed: false, paths: 4, facts: true, cards: 0 });
  assert.equal(JSON.stringify(logged).includes("bots/"), false);
});

test("the run's store gets the tree's facts before its card is looked up", async () => {
  const { calls, deps } = harness();
  let factsAtLookup = null;
  const findCard = deps.findCard;
  deps.findCard = async (store, bot, trace) => {
    factsAtLookup = typeof store.treeFacts;
    return findCard(store, bot, trace);
  };
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.equal(answer.run.model, "claude-sonnet-5-5");
  assert.equal(factsAtLookup, "function");
  assert.equal(calls.attached.session.workspaceId, WS);
});

test("the runner switched off starts nothing and mints nothing", async () => {
  const { calls, deps } = harness();
  const answer = await (await serveRunnerGate(start({}), { ...env, CONTEXT_BOT_RUNNER: "off" }, deps)).json();
  assert.equal(answer.skip, "off");
  assert.equal(calls.minted, 0);
});

for (const [name, setup, reason] of [
  ["another person's bot", { card: { path: "bots/lin/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@lin", mine: false } }, "not their bot"],
  ["a card the grant's person holds under another owner's name", { card: { path: "bots/nora/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@lin", mine: true } }, "not their bot"],
  ["no card", { card: null }, "not their bot"],
  ["a self-hosted card", { card: { path: "bots/nora/ledger/about.md", props: { ...CLOUD, runs_on: "self-hosted" }, name: "Ledger", owner: "@nora", mine: true } }, "self-hosted"],
  ["a harness v1 can't run there", { card: { path: "bots/nora/ledger/about.md", props: { ...CLOUD, harness: "hermes" }, name: "Ledger", owner: "@nora", mine: true } }, "self-hosted"],
  ["no credential", { key: null }, "no key"],
  ["a credential for another billing", { key: { billing: "anthropic-key", token: "x".repeat(30) } }, "no key"],
  ["a login that can't be bound as the bot", { bound: { error: "no" } }, "not bound"],
]) {
  test(`${name}: nothing starts and the minted grant ends`, async () => {
    const { calls, deps } = harness(setup);
    const answer = await (await serveRunnerGate(start({}), env, deps)).json();
    assert.equal(answer.skip, reason);
    assert.equal(answer.run, undefined);
    assert.equal(calls.ended, 1);
  });
}

test("a card that could not be read (a busy workspace) waits and tries again, never reads as another person's", async () => {
  const { calls, deps } = harness();
  deps.findCard = async () => {
    throw Error("workspace busy");
  };
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.equal(answer.skip, "workspace busy");
  assert.equal(calls.ended, 1);
});

test("a card naming an ultra model for a class never starts a helper on it", async () => {
  const { deps } = harness({ card: { path: "bots/nora/ledger/about.md", props: { ...CLOUD, model_large: "claude-fable-5-2", model_small: "claude-sonnet-5-5" }, name: "Ledger", owner: "@nora", mine: true } });
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.deepEqual(answer.run.modelClasses, { small: "claude-sonnet-5-5", medium: "claude-sonnet-5-5", large: "claude-sonnet-5-5" });
});

test("no grant from the control plane starts nothing", async () => {
  const { deps } = harness({ grant: null });
  assert.equal((await (await serveRunnerGate(start({}), env, deps)).json()).skip, "no grant");
});

/** A mint that answers 503 `failures` times before `answer`. */
function flaky(failures, answer = { grant: { accessToken: TOKEN, grantId: "g1", expiresAt: 1 } }) {
  const h = harness();
  const waits = [];
  let tries = 0;
  h.deps.wait = async (ms) => { waits.push(ms); };
  h.deps.controlPlane.botRunGrant = async () => {
    tries += 1;
    if (tries <= failures) throw new ControlPlaneError("status 503", 503);
    return answer;
  };
  return { ...h, waits, tries: () => tries };
}

test("a grant answered 503 is tried again and the run starts", async () => {
  const { deps, waits, tries } = flaky(1);
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.ok(answer.run);
  assert.equal(tries(), 2);
  assert.deepEqual(waits, [500]);
});

test("a grant that keeps answering 503 reads as a busy workspace, never as no access", async () => {
  const { deps, waits, tries, calls } = flaky(Infinity);
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.equal(answer.skip, "workspace busy");
  assert.equal(tries(), 3);
  assert.deepEqual(waits, [500, 1500]);
  assert.equal(calls.mailed.length, 0);
});

test("a grant that times out is not tried again, and is not a refusal", async () => {
  const { deps } = harness();
  let tries = 0;
  deps.controlPlane.botRunGrant = async () => {
    tries += 1;
    throw new ControlPlaneError("timed out");
  };
  assert.equal((await (await serveRunnerGate(start({}), env, deps)).json()).skip, "workspace busy");
  assert.equal(tries, 1);
});

test("a real refusal after a 503, or a refused request, still reads as no grant", async () => {
  const refused = flaky(1, { grant: null });
  assert.equal((await (await serveRunnerGate(start({}), env, refused.deps)).json()).skip, "no grant");
  const { deps } = harness();
  let tries = 0;
  deps.controlPlane.botRunGrant = async () => {
    tries += 1;
    throw new ControlPlaneError("status 403", 403);
  };
  assert.equal((await (await serveRunnerGate(start({}), env, deps)).json()).skip, "no grant");
  assert.equal(tries, 1);
});

test("a session Context could not resolve just then is busy, and its grant ends", async () => {
  // The real `resolveSession`, which answers every control-plane failure as a 401 of its own.
  for (const [answer, skip] of [[async () => { throw new ControlPlaneError("status 503", 503); }, "workspace busy"], [async () => null, "no session"]]) {
    const { deps, calls } = harness();
    deps.resolve = resolveSession;
    deps.controlPlane.resolveSession = answer;
    assert.equal((await (await serveRunnerGate(start({}), env, deps)).json()).skip, skip);
    assert.equal(calls.ended, 1);
  }
});

test("at its limit the bot pauses, mails its person once, and its raise counts", async () => {
  const first = harness();
  const paused = await (await serveRunnerGate(start({ spentUsd: 10 }), env, first.deps)).json();
  assert.equal(paused.skip, "limit");
  assert.equal(paused.paused, true);
  assert.equal(first.calls.mailed.length, 1);
  assert.equal(first.calls.mailed[0].arguments.path, "bots/nora/ledger/mail/nora.md");
  assert.equal(first.calls.ended, 1);

  const again = harness();
  await serveRunnerGate(start({ spentUsd: 12, pausedMailed: true }), env, again.deps);
  assert.equal(again.calls.mailed.length, 0);

  const raised = harness();
  const going = await (await serveRunnerGate(start({ spentUsd: 12, raisedUsd: 5 }), env, raised.deps)).json();
  assert.equal(going.run.limitUsd, 15);
});

test("a bot paid by a key stops at what all the bots may spend together, and one on a sign-in is never asked", async () => {
  const keyed = { card: { path: "bots/nora/ledger/about.md", props: { ...CLOUD, billing: "deepseek-key", model: "deepseek-flash" }, name: "Ledger", owner: "@nora", mine: true }, key: { billing: "deepseek-key", token: "sk-" + "d".repeat(32) } };
  const ask = async (total, body, made = harness(keyed)) => ({ made, answer: await (await serveRunnerGate(start(body), env, { ...made.deps, botsTotal: total })).json() });
  const left = (leftUsd) => async () => ({ totalUsd: 30, paidUsd: 30 - leftUsd, leftUsd });

  assert.equal((await ask(left(4), { spentUsd: 3 })).answer.run.limitUsd, 10, "under the total, its own limit");
  assert.equal((await ask(left(0), { spentUsd: 1, urgentHuman: true, urgentExtra: 0 })).answer.run.urgentExtra, true, "a person's urgent line still starts one");
  const open = (await ask(async () => null, {})).answer.run;
  assert.equal(open.limitUsd, 10);

  const out = await ask(left(0), { spentUsd: 1, raisedUsd: 20 });
  assert.deepEqual([out.answer.skip, out.answer.paused, out.made.calls.ended], ["limit", true, 1], "a raise of one bot does not lift the total");
  assert.match(out.made.calls.mailed[0].arguments.args.text, /all the bots together reached their \$30 total.*raise `daily_total`/);
  assert.equal((await ask(left(0), { spentUsd: 1, step: open.step })).answer.run.limitUsd, 10, "a going run keeps its keys, so it can save its work");
  assert.match((await ask(left(0), { spentUsd: 10 })).made.calls.mailed[0].arguments.args.text, /I spent \$10 of my \$10 limit/);

  assert.equal((await ask(async () => { throw new Error("away"); }, {})).answer.skip, "workspace busy", "a total that can't be read is never no total");
  const subscribed = await ask(async () => assert.fail("asked"), {}, harness());
  assert.equal(subscribed.answer.run.limitUsd, 10);
});

test("a malformed ask is refused before anything is minted", async () => {
  const { calls, deps } = harness();
  for (const body of [{ bot: "Not A Bot" }, { owner: "nora smith" }, { workspaceId: "" }]) {
    const response = await serveRunnerGate(start(body), env, deps);
    assert.equal(response.status, 400);
  }
  assert.equal(calls.minted, 0);
});

test("end expires the run's grant", async () => {
  const { calls, deps } = harness();
  const response = await serveRunnerGate(new Request("https://gate/runner/end", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "nora" }) }), env, deps);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(calls.ended, 1);
});

test("each billing's harness reads a placeholder under its credential's name, and the real one goes to its host's header", () => {
  const token = "real-token-value-0123456789";
  const sub = harnessInjection({ billing: "subscription", token }, "m");
  assert.deepEqual(sub, { env: { CLAUDE_CODE_OAUTH_TOKEN: INJECTED_PLACEHOLDER }, secret: { host: "api.anthropic.com", header: "Authorization", value: `Bearer ${token}` } });
  const key = harnessInjection({ billing: "anthropic-key", token }, "m");
  assert.deepEqual(key, { env: { ANTHROPIC_API_KEY: INJECTED_PLACEHOLDER }, secret: { host: "api.anthropic.com", header: "x-api-key", value: token } });
  const deepseek = harnessInjection({ billing: "deepseek-key", token: `sk-${token}` }, "deepseek-flash");
  assert.equal(deepseek.env.ANTHROPIC_BASE_URL, "https://api.deepseek.com/anthropic");
  assert.equal(deepseek.env.ANTHROPIC_AUTH_TOKEN, INJECTED_PLACEHOLDER);
  assert.deepEqual(deepseek.secret, { host: "api.deepseek.com", header: "Authorization", value: `Bearer sk-${token}` });
  const routed = harnessInjection({ billing: "deepseek-key", token: `sk-or-v1-${token}` }, "deepseek-flash");
  assert.equal(routed.env.ANTHROPIC_BASE_URL, "https://openrouter.ai/api");
  assert.deepEqual(routed.secret, { host: "openrouter.ai", header: "Authorization", value: `Bearer sk-or-v1-${token}`, openRouter: true });
  for (const each of [sub, key, deepseek, routed]) assert.equal(JSON.stringify(each.env).includes(token), false);
  assert.equal(credentialShaped("short"), false);
  assert.equal(credentialShaped("has a space in it but long enough"), false);
  assert.equal(credentialShaped("sk-ant-oat01-" + "c".repeat(30)), true);
});

test("mail for a Cloudflare bot goes to the runner with no text; any other bot is told as before", async () => {
  const sent = [];
  const runnerEnv = {
    CONTEXT_BOT_RUNNER: "on",
    BOT_RUNNER: {
      fetch: async (url, init) => {
        sent.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ ok: true }));
      },
    },
  };
  const cards = { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...CLOUD, holder: "Ledger", belongs_to: "@nora" } }, hermes: { path: "bots/nora/hermes/about.md", slug: "hermes", ownerFolder: "nora", props: { bot: "hermes" } } };
  const lookup = (mail) => cards[mail] ?? null;
  const message = { bot: "ledger", note: "bots/nora/ledger/mail/nora.md", from: "@nora", area: "areas/finance", text: "a secret line", thread: "t1" };
  assert.deepEqual(await viaRunner(runnerEnv, WS, message, lookup), { ok: true, status: 200 });
  assert.equal(sent[0].url, "https://bot-runner/deliver");
  assert.equal(sent[0].body.owner, "@nora");
  assert.equal(sent[0].body.urgent, true);
  assert.equal(JSON.stringify(sent[0].body).includes("a secret line"), false);
  assert.equal(viaRunner(runnerEnv, WS, { bot: "hermes" }, lookup), null);
  assert.equal(viaRunner(runnerEnv, WS, { bot: "nobody" }, lookup), null);
  assert.equal(viaRunner({ ...runnerEnv, CONTEXT_BOT_RUNNER: "off" }, WS, message, lookup), null);
  assert.equal(viaRunner({ CONTEXT_BOT_RUNNER: "on" }, WS, message, lookup), null);
});

test("each delivery carries the card's batch_minutes, 15 when the card has none or a bad one", async () => {
  const sent = [];
  const runnerEnv = { CONTEXT_BOT_RUNNER: "on", BOT_RUNNER: { fetch: async (_url, init) => (sent.push(JSON.parse(init.body)), new Response(JSON.stringify({ ok: true }))) } };
  const card = (extra) => ({ path: "bots/nora/ledger/about.md", props: { ...CLOUD, holder: "Ledger", belongs_to: "@nora", ...extra } });
  for (const [lines, minutes] of [[{ batch_minutes: "5" }, 5], [{ batch_minutes: 30 }, 30], [{}, 15], [{ batch_minutes: "45" }, 15], [{ batch_minutes: "0" }, 15]]) {
    await viaRunner(runnerEnv, WS, { bot: "ledger", note: "n.md" }, () => card(lines));
    assert.equal(sent.at(-1).batchMinutes, minutes, JSON.stringify(lines));
  }
});

test("a person's line and an interrupt skip the batch; routines and wakes wait", () => {
  assert.equal(urgentOf({ from: "@nora" }), true);
  assert.equal(urgentOf({ type: "interrupt", from: "tex" }), true);
  assert.equal(urgentOf({ type: "routine", from: "@nora" }), false);
  assert.equal(urgentOf({ type: "wake" }), false);
  assert.equal(urgentOf({ from: "steve-jobs" }), false);
  assert.deepEqual(itemOf({ type: "comment", note: "a.md", text: "x", comment: "k" }), { type: "comment", note: "a.md" });
});

test("the app's asks are strict: unknown keys, bad names and odd codes are refused", async () => {
  const ask = (body) => runAskOf(new Request("https://x/app/bots/run", { method: "POST", body: JSON.stringify(body) }));
  assert.deepEqual(await ask({ op: "status", bot: "ledger" }), { op: "status", bot: "ledger" });
  assert.equal(await ask({ op: "status", bot: "Ledger" }), null);
  assert.equal(await ask({ op: "status", bot: "ledger", extra: 1 }), null);
  assert.equal(await ask({ op: "delete", bot: "ledger" }), null);
  assert.equal(await ask({ op: "key", bot: "ledger", billing: "free", secret: "x" }), null);
  assert.equal(await ask({ op: "login-finish", bot: "ledger", loginId: "../x", code: "abcd" }), null);
  assert.notEqual(await ask({ op: "login-finish", bot: "ledger", loginId: "abcdef12", code: "abcd#efgh" }), null);
});

test("workspace fleet wakes on due routines and trusted handoffs, without widening the rollout", async () => {
  const sent = [];
  const env = { CONTEXT_UNIFIED_INBOX: "crew", CONTEXT_BOT_RUNNER: "on", BOT_RUNNER: { fetch: async (_url, init) => (sent.push(JSON.parse(init.body)), Response.json({ ok: true })) } };
  const lookup = () => ({ path: "bots/nora/ledger/about.md", props: { ...CLOUD, holder: "Ledger", belongs_to: "@nora" } });
  for (const message of [{ type: "routine" }, { urgent: true, version: "v1" }, { type: "wake" }]) {
    await viaRunner(env, WS, { bot: "ledger", ...message }, lookup, "crew");
  }
  await viaRunner(env, WS + "_other", { bot: "ledger", type: "routine" }, lookup, "other");
  assert.deepEqual(sent.map(({ urgent }) => urgent), [true, true, false, false]);
  assert.deepEqual(sent[1].item, { type: "mail", unified: "1", version: "v1", urgency: "urgent" });
  assert.deepEqual(sent[3].item, { type: "routine" });
});

test("the launch gate switches pre-existing batches by resolved workspace and supports rollback", async () => {
  for (const [slug, setting, expected] of [["crew","crew",true],["other","crew",false],["crew","",false]]) {
    const { deps } = harness();
    deps.resolve = async () => ({ workspaceId: WS, workspaceSlug:slug });
    const response = await serveRunnerGate(start({}), {...env,CONTEXT_UNIFIED_INBOX:setting}, deps);
    assert.equal((await response.json()).run.unified,expected);
  }
});

test("the current bot card controls the helper group limit at run start", async () => {
  const { deps } = harness({ card: {
    path: "bots/nora/ledger/about.md", props: { ...CLOUD, helper_limit: "4" }, name: "Ledger", owner: "@nora", mine: true,
  } });
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.equal(answer.run.helperLimit, 4);
});

test("only a card that says coordinator: on makes the run a coordinator's", async () => {
  for (const [line, on] of [["on", true], ["off", false], [true, false], [undefined, false]]) {
    const { deps } = harness({ card: {
      path: "bots/nora/ledger/about.md", props: { ...CLOUD, ...(line === undefined ? {} : { coordinator: line }) }, name: "Ledger", owner: "@nora", mine: true,
    } });
    const answer = await (await serveRunnerGate(start({}), env, deps)).json();
    assert.equal(answer.run.coordinator, on, String(line));
  }
});

test("the card's warm_minutes reaches the run, capped at an hour", async () => {
  for (const [line, minutes] of [["60", 60], [45, 45], ["61", 0], ["soon", 0]]) {
    const { deps } = harness({ card: {
      path: "bots/nora/ledger/about.md", props: { ...CLOUD, warm_minutes: line }, name: "Ledger", owner: "@nora", mine: true,
    } });
    const answer = await (await serveRunnerGate(start({}), env, deps)).json();
    assert.equal(answer.run.warmMinutes, minutes, String(line));
  }
});

test("by default a pause also mails the card's reports_to, once, and a failed write is logged", async () => {
  const card = { path: "bots/nora/ledger/about.md", props: { ...CLOUD, reports_to: "Boss" }, name: "Ledger", owner: "@nora", mine: true };
  const both = harness({ card });
  await serveRunnerGate(start({ spentUsd: 10 }), env, both.deps);
  assert.deepEqual(both.calls.mailed.map((call) => call.arguments.path), ["bots/nora/ledger/mail/nora.md", "bots/nora/ledger/mail/boss.md"]);

  const same = harness({ card: { ...card, props: { ...card.props, reports_to: "@Nora" } } });
  await serveRunnerGate(start({ spentUsd: 10 }), env, same.deps);
  assert.equal(same.calls.mailed.length, 1);

  const failing = harness({ card });
  failing.deps.callTool = async (params) => { failing.calls.mailed.push(params); return params.arguments.path.endsWith("nora.md") ? { isError: true } : { content: [] }; };
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(line);
  try {
    const answer = await (await serveRunnerGate(start({ spentUsd: 10 }), env, failing.deps)).json();
    assert.equal(answer.skip, "limit");
    assert.equal(answer.mailed, false, "the runner is told the person's notice did not go out");
  } finally {
    console.log = original;
  }
  assert.equal(failing.calls.mailed.length, 2);
  assert.ok(lines.some((line) => String(line).includes("pause_mail_failed")));
});

test("the limit inventory lists cloud cards without daily_limit and changes nothing", async () => {
  const { cardsWithoutLimit } = await import("../src/botRunner/gate.js");
  const cards = [{ path: "a/about.md", props: { runs_on: "cloudflare" } }, { path: "b/about.md", props: { runs_on: "cloudflare", daily_limit: "5" } }, { path: "c/about.md", props: {} }];
  const before = JSON.stringify(cards);
  assert.deepEqual(cardsWithoutLimit(cards), ["a/about.md"]);
  assert.equal(JSON.stringify(cards), before);
});

test("a run carries the person's runner.helper-classes flag, so turning it off puts their bots back on one heavy lock (SUPA-317)", async () => {
  const on = harness({ flags: ["bots.runner", "runner.helper-classes"] });
  assert.equal((await (await serveRunnerGate(start({}), env, on.deps)).json()).run.helperClasses, true);
  const off = harness({ flags: ["bots.runner"] });
  assert.equal((await (await serveRunnerGate(start({}), env, off.deps)).json()).run.helperClasses, false);
});

test("helpers keep notes the bot's panel shows, unless the card says helper_notes: off (SUPA-325)", async () => {
  const notes = async (helper_notes) => {
    const { deps } = harness({ card: { path: "bots/nora/ledger/about.md", props: { ...CLOUD, ...(helper_notes ? { helper_notes } : {}) }, name: "Ledger", owner: "@nora", mine: true } });
    return (await (await serveRunnerGate(start({}), env, deps)).json()).run.helperNotes;
  };
  assert.deepEqual([await notes(), await notes("on"), await notes("off")], [true, true, false]);
});

test("a busy workspace at bind is tried again, so a refresh does not end the token it just replaced (Forge, 2026-12-24)", async () => {
  const { calls, deps } = harness();
  let tries = 0;
  const waits = [];
  deps.wait = async (ms) => { waits.push(ms); };
  deps.bind = async (_store, what) => {
    calls.bound.push(what);
    tries += 1;
    if (tries === 1) return { error: "the workspace could not be reached. Wait a moment" };
    if (tries === 2) throw Error("busy");
    return { ok: true };
  };
  const answer = await (await serveRunnerGate(start({}), env, deps)).json();
  assert.equal(answer.skip, undefined);
  assert.ok(answer.run);
  assert.equal(calls.bound.length, 3);
  assert.deepEqual(waits, [500, 1500]);
  assert.equal(calls.ended, 0);
});

test("a workspace still unreachable after three binds starts nothing and ends the grant; a real refusal is not retried", async () => {
  for (const [bound, tries] of [[{ error: "the workspace could not be reached. Wait a moment" }, 3], [{ error: "that bot belongs to someone else" }, 1]]) {
    const { calls, deps } = harness({ bound });
    deps.wait = async () => {};
    const answer = await (await serveRunnerGate(start({}), env, deps)).json();
    assert.equal(answer.skip, tries === 3 ? "workspace busy" : "not bound");
    assert.equal(calls.bound.length, tries);
    assert.equal(calls.ended, 1);
  }
});

const OFFER = { id: "z-ai/glm-5.4", private: true, hosts: ["acme/fp8"], context: 131072, price: { inPerM: 1, outPerM: 4, cachePerM: 0.1, cacheWritePerM: 1 } };
const ROUTED = { path: "bots/nora/ledger/about.md", props: { ...CLOUD, billing: "openrouter-key", model: "Z-ai/GLM-5.4" }, name: "Ledger", owner: "@nora", mine: true };

test("a card paid with an OpenRouter key runs its own model, with who may serve it and its price, on one runner that holds it to them", async (t) => {
  const token = "sk-or-v1-" + "d".repeat(40);
  const ask = async (body, openOffer, key = { billing: "openrouter-key", token }) => {
    const { calls, deps } = harness({ card: ROUTED, key });
    return { calls, answer: await (await serveRunnerGate(start(body), env, { ...deps, openOffer })).json() };
  };
  const asked = [];
  const { answer: { run } } = await ask({ openRouter: true }, async (id) => { asked.push(id); return OFFER; });
  assert.deepEqual(asked, ["z-ai/glm-5.4"]);
  assert.equal(run.model, "z-ai/glm-5.4");
  assert.deepEqual(run.price, OFFER.price);
  assert.deepEqual(run.modelClasses, { small: run.model, medium: run.model, large: run.model });
  assert.deepEqual(run.secrets[0], { host: "openrouter.ai", header: "Authorization", value: `Bearer ${token}`, openRouter: { model: OFFER.id, hosts: OFFER.hosts, private: true } });
  assert.equal(run.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, "131072");
  assert.equal(JSON.stringify(run.env).includes(token), false);
  // Nothing starts on a runner that can't hold the key to one model, a model nobody offers, a list that didn't load, or another key.
  for (const [body, openOffer, skip, key] of [
    [{}, async () => OFFER, "old runner"], [{ openRouter: true }, async () => null, "no model"],
    [{ openRouter: true }, async () => { throw new Error("down"); }, "models unread"],
    [{ openRouter: true }, async () => OFFER, "no key", { billing: "deepseek-key", token }],
  ]) {
    const { calls, answer } = await ask(body, openOffer, key);
    assert.deepEqual([answer.skip, answer.run, calls.ended], [skip, undefined, 1]);
  }
  // Renewing a going run's keys asks OpenRouter nothing, so its trouble never ends a run's other keys.
  const renewed = (await ask({ openRouter: true, step: "claude-code/own" }, async () => { throw new Error("asked"); })).answer.run;
  assert.deepEqual([renewed.price, renewed.secrets[0].openRouter.hosts], [null, []]);
  // A name OpenRouter can't have is refused as itself: never swapped for the default, passed on or logged.
  const { deps } = harness({ card: { ...ROUTED, props: { ...ROUTED.props, model: "z-ai/glm-5.4:tee" } }, key: { billing: "openrouter-key", token } });
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  const typed = { ...deps, openOffer: async () => { throw new Error("asked"); } };
  const refused = await (await serveRunnerGate(start({ openRouter: true }), env, typed)).json();
  assert.deepEqual([refused.skip, refused.run], ["no model", undefined]);
  // Typed over mid-run, it doesn't end the run's other keys.
  assert.ok((await (await serveRunnerGate(start({ openRouter: true, step: "claude-code/own" }), env, typed)).json()).run);
  assert.ok(lines.some((line) => line.includes('"event":"start"')));
  assert.equal(lines.join().includes(":tee"), false);
  // The log says whether a run's hosts are private.
  await ask({ openRouter: true }, async () => ({ ...OFFER, private: false }));
  assert.equal(JSON.parse(lines.findLast((line) => line.includes('"event":"start"'))).privateHosts, false);
  assert.throws(() => harnessInjection({ billing: "openrouter-key", token }, "z-ai/glm-5.4"));
});

test("a one-run checkout trial requires the bound identity and an explicit managed route within its window", async () => {
  const { trialFor } = await import("../src/botRunner/gate.js");
  const { sha256Hex } = await import("../src/controlPlane.js");
  const session = { workspaceId: WS, workspaceSlug: "team" };
  const body = { workspaceId: WS, bot: "ledger", owner: "@nora" };
  const props = { ...CLOUD, system: "runner", only_my_computers: "on", checkout_trial: "a".repeat(32) };
  const card = { props, mine: true, owner: "@nora", path: "bots/nora/ledger/about.md" };
  const expected = await sha256Hex(JSON.stringify(["team", "nora", "ledger", card.path, props.checkout_trial]));
  const now = Date.UTC(2026, 11, 29, 21);
  const input = { session, body, card, unified: true, now };
  assert.equal((await trialFor(input, expected)).approval, 2);
  assert.equal(await trialFor({...input,now:Date.UTC(2026,11,29,19)},expected),null);
  assert.equal(await trialFor({...input,card:{...card,props:{...props,checkout_trial:"b".repeat(32)}}},expected),null);
  assert.equal(await trialFor(input), null);
  for (const change of [
    { session: { ...session, workspaceId: "elsewhere" } }, { session: { ...session, workspaceSlug: "other" } },
    { body: { ...body, bot: "another" } }, { body: { ...body, owner: "other" } }, { body: { ...body, helper: true } },
    { card: { ...card, mine: false } }, { unified: false }, { now: now + 86400000 }, { now: NaN },
    ...[{ checkout_trial: "" }, { runs_on: "computer" }, { system: "tex" }, { only_my_computers: "off" }]
      .map(c => ({ card: { ...card, props: { ...props, ...c } } })),
  ]) assert.equal(await trialFor({ ...input, ...change }, expected), null);
});

test("a box receives its owner's cache floor on a subscription too, never a value in the launch request", async () => {
  const { deps } = harness();
  deps.botSpent = async (_env, workspace, who, options) => {
    assert.deepEqual([workspace, who], [WS, { owner: "@nora", bot: "ledger" }]);
    assert.deepEqual(options, { box: true });
    return { usd: 0, limitUsd: 10, agentCacheFloor: 50 };
  };
  const response = await serveRunnerGate(start({ agentCacheFloor: 25 }), env, deps);
  assert.equal((await response.json()).run.agentCacheFloor, 50);
});
