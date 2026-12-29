/**
 * SUPA-520: BOT_LEAVE_FULL_RUNS is the runner Worker's own setting. Only "1" turns it on, anything else or absent is
 * "0", and it wins over any value in the bot's environment note or the run's own env.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { runEnvOf } from "../src/scripts.js";

test("SUPA-520: BOT_LEAVE_FULL_RUNS is on only for the runner var exactly '1'", () => {
  for (const worker of [
    undefined,
    {},
    { BOT_LEAVE_FULL_RUNS: "0" },
    { BOT_LEAVE_FULL_RUNS: "1" },
    { BOT_LEAVE_FULL_RUNS: "true" },
    { BOT_LEAVE_FULL_RUNS: " 1" },
    { BOT_LEAVE_FULL_RUNS: "on" },
    { BOT_LEAVE_FULL_RUNS: "" },
  ]) {
    const want = worker?.BOT_LEAVE_FULL_RUNS === "1" ? "1" : "0";
    assert.equal(runEnvOf({ harness: "claude-code" }, {}, worker).BOT_LEAVE_FULL_RUNS, want, JSON.stringify(worker ?? null));
  }
});

test("SUPA-520: the runner switch overrides a note or run value in both directions", () => {
  const note = (value) => ({ harness: "claude-code", environment: { variables: { BOT_LEAVE_FULL_RUNS: value } } });
  assert.equal(runEnvOf(note("1"), {}, { BOT_LEAVE_FULL_RUNS: "0" }).BOT_LEAVE_FULL_RUNS, "0", "runner 0 beats note 1");
  assert.equal(runEnvOf(note("1"), {}, {}).BOT_LEAVE_FULL_RUNS, "0", "absent runner beats note 1");
  assert.equal(runEnvOf(note("0"), {}, { BOT_LEAVE_FULL_RUNS: "1" }).BOT_LEAVE_FULL_RUNS, "1", "runner 1 beats note 0");
  assert.equal(
    runEnvOf({ harness: "claude-code", env: { BOT_LEAVE_FULL_RUNS: "1" } }, {}, {}).BOT_LEAVE_FULL_RUNS,
    "0",
    "absent runner beats the run's own env",
  );
});
