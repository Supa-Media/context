/** A bot's DeepSeek runs on an OpenRouter key (`src/openRouter.js`): one model, two companies, and messages alone. */
import assert from "node:assert/strict";
import test from "node:test";

import { egressPlan, injectFetch } from "../src/egressPlan.js";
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
  assert.equal(egressPlan({ secrets: [{ ...own, host: "api.example.invalid", openRouter: true }], environment: null }).intercepts[0].props.openRouter, undefined);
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
