/**
 * A finishing run never hangs its alarm (`src/within.js`): Workhorse, 2026-12-17, stayed "running" for over half an
 * hour after its model was stopped, because a step of the finish waited on a container or gateway that never answered.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { SNAPSHOT_MS, STEP_MS, within } from "../src/within.js";

test("within: a step that never answers is refused after its bound, and an answer in time passes through", async () => {
  await assert.rejects(within(new Promise(() => {}), 20, "transcript"), /transcript timed out/);
  assert.equal(await within(Promise.resolve(7), 20), 7);
  await assert.rejects(within(Promise.reject(new Error("refused")), 20), /refused/);
});

test("within: every bounded step of a finish fits well inside a Durable Object alarm's 15 minutes", () => {
  // leftover, prepare, result, transcript read, transcript save (fetch + body), sweep, end (fetch + body), destroy.
  const worst = 9 * STEP_MS + SNAPSHOT_MS;
  assert.ok(worst < 15 * 60_000, `finish could take ${worst} ms`);
});

test("within: the runner's finish path and the kept workspace bound every container and gateway wait", () => {
  const runner = readFileSync(new URL("../src/runner.js", import.meta.url), "utf8");
  const finish = runner.slice(runner.indexOf("  async poll() {"), runner.indexOf("  // Sign-in and probes"));
  assert.ok(finish.length > 1000);
  // Each exec in poll, finish, transcript and endRun is wrapped; an unwrapped `await (await container.exec(` is not.
  assert.doesNotMatch(finish, /await \(await (this\.ctx\.)?container\.exec\(/);
  assert.doesNotMatch(finish, /await process\.output\(\)/);
  for (const step of ["poll", "leftover", "prepare", "result", "transcript", "destroy", "gateway"]) {
    assert.match(finish, new RegExp(`"${step}"\\)`), `${step} is not bounded`);
  }
  const workspace = readFileSync(new URL("../src/workspace.js", import.meta.url), "utf8");
  assert.match(workspace, /within\(container\.snapshotContainer\(\{\}\), SNAPSHOT_MS, "snapshot"\)/);
  assert.match(workspace, /"sweep"\)/);
});

test("a failed step in the box is logged as one fixed word, never the error's text", async () => {
  const { whyFailed } = await import("../src/within.js");
  const late = await within(new Promise(() => {}), 1, "signals").catch((error) => error);
  assert.equal(whyFailed(late), "timeout");
  assert.equal(whyFailed(new Error("The box packed no threads")), "refused");
  assert.equal(whyFailed(new Error("exec failed: node -e secret")), "unreachable");
  assert.equal(whyFailed(undefined), "unreachable");
});
