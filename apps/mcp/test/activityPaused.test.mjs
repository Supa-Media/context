/**
 * `activity.md` writes are paused unless `CONTEXT_ACTIVITY_NOTE=on` (`src/activity/record.js`,
 * `projects/context-mcp-memory`, 2026-12-05). Production sets nothing, so it is paused there; the suite sets it on.
 * Sabotage record (temporary local edit, reverted): the flag read as always false; the paused check fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const probe = (value) => {
  const env = { ...process.env };
  delete env.CONTEXT_ACTIVITY_NOTE;
  if (value !== undefined) env.CONTEXT_ACTIVITY_NOTE = value;
  const run = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", "--import", "./test/tsRegister.mjs", "--input-type=module", "-e", 'const m = await import("./src/activity/record.js"); console.log(String(m.ACTIVITY_NOTE_PAUSED));'], { cwd: new URL("..", import.meta.url), env, encoding: "utf8" });
  return run.stdout.trim().split("\n").at(-1);
};

test("activity.md is paused with nothing set, and written when the flag is on", () => {
  assert.equal(probe(undefined), "true");
  assert.equal(probe("on"), "false");
});
