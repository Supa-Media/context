import { saveCredential } from "../src/botRunner/credential.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD, loginWorld } from "./loginOutWorld.mjs";

async function flash(model = "deepseek-flash", options = {}) {
  const w = await loginWorld({ approved: false, ...options });
  w.notes[CARD] = w.notes[CARD].replace("billing: subscription", "billing: deepseek-key\nmodel: " + model);
  return w;
}

test("a computer Flash card cannot fall back to an environment subscription", async () => {
  const w = await flash();
  await w.approve();
  assert.equal(await w.start(), null);
});

test("legacy direct billing cannot be forwarded", async () => {
  const w = await flash();
  await saveCredential(w.vault("nora"), { bot: "ledger", billing: "deepseek-key", secret: "synthetic-direct-provider" });
  await w.approve();
  const result = await w.out(await w.start());
  assert.equal(result.tries.length, 0);
  assert.equal(result.code, "no_login");
});

test("an unsupported DeepSeek model cannot start a computer run", async () => {
  const w = await flash("deepseek-v4-pro");
  const [view] = await w.app({ op: "logins-status" });
  assert.ok(view.error);
  assert.equal((await w.start()) === null, true);
});

import { approve, bot, NODE_FACTS, onComputer, setup, turnOf } from "./machineBotHelpersWorld.mjs";
import { flashCost } from "../src/http/machineFlash.js";

const model = "deepseek/deepseek-v4.1-flash-1214";
const billing = "openrouter-key";
const settings = { harness: "claude-code", coordinator: "on", model, model_small: model, billing, environment: "web" };

async function machine() {
  const notes = { [CARD]: onComputer(settings), "bots/nora/environments/web.md": "---\nnetwork: full\n---\n" };
  const s = await setup({ notes, mac: { bots: "mine", dedicated: true }, facts: { ...NODE_FACTS, loginForwarder: true, runSettings: true } });
  s.deps.listVault = async () => [{ id: "test", meta: { createdBy: bot().actorUserId, runner: { bot: "ledger", billing } } }];
  return s;
}

for (const kind of ["turn", "helper"]) test("approved OpenRouter computer " + kind + " uses the forwarder", async () => {
  const s = await machine();
  const start = () => s.ask("assign", kind === "turn" ? turnOf() : s.helper({ tool: "claude" }), bot());
  assert.equal((await start()).ok, false);
  await approve(s, "ledger");
  const result = await start();
  assert.equal(result.ok, true, result.code);
  const assignment = s.sent().at(-1);
  assert.deepEqual(assignment.logins.hosts, ["api.anthropic.com"]);
  assert.equal(assignment.logins.claude, "key");
  assert.equal(assignment.settings.claudeModel, model);
  assert.equal(assignment.logins.whose, undefined);
});

test("no alternative helper tool on a Flash card", async () => {
  const s = await approve(await machine(), "ledger");
  assert.equal((await s.ask("assign", s.helper({ tool: "codex" }), bot())).ok, false);
  assert.equal(s.sent().length, 0);
});

