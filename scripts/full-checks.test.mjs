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

test("a red session hook, web budget or Mac machine-runner test does not hold the deploy", () => {
  const red = (name, conclusion = "failure") => ({ name, status: "completed", conclusion });
  const base = { since: { result: "success" }, ci: { result: "success" }, browser: { result: "success" }, cli: { result: "success" }, "web-budget": { result: "success" }, "machine-runner": { result: "success" } };
  const passing = [ok("cli / Test Session Hook"), ok("cli / CLI dependencies stay reviewed"), ok("web-budget / Web first load within budget"), ok("machine-runner / Test (ubuntu-latest)"), ok("machine-runner / Test (macos-latest)"), ok("machine-runner / End to end (a VM as a mail-only device)")];
  const withJobs = (over) => verdict({ needsJson: JSON.stringify(base), jobs: jobs(...passing.filter((j) => !(j.name in over)), ...Object.entries(over).map(([name, c]) => red(name, c))), self });
  assert.deepEqual(withJobs({}), []);
  assert.deepEqual(withJobs({ "cli / Test Session Hook": "failure" }), []);
  assert.deepEqual(withJobs({ "cli / CLI dependencies stay reviewed": "timed_out" }), []);
  assert.deepEqual(withJobs({ "web-budget / Web first load within budget": "failure" }), []);
  assert.deepEqual(withJobs({ "machine-runner / Test (macos-latest)": "failure" }), []);
  assert.deepEqual(withJobs({ "machine-runner / Test (macos-latest)": "timed_out" }), []);
  // Both jobs of a suite that does not hold, red at once.
  assert.deepEqual(withJobs({ "cli / Test Session Hook": "failure", "cli / CLI dependencies stay reviewed": "failure" }), []);
  // The called suite reading as failed is let through too, for those two suites only.
  assert.deepEqual(verdict({ needsJson: JSON.stringify({ ...base, cli: { result: "failure" }, "web-budget": { result: "failure" } }), jobs: jobs(...passing.map((j) => (j.name.startsWith("cli / ") || j.name.startsWith("web-budget / ") ? red(j.name) : j))), self }), []);
});

test("the Linux machine-runner tests, its end-to-end run, and any other suite still hold the deploy", () => {
  const red = (name, conclusion = "failure") => ({ name, status: "completed", conclusion });
  for (const name of ["machine-runner / Test (ubuntu-latest)", "machine-runner / End to end (a VM as a mail-only device)", "mcp / Test Gateway"]) {
    const problems = verdict({ needsJson: needs(), jobs: jobs(red(name)), self });
    assert.deepEqual(problems, [name + ": failure"], name);
  }
  // Cancelled or skipped is not a red test: it still fails, even for a job that does not hold.
  for (const conclusion of ["cancelled", "skipped"]) {
    assert.equal(verdict({ needsJson: needs(), jobs: jobs(red("machine-runner / Test (macos-latest)", conclusion), ok("machine-runner / Test (ubuntu-latest)")), self }).length, 1, conclusion);
    assert.equal(verdict({ needsJson: needs(), jobs: jobs(red("cli / Test Session Hook", conclusion)), self }).length, 1, conclusion);
  }
  // A suite that does not hold and never ran is still a failure.
  assert.deepEqual(verdict({ needsJson: needs({ cli: { result: "success" } }), jobs: jobs(), self }), ["cli: no job of it ran"]);
  assert.ok(verdict({ needsJson: needs({ cli: { result: "cancelled" } }), jobs: jobs(ok("cli / Test Session Hook")), self }).includes("cli: cancelled"));
});

test("the workflows let exactly those jobs fail without failing the run, and the release runs the Mac tests first", () => {
  const wf = (file) => readFileSync(new URL("../.github/workflows/" + file, import.meta.url), "utf8");
  assert.equal((wf("cli.yml").match(/continue-on-error: true/g) ?? []).length, 2);
  assert.equal((wf("web-budget.yml").match(/continue-on-error: true/g) ?? []).length, 1);
  assert.match(wf("machine-runner.yml"), /continue-on-error: .{{ matrix.os == 'macos-latest' }}/);
  const full = wf("full-checks.yml");
  const needsLine = full.split("\n").find((line) => line.trim().startsWith("needs: [since"));
  for (const suite of ["cli", "web-budget", "machine-runner"]) assert.ok(needsLine.split(/[\[\], ]+/).includes(suite), suite);
  const release = wf("release-machine-runner.yml");
  assert.match(release, /test-macos:[\s\S]*runs-on: macos-latest[\s\S]*cargo test/);
  assert.match(release, /needs: \[test-macos, build-linux, build-macos\]/);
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

test("main has two lanes, each running once for a group of merges, and the verdict can't be skipped", () => {
  const text = readFileSync(new URL("../.github/workflows/full-checks.yml", import.meta.url), "utf8");
  const [, lane] = /concurrency:\n  group: full-checks-\$\{\{ github\.ref \}\}-\$\{\{ (.*) \}\}\n  cancel-in-progress: false/.exec(text);
  // GitHub's operators here mean what JavaScript's do.
  const laneOf = new Function("github", "endsWith", `return ${lane.replaceAll("==", "===")}`);
  const at = (ref, n) => laneOf({ ref, run_number: n }, (value, end) => String(value).endsWith(end));
  assert.deepEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map((n) => at("refs/heads/main", n)), ["even", "odd", "even", "odd", "even", "odd", "even", "odd", "even", "odd"]);
  assert.deepEqual([at("refs/heads/work", 1), at("refs/heads/work", 2)], ["even", "even"]);
  assert.match(text, new RegExp(`name: ${self}\\n    needs: .*\\n    if: \\$\\{\\{ always\\(\\) \\}\\}`));
});
