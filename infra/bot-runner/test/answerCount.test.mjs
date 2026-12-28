/** What a box's answers used, read as they pass and told to the gateway by project (`src/answerCount.js`). */
import assert from "node:assert/strict";
import test from "node:test";

import { counting, countOf, workOf, WORK_HEADER } from "../src/answerCount.js";
import { egressPlan, injectFetch } from "../src/egressPlan.js";
import { refreshedInjects } from "../src/refresh.js";
import { workHeader } from "../src/threads.mjs";

const who = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };
const count = countOf(who, { countId: "c1", model: "deepseek-flash" });
const events = (...rows) => rows.map((row) => `event: ${row.type}\ndata: ${JSON.stringify(row)}\n\n`).join("");
const START = { type: "message_start", message: { model: "deepseek/deepseek-v4.1-flash-1214", provider: "Pareto Inference", usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 1 } } };
const END = { type: "message_delta", usage: { output_tokens: 40, cost: 0.0123 } };

/** One counted answer: what the box read, what the gateway was told and what was logged. */
async function pass(text, { header = "t-3 card-lookup", takes = [true], read = (answer) => answer.text(), init = {}, of = count } = {}) {
  const told = [], logged = [], jobs = [];
  const answer = counting(new Response(text, { headers: { "content-type": "text/event-stream" }, ...init }), {
    count: of, header, id: "a1", wait: async () => {}, later: (job) => jobs.push(job), log: (row) => logged.push(row),
    tell: async (report) => { told.push(report); const said = takes[Math.min(told.length, takes.length) - 1]; if (said === null) throw new Error("away"); return said; },
  });
  const got = await read(answer);
  await Promise.all(jobs);
  return { got, told, logged, answer };
}

test("an answer passes unchanged, and its tokens, price, company and project are told once", async () => {
  const text = events(START, { type: "content_block_delta", delta: { text: "h\u00e9" } }, END);
  const { got, told, logged, answer } = await pass(text);
  assert.equal(got, text);
  assert.equal(answer.headers.get("content-type"), "text/event-stream");
  assert.deepEqual(told, [{ workspaceId: "ws_1", bot: "ledger", owner: "@nora", key: "use:a1", use: { part: "helper", run: "c1:t-3", named: ["card-lookup"], fresh: 100, cacheWrite: 0, cacheRead: 900, output: 40, microUsd: 12300 } }]);
  assert.deepEqual([logged[0].host, logged[0].hitRate, logged[0].billed, logged[0].counted, logged[0].projects], ["Pareto Inference", 0.9, true, true, 1]);
  assert.ok(!JSON.stringify(logged).includes("card-lookup"), "a project's name is a folder's, and stays out of the logs");
});

test("an answer its run was stopped in the middle of is counted with what was said by then", async () => {
  const stopped = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(events(START))); } });
  const { told } = await pass(stopped, { read: async (answer) => { const reader = answer.body.getReader(); await reader.read(); await reader.cancel(); } });
  assert.equal(told.length, 1);
  assert.equal(told[0].use.cacheRead, 900);
});

test("without a charge in the answer it is priced as the run is: its own prices, a listed model's, or the run's model", async () => {
  const said = events(START, { type: "message_delta", usage: { output_tokens: 40 } });
  const usd = async (of) => (await pass(said, { of })).told[0].use.microUsd;
  const price = { inPerM: 1, outPerM: 10, cachePerM: 0.1, cacheWritePerM: 1 };
  assert.equal(await usd(countOf(who, { countId: "c1", model: "x/y", price })), 600);
  const ours = await usd(count);
  assert.ok(ours > 0 && ours <= 200, "neither free nor at the dearest model's price for a name we don't list");
});

test("a report the gateway didn't take is sent again under the same key, and one lost for good is logged", async () => {
  const text = events(START, END);
  const back = await pass(text, { takes: [null, false, true] });
  assert.deepEqual(back.told.map(({ key }) => key), ["use:a1", "use:a1", "use:a1"]);
  assert.equal(back.logged[0].counted, true);
  assert.equal((await pass(text, { takes: [false] })).logged[0].counted, false);
});

test("a refusal, an answer with no tokens and a page that is no answer tell nothing, and pass", async () => {
  for (const [text, init] of [[events(START, END), { status: 429 }], [JSON.stringify({ input_tokens: 5 }), {}], ["<html>", {}]]) {
    const { got, told } = await pass(text, { init });
    assert.equal(got, text);
    assert.deepEqual(told, []);
  }
});

test("the box's header names a helper and its folders; anything else is the bot itself, or its box's helper", () => {
  assert.deepEqual(workOf("t-3 a b-2", count), { part: "helper", run: "c1:t-3", named: ["a", "b-2"] });
  assert.deepEqual(workOf("t-3", count), { part: "helper", run: "c1:t-3", named: [] });
  for (const bad of [null, "", "t-0", "t-3 A", "t-3 a/b", "t-3 a b c d e f", "x", "t-3  a"]) assert.deepEqual(workOf(bad, count), { part: "turn", run: "c1", named: [] }, String(bad));
  assert.equal(workOf(null, countOf(who, { countId: "c" }, "helper")).part, "helper");
  assert.equal(countOf(who, { model: "x" }), null, "a run from before this is not counted");
});

test("a helper's header has its rows' projects, else those its brief names", () => {
  assert.equal(workHeader(4, [{ note: "projects/card-lookup/about.md" }, { note: "projects/backlog/later-one/x.md" }, { note: "archive/projects/old-one/about.md" }, null]), "x-context-work: t-4 card-lookup later-one old-one");
  assert.equal(workHeader(4, [{ note: "inbox/mail/a.md", name: "Review", brief: "See (projects/card-lookup/brief.md) and myprojects/other/x" }]), "x-context-work: t-4 card-lookup");
  assert.equal(workHeader(4, [{ note: "projects/card-lookup/about.md", brief: "like projects/other/about.md" }]), "x-context-work: t-4 card-lookup");
  assert.equal(workHeader(4, [{ note: "projects/backlog/index.md" }]), "x-context-work: t-4");
  assert.equal(workHeader(4, []), "x-context-work: t-4");
});

test("only a model's own host is counted, through a refresh too, and the header never leaves", async () => {
  const secrets = [{ host: "api.anthropic.com", header: "Authorization", value: "Bearer x" }, { host: "context.lc", header: "Authorization", value: "Bearer y" }, { host: "chatgpt.com", header: "Authorization", value: "Bearer z", codexAccount: "acc", route: "us" }];
  const run = { secrets, environment: null };
  const counted = (plan) => plan.filter((each) => each.props.count).map(({ host }) => host);
  assert.deepEqual(counted(egressPlan(run, count).intercepts), ["api.anthropic.com"]);
  assert.deepEqual(counted(egressPlan(run).intercepts), []);
  assert.deepEqual(counted(refreshedInjects({ harness: "claude-code", injectHosts: ["api.anthropic.com"] }, { run: { ...run, harness: "claude-code" } }, count)), ["api.anthropic.com"]);
  let sent;
  await injectFetch(new Request("https://api.anthropic.com/v1/messages", { method: "POST", headers: { [WORK_HEADER]: "t-3 card-lookup" }, body: "{}" }), { ...secrets[0], count }, async (out) => { sent = out; return new Response("ok"); });
  assert.equal(sent.headers.get(WORK_HEADER), null);
  assert.equal(sent.headers.get("accept-encoding"), "identity");
});
