#!/usr/bin/env node
/**
 * The two steps of `.github/workflows/full-checks.yml` that are not tests.
 *
 *   base     prints the newest commit a full run on main passed on, if this
 *            commit contains it. A run covers every merge since the last green
 *            one, and GitHub's own `before` is only the push before this one, so
 *            a diff against `before` would miss the merges that waited. No such
 *            commit prints nothing, and what reads it then runs everything.
 *   verdict  reads every job of this run and fails unless each succeeded. A job
 *            whose `if:` goes false is `skipped`, which GitHub counts as fine, so
 *            a suite that stopped running would leave main green. The skips that
 *            are meant are listed in ALLOWED_SKIPS. A red verdict lists the
 *            merges since the last green run in the run's summary.
 *
 *   node scripts/full-checks.mjs base|verdict
 *   node --test scripts/full-checks.test.mjs
 */
import { appendFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SHA = /^[0-9a-f]{40}$/;

/**
 * Skips that are right, by the job's full name in the run.
 *  - The reusable workflow's shared-package and end-to-end jobs have nothing to
 *    run here (scripts/check-ci-shared-tests.mjs), and the test map is saved only
 *    on main.
 *  - The browser jobs run when the editor changed; browser.yml's own required gate
 *    grades each of those skips, and it may not be skipped itself.
 */
export const ALLOWED_SKIPS = [
  /^ci \/ ci \/ (Test Shared Package|E2E Tests \(Playwright\)|Save the Convex test map)$/,
  /^browser \/ (?!required gate)/,
];

/** What is wrong with a run, one line each; empty when every suite ran and passed. */
export function verdict({ needsJson, jobs, self }) {
  let needs;
  try {
    needs = JSON.parse(needsJson);
  } catch {
    return ["NEEDS is not JSON, so the suites this run should have cannot be read"];
  }
  if (!needs || Object.keys(needs).length === 0) return ["NEEDS is empty: this job needs every suite"];
  const problems = [];
  for (const [name, { result } = {}] of Object.entries(needs)) {
    if (result !== "success") problems.push(`${name}: ${result ?? "no result"}`);
  }
  for (const name of Object.keys(needs)) {
    if (name === "since") continue;
    const ran = jobs.some((job) => job.name.startsWith(`${name} / `) && job.conclusion === "success");
    if (!ran) problems.push(`${name}: no job of it ran and passed`);
  }
  for (const job of jobs) {
    if (job.name === self || job.conclusion === "success") continue;
    if (job.conclusion === "skipped" && ALLOWED_SKIPS.some((allowed) => allowed.test(job.name))) continue;
    problems.push(`${job.name}: ${job.conclusion ?? job.status}`);
  }
  return problems;
}

/** The newest green full run's commit that `sha` contains, or "". `contains` answers for one commit. */
export async function lastGreen(runs, contains) {
  for (const run of runs) {
    if (run.event !== "push" || run.head_branch !== "main" || run.conclusion !== "success" || !SHA.test(run.head_sha ?? "")) continue;
    if (await contains(run.head_sha)) return run.head_sha;
  }
  return "";
}

function api(env, request = fetch) {
  return async (path) => {
    const response = await request(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}${path}`, {
      headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    });
    if (!response.ok) throw new Error(`GitHub ${path} failed (HTTP ${response.status})`);
    return response.json();
  };
}

export async function findBase(env, request) {
  const get = api(env, request);
  const { workflow_runs: runs = [] } = await get("/actions/workflows/full-checks.yml/runs?branch=main&event=push&status=success&per_page=10");
  return lastGreen(runs, async (sha) => {
    const { status } = await get(`/compare/${sha}...${env.GITHUB_SHA}`);
    return status === "ahead" || status === "identical";
  });
}

/** Every job of this attempt of the run, all pages. */
export async function runJobs(env, request) {
  const get = api(env, request);
  const jobs = [];
  for (let page = 1; ; page += 1) {
    const data = await get(`/actions/runs/${env.GITHUB_RUN_ID}/jobs?filter=latest&per_page=100&page=${page}`);
    jobs.push(...(data.jobs ?? []));
    if ((data.jobs ?? []).length < 100) {
      if (jobs.length !== data.total_count) throw new Error(`read ${jobs.length} of this run's ${data.total_count} jobs`);
      return jobs;
    }
  }
}

/** The merges a red run covers, newest first, as Markdown. */
export async function suspects(env, request) {
  if (!SHA.test(env.BASE ?? "")) return "No earlier green run was found, so any recent merge may be the cause.";
  const { commits = [], total_commits: total = commits.length } = await api(env, request)(`/compare/${env.BASE}...${env.GITHUB_SHA}`);
  const lines = [...commits].reverse().map((commit) => `- ${commit.sha.slice(0, 7)} ${commit.commit.message.split("\n")[0].replace(/[<>`]/g, "")}`);
  return [`Merges since the last green run (${total}):`, "", ...lines].join("\n");
}

async function main(command, env) {
  if (command === "base") {
    let base = "";
    try {
      base = await findBase(env);
    } catch (error) {
      console.log(`::warning::${error.message}; running without a base, so nothing is narrowed.`);
    }
    console.log(base ? `The last green full run covered ${base}.` : "No green full run this commit contains; nothing is narrowed.");
    appendFileSync(env.GITHUB_OUTPUT, `base=${base}\n`);
    return 0;
  }
  if (command === "verdict") {
    const problems = verdict({ needsJson: env.NEEDS ?? "", jobs: await runJobs(env), self: "Every suite ran and passed" });
    if (problems.length === 0) {
      console.log("Every suite ran and passed.");
      return 0;
    }
    for (const problem of problems) console.log(`::error::${problem}`);
    const merges = await suspects(env).catch((error) => `The merges could not be listed: ${error.message}`);
    const text = ["## The full checks failed, so nothing deploys from here", "", ...problems.map((p) => `- ${p}`), "", merges, "", "Undo the merge that broke it, or fix it. The next green run deploys everything after it."].join("\n");
    console.log(text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n`);
    return 1;
  }
  console.error("full-checks: pass base or verdict");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = await main(process.argv[2], process.env);
  } catch (error) {
    console.error(`::error::full-checks: ${error.message}`);
    process.exitCode = 1;
  }
}
