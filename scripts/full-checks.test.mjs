// The full set on main (scripts/full-checks.mjs, .github/workflows/full-checks.yml).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { findBase, lastGreen, runJobs, suspects, verdict } from "./full-checks.mjs";

const self = "Every suite ran and passed";
const ok = (name) => ({ name, status: "completed", conclusion: "success" });
const needs = (over = {}) => JSON.stringify({ since: { result: "success" }, ci: { result: "success" }, browser: { result: "success" }, ...over });
const jobs = (...extra) => [ok("What this run covers"), ok("ci / ci / Lint"), ok("browser / required gate (browser)"), { name: self, status: "in_progress", conclusion: null }, ...extra];
const judge = (over = {}) => verdict({ needsJson: needs(), jobs: jobs(), self, ...over });

test("every suite ran: no problem", () => {
  assert.deepEqual(judge(), []);
});

test("a skip that nobody meant is a failure, though GitHub calls the run green", () => {
  for (const name of ["ci / ci / Test Mobile App (1/6)", "ci / ci / inputs.convex-test-shards > 1 && format('Test Convex Backend')", "mcp / Test Gateway", "mcp", "browser / required gate (browser)"]) {
    assert.deepEqual(judge({ jobs: jobs({ name, conclusion: "skipped" }) }), [`${name}: skipped`]);
  }
});

test("the meant skips pass", () => {
  for (const name of ["ci / ci / Test Shared Package", "ci / ci / E2E Tests (Playwright)", "browser / Note editor in WebKit"]) {
    assert.deepEqual(judge({ jobs: jobs({ name, conclusion: "skipped" }) }), []);
  }
});

test("a failed, cancelled or unfinished job fails", () => {
  for (const conclusion of ["failure", "cancelled", "timed_out", null]) {
    assert.equal(judge({ jobs: jobs({ name: "mcp / Test Gateway", conclusion, status: "in_progress" }) }).length, 1);
  }
});

test("a suite that never ran, or is not green, fails", () => {
  assert.deepEqual(judge({ needsJson: needs({ mcp: { result: "success" } }) }), ["mcp: no job of it ran and passed"]);
  assert.ok(judge({ needsJson: needs({ ci: { result: "skipped" } }) }).includes("ci: skipped"));
  assert.equal(judge({ needsJson: "{}" }).length, 1);
  assert.equal(judge({ needsJson: "" }).length, 1);
});

const sha = (c) => c.repeat(40);
const run = (head_sha, over = {}) => ({ head_sha, event: "push", head_branch: "main", conclusion: "success", ...over });

test("the base is the newest green run on main that this commit contains", async () => {
  const runs = [run(sha("a"), { event: "workflow_dispatch" }), run(sha("b"), { head_branch: "x" }), run(sha("c"), { conclusion: "failure" }), run(sha("d")), run(sha("e"))];
  assert.equal(await lastGreen(runs, async () => true), sha("d"));
  assert.equal(await lastGreen(runs, async (at) => at === sha("e")), sha("e"));
  assert.equal(await lastGreen(runs, async () => false), "");
});

const env = { GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", GITHUB_SHA: sha("f"), GITHUB_RUN_ID: "7" };
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

test("findBase asks for this workflow's runs and compares", async () => {
  const asked = [];
  const base = await findBase(env, async (url) => {
    asked.push(url);
    return answer(url.includes("/compare/") ? { status: "ahead" } : { workflow_runs: [run(sha("d"))] });
  });
  assert.equal(base, sha("d"));
  assert.match(asked[0], /workflows\/full-checks\.yml\/runs\?branch=main&event=push&status=success/);
  assert.match(asked[1], new RegExp(`/compare/${sha("d")}\\.\\.\\.${sha("f")}$`));
  await assert.rejects(findBase(env, async () => answer({}, 500)), /HTTP 500/);
});

test("every page of jobs is read, and a short read is an error, not a pass", async () => {
  const all = Array.from({ length: 130 }, (_, i) => ok(`j${i}`));
  const page = (url) => Number(new URL(url).searchParams.get("page"));
  assert.equal((await runJobs(env, async (url) => answer({ total_count: 130, jobs: all.slice((page(url) - 1) * 100, page(url) * 100) }))).length, 130);
  await assert.rejects(runJobs(env, async () => answer({ total_count: 130, jobs: all.slice(0, 40) })), /read 40 of/);
});

test("a red run names the merges since the last green one", async () => {
  const commits = [{ sha: sha("1"), commit: { message: "First (#1)\n\nbody" } }, { sha: sha("2"), commit: { message: "Second (#2)" } }];
  const text = await suspects({ ...env, BASE: sha("d") }, async () => answer({ commits, total_commits: 2 }));
  assert.match(text, /\(2\):\n\n- 2222222 Second \(#2\)\n- 1111111 First \(#1\)$/);
  assert.match(await suspects({ ...env, BASE: "" }), /any recent merge/);
});

test("the workflow runs once for a group of merges, and its verdict can't be skipped", () => {
  const text = readFileSync(new URL("../.github/workflows/full-checks.yml", import.meta.url), "utf8");
  assert.match(text, /concurrency:\n  group: full-checks-\$\{\{ github\.ref \}\}\n  cancel-in-progress: false/);
  assert.match(text, new RegExp(`name: ${self}\\n    needs: .*\\n    if: \\$\\{\\{ always\\(\\) \\}\\}`));
});
