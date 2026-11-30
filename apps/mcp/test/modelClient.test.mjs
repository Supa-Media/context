/**
 * CONTEXT'S OWN MODEL CLIENT (`src/models/client.js`): the sharing judge and
 * meeting summaries call models through it, not through Tex's road.
 *
 * ## Sabotage record
 *
 * Applied, file run, named check observed failing, reverted.
 *
 *  1. `cf-aig-collect-log` dropped from the headers. → `every attempt keeps the
 *     call out of the gateway's log` fails.
 *  2. The credit rest not consulted (`payerSkipped` skipped). → `a payer the
 *     shared rest marks spent is skipped` fails.
 *  3. Provider text copied into the error. → `an error never carries the
 *     provider's words` fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MODEL, askModel, gatewayMetadata, isGatewayModel, modelBody, modelConfig, todayLine } from "../src/models/client.js";
import { createCreditCache, noteCreditSpent } from "../../../packages/shared/src/models/creditRest.cjs";

const ENV = { AI_GATEWAY_ACCOUNT_ID: "0".repeat(32), AI_GATEWAY_ID: "fake-gateway", AI_GATEWAY_TOKEN: "t".repeat(40), AI_GATEWAY_KEY_ALIASES: "first-key,second-key", ANTHROPIC_CREDIT_KEY: "k".repeat(40) };
const NOW = Date.parse("2026-11-09T14:25:00Z");
const OK = { content: [{ type: "tool_use", id: "t1", name: "verdict", input: { reason: "yes", allow: true } }], usage: { input_tokens: 10, output_tokens: 3 } };

function fakeFetch(statuses, body = OK) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const status = statuses[Math.min(calls.length - 1, statuses.length - 1)];
    const text = status === 200 ? JSON.stringify(body) : JSON.stringify({ error: { message: "secret prompt words echoed back" } });
    return new Response(text, { status });
  };
  return { calls, fetchImpl };
}

const call = { model: DEFAULT_MODEL, system: "judge", user: "the words", tools: [{ name: "verdict", description: "d", inputSchema: { type: "object" } }], toolChoice: "verdict", maxTokens: 1024, effort: "low" };
const opts = (fetchImpl, extra = {}) => ({ fetchImpl, now: () => NOW, wait: async () => {}, creditStore: null, creditCache: createCreditCache(), ...extra });

test("no gateway configured means no client, and a malformed id is no gateway", () => {
  assert.equal(modelConfig({}), null);
  assert.equal(modelConfig({ ...ENV, AI_GATEWAY_ACCOUNT_ID: "not-an-id" }), null);
  assert.equal(modelConfig({ ...ENV, AI_GATEWAY_TOKEN: "short" }), null);
  const config = modelConfig(ENV);
  assert.equal(config.url, `https://gateway.ai.cloudflare.com/v1/${"0".repeat(32)}/fake-gateway/anthropic/v1/messages`);
  assert.deepEqual(config.keyAliases, ["first-key", "second-key"]);
});

test("only Claude models through the gateway, and labels are ids only", async () => {
  assert.equal(isGatewayModel("anthropic/claude-haiku-5-5"), true);
  assert.equal(isGatewayModel("@cf/some/model"), false);
  await assert.rejects(askModel({ ...call, model: "openai/gpt" }, modelConfig(ENV), opts(fakeFetch([200]).fetchImpl)), /model not allowed/);
  assert.deepEqual(gatewayMetadata({ feature: "egress-judge", bad: "has spaces" }), { feature: "egress-judge" });
});

test("the body: forced tool, five-minute marks, effort, and the day in front of the words", () => {
  const body = modelBody(call, { now: NOW });
  assert.equal(body.model, "claude-haiku-5-5");
  assert.equal(body.max_tokens, 1024);
  assert.deepEqual(body.tool_choice, { type: "tool", name: "verdict" });
  assert.deepEqual(body.output_config, { effort: "low" });
  assert.deepEqual(body.system, [{ type: "text", text: "judge", cache_control: { type: "ephemeral" } }]);
  assert.deepEqual(body.tools[0].cache_control, { type: "ephemeral" });
  assert.equal(body.messages[0].content[0].text, `${todayLine(NOW)}\n\nthe words`);
  assert.match(todayLine(NOW), /^It is now Monday, November 9, 2026, 9:25 am \(America\/New_York\) where they are\./);
});

test("every attempt keeps the call out of the gateway's log, and a stored key is named, never sent", async () => {
  const { calls, fetchImpl } = fakeFetch([200]);
  const answer = await askModel(call, modelConfig(ENV), opts(fetchImpl, { metadata: { feature: "egress-judge" } }));
  assert.equal(answer.toolCalls[0].args.allow, true);
  assert.equal(answer.paidBy, "credit");
  assert.equal(answer.payer, "alias:first-key");
  assert.equal(calls[0].headers["cf-aig-collect-log"], "false");
  assert.equal(calls[0].headers["cf-aig-byok-alias"], "first-key");
  assert.equal(calls[0].headers["x-api-key"], undefined);
  assert.deepEqual(JSON.parse(calls[0].headers["cf-aig-metadata"]), { feature: "egress-judge", payer: "first-key" });
});

test("a spent key rests and the next payer pays; then the plan key, then Unified Billing", async () => {
  const { calls, fetchImpl } = fakeFetch([400, 401, 402, 200]);
  const creditCache = createCreditCache();
  // The first 400 says nothing about credit, so an alias is just refused; 401 refuses the second; 402 rests the plan.
  const answer = await askModel(call, modelConfig(ENV), opts(fetchImpl, { creditCache }));
  assert.equal(answer.paidBy, "cloudflare");
  assert.equal(calls.length, 4);
  assert.equal(calls[2].headers["x-api-key"], "k".repeat(40));
  assert.equal(calls[3].headers["x-api-key"], undefined);
  assert.equal(calls[3].headers["cf-aig-byok-alias"], undefined);
  assert.ok((creditCache.until.get("plan") ?? 0) > NOW, "the plan's credit rests");
});

test("a payer the shared rest marks spent is skipped", async () => {
  const creditCache = createCreditCache();
  await noteCreditSpent("alias:first-key", NOW + 60_000, { store: null, cache: creditCache });
  const { calls, fetchImpl } = fakeFetch([200]);
  const answer = await askModel(call, modelConfig(ENV), opts(fetchImpl, { creditCache }));
  assert.equal(answer.payer, "alias:second-key");
  assert.equal(calls.length, 1);
});

test("an error never carries the provider's words, and a busy provider is asked once more", async () => {
  const busy = fakeFetch([529, 500]);
  const config = { ...modelConfig(ENV), keyAliases: [], creditKey: null };
  await assert.rejects(askModel(call, config, opts(busy.fetchImpl)), (error) => error.message === "model provider: status 500" && !/secret/.test(error.message));
  assert.equal(busy.calls.length, 2);
});