test("pinned Flash on a server, with provider usage counted once", async () => {
  const w = await loginWorld({ approved: false, signIn: false, site: false });
  w.notes[CARD] = w.notes[CARD].replace("billing: subscription", "billing: " + billing + "\nmodel: " + model);
  const synthetic = ["sk", "or", "synthetic-fixture-only"].join("-");
  const fake = async (how) => saveCredential(w.vault("nora"), { bot: "ledger", billing: how, secret: synthetic });
  assert.ok((await fake(billing)).ok);
  const [view] = await w.app({ op: "logins-status" });
  assert.deepEqual(view.hosts, ["openrouter.ai"]);
  await w.approve();
  const assign = await w.start();
  const unresolved = [];
  const send = w.out.bind(w);
  w.out = async (a, opts, { site, deps = {} }) => {
    const spent = [];
    const adapter = deps.spendOf?.();
    const flashSpendOf = (_env, _workspace, _run, { runId, nonce }) => ({
      begin: async () => !(await adapter?.over()) && !(await adapter?.totalSpent()),
      settle: async (usd, tokens) => {
        const args = ["deepseek-flash", tokens, runId + ":" + nonce, true, usd];
        if (adapter) return adapter.add(...args);
        spent.push(args);
      },
      ambiguous: async () => unresolved.push(nonce),
      cancel: async () => {},
    });
    return { ...await send(a, opts, { site, deps: { flashSpendOf, ...deps } }), spent };
  };
  const body = JSON.stringify({ model: "other", max_tokens: 32, messages: [{ role: "user", content: "Say hello" }], provider: { only: ["other"] }, stream: true });
  const reply = { model, provider: "Pareto Inference", usage: { input_tokens: 20, cache_read_input_tokens: 17, output_tokens: 4, cost: 0.000013 } };
  const site = () => new Response('data: ' + JSON.stringify({ message: reply }) + '\n\ndata: {"type":"message_stop"}\n\n', { headers: { "content-type": "text/event-stream" } });
  assert.equal(assign.logins.flashEntry, undefined);
  const r = await w.out(assign, { body }, { site });
  assert.equal(r.status, 200);
  assert.equal(r.tries.length, 1);
  assert.equal(r.tries[0].url, "https://openrouter.ai/api/v1/messages");
  assert.equal(r.tries[0].redirect, "manual");
  const sent = JSON.parse(r.tries[0].body);
  assert.equal(sent.model, model);
  assert.equal(sent.provider.zdr, true);
  assert.deepEqual(sent.provider.only, ["pareto-inference/fp8", "coreweave/fp8"]);
  assert.ok(r.lines.some(line => line.includes('"modelCheck":"confirmed"')));
  assert.equal(r.spent.length, 1);
  assert.equal(r.spent[0][0], "deepseek-flash");
  assert.equal(r.spent[0][4], reply.usage.cost);
  assert.ok(r.lines.some(line => line.includes('"billed":true') && line.includes('"host":"Pareto Inference"')));
  assert.ok((await fake("deepseek-key")).ok);
  const changed = await w.out(assign, { body }, { site });
  assert.ok((await fake(billing)).ok);
  assert.equal(changed.tries.length, 0);
  const count = await w.out(assign, { body, address: "https://api.anthropic.com/v1/messages/count_tokens" }, { site });
  assert.equal(count.spent.length, 0);
  assert.equal(count.tries.length, 1);
  const empty = await w.out(assign, { body }, { site: () => new Response("data: {}\n\n", { headers: { "content-type": "text/event-stream" } }) });
  assert.equal(empty.spent.length, 0);
  assert.ok(empty.lines.some(line => line.includes("uncounted")));
  const partial = await w.out(assign, { body }, { site: () => new Response('data: {"usage":{"input_tokens":2}}\n\n', { headers: { "content-type": "text/event-stream" } }) });
  assert.equal(partial.spent.length, 0);
  assert.ok(partial.lines.some(line => line.includes("uncounted")));
  const missing = await w.out(assign, { body }, { site: () => new Response(null, { status: 204 }) });
  assert.equal(missing.code, "charge_unconfirmed");
  assert.ok(missing.lines.some(line => line.includes("uncounted")));
  const interrupted = await w.out(assign, { body }, { site: () => new Response("data: " + JSON.stringify({ message: reply }) + "\n\n", { headers: { "content-type": "text/event-stream" } }) });
  assert.equal(interrupted.spent.length, 0);
  assert.ok(interrupted.text.includes("Check OpenRouter usage"));
  const failed = await w.out(assign, { body }, { site, deps: { spendOf: () => ({ over: async () => false, totalSpent: async () => false, add: async () => { throw new Error("unavailable"); } }) } });
  assert.ok(!failed.text.includes("message_stop"));
  assert.ok(failed.lines.some(line => line.includes("spend_unwritten")));
  const plain = JSON.stringify(reply);
  const json = () => new Response(plain, { headers: { "content-length": String(plain.length), "content-type": "application/json" } });
  const nonStreaming = { body: JSON.stringify({ ...JSON.parse(body), stream: false }) };
  const good = await w.out(assign, nonStreaming, { site: json });
  assert.equal(good.text, plain);
  assert.equal(good.spent[0][4], reply.usage.cost);
  const pretty = JSON.stringify(reply, null, 2);
  const multiline = await w.out(assign, nonStreaming, { site: () => new Response(pretty, { headers: { "content-type": "application/json" } }) });
  assert.equal(multiline.text, pretty);
  assert.equal(multiline.spent[0][4], reply.usage.cost);
  const rejected = await w.out(assign, nonStreaming, { site: json, deps: { spendOf: () => ({ over: async () => false, totalSpent: async () => false, add: async () => { throw new Error("not saved"); } }) } });
  assert.equal(rejected.code, "charge_unconfirmed");
  assert.ok(rejected.text.includes("Check OpenRouter usage before retrying"));
  assert.ok(!rejected.text.includes(plain));
  const inputOnly = await w.out(assign, { body }, { site: () => new Response('data: {"usage":{"input_tokens":20}}\n\ndata: {"type":"message_stop"}\n\n', { headers: { "content-type": "text/event-stream" } }) });
  assert.equal(inputOnly.spent.length, 0);
  assert.ok(!inputOnly.text.includes("message_stop"));
  const beforeCut = unresolved.length;
  const cut = await w.out(assign, { body }, { site: () => new Response('data: {"usage":{"input_tokens":20,"output_tokens":4}}\n\n', { headers: { "content-type": "text/event-stream" } }) });
  assert.equal(cut.spent.length, 0);
  assert.equal(unresolved.length, beforeCut + 1);
  assert.ok(cut.text.includes("Check OpenRouter usage"));
  const ids = [];
  const retry = await w.out(assign, { body }, { site, deps: { spendOf: () => ({ over: async () => false, totalSpent: async () => false, add: async (_name, _usage, id) => {
    ids.push(id);
    if (ids.length === 1) throw new Error("lost acknowledgement");
  } }) } });
  assert.equal(retry.status, 200);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  assert.equal(r.spent[0][3], true);
  const capped = await w.out(assign, { body }, { site, deps: { spendOf: () => ({ over: async () => false, totalSpent: async () => true }) } });
  assert.equal(capped.code, "over_limit");
  assert.equal(capped.tries.length, 0);
  const over = await w.out(assign, { body }, { site, deps: { spendOf: () => ({ over: async () => true }) } });
  assert.equal(over.tries.length, 0);
  assert.equal(over.code, "over_limit");
  const blocked = await w.out(assign, { body }, { site, deps: { flashSpendOf: () => ({
    begin: async () => { throw Object.assign(new Error("Prior operation"), { code: "charge_unconfirmed" }); },
  }) } });
  assert.equal(blocked.code, "charge_unconfirmed");
  assert.equal(blocked.tries.length, 0);
  const ambiguous = [];
  const lost = await w.out(assign, { body }, {
    site: async () => { throw new Error("connection lost before headers"); },
    deps: { flashSpendOf: () => ({ begin: async () => true, ambiguous: async () => ambiguous.push(true) }) },
  });
  assert.equal(lost.code, "charge_unconfirmed");
  assert.equal(lost.tries.length, 1);
  assert.deepEqual(ambiguous, [true]);
  const issues = [];
  const refused = await w.out(assign, { body }, {
    site: async () => new Response("private", { status: 429, headers: { "x-generation-id": "gen-1234567890-SyntheticReference" } }),
    deps: { flashSpendOf: () => ({ begin: async () => true, ambiguous: async (info) => issues.push(info) }) },
  });
  assert.equal(refused.code, "charge_unconfirmed");
  assert.equal(refused.tries.length, 1);
  const refusal = refused.lines.find((line) => line.includes("upstream_refused"));
  assert.ok(refusal);
  assert.equal(JSON.parse(refusal).status, 429);
  assert.doesNotMatch(refusal, /private|SyntheticReference|fingerprint|authorization/i);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].cause, "upstream");
  assert.equal(issues[0].http, 429);
  assert.match(issues[0].fingerprint, /^[0-9a-f]{64}$/);
  for (const stream of [true, false]) {
    const abort = new AbortController();
    let charges = 0;
    const stopped = await w.out(assign, { ...(stream ? { body } : nonStreaming), signal: abort.signal }, {
      site: stream ? site : json,
      deps: { flashSpendOf: () => ({
        begin: async () => true,
        settle: async () => { charges++; abort.abort(); },
      }) },
    });
    assert.equal(charges, 1);
    assert.ok(!stopped.text.includes("message_stop") && !stopped.text.includes(plain));
  }
  for (const stream of [true, false]) {
    let settled = 0;
    const removed = await w.out(assign, stream ? { body } : nonStreaming, {
      site: stream ? site : json,
      deps: { flashSpendOf: () => ({
        begin: async () => true,
        settle: async () => { settled++; w.members.delete("user_nora"); },
      }) },
    });
    assert.equal(settled, 1);
    assert.ok(!removed.text.includes("message_stop") && !removed.text.includes(plain));
    w.members.add("user_nora");
  }
  const withdrawn = await w.out(assign, { body }, {
    site,
    deps: { flashSpendOf: () => ({
      begin: async () => true,
      settle: async () => w.machines.logins.withdraw("user_nora", "ledger"),
    }) },
  });
  assert.ok(!withdrawn.text.includes("message_stop"));
  await w.approve();
  await saveCredential(w.vault("nora"), { bot: "ledger", billing, secret: "synthetic-unsupported-provider" });
  const direct = await w.out(assign, { body }, { site });
  assert.equal(direct.tries.length, 0);
  assert.equal(direct.code, "no_login");
  assert.ok((await fake(billing)).ok);

  const providerError = (message) => JSON.stringify({
    type: "error",
    error: {
      type: "upstream_refused",
      code: "upstream_refused",
      message,
      metadata: { raw: "raw-body-marker /v1/messages example.org sk-or-synthetic-fixture-only authorization" },
    },
  });
  const recovered = await w.out(assign, { body }, {
    site: (url, init, attempt) => {
      if (attempt === 1) {
        return new Response(providerError("Provider refused unquoted private words in the prompt"), { status: 400, headers: { "content-type": "application/json" } });
      }
      return site();
    },
    deps: { flashRefusedAgainMs: [1, 1, 1] },
  });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.tries.length, 2);
  assert.equal(recovered.spent.length, 1);
  assert.equal(recovered.tries[0].body, recovered.tries[1].body);
  assert.equal(recovered.spent[0][4], reply.usage.cost);
  const retryLine = recovered.lines.find((line) => line.includes('"outcome":"upstream_retry"'));
  assert.ok(retryLine);
  const retryLog = JSON.parse(retryLine);
  assert.equal(retryLog.status, 400);
  assert.equal(retryLog.errorType, "upstream_refused");
  assert.equal(retryLog.errorCode, "upstream_refused");
  assert.doesNotMatch(retryLine, /private words/);
  assert.doesNotMatch(retryLine, /raw-body-marker|SyntheticReference|synthetic-fixture|\/v1\/|example\.org|authorization/i);

  const abortRetry = new AbortController();
  const stoppedRetry = await w.out(assign, { body, signal: abortRetry.signal }, {
    site: () => {
      abortRetry.abort();
      return Response.json({ error: { code: 400 } }, { status: 400 });
    },
    deps: { flashRefusedAgainMs: [1] },
  });
  assert.equal(stoppedRetry.tries.length, 1);
  assert.equal(stoppedRetry.spent.length, 0);

  const ledgerCalls = [];
  const persisted = await w.out(assign, { body }, {
    site: () => new Response(providerError("Upstream provider refused https://openrouter.ai/api/v1/messages for sk-or-synthetic-fixture-only"), { status: 400, headers: { "content-type": "application/json" } }),
    deps: {
      flashRefusedAgainMs: [1, 1, 1],
      flashSpendOf: () => ({
        begin: async () => true,
        ambiguous: async (info) => ledgerCalls.push({ kind: "ambiguous", info }),
        cancel: async () => ledgerCalls.push({ kind: "cancel" }),
        settle: async () => ledgerCalls.push({ kind: "settle" }),
      }),
    },
  });
  assert.equal(persisted.status, 400);
  assert.equal(persisted.code, "upstream_refused");
  assert.notEqual(persisted.code, "charge_unconfirmed");
  assert.equal(persisted.tries.length, 4);
  assert.equal(persisted.spent.length, 0);
  assert.deepEqual(ledgerCalls.map((call) => call.kind), ["ambiguous"]);
  assert.equal(ledgerCalls[0].info.cause, "upstream");
  assert.equal(ledgerCalls[0].info.http, 400);
  const refusedLine = persisted.lines.find((line) => line.includes('"outcome":"upstream_refused"'));
  assert.ok(refusedLine);
  const refusedLog = JSON.parse(refusedLine);
  assert.equal(refusedLog.status, 400);
  assert.equal(refusedLog.errorType, "upstream_refused");
  assert.equal(refusedLog.errorCode, "upstream_refused");
  assert.doesNotMatch(refusedLine, /Upstream provider refused/);
  assert.doesNotMatch(refusedLine, /raw-body-marker|synthetic-fixture|\/v1\/|example\.org|authorization/i);
  assert.ok(persisted.text.includes("upstream_refused"));
  assert.ok(!persisted.text.includes("charge_unconfirmed"));

  // A generation in the body is also evidence of potential spend. An unreadable
  // response is no proof of a clean refusal. Never replay either.
  for (const failure of [
    JSON.stringify({ id: "gen-1234567890-SyntheticReference", error: { code: 400 } }),
    JSON.stringify({ error: { type: "private", code: "sensitive" }, usage: { cost: 0.1 } }),
    JSON.stringify({ error: { code: 400, message: "X".repeat(5000) } }),
    "invalid json",
  ]) {
    const unsafe = await w.out(assign, { body }, {
      site: () => new Response(failure, { status: 400 }),
      deps: { flashRefusedAgainMs: [1] },
    });
    assert.equal(unsafe.tries.length, 1);
    assert.equal(unsafe.status, 400);
    assert.doesNotMatch(unsafe.text + unsafe.lines.join(""), /SyntheticReference|private|sensitive/);
  }

  let referencedAttempts = 0;
  const referencedLedger = [];
  const referenced = await w.out(assign, { body }, {
    site: () => {
      referencedAttempts += 1;
      return new Response(providerError("Provider returned error"), { status: 400, headers: { "content-type": "application/json", "x-generation-id": "gen-1234567890-SyntheticReference" } });
    },
    deps: {
      flashRefusedAgainMs: [1, 1, 1],
      flashSpendOf: () => ({
        begin: async () => true,
        ambiguous: async (info) => referencedLedger.push(info),
        cancel: async () => referencedLedger.push("cancel"),
        settle: async () => referencedLedger.push("settle"),
      }),
    },
  });
  assert.equal(referencedAttempts, 1);
  assert.equal(referenced.status, 400);
  assert.equal(referenced.code, "upstream_refused");
  assert.equal(JSON.parse(referenced.text).charge, "unconfirmed");
  assert.equal(referencedLedger.length, 1);
  assert.equal(referencedLedger[0].cause, "upstream");
  assert.equal(referencedLedger[0].http, 400);
  assert.match(referencedLedger[0].fingerprint, /^[0-9a-f]{64}$/);
});

