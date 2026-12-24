/**
 * Antigravity falls back to Codex (Dev2, Dec 16, 2026): the card says what the fallback is (`fallbackOf`), the runner
 * says when the card's own harness is resting (`fallback.js`), and the gateway starts what is ready. Fake values only.
 */
import assert from "node:assert/strict";
import test from "node:test";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { FALLBACK_MS, restAfter, restingAt } from "../src/fallback.js";

const { fallbackOf, DEFAULT_FALLBACK_MODEL, modelOf, runSettings, costOf, MODELS } = botRunner;
const AGY = { runs_on: "cloudflare", harness: "antigravity", billing: "subscription", model: "fixture", antigravity_account: "a".repeat(36) };

test("an Antigravity card falls back to Codex on GPT-6.1 Terra unless it says none", () => {
  assert.equal(DEFAULT_FALLBACK_MODEL, "gpt-6.1-terra");
  assert.equal(modelOf(DEFAULT_FALLBACK_MODEL).provider, "openai");
  const backup = fallbackOf(AGY);
  assert.equal(backup.harness, "codex");
  assert.equal(backup.model, "gpt-6.1-terra");
  assert.equal(backup.billing, "subscription");
  assert.equal(fallbackOf({ ...AGY, fallback_model: "gpt-5.5" }).model, "gpt-5.5");
  // A model Codex can't run is never handed to it.
  assert.equal(fallbackOf({ ...AGY, fallback_model: "claude-opus-5-5" }).model, "gpt-6.1-terra");
  assert.equal(fallbackOf({ ...AGY, fallback: "none" }), null);
  assert.equal(fallbackOf({ ...AGY, runs_on: "self-hosted" }), null);
});

test("another harness falls back only when its card asks, and Codex never does", () => {
  const claude = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5" };
  assert.equal(fallbackOf(claude), null);
  assert.equal(fallbackOf({ ...claude, fallback: "codex" }).harness, "codex");
  assert.equal(fallbackOf({ runs_on: "cloudflare", harness: "codex", billing: "subscription", model: "gpt-5.4", fallback: "codex" }), null);
});

test("a Codex card falls back to Claude Code on Claude Haiku only when it says claude", () => {
  const { DEFAULT_CLAUDE_FALLBACK_MODEL } = botRunner;
  assert.equal(DEFAULT_CLAUDE_FALLBACK_MODEL, "claude-haiku-5-5");
  assert.equal(modelOf(DEFAULT_CLAUDE_FALLBACK_MODEL).provider, "anthropic");
  const codex = { runs_on: "cloudflare", harness: "codex", billing: "subscription", model: "gpt-6-luna" };
  for (const fallback of ["claude", "claude-code", " Claude-Haiku "]) {
    const backup = fallbackOf({ ...codex, fallback });
    assert.equal(backup.harness, "claude-code");
    assert.equal(backup.model, "claude-haiku-5-5");
    assert.equal(backup.billing, "subscription");
    assert.equal(backup.runsOn, "cloudflare");
    // The card's own spend settings carry over.
    assert.equal(fallbackOf({ ...codex, fallback, daily_limit: 7 }).dailyLimit, 7);
  }
  assert.equal(fallbackOf({ ...codex, fallback: "claude", fallback_model: "claude-sonnet-5-5" }).model, "claude-sonnet-5-5");
  // A model Claude can't run is never handed to it.
  assert.equal(fallbackOf({ ...codex, fallback: "claude", fallback_model: "gpt-5.5" }).model, "claude-haiku-5-5");
  for (const fallback of [undefined, "none", "codex", "gemini"]) assert.equal(fallbackOf({ ...codex, fallback }), null);
  assert.equal(fallbackOf({ ...codex, fallback: "claude", runs_on: "self-hosted" }), null);
  // Other harnesses don't read `fallback: claude` as a fallback.
  assert.equal(fallbackOf({ runs_on: "cloudflare", harness: "claude-code", billing: "subscription", fallback: "claude" }), null);
  assert.equal(fallbackOf({ ...AGY, fallback: "claude" }), null);
});

