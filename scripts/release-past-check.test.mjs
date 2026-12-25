// Each limit on releasing past a failing check, refused one at a time.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MAIN_CHECKS } from "./main-checks.mjs";
import { requireStagingRelease } from "./production-release.mjs";
import { MAY_RELEASE, PAST_TITLE, TESTS, pastCheck, refuseTestedParts } from "./release-past-check.mjs";

const SHA = "a".repeat(40);
const MAY = ["example-lead"];
const asked = {
  GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main", GITHUB_REPOSITORY: "example/app", GH_TOKEN: "fake-test-token",
  GITHUB_SHA: SHA, GITHUB_RUN_ATTEMPT: "1", GITHUB_ACTOR: "example-lead", GITHUB_TRIGGERING_ACTOR: "example-lead",
  PAST_CHECK: "Email Worker", PAST_COMMIT: SHA, PAST_REASON: "Sign-in is down",
};
const workflow = readFileSync(new URL("../.github/workflows/deploy-production.yml", import.meta.url), "utf8");

/** GitHub with every check green on the commit except `states`, by workflow file. */
const github = (states) => async (url) => {
  if (url.pathname.includes("/compare/")) return { ok: true, json: async () => ({ status: "identical" }) };
  const runs = Object.keys(MAIN_CHECKS).filter((file) => states[file] !== null)
    .map((file) => ({ path: `.github/workflows/${file}`, head_sha: SHA, head_branch: "main", event: "push", status: "completed", conclusion: "success", html_url: "https://example.com/run", ...states[file] }));
  return { ok: true, json: async () => ({ workflow_runs: runs }) };
};
const red = { conclusion: "failure" };

test("the named check may be red, on that commit, in that run", async () => {
  assert.deepEqual(pastCheck(asked, MAY), { check: "Email Worker", commit: SHA, reason: "Sign-in is down", by: "example-lead" });
  await requireStagingRelease(asked, github({ "email-worker.yml": red }), MAY);
});

test("nothing is carried over: the same commit without the request is held", async () => {
  const { PAST_CHECK, PAST_COMMIT, PAST_REASON, ...ordinary } = asked;
  assert.equal(pastCheck(ordinary, MAY), null);
  assert.equal(pastCheck({ ...ordinary, PAST_CHECK: "none", PAST_COMMIT: "", PAST_REASON: "" }, MAY), null);
  await assert.rejects(requireStagingRelease(ordinary, github({ "email-worker.yml": red }), MAY), /Email Worker: failure/);
});

test("any second red check still holds it", async () => {
  await assert.rejects(requireStagingRelease(asked, github({ "email-worker.yml": red, "mcp.yml": red }), MAY), /\(MCP Gateway: failure\)/);
  await assert.rejects(requireStagingRelease(asked, github({ "email-worker.yml": red, "ci.yml": red }), MAY), /\(CI: failure\)/);
});

test("a check that is still running or never ran is not passed over", async () => {
  await assert.rejects(requireStagingRelease(asked, github({ "email-worker.yml": { status: "in_progress", conclusion: null } }), MAY), /Email Worker: in_progress/);
  await assert.rejects(requireStagingRelease(asked, github({ "email-worker.yml": null }), MAY), /Email Worker: no run/);
});

test("CI, Fast repository guards and any other name are refused", () => {
  for (const check of ["CI", "Fast repository guards", "Session hook", "constructor", "Email Worker,CI"]) {
    assert.throws(() => pastCheck({ ...asked, PAST_CHECK: check }, MAY), /can never be passed over/, check);
  }
  assert.deepEqual(Object.values(MAIN_CHECKS).filter((name) => !Object.hasOwn(TESTS, name)), ["CI", "Fast repository guards"]);
});

test("an empty reason is refused", () => {
  for (const reason of ["", "   ", "\n\t", undefined]) assert.throws(() => pastCheck({ ...asked, PAST_REASON: reason }, MAY), /Say why/);
});

test("a commit other than the one this run deploys is refused", () => {
  for (const commit of ["", "b".repeat(40), SHA.slice(0, 12), undefined]) assert.throws(() => pastCheck({ ...asked, PAST_COMMIT: commit }, MAY), /not the commit named/);
});

test("a commit that is not on main is refused", async () => {
  const request = async (url) => url.pathname.includes("/compare/") ? { ok: true, json: async () => ({ status: "diverged" }) } : github({})(url);
  await assert.rejects(requireStagingRelease(asked, request, MAY), /not on main/);
});

test("a re-run, a full deployment and a half-filled request are refused", () => {
  assert.throws(() => pastCheck({ ...asked, GITHUB_RUN_ATTEMPT: "2" }, MAY), /one release/);
  assert.throws(() => pastCheck({ ...asked, FULL_DEPLOY: "true" }, MAY), /full deployment/);
  assert.throws(() => pastCheck({ ...asked, PAST_CHECK: "none" }, MAY), /no check to pass over/);
});

test("anyone else is refused, and today that is everyone", () => {
  for (const change of [{ GITHUB_ACTOR: "somebody" }, { GITHUB_TRIGGERING_ACTOR: "somebody" }, { GITHUB_ACTOR: undefined }]) {
    assert.throws(() => pastCheck({ ...asked, ...change }, MAY), /only Bug Basher and Torvalds may/);
  }
  // Every bot shares one App's login, so listing a `[bot]` would let all of them in.
  assert.ok(!MAY_RELEASE.some((login) => login.endsWith("[bot]")));
  assert.throws(() => pastCheck({ ...asked, GITHUB_ACTOR: "context-bots[bot]", GITHUB_TRIGGERING_ACTOR: "context-bots[bot]" }), /may not release/);
});

test("a check of a part being released is refused, and so is a plan that does not say", () => {
  const plan = (deployed = []) => Object.fromEntries(Object.values(TESTS).flat().map((part) => [part, String(deployed.includes(part))]));
  for (const [check, parts] of Object.entries(TESTS)) {
    refuseTestedParts(check, plan());
    for (const part of parts) assert.throws(() => refuseTestedParts(check, plan([part])), new RegExp(part), `${check} ${part}`);
    assert.throws(() => refuseTestedParts(check, {}), /fix it or revert/);
  }
  refuseTestedParts("Email Worker", plan(["gateway", "web"]));
});

test("the workflow asks both questions before anything deploys, and names the run", () => {
  const validate = workflow.slice(workflow.indexOf("\n  validate:"), workflow.indexOf("\n  convex:"));
  const order = ["node scripts/production-release.mjs", "node scripts/deploy-plan.mjs", "node scripts/release-past-check.mjs"].map((step) => validate.indexOf(step));
  assert.ok(order.every((at) => at > 0) && order[0] < order[1] && order[1] < order[2]);
  assert.ok(workflow.includes(`format('${PAST_TITLE}{0}', inputs.past_check)`));
  assert.deepEqual(JSON.parse(/\n {8}options: (\[.*\])\n/.exec(workflow)[1]).slice(1).sort(), Object.keys(TESTS).sort());
  for (const part of new Set(Object.values(TESTS).flat())) assert.ok(validate.includes(`\n      ${part}: \${{ steps.plan.outputs.${part} }}`), part);
});

test("the step itself refuses, and an ordinary release passes through it", () => {
  const step = (env) => spawnSync(process.execPath, ["scripts/release-past-check.mjs"], { cwd: new URL("..", import.meta.url), encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
  assert.equal(step({ PAST_CHECK: "none", PAST_COMMIT: "", PAST_REASON: "" }).status, 0);
  const refused = step({ ...asked, PARTS: "{}" });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /may not release past a failing check/);
});
