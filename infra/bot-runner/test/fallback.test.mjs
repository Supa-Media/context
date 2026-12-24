/**
 * Antigravity falls back to Codex (Dev2, Dec 16, 2026): the card says what the fallback is (`fallbackOf`), the runner
 * says when the card's own harness is resting (`fallback.js`), and the gateway starts what is ready. Fake values only.
 */
import assert from "node:assert/strict";
import test from "node:test";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { FALLBACK_MS, fallbackAsk, movesOn, refreshAsk, rest, restAfter, restAfterRun, restingAt } from "../src/fallback.js";

const { fallbackOf, fallbacksOf, DEFAULT_FALLBACK_MODEL, modelOf, runSettings, costOf, MODELS } = botRunner;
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

test("a Codex card falls back to Claude Code only when it says claude, on Haiku only when it says that", () => {
  const codex = { runs_on: "cloudflare", harness: "codex", billing: "subscription", model: "gpt-6-luna" };
  for (const fallback of ["claude", "claude-code", " Claude-Haiku "]) {
    const backup = fallbackOf({ ...codex, fallback });
    assert.equal(backup.harness, "claude-code");
    assert.equal(backup.model, fallback === " Claude-Haiku " ? "claude-haiku-5-5" : "claude-sonnet-5-5");
    assert.equal(backup.billing, "subscription");
    assert.equal(backup.runsOn, "cloudflare");
    // The card's own spend settings carry over.
    assert.equal(fallbackOf({ ...codex, fallback, daily_limit: 7 }).dailyLimit, 7);
  }
  assert.equal(fallbackOf({ ...codex, fallback: "claude", fallback_model: "claude-sonnet-5-5" }).model, "claude-sonnet-5-5");
  // A model Claude can't run is never handed to it.
  assert.equal(fallbackOf({ ...codex, fallback: "claude", fallback_model: "gpt-5.5" }).model, "claude-sonnet-5-5");
  // Its own Claude model, when the card has one, and Opus for a card on a large model.
  assert.equal(fallbackOf({ ...codex, fallback: "claude", claude_model: "claude-opus-5-6" }).model, "claude-opus-5-6");
  assert.equal(fallbackOf({ ...codex, fallback: "claude", claude_model: "gpt-5.5", model: "gpt-6.3-astra" }).model, "claude-opus-5-5");
  assert.equal(fallbacksOf({ ...codex, fallbacks: ["claude"], claude_model: "claude-opus-5-6" })[0].model, "claude-opus-5-6");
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

/** The Durable Object's storage, as `fallback.js` uses it. */
function memory(seed = {}) {
  const data = new Map(Object.entries(seed));
  return { get: async (key) => data.get(key), put: async (key, value) => void data.set(key, value), data };
}

test("each sign-in rests by itself, a backup's too, and is asked for again when its rest ends", async () => {
  const storage = memory();
  const now = 1000;
  const limited = { exit: 1, result: { limited: true } };
  assert.deepEqual(await fallbackAsk(storage, now), {});
  assert.equal(await restAfterRun(storage, { step: "claude-code/own", more: true }, limited, now), true);
  // A backup that hits its limit hands on too: it used to be started again and again.
  assert.equal(await restAfterRun(storage, { step: "codex/account-1", more: true, fallback: true }, limited, now + 5), true);
  assert.deepEqual(await fallbackAsk(storage, now + 6), { resting: ["claude-code/own", "codex/account-1"] });
  // Nothing after it: it rests, but the run is not handed on.
  assert.equal(await restAfterRun(storage, { step: "codex/account-2", more: false }, { exit: 1, result: {} }, now + 6), false);
  // The first one's rest is over: the next start passes over the others only.
  assert.deepEqual(await fallbackAsk(storage, now + FALLBACK_MS), { resting: ["codex/account-1", "codex/account-2"] });
  // A clean run ends its own rest and drops the ones that are over.
  await restAfterRun(storage, { step: "codex/account-1" }, { exit: 0, result: {} }, now + FALLBACK_MS);
  assert.deepEqual(Object.keys(storage.data.get("rests")), ["codex/account-2"]);
});

test("a run someone stopped rests nothing, and one that can't launch rests its own step", async () => {
  const storage = memory();
  assert.equal(await restAfterRun(storage, { step: "claude-code/own", more: true }, { exit: null, result: {}, stopped: true }), false);
  assert.deepEqual(await fallbackAsk(storage), {});
  await rest(storage, { step: "claude-code/own" });
  assert.deepEqual(await fallbackAsk(storage), { resting: ["claude-code/own"] });
  assert.equal(storage.data.has("fallbackUntil"), false);
});

test("a gateway that names no step keeps the one rest it had, and a refresh asks for the run's own sign-in", async () => {
  const storage = memory();
  assert.equal(await restAfterRun(storage, { backup: true }, { exit: 1, result: {} }), true);
  assert.deepEqual(await fallbackAsk(storage), { fallback: true });
  assert.deepEqual(refreshAsk({ step: "codex/account-1", fallback: true }), { fallback: true, step: "codex/account-1" });
  assert.deepEqual(refreshAsk({ step: null }), {});
  assert.deepEqual(refreshAsk({ step: "a b/own" }), {});
  // Only a limit moves on at once; another failure waits its usual time.
  assert.equal(movesOn({ step: "claude-code/own", more: true }, { limited: true }), true);
  assert.equal(movesOn({ step: "claude-code/own", more: false }, { limited: true }), false);
  assert.equal(movesOn({ step: "claude-code/own", more: true }, { is_error: true }), false);
  assert.equal(movesOn({ environmentHealthyPeers: true }, { codexFailure: "rate" }), true);
});
