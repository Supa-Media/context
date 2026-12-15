import { test } from "node:test";
import assert from "node:assert/strict";
import shared from "../../../packages/shared/src/botRunner.cjs";
import { EVENT_READERS } from "../src/transcript.js";
import { runCommand } from "../src/scripts.js";
import { injectFetch } from "../src/egressPlan.js";

test("Codex cards use OpenAI, never fall through to Claude or unpriced models", () => {
  const card = { runs_on: "cloudflare", harness: "codex", billing: "subscription", model: "gpt-5.4" };
  assert.ok(shared.runsOnCloudflare(card));
  assert.equal(shared.runSettings(card).model, card.model);
  assert.equal(shared.costOf("gpt-6.3-astra", 1000000, 1000000), 48);
  assert.equal(shared.runSettings({ ...card, model: "gpt-6.3-astra" }).model, "gpt-6.3-astra");
  assert.ok(shared.costOf(card.model, 100000, 100000) > 0);
  assert.equal(shared.runsOnCloudflare({ ...card, model: "unknown" }), false);
  assert.equal(shared.runsOnCloudflare({ ...card, billing: "anthropic-key" }), false);
  assert.match(runCommand("codex")[2], /codex exec/);
  assert.doesNotMatch(runCommand("codex")[2], /claude -p/);
});
test("Codex transcript excludes private reasoning and arguments", () => {
  const events = EVENT_READERS.codex(
    ["reasoning", "agent_message", "mcp_tool_call"]
      .map((type) =>
        JSON.stringify({
          type: "item.completed",
          item: { type, text: type === "reasoning" ? "private" : "answer", tool: "fetch", arguments: "private" },
        }),
      )
      .join("\n"),
  );
  assert.equal(events.length, 2);
  assert.doesNotMatch(JSON.stringify(events), /private/);
});
test("Codex credential limited to model calls", async () => {
  const props = { host: "chatgpt.com", header: "Authorization", value: "Bearer test", codexAccount: "demo", route:"us" };
  const call = (path, method) =>
    injectFetch(new Request("https://chatgpt.com" + path, { method }), props, (req) => new Response(req.headers.get("chatgpt-account-id")));
  const discovery = await (await call("/backend-api/wham/accounts/check","GET")).json();
  assert.deepEqual(discovery.accounts,[{id:"injected",workspace_backend_origin:"https://chatgpt.com",account_routing_override:"us"}]);
  assert.equal((await call("/backend-api/me", "GET")).status, 403);
  assert.equal(await (await call("/backend-api/codex/responses", "POST")).text(), "demo");
});
