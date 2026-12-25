// The full run on main, and that anything short of it stops a release.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MAIN_CHECKS, judgeMain } from "./main-checks.mjs";

const SHA = "a".repeat(40);
const run = (file, change = {}) => ({ path: `.github/workflows/${file}`, head_sha: SHA, head_branch: "main", event: "push", status: "completed", conclusion: "success", html_url: `https://example.com/${file}`, ...change });
const green = Object.keys(MAIN_CHECKS).map((file) => run(file));

test("every workflow green on the commit is ready", () => {
  assert.deepEqual(judgeMain(green, SHA), { ok: true, url: "https://example.com/ci.yml", missing: [] });
});

test("any one workflow red, cancelled, skipped, running, missing or from elsewhere holds the commit", () => {
  for (const file of Object.keys(MAIN_CHECKS)) {
    const others = green.filter((each) => each !== green.find((one) => one.path.endsWith(`/${file}`)));
    for (const change of [{ conclusion: "failure" }, { conclusion: "cancelled" }, { conclusion: "skipped" }, { conclusion: "timed_out" }, { status: "in_progress", conclusion: null }, { event: "pull_request" }, { head_branch: "feature" }, { head_sha: "b".repeat(40) }]) {
      const { ok, missing } = judgeMain([run(file, change), ...others], SHA);
      assert.equal(ok, false, `${file} ${JSON.stringify(change)}`);
      assert.equal(missing.length, 1);
      assert.ok(missing[0].startsWith(MAIN_CHECKS[file]));
    }
    assert.equal(judgeMain(others, SHA).ok, false, `${file} never ran`);
  }
  assert.equal(judgeMain([], SHA).ok, false);
  assert.equal(judgeMain(undefined, SHA).ok, false);
});

test("the newest run counts: a red one is not hidden by an older green one", () => {
  assert.equal(judgeMain([run("mcp.yml", { conclusion: "failure" }), ...green], SHA).ok, false);
  assert.equal(judgeMain([run("mcp.yml"), run("mcp.yml", { conclusion: "failure" }), ...green], SHA).ok, true);
});

test("the names are the workflows' own, and production wakes on every one of them", () => {
  const workflow = (file) => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
  for (const [file, name] of Object.entries(MAIN_CHECKS)) assert.match(workflow(file), new RegExp(`^name: ${name}$`, "m"), file);
  const listed = JSON.parse(/\n {4}workflows: (\[.*\])\n/.exec(workflow("promote-production.yml"))[1]);
  assert.deepEqual(listed.sort(), Object.values(MAIN_CHECKS).sort());
});