test("a failed, timed-out or limited run on the card's own harness rests it; a clean one clears the rest", () => {
  const now = 1000;
  const own = { backup: true };
  assert.equal(restAfter(own, { exit: 1, result: {} }, now), now + FALLBACK_MS);
  assert.equal(restAfter(own, { exit: null, result: {} }, now), now + FALLBACK_MS);
  assert.equal(restAfter(own, { exit: 0, result: { limited: true } }, now), now + FALLBACK_MS);
  assert.equal(restAfter(own, { exit: 0, result: { is_error: true } }, now), now + FALLBACK_MS);
  assert.equal(restAfter(own, { exit: 0, result: {} }, now), 0);
  // A clean model turn whose last inbox read failed did its work.
  assert.equal(restAfter(own, { exit: 75, result: { modelExit: 0 } }, now), 0);
  // A run on the fallback, or a card with none, changes nothing.
  assert.equal(restAfter({ backup: true, fallback: true }, { exit: 1, result: {} }, now), null);
  assert.equal(restAfter({}, { exit: 1, result: {} }, now), null);
  assert.equal(restingAt(now + 1, now), true);
  assert.equal(restingAt(now, now), false);
  assert.equal(restingAt(0, now), false);
});

test("a rate limit on an environment account with healthy peers does not rest the whole harness", () => {
  const now = 1000;
  const pooled = { backup: true, environmentAccount: "account-1", environmentHealthyPeers: true };
  assert.equal(restAfter(pooled, { exit: 0, result: { limited: true } }, now), null);
  assert.equal(restAfter(pooled, { exit: 1, result: { codexFailure: "rate" } }, now), null);
  // Once no healthy peer remains, a rate limit rests the harness so the next run falls back to the next harness.
  const lastAccount = { backup: true, environmentAccount: "account-2", environmentHealthyPeers: false };
  assert.equal(restAfter(lastAccount, { exit: 0, result: { limited: true } }, now), now + FALLBACK_MS);
  // Non-rate-limit failures still rest normally.
  assert.equal(restAfter(pooled, { exit: 1, result: { is_error: true } }, now), now + FALLBACK_MS);
});

test("Claude Opus 5.6 and Sonnet 5.6 are on the model list, priced like 5.5, and a card or Claude fallback can name them", () => {
  const ids = MODELS.map((model) => model.id);
  assert.ok(ids.indexOf("claude-sonnet-5-6") < ids.indexOf("claude-opus-5-5"), "5.6 sits with the Claude models");
  assert.deepEqual(modelOf("claude-opus-5-6"), { id: "claude-opus-5-6", label: "Claude Opus 5.6", provider: "anthropic", inPerM: 4, outPerM: 20 });
  assert.deepEqual(modelOf("claude-sonnet-5-6"), { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", provider: "anthropic", inPerM: 2, outPerM: 10 });
  const claude = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription" };
  assert.equal(runSettings({ ...claude, model: "claude-opus-5-6" }).model, "claude-opus-5-6");
  assert.equal(runSettings({ ...claude, model: "claude-sonnet-5-6" }).model, "claude-sonnet-5-6");
  assert.equal(costOf("claude-opus-5-6", 1e6, 1e6), 24);
  assert.equal(costOf("claude-sonnet-5-6", 1e6, 1e6), 12);
  const codex = { runs_on: "cloudflare", harness: "codex", billing: "subscription", model: "gpt-6.1-terra", fallback: "claude" };
  assert.equal(fallbackOf({ ...codex, fallback_model: "claude-opus-5-6" }).model, "claude-opus-5-6");
  assert.equal(fallbackOf({ ...codex, fallback_model: "claude-sonnet-5-6" }).model, "claude-sonnet-5-6");
});
