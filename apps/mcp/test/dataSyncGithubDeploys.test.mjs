/**
 * Production deploy attempts in the GitHub source's `workflow-runs` sheet, for any repository
 * (`src/data/connect/githubDeploys.js`): which workflows deploy is read from each repository's own workflow list by
 * name, their runs say `deploy` "yes" with their `attempt`, and each earlier attempt of a re-run deploy is a row of its
 * own, so `count(github/workflow-runs.started where deploy = yes and conclusion = failure)` counts a failed attempt
 * even when its re-run passed (Poke, Metric health, 2026-12-01: "Failed deploys" missed re-run failures and read one
 * named workflow of ours).
 *
 * Sabotage record (temporary local edits, reverted; the named case failed each time):
 * 1. `isDeployWorkflow` reading only the name, not the file: "a production deploy workflow is named for both ..." fails.
 * 2. `earlierAttempts` skipped (no rows): "a re-run deploy keeps its failed earlier attempt ..." fails.
 * 3. `earlierAttempts` ignoring `have`: the same test fails on the second run's calls.
 * 4. The kept-row marking removed: "runs kept before deploy was read are marked ..." fails.
 * 5. `deployWorkflows` treating a 404 as a failure: "a repository with Actions off ..." fails.
 *
 * A failed deploy refused at its gate job says `refused` "yes" (Grok Bot for Bug Basher, 2026-12-07: Tex's "What this
 * deploy includes" fails on purpose while deploys are off or production is held). Sabotage record:
 * 6. `refusedAtGate` counting any one failed job: "a failed deploy is refused only when ..." fails.
 * 7. `refusedAtGate` ignoring a second failed job: the same test fails.
 * 8. The kept `refused` not carried to a row read again: "a refused gate ... read once" fails on the second run's calls.
 * 9. Kept failed deploys not looked at: "failed deploys kept before refused was read ..." fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { isDeployWorkflow, refusedAtGate } from "../src/data/connect/githubDeploys.js";
import { SYNC_EVERY_MS } from "../src/data/sync/object.js";
import { skip, world, dataObject } from "./dataSyncWorld.mjs";
import { CI_RUN, DEPLOY_RUN, DEPLOY_WORKFLOW, installed, firstRun, sheet } from "./dataSyncGithubWorld.mjs";

test("a production deploy workflow is named for both a deploy and production, in its name or its file", () => {
  const deploys = [
    { name: "Deploy to Production", path: ".github/workflows/deploy-production.yml" },
    { name: "Publish production OTA", path: ".github/workflows/deploy-production-ota.yml" },
    { name: "Deploy Photon Bridge (production)", path: ".github/workflows/deploy-photon-bridge.yml" },
    { name: "Ship it", path: ".github/workflows/release_prod.yaml" },
    { name: "prod deploy", path: "x.yml" },
  ];
  const others = [
    { name: "Promote to Production", path: ".github/workflows/promote-production.yml" },
    { name: "Build Web (production)", path: ".github/workflows/build-web.yml" },
    { name: "Deploy Staging", path: ".github/workflows/deploy-staging.yml" },
    { name: "Production Health Check", path: ".github/workflows/health-check.yml" },
    { name: "CI", path: ".github/workflows/ci.yml" },
    { name: "Deployer tests (products)", path: ".github/workflows/deployer.yml" },
  ];
  for (const workflow of deploys) assert.equal(isDeployWorkflow(workflow), true, workflow.name);
  for (const workflow of others) assert.equal(isDeployWorkflow(workflow), false, workflow.name);
  assert.equal(isDeployWorkflow(null), false);
});

const RERUN = { ...DEPLOY_RUN, id: 7003, head_branch: "main", head_sha: "d".repeat(40), run_started_at: "2026-11-25T10:20:00Z", updated_at: "2026-11-25T10:30:00Z", conclusion: "success", run_attempt: 2, workflow_id: 31 };
const FIRST_ATTEMPT = { ...RERUN, run_started_at: "2026-11-25T10:00:00Z", updated_at: "2026-11-25T10:05:00Z", conclusion: "failure", run_attempt: 1, status: "completed" };
const RELEASE = { id: 31, name: "Release", path: ".github/workflows/release-prod.yml", state: "active" };

test("any repository's production deploy workflow is found by name; a re-run deploy keeps its failed earlier attempt as a row of its own, read once", { skip }, async () => {
  const w = await world();
  const { ids, seen, state } = await installed(w, {
    workflows: (repo) => (repo === "supa/app" ? [RELEASE, { id: 12, name: "CI", path: ".github/workflows/ci.yml" }] : []),
    deployRuns: (repo, workflow) => (repo === "supa/app" && workflow === "31" ? [RERUN] : []),
    attempts: (repo, id, attempt) => (repo === "supa/app" && id === 7003 && attempt === 1 ? FIRST_ATTEMPT : null),
  });
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  assert.ok(seen.some((call) => call.path === "/repos/supa/app/actions/workflows/31/runs"), "the Release workflow's runs were read");
  assert.equal(seen.some((call) => /\/workflows\/(12|deploy-production\.yml)\/runs$/.test(call.path)), false, "only the workflow named a production deploy is read as one");
  const rows = (await sheet(w.alice, ids.runs)).rows;
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
  assert.deepEqual([byId["7003"].conclusion, byId["7003"].attempt, byId["7003"].deploy, byId["7003"].sha], ["success", "2", "yes", "d".repeat(40)]);
  assert.deepEqual([byId["7003/1"].conclusion, byId["7003/1"].attempt, byId["7003/1"].deploy, byId["7003/1"].started, byId["7003/1"].sha], ["failure", "1", "yes", "2026-11-25T10:00:00Z", "d".repeat(40)]);
  assert.equal(byId[String(CI_RUN.id)].deploy, "", "a CI run is not a deploy");
  const failedDeploys = rows.filter((row) => row.deploy === "yes" && row.conclusion === "failure").map((row) => row.id);
  assert.deepEqual(failedDeploys, ["7003/1"]);

  // The next run finds the attempt kept, and does not ask for it again.
  const asked = () => seen.filter((call) => call.path.endsWith("/attempts/1")).length;
  assert.equal(asked(), 1);
  w.clock.now += SYNC_EVERY_MS;
  await dataObject(w, w.alice.pwid).instance.alarm();
  assert.equal(asked(), 1, "a kept attempt was read again");
});

test("runs kept before deploy was read are marked, so a count over the sheet sees them", { skip }, async () => {
  const w = await world();
  const { ids, state } = await installed(w, { deployRuns: () => [] });
  await w.alice.bucket.put(`files/${ids.runs}.csv`, [
    "id,repo,workflow,branch,started:date,finished:date,conclusion,sha",
    `6100,supa/app,Deploy to Production,prod-deploy/${"e".repeat(12)},2026-11-24T09:00:00Z,2026-11-24T09:05:00Z,failure,${"e".repeat(40)}`,
    "6101,supa/app,CI,main,2026-11-24T09:00:00Z,2026-11-24T09:05:00Z,failure,",
    "",
  ].join("\n"));
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  const runs = await sheet(w.alice, ids.runs);
  assert.ok(runs.columns.some((column) => column.name === "deploy") && runs.columns.some((column) => column.name === "attempt"));
  const byId = Object.fromEntries(runs.rows.map((row) => [row.id, row]));
  assert.equal(byId["6100"].deploy, "yes");
  assert.equal(byId["6101"].deploy, "");
  assert.equal(DEPLOY_WORKFLOW.name, byId["6100"].workflow);
});

test("a repository with Actions off lists no workflows, and its run still succeeds", { skip }, async () => {
  const w = await world();
  const { ids, seen, state } = await installed(w, { workflows: () => new Response("{}", { status: 404 }) });
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  assert.equal(seen.some((call) => /\/actions\/workflows\/[^/]+\/runs$/.test(call.path)), false);
  assert.deepEqual((await sheet(w.alice, ids.runs)).rows.map((row) => row.id), [String(CI_RUN.id)]);
});

test("a failed workflow list fails the run and keeps no workflow runs", { skip }, async () => {
  const w = await world();
  const { ids, state } = await installed(w, { workflows: (repo) => (repo === "supa/app" ? new Response("{}", { status: 500 }) : []) });
  const last = await firstRun(w, state);
  assert.notEqual(last.outcome, "ok", JSON.stringify(last));
  assert.equal((await sheet(w.alice, ids.runs)).rows.length, 0);
});

const job = (name, conclusion) => ({ name, conclusion, status: "completed" });
const GATE = "Require the full checks to be green on main";
const REFUSED_JOBS = [job(GATE, "failure"), job("Deploy the agent Worker", "skipped"), job("Deploy the runner", "skipped")];
const BROKEN_JOBS = [job(GATE, "success"), job("Deploy the agent Worker", "failure"), job("Deploy the runner", "skipped")];

test("a failed deploy is refused only when its only failed job is Deploy to Production's gate", () => {
  assert.equal(refusedAtGate("Deploy to Production", REFUSED_JOBS), true);
  assert.equal(refusedAtGate("Deploy to Production", [job(GATE, "timed_out"), job("Deploy", "skipped")]), true, "a gate that timed out still refused the run");
  assert.equal(refusedAtGate("Deploy to Production", BROKEN_JOBS), false, "a deploy job failed");
  assert.equal(refusedAtGate("Deploy to Production", [job(GATE, "failure"), job("Deploy the agent Worker", "failure")]), false, "the gate and a deploy job both failed");
  assert.equal(refusedAtGate("Deploy to Production", [job("Require a green CI run on main", "failure"), job("Deploy", "skipped")]), false, "another workflow's gate is not this one");
  assert.equal(refusedAtGate("Release", REFUSED_JOBS), false, "only Deploy to Production has the gate");
  assert.equal(refusedAtGate("Deploy to Production", []), false);
  assert.equal(refusedAtGate("Deploy to Production", null), false);
});

const REFUSED_RUN = { ...DEPLOY_RUN, id: 7101, head_branch: "main", head_sha: "1".repeat(40), run_started_at: "2026-11-25T11:00:00Z", updated_at: "2026-11-25T11:02:00Z", conclusion: "failure", run_attempt: 1, workflow_id: 11 };
const BROKEN_RUN = { ...REFUSED_RUN, id: 7102, head_sha: "2".repeat(40), run_started_at: "2026-11-25T12:00:00Z", updated_at: "2026-11-25T12:20:00Z" };
const PASSED_RUN = { ...REFUSED_RUN, id: 7103, head_sha: "3".repeat(40), run_started_at: "2026-11-25T13:00:00Z", updated_at: "2026-11-25T13:20:00Z", conclusion: "success", run_attempt: 2 };
const PASSED_FIRST = { ...PASSED_RUN, run_attempt: 1, conclusion: "failure", status: "completed", updated_at: "2026-11-25T13:01:00Z" };
const jobsOf = (repo, id, attempt) => {
  if (repo !== "supa/app") return null;
  if (id === 7101 && attempt === 1) return REFUSED_JOBS;
  if (id === 7102 && attempt === 1) return BROKEN_JOBS;
  if (id === 7103 && attempt === 1) return REFUSED_JOBS;
  if (id === DEPLOY_RUN.id && attempt === null) return BROKEN_JOBS;
  return null;
};
const jobCalls = (seen) => seen.filter((call) => call.path.endsWith("/jobs"));

test("a refused gate says refused, a broken deploy stays failed, each read once; the two counts add up to the failed deploys", { skip }, async () => {
  const w = await world();
  const { ids, seen, state } = await installed(w, {
    deployRuns: (repo) => (repo === "supa/app" ? [DEPLOY_RUN, REFUSED_RUN, BROKEN_RUN, PASSED_RUN] : []),
    attempts: (repo, id, attempt) => (repo === "supa/app" && id === 7103 && attempt === 1 ? PASSED_FIRST : null),
    jobs: jobsOf,
  });
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  const rows = (await sheet(w.alice, ids.runs)).rows;
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
  assert.equal(byId["7101"].refused, "yes", "the gate alone failed");
  assert.equal(byId["7102"].refused, "no", "a deploy job failed");
  assert.equal(byId["7103/1"].refused, "yes", "an earlier attempt refused at the gate");
  assert.equal(byId["7103"].refused, "", "a passed deploy is not looked at");
  assert.equal(byId[String(DEPLOY_RUN.id)].refused, "no", "a run kept without its attempt reads its latest jobs");
  assert.equal(byId[String(CI_RUN.id)].refused, "", "a CI run is not a deploy");
  const failedDeploy = (row) => row.deploy === "yes" && row.conclusion === "failure";
  const failed = rows.filter((row) => failedDeploy(row) && row.refused !== "yes").map((row) => row.id).sort();
  const refused = rows.filter((row) => failedDeploy(row) && row.refused === "yes").map((row) => row.id).sort();
  assert.deepEqual(failed, [String(DEPLOY_RUN.id), "7102"]);
  assert.deepEqual(refused, ["7101", "7103/1"]);
  assert.equal(failed.length + refused.length, rows.filter(failedDeploy).length, "nothing is hidden: refused and failed add up to every failed deploy");
  assert.ok(jobCalls(seen).some((call) => call.path === "/repos/supa/app/actions/runs/7101/attempts/1/jobs"));
  assert.ok(jobCalls(seen).some((call) => call.path === `/repos/supa/app/actions/runs/${DEPLOY_RUN.id}/jobs` && call.query.get("filter") === "latest"));

  // The next run reads the same runs again, and keeps what their jobs said without asking.
  const asked = jobCalls(seen).length;
  assert.equal(asked, 4);
  w.clock.now += SYNC_EVERY_MS;
  await dataObject(w, w.alice.pwid).instance.alarm();
  assert.equal(jobCalls(seen).length, asked, "a run's jobs were read again");
  const again = Object.fromEntries((await sheet(w.alice, ids.runs)).rows.map((row) => [row.id, row.refused]));
  assert.deepEqual([again["7101"], again["7102"], again["7103/1"]], ["yes", "no", "yes"]);
});

test("failed deploys kept before refused was read are looked at once", { skip }, async () => {
  const w = await world();
  const { ids, seen, state } = await installed(w, { deployRuns: () => [], jobs: (repo, id, attempt) => (repo === "supa/app" && id === 6100 && attempt === 1 ? REFUSED_JOBS : null) });
  await w.alice.bucket.put(`files/${ids.runs}.csv`, [
    "id,repo,workflow,branch,started:date,finished:date,conclusion,sha,attempt,deploy",
    `6100,supa/app,Deploy to Production,main,2026-11-24T09:00:00Z,2026-11-24T09:05:00Z,failure,${"e".repeat(40)},1,yes`,
    `6102,supa/app,Release,main,2026-11-24T10:00:00Z,2026-11-24T10:05:00Z,failure,${"f".repeat(40)},1,yes`,
    "6101,supa/app,CI,main,2026-11-24T09:00:00Z,2026-11-24T09:05:00Z,failure,,1,",
    "",
  ].join("\n"));
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  const byId = Object.fromEntries((await sheet(w.alice, ids.runs)).rows.map((row) => [row.id, row.refused]));
  assert.deepEqual([byId["6100"], byId["6102"], byId["6101"]], ["yes", "no", ""], "a kept gate refusal, a workflow without a gate, a CI run");
  assert.deepEqual(jobCalls(seen).map((call) => call.path), ["/repos/supa/app/actions/runs/6100/attempts/1/jobs"], "only the workflow with a gate is read");
});

test("a failed jobs read fails the run", { skip }, async () => {
  const w = await world();
  const { state } = await installed(w, { jobs: () => new Response("{}", { status: 500 }) });
  const last = await firstRun(w, state);
  assert.notEqual(last.outcome, "ok", JSON.stringify(last));
});
