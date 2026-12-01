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
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { isDeployWorkflow } from "../src/data/connect/githubDeploys.js";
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
