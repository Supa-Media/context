import test from "node:test";
import assert from "node:assert/strict";
import { codexQuotaDenied, quotaDenied, quotaRevision, watchQuota } from "../src/providerQuota.js";

test("only the provider's rejected plan window on a Messages 429 can trigger a switch", () => {
  const request = new Request("https://api.anthropic.com/v1/messages?beta=true", { method: "POST" });
  const response = (status, claim, verdict = "rejected") =>
    new Response("You've hit your weekly limit", {
      status,
      headers: {
        "anthropic-ratelimit-unified-status": verdict,
        "anthropic-ratelimit-unified-representative-claim": claim,
      },
    });
  for (const claim of ["seven_day", "five_hour"]) assert.ok(quotaDenied(request, response(429, claim)));
  for (const other of [
    response(401, "seven_day"),
    response(500, "seven_day"),
    response(429, "requests"),
    response(429, "seven_day", "allowed_warning"),
    new Response("weekly limit", { status: 429 }),
  ]) {
    assert.equal(quotaDenied(request, other), false);
  }
  assert.equal(
    quotaDenied(new Request("https://example.org/v1/messages", { method: "POST" }), response(429, "five_hour")),
    false,
  );
});

test("a denial belongs to one failed Claude run with a standby, never a stale retry", () => {
  const plan = { intercepts: [{ kind: "inject", host: "api.anthropic.com", props: { header: "Authorization" } }] };
  const run = { harness: "claude-code" };
  const who = { workspaceId: "ws", bot: "ledger" };
  assert.equal(watchQuota(plan, run, who), null);
  run.claudeRevision = "demo";
  run.quotaWatch = watchQuota(plan, run, who);
  const { nonce, name } = plan.intercepts[0].props.quotaWatch;
  assert.equal(name, "ws:ledger");
  assert.equal(quotaRevision(run, nonce, 1, { modelExit: 1 }), "demo");
  assert.equal(quotaRevision(run, "stale", 1, { modelExit: 1 }), null);
  for (const exit of [0, 75, 124, null]) assert.equal(quotaRevision(run, nonce, exit, { modelExit: 1 }), null);
  assert.equal(quotaRevision(run, nonce, 1, { modelExit: 1, maxTurns: true }), null);
  assert.equal(quotaRevision(run, nonce, 1, { modelExit: 0 }), null);
});

test("Codex failover requires a quota code and preserves the body for the CLI", async () => {
  const request = new Request("https://chatgpt.com/backend-api/codex/responses", { method: "POST" });
  const denied = Response.json({ error: { type: "usage_limit_reached" } }, { status: 429 });
  assert.equal(await codexQuotaDenied(request, denied), true);
  assert.equal((await denied.json()).error.type, "usage_limit_reached");
  assert.equal(
    await codexQuotaDenied(request, Response.json({ error: { type: "rate_limit_exceeded" } }, { status: 429 })),
    false,
  );
  assert.equal(
    await codexQuotaDenied(request, Response.json({ error: { type: "usage_limit_reached" } }, { status: 400 })),
    false,
  );
});
