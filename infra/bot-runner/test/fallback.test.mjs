/**
 * Antigravity falls back to Codex (Dev2, Dec 16, 2026): the card says what the fallback is (`fallbackOf`), the runner
 * says when the card's own harness is resting (`fallback.js`), and the gateway starts what is ready. Fake values only.
 */
import assert from "node:assert/strict";
import test from "node:test";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { FALLBACK_MS, restAfter, restingAt } from "../src/fallback.js";

const { fallbackOf, DEFAULT_FALLBACK_MODEL, modelOf } = botRunner;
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