test("non-400 provider refusals are clean 4xx with one ambiguous charge and no retry", async () => {
  const w = await loginWorld({ approved: false, signIn: false, site: false });
  w.notes[CARD] = w.notes[CARD].replace("billing: subscription", "billing: " + billing + "\nmodel: " + model);
  const synthetic = ["sk", "or", "synthetic-fixture-only"].join("-");
  assert.ok((await saveCredential(w.vault("nora"), { bot: "ledger", billing, secret: synthetic })).ok);
  const [view] = await w.app({ op: "logins-status" });
  assert.deepEqual(view.hosts, ["openrouter.ai"]);
  await w.approve();
  const assign = await w.start();
  assert.ok(assign);
  const body = JSON.stringify({ model: "other", max_tokens: 32, messages: [{ role: "user", content: "Say hello" }], provider: { only: ["other"] }, stream: true });
  const providerError = (message) => JSON.stringify({
    type: "error",
    error: {
      type: "upstream_refused",
      code: "upstream_refused",
      message,
      metadata: { raw: "raw-body-marker /v1/messages example.org sk-or-synthetic-fixture-only authorization" },
    },
  });
  for (const status of [401, 402, 403]) {
    const ledger = [];
    const refused = await w.out(assign, { body }, {
      site: () => new Response(providerError(`Provider refused private words for https://openrouter.ai/api/v1/messages on ${status}`), { status, headers: { "content-type": "application/json" } }),
      deps: {
        flashRefusedAgainMs: [1, 1, 1],
        flashSpendOf: () => ({
          begin: async () => true,
          ambiguous: async (info) => ledger.push({ kind: "ambiguous", info }),
          cancel: async () => ledger.push({ kind: "cancel" }),
          settle: async () => ledger.push({ kind: "settle" }),
        }),
      },
    });
    assert.equal(refused.tries.length, 1, `status ${status} is not retried`);
    assert.equal(refused.status, 400);
    assert.equal(refused.code, "upstream_refused");
    assert.notEqual(refused.code, "charge_unconfirmed");
    assert.equal(JSON.parse(refused.text).charge, "unconfirmed");
    assert.ok(refused.text.includes("upstream_refused"));
    assert.ok(!refused.text.includes("charge_unconfirmed"));
    assert.equal(refused.spent.length, 0);
    assert.deepEqual(ledger.map((call) => call.kind), ["ambiguous"]);
    assert.equal(ledger[0].info.cause, "upstream");
    assert.equal(ledger[0].info.http, status);
    const line = refused.lines.find((each) => each.includes('"outcome":"upstream_refused"'));
    assert.ok(line);
    const record = JSON.parse(line);
    assert.equal(record.status, status);
    assert.doesNotMatch(line, /private words|raw-body-marker|synthetic-fixture|\/v1\/|example\.org|authorization/i);
    assert.doesNotMatch(refused.text, /private words|raw-body-marker|synthetic-fixture|authorization/i);
  }
  for (const status of [401, 402, 403]) {
    const ledger = [];
    const referenced = await w.out(assign, { body }, {
      site: () => new Response(providerError("Provider returned error"), { status, headers: { "content-type": "application/json", "x-generation-id": "gen-1234567890-SyntheticReference" } }),
      deps: {
        flashRefusedAgainMs: [1, 1, 1],
        flashSpendOf: () => ({
          begin: async () => true,
          ambiguous: async (info) => ledger.push(info),
          cancel: async () => ledger.push("cancel"),
          settle: async () => ledger.push("settle"),
        }),
      },
    });
    assert.equal(referenced.tries.length, 1);
    assert.equal(referenced.status, 400);
    assert.equal(referenced.code, "upstream_refused");
    assert.equal(JSON.parse(referenced.text).charge, "unconfirmed");
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].cause, "upstream");
    assert.equal(ledger[0].http, status);
    assert.match(ledger[0].fingerprint, /^[0-9a-f]{64}$/);
    assert.doesNotMatch(referenced.text + referenced.lines.join(""), /SyntheticReference|synthetic-fixture|authorization/i);
  }
  for (const status of [429, 500]) {
    const ledger = [];
    const uncertain = await w.out(assign, { body }, {
      site: () => new Response(providerError("Provider returned error"), { status, headers: { "content-type": "application/json" } }),
      deps: {
        flashRefusedAgainMs: [1, 1, 1],
        flashSpendOf: () => ({
          begin: async () => true,
          ambiguous: async (info) => ledger.push({ kind: "ambiguous", info }),
          cancel: async () => ledger.push({ kind: "cancel" }),
          settle: async () => ledger.push({ kind: "settle" }),
        }),
      },
    });
    assert.equal(uncertain.tries.length, 1);
    assert.equal(uncertain.status, 502);
    assert.equal(uncertain.code, "charge_unconfirmed");
    assert.ok(uncertain.text.includes("charge_unconfirmed"));
    assert.equal(uncertain.spent.length, 0);
    assert.deepEqual(ledger.map((call) => call.kind), ["ambiguous"]);
    assert.equal(ledger[0].info.cause, "upstream");
    assert.equal(ledger[0].info.http, status);
  }
});

