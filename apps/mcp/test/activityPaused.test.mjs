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

/*
  While the writes are paused, the note stops growing and nothing a reader sees says so: an empty context answers
  "(no activity recorded yet — this context's activity file appears once something changes)", which is now untrue —
  things change, and the file never appears. The audit keeps every change (`record_audit` runs before the pause), so
  the honest answer names where they are.
*/
const reading = async (store, flag) => {
  const had = process.env.CONTEXT_ACTIVITY_NOTE;
  if (flag === undefined) delete process.env.CONTEXT_ACTIVITY_NOTE;
  else process.env.CONTEXT_ACTIVITY_NOTE = flag;
  try {
    const { toolReadActivity } = await import("../src/activity/readActivity.js");
    return String((await toolReadActivity(store, "private", null, null, {}))?.content?.[0]?.text ?? "");
  } finally {
    if (had === undefined) delete process.env.CONTEXT_ACTIVITY_NOTE;
    else process.env.CONTEXT_ACTIVITY_NOTE = had;
  }
};
const paused = (store) => reading(store, undefined);
const written = (store) => reading(store, "on");

test("a paused context's activity read says so, and names the record that still has every change", async () => {
  const text = await paused({ get: async () => null });
  assert.match(text, /paused/i, text);
  assert.match(text, /list_changes/, text);
});

/*
  And the case the notice must NOT appear in: writes on, nothing to say. Pinned because the first sabotage run of the
  notice-always-shown kind caught nothing -- the suite runs with the flag on, and no test read that answer's words.
*/
test("with the writes on, the answer is the one it always was", async () => {
  const empty = await written({ get: async () => null });
  assert.match(empty, /no activity recorded yet/);
  assert.doesNotMatch(empty, /paused/i);
  const { renderFile } = await import("../../../packages/shared/src/activity.cjs");
  const note = renderFile([{ at: "2026-12-05T23:00:00.000Z", kind: "revised", paths: ["notes/a.md"], n: 1, vis: "private", by: "@kemi", via: "Claude", note: null }], "");
  const lines = await written({ get: async (key) => (String(key).endsWith("activity.md") ? { text: async () => note } : null) });
  assert.match(lines, /2026-12-05T23:00:00/);
  assert.doesNotMatch(lines, /paused/i);
});

test("a paused context's lines are answered with the same notice, so the last one is not read as now", async () => {
  // One line of `activity.md`, rendered by the file's own writer so this reads what the real note holds.
  const { renderFile } = await import("../../../packages/shared/src/activity.cjs");
  const note = renderFile([{ at: "2026-12-05T23:00:00.000Z", kind: "revised", paths: ["notes/a.md"], n: 1, vis: "private", by: "@kemi", via: "Claude", note: null }], "");
  const text = await paused({ get: async (key) => (String(key).endsWith("activity.md") ? { text: async () => note } : null) });
  assert.match(text, /paused/i, text);
  assert.match(text, /2026-12-05T23:00:00/, "the lines it does have are still answered");
});
