/** A bot's runs on an OpenRouter key (`src/openRouter.js`): one model, the companies chosen for it, and messages alone. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { egressPlan, injectFetch, secretsOf } from "../src/egressPlan.js";
import { priceIn, runCost } from "../src/ledger.js";
import { openRouterKeyIn, refreshedInjects } from "../src/refresh.js";
import { costSoFar } from "../src/texHelperScripts.js";
import { parseModelClasses, modelClassesOf } from "../../../packages/shared/src/modelClasses.cjs";
import { capabilities } from "../src/harnesses.js";
import { humanReplyModel } from "../src/humanReplyPlan.mjs";
import { helperModel } from "../src/work.mjs";
import { managedHelperNote } from "../src/managedHelperNote.mjs";
import { helperCounts } from "../../../packages/shared/src/botRunErrors.cjs";
import { askOf } from "../src/asks.js";
import { OPENROUTER_MODEL } from "../src/openRouter.js";

const props = { host: "openrouter.ai", header: "Authorization", value: "Bearer sk-or-v1-" + "a".repeat(64), openRouter: true };
const send = async (body, { path = "/api/v1/messages?beta=true", method = "POST" } = {}) => {
  const sent = [];
  const request = new Request(`https://openrouter.ai${path}`, {
    method, headers: { authorization: "Bearer placeholder-injected", "content-type": "application/json", "anthropic-version": "2023-06-01", "x-openrouter-cache": "true" },
    ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const answer = await injectFetch(request, props, async (out) => { sent.push(out); return new Response("ok"); });
  return { answer, sent };
};

test("a request goes out with the real key, on DeepSeek Flash, to the named companies alone, and otherwise as it was", async () => {
  const messages = [{ role: "user", content: [{ type: "text", text: "Zażółć", cache_control: { type: "ephemeral" } }] }];
  const { sent } = await send({ model: "deepseek-flash", messages, stream: true });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://openrouter.ai/api/v1/messages?beta=true");
  assert.equal(sent[0].headers.get("authorization"), props.value);
  assert.equal(sent[0].headers.get("anthropic-version"), "2023-06-01");
  assert.equal(sent[0].headers.get("x-openrouter-cache"), null);
  assert.equal(sent[0].redirect, "manual");
  assert.deepEqual(await sent[0].json(), {
    model: "deepseek/deepseek-v4.1-flash-1214", messages, stream: true,
    provider: { only: ["pareto-inference/fp8", "coreweave/fp8"], order: ["pareto-inference/fp8", "coreweave/fp8"], data_collection: "deny", zdr: true },
  });
});

test("whatever the box asks for, no other model, company or paid extra is reached", async () => {
  for (const model of ["claude-haiku-5-5", "anthropic/claude-opus-5.6", "deepseek/deepseek-v4.1-flash-1214:tee", undefined]) {
    const { sent } = await send({ model, models: ["anthropic/claude-opus-5.6"], route: "fallback", preset: "x", plugins: [{ id: "web" }], fallbacks: [{ model: "claude-opus-5-6" }], tools: [{ type: "web_search_20250305", name: "web_search" }, { type: "advisor_20260301", name: "advisor", model: "claude-opus-5-6" }, { name: "Read", input_schema: {} }, { type: "custom", name: "Edit", input_schema: {} }, null], provider: { only: ["deepseek"] }, messages: [] });
    const body = await sent[0].json();
    assert.equal(body.model, OPENROUTER_MODEL);
    assert.deepEqual(body.provider.only, ["pareto-inference/fp8", "coreweave/fp8"]);
    assert.deepEqual(Object.keys(body).sort(), ["messages", "model", "provider", "tools"]);
    assert.deepEqual(body.tools.map((tool) => tool.name), ["Read", "Edit"]);
  }
});

test("V4 Pro, a body that isn't JSON, and anything but messages are refused before the key is sent", async () => {
  for (const [body, options, status] of [
    [{ model: "deepseek-v4-pro", messages: [] }, {}, 400],
    [{ messages: [], tools: [{ type: "web_search_20250305", name: "web_search" }] }, {}, 400],
    ["not json", {}, 400],
    ["[]", {}, 400],
    ["7", {}, 400],
    ['"text"', {}, 400],
    [{}, { path: "/api/v1/keys" }, 403],
    [{}, { path: "/api/v1/chat/completions" }, 403],
    [{}, { path: "/api/v1/credits", method: "GET" }, 403],
    [{}, { path: "/api/v1/messages", method: "GET" }, 403],
  ]) {
    const { answer, sent } = await send(body, options);
    assert.equal(answer.status, status, JSON.stringify(options));
    assert.equal(sent.length, 0);
  }
});

test("an environment's own secret for the same host is not the bot's model key: its requests go out as the box sent them", async () => {
  const own = { host: "openrouter.ai", header: "Authorization", value: "Bearer sk-or-v1-" + "b".repeat(64) };
  const [plain, marked] = [own, props].map((secret) => egressPlan({ secrets: [secret], environment: null }).intercepts[0].props);
  assert.equal(plain.openRouter, undefined);
  assert.equal(marked.openRouter, true);
  assert.deepEqual(egressPlan({ secrets: [{ ...own, host: "api.example.invalid", openRouter: true }], environment: null }).intercepts, [], "a marked key for another host is dropped");
  const sent = [];
  const request = new Request("https://openrouter.ai/api/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "any/model" }) });
  await injectFetch(request, plain, async (out) => { sent.push(out); return new Response("ok"); });
  assert.deepEqual(await sent[0].json(), { model: "any/model" });
});

test("the key can be tried before it is used", () => {
  const ask = (host) => askOf("/probe", JSON.stringify({ workspaceId: "w".repeat(32), bot: "closer", model: "deepseek-flash", harness: "claude-code", env: {}, secret: { ...props, host } }));
  assert.equal(ask("openrouter.ai")?.secret.host, "openrouter.ai");
  assert.equal(ask("elsewhere.example.invalid"), null);
});

test("a PDF never leaves, in a message or in a tool's answer, and the rest of the message stays", async () => {
  const pdf = { type: "document", source: { type: "base64", media_type: "application/pdf", data: "UERG" } };
  const text = { type: "text", text: "read this" };
  const { sent } = await send({ messages: [{ role: "user", content: "hi" }, { role: "user", content: [text, pdf, { type: "tool_result", tool_use_id: "t1", content: [pdf, text] }] }] });
  const [first, second] = (await sent[0].json()).messages;
  assert.equal(first.content, "hi");
  assert.equal(JSON.stringify(second).includes("UERG"), false);
  assert.deepEqual(second.content.map((block) => block.type), ["text", "text", "tool_result"]);
  assert.deepEqual(second.content[0], text);
  assert.deepEqual(second.content[2].content[1], text);
});

const picked = { model: "z-ai/glm-5.4", hosts: ["acme/fp8", "beta/us"], private: true };
const routed = async (choice) => {
  const sent = [];
  const request = new Request("https://openrouter.ai/api/v1/messages", { method: "POST", body: JSON.stringify({ model: "anthropic/claude-opus-5.6", messages: [] }) });
  const answer = await injectFetch(request, { ...props, openRouter: choice }, async (out) => { sent.push(out); return new Response("ok"); });
  return { status: answer.status, body: sent.length ? await sent[0].json() : null };
};

test("a card's own model goes out alone, to its hosts, and privately unless nobody offers it so", async () => {
  const provider = { only: picked.hosts, order: picked.hosts, data_collection: "deny" };
  assert.deepEqual((await routed(picked)).body, { messages: [], model: picked.model, provider: { ...provider, zdr: true }, service_tier: "default" });
  assert.equal((await routed({ ...picked, private: undefined })).body.provider.zdr, true, "private unless said otherwise");
  assert.deepEqual((await routed({ ...picked, private: false })).body.provider, provider);
});

test("a choice that can't be read sends nothing, and its key is never injected as an ordinary secret", async () => {
  const secret = { host: "openrouter.ai", header: "Authorization", value: props.value };
  assert.deepEqual(secretsOf({ secrets: [{ ...secret, openRouter: picked }] })[0].openRouter, picked);
  for (const bad of [null, false, {}, { ...picked, hosts: [] }, { ...picked, hosts: ["a b"] }, { ...picked, model: "auto" }, { ...picked, model: "a/b:nitro" }]) {
    assert.deepEqual(await routed(bad), { status: 403, body: null }, JSON.stringify(bad));
    assert.deepEqual(secretsOf({ secrets: [{ ...secret, openRouter: bad }] }), [], JSON.stringify(bad));
  }
  assert.deepEqual(secretsOf({ secrets: [{ ...secret, host: "example.com", openRouter: picked }] }), []);
});

test("a run on it is priced with the run's own prices, cached text included, whatever its models are called", () => {
  const price = { inPerM: 2, outPerM: 10, cachePerM: 0.5, cacheWritePerM: 3 };
  const usage = { input_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 2e6, output_tokens: 1e6 };
  assert.equal(runCost({ model: picked.model, price }, { usage }).costUsd, 16);
  assert.equal(runCost({ model: picked.model, price, coordinator: true }, { usageByModel: { [picked.model]: usage, "claude-haiku-5-5": usage } }).costUsd, 32);
  assert.equal(costSoFar(picked.model, { "claude-haiku-5-5": usage }, price).usd, 16);
  assert.equal(priceIn({ price: { ...price, outPerM: null } }), null);
});

test("a refresh leaves the key as the run started with it, whatever its card says now", () => {
  const going = { harness: "claude-code", injectHosts: ["openrouter.ai", "mcp.example.invalid"], model: picked.model };
  for (const openRouter of [picked, true]) {
    const secrets = [{ host: "openrouter.ai", header: "Authorization", value: props.value, openRouter }, { host: "mcp.example.invalid", header: "Authorization", value: "Bearer fresh" }];
    assert.deepEqual(refreshedInjects(going, { run: { harness: "claude-code", env: {}, secrets } }).map((each) => each.host), ["mcp.example.invalid"]);
  }
});

test("a run's OpenRouter key is replaced only by one of its own kind, and a picked model's never", async () => {
  const answer = (value, openRouter) => ({ run: { harness: "claude-code", env: {}, secrets: [{ host: "openrouter.ai", header: "Authorization", value, ...(openRouter === undefined ? {} : { openRouter }) }] } });
  const swapped = (startedWith, now) => refreshedInjects(
    { harness: "claude-code", injectHosts: ["openrouter.ai"], openRouterKey: openRouterKeyIn(egressPlan(answer("Bearer first", startedWith).run)) },
    answer("Bearer replaced", now),
  ).length === 1;
  // A DeepSeek card's, a picked model's, and an environment's own secret for that host, which holds a run to nothing.
  const kinds = [true, picked, undefined];
  assert.deepEqual(kinds.map((from) => kinds.map((to) => swapped(from, to))), [[true, false, false], [false, false, false], [false, false, true]]);
  for (const file of ["runner.js", "texHelpers.js"]) {
    assert.match(await readFile(new URL(`../src/${file}`, import.meta.url), "utf8"), /openRouterKey: openRouterKeyIn\(plan\),/, file);
  }
});

test("a test of a switch may name a model with a slash", () => {
  const ask = (model) => askOf("/probe", JSON.stringify({ workspaceId: "k17abc123def456ghi789jkl012mno34", bot: "ledger", harness: "claude-code", model, env: {}, secret: { host: "openrouter.ai" } }));
  assert.equal(ask(picked.model)?.model, picked.model);
  assert.equal(ask("z-ai/glm 5.4"), null);
});

test("a coordinator and its helpers take a model named with a slash", () => {
  const same = { small: picked.model, medium: picked.model, large: picked.model };
  const classes = modelClassesOf({}, { harness: "claude-code", model: picked.model, provider: "openrouter", modelOf: () => null });
  assert.deepEqual(classes, same);
  assert.deepEqual(parseModelClasses(JSON.stringify(classes)), same);
  assert.equal(helperModel("small", JSON.stringify(same), "other"), picked.model);
  assert.equal(humanReplyModel({ MODEL: picked.model }), picked.model);
  assert.match(managedHelperNote({ bot: "ledger", name: "helper", harness: "claude-code", model: picked.model, tasks: [], started: "2026-12-27T00:00:00.000Z", ends: "2026-12-27T01:00:00.000Z" }), new RegExp(`model: "?${picked.model}"?`));
  assert.deepEqual(helperCounts({ limit: 2, started: 1, running: 1, peak: 1, failed: 0, models: { [picked.model]: 1 } }).models, { [picked.model]: 1 });
});

test("the runner says it can hold such a key, and keeps a run's price", async () => {
  assert.equal(capabilities.openRouter, true);
  for (const file of ["runner.js", "texHelpers.js"]) {
    const source = await readFile(new URL(`../src/${file}`, import.meta.url), "utf8");
    assert.match(source, /model: run\.model, price: priceIn\(run\),/, file);
  }
  const helpers = await readFile(new URL("../src/texHelpers.js", import.meta.url), "utf8");
  assert.match(helpers, /inject: true, openRouter: true,/);
  assert.match(helpers, /costSoFar\(box\.run\.model, said\.usageByModel, priceIn\(box\.run\)\)/);
});

test("a DeepSeek card on such a key counts at what its companies charge, cached text included, and any other as before", () => {
  // A real run of two hours (2026-12-27): at DeepSeek's own peak rate it counted as $10.89.
  const usage = { input_tokens: 5_375_612, cache_read_input_tokens: 271_452_032, output_tokens: 941_606 };
  const card = { model: "deepseek-flash", coordinator: true };
  const cost = (run) => runCost({ ...run, price: priceIn(run) }, { usage, usageByModel: { "deepseek-flash": usage } }).costUsd;
  assert.equal(cost({ ...card, secrets: [{ host: "github.com" }, props] }), 2.1857);
  assert.equal(cost({ ...card, secrets: [{ ...props, host: "api.deepseek.com", openRouter: undefined }] }), 10.8862);
  const own = { inPerM: 1, outPerM: 1, cachePerM: 1, cacheWritePerM: 1 };
  assert.deepEqual(priceIn({ ...card, price: own, secrets: [props] }), own, "a price the gateway read stands");
  assert.equal(priceIn({ ...card, secrets: [{ ...props, openRouter: { model: "x/y", hosts: ["a"], private: true } }] }), null);
});

test("Flash keeps a common system prefix across CLI turns without changing prompt content", async () => {
  const prefix = "x-anthropic-billing-header: cc_version=2.1.358.ecf; cc_entrypoint=sdk-cli;";
  const marker = (i) => prefix + " cch=a123" + i + "; cc_prompt_id=12345678-1234-1234-1234-12345678901" + i
    + "; cc_turn_origin=sdk; cc_prompt_index=0; cc_turn_index=" + i + ";";
  const block = (text) => ({ type: "text", text });
  const rules = { ...block("Shared rules"), cache_control: { type: "ephemeral" } };
  for (const i of [1, 2]) {
    const messages = [{ role: "user", content: marker(i) }];
    const { sent } = await send({ system: [block(marker(i)), rules, block(marker(1))], messages });
    const out = await sent[0].json();
    assert.deepEqual(out.system, [block(prefix), rules, block(marker(1))]);
    assert.deepEqual(out.messages, messages);
  }
  for (const system of [marker(1), [block(marker(1) + " Keep this.")], [block(prefix)], [rules]]) {
    const { sent } = await send({ system });
    assert.deepEqual((await sent[0].json()).system, system);
  }
});