test("unreported cost uses the upper pinned tariff and flags it", () => {
  const r = flashCost({ fresh: 1000, cacheRead: 1000, cacheWrite: 1000, output: 1000 }, {});
  assert.equal(r.billed, false);
  assert.equal(r.modelCheck, "missing");
  assert.equal(flashCost({}, { usd: 0.01 }, "other").modelCheck, "different");
  assert.ok(Math.abs(r.usd - 0.000903) < 1e-12);
});

import { spendHere } from "../src/http/loginOut.js";

test("the production spend adapter passes through the reported price", async () => {
  const reports = [];
  const writer = spendHere({}, "workspace", { bot: "ledger", owner: "nora" }, async (_env, _ws, report) => reports.push(report));
  await writer.add("deepseek-flash", { input: 20, output: 4, cacheRead: 0, cacheWrite: 0, inputCached: 0 }, "answer", true, 0.00123);
  assert.equal(reports[0].use.paid, true);
  assert.equal(reports[0].usd, 0.00123);
});

import { loginsFor } from "../src/botRunner/computerLogins.js";
import { listMeta } from "../src/vault/entries.js";

test("Flash requires a complete list and only advertises ordinary saved websites beside the forwarder", async () => {
  const list = async (_store, _keys, _ws, options) => {
    assert.equal(options.requireComplete, true);
    return ["api.deepseek.com", "openrouter.ai", "api.openai.com", "api.example.org"].map(host => ({ meta: { createdBy: "person", runnerNetwork: { environment: "web", host, header: "authorization" } } }));
  };
  const result = await loginsFor({ actor: { workspaceId: "team", userId: "person" } }, { flash: billing, name: "web" }, {}, { list });
  assert.deepEqual(result.hosts, ["api.anthropic.com", "api.example.org"]);
  const objects = Array.from({ length: 501 }, (_, i) => ({ key: "v" + String(i).padStart(24, "0") + ".json" }));
  await assert.rejects(listMeta({ list: async ({ prefix }) => ({ objects: objects.map(row => ({ key: prefix + row.key })) }) }, {}, "team", { requireComplete: true }), /Vault list incomplete/);
});

