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
  const assign = await w.start();
  assert.equal(assign?.logins?.claude, "key");
  assert.ok(assign.logins.hosts.includes("api.example.org"));
  const r = await w.out(assign);
  assert.equal(r.tries.length, 0);
  assert.equal(r.code, "no_login");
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
  return setup({ notes, mac: { bots: "mine", dedicated: true }, facts: { ...NODE_FACTS, loginForwarder: true, runSettings: true } });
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
  assert.equal(interrupted.spent.length, 1);
  assert.equal(interrupted.spent[0][4], reply.usage.cost);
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
  const cut = await w.out(assign, { body }, { site: () => new Response('data: {"usage":{"input_tokens":20,"output_tokens":4}}\n\n', { headers: { "content-type": "text/event-stream" } }) });
  assert.equal(cut.spent.length, 1);
  assert.ok(cut.spent[0][4] > 0);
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
  await saveCredential(w.vault("nora"), { bot: "ledger", billing, secret: "synthetic-unsupported-provider" });
  const direct = await w.out(assign, { body }, { site });
  assert.equal(direct.tries.length, 0);
  assert.equal(direct.code, "no_login");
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
