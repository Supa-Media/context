/** A bot's DeepSeek runs on an OpenRouter key (`src/openRouter.js`): one model, two companies, and messages alone. */
import assert from "node:assert/strict";
import test from "node:test";

import { injectFetch } from "../src/egressPlan.js";
import { OPENROUTER_MODEL } from "../src/openRouter.js";

const props = { host: "openrouter.ai", header: "Authorization", value: "Bearer sk-or-v1-" + "a".repeat(64) };
const send = async (body, { path = "/api/v1/messages?beta=true", method = "POST" } = {}) => {
  const sent = [];
  const request = new Request(`https://openrouter.ai${path}`, {
    method, headers: { authorization: "Bearer placeholder-injected", "content-type": "application/json", "anthropic-version": "2023-06-01" },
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
  assert.equal(sent[0].redirect, "manual");
  assert.deepEqual(await sent[0].json(), {
    model: "deepseek/deepseek-v4.1-flash-1214", messages, stream: true,
    provider: { only: ["pareto-inference/fp8", "coreweave/fp8"], order: ["pareto-inference/fp8", "coreweave/fp8"], data_collection: "deny", zdr: true },
  });
});

test("whatever the box asks for, no other model, company or paid extra is reached", async () => {
  for (const model of ["claude-haiku-5-5", "anthropic/claude-opus-5.6", "deepseek/deepseek-v4.1-flash-1214:tee", undefined]) {
    const { sent } = await send({ model, models: ["anthropic/claude-opus-5.6"], route: "fallback", preset: "x", plugins: [{ id: "web" }], provider: { only: ["deepseek"] }, messages: [] });
    const body = await sent[0].json();
    assert.equal(body.model, OPENROUTER_MODEL);
    assert.deepEqual(body.provider.only, ["pareto-inference/fp8", "coreweave/fp8"]);
    assert.deepEqual(Object.keys(body).sort(), ["messages", "model", "provider"]);
  }
});

test("V4 Pro, a body that isn't JSON, and anything but messages are refused before the key is sent", async () => {
  for (const [body, options, status] of [
    [{ model: "deepseek-v4-pro", messages: [] }, {}, 400],
    ["not json", {}, 400],
    ["[]", {}, 400],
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