test("Flash needs its own approval and the Messages harness", async () => {
  const w = await flash();
  const [status] = await w.app({ op: "logins-status" });
  assert.equal(status.all, undefined);
  w.notes[CARD] = w.notes[CARD].replace("harness: claude-code", "harness: codex");
  const [bad] = await w.app({ op: "logins-status" });
  assert.ok(bad.error);
});

test("noncanonical paid billing with an omitted model never falls through to a subscription", async () => {
  const w = await loginWorld({ approved: false });
  w.notes[CARD] = w.notes[CARD].replace("billing: subscription", "billing: OpenRouter-Key");
  const [view] = await w.app({ op: "logins-status" });
  assert.ok(view.error);
  assert.equal(await w.start(), null);
});

import { saveEnvironmentOpenRouter, disconnectEnvironmentOpenRouter } from "../src/botRunner/environmentOpenRouter.js";

test("an approved computer opens only its own environment's OpenRouter entry and honors removal", async () => {
  const w = await loginWorld({ approved: false, signIn: false, site: false });
  w.notes[CARD] = w.notes[CARD].replace("billing: subscription", "billing: " + billing + "\nmodel: " + model);
  const secret = ["sk", "or", "synthetic-fixture-only"].join("-");
  const save = (who, environment) => saveEnvironmentOpenRouter(w.vault(who), { scope: "private" }, {}, { mine: true, path: CARD },
    { bot: "ledger", environment, billing, secret }, { readNote: async () => ({ content: [{ type: "text", text: "note\n\n---\nnetwork: full\n---\n" }] }) });
  assert.ok((await save("ade", "prod")).ok);
  assert.ok((await save("nora", "web")).ok);
  await w.approve();
  assert.equal(await w.start(), null);
  assert.ok((await save("nora", "prod")).ok);
  const assign = await w.start();
  assert.ok(assign);
  assert.equal(JSON.stringify(assign).includes(secret), false);
  const count = () => w.out(assign, { address: "https://api.anthropic.com/v1/messages/count_tokens" });
  const before = await count();
  assert.equal(before.tries.length, 1, before.code);
  assert.ok(before.tries[0].url.startsWith("https://openrouter.ai/"));
  await disconnectEnvironmentOpenRouter(w.vault("nora"), "prod");
  assert.equal((await count()).tries.length, 0);
});
