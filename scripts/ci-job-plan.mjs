#!/usr/bin/env node
/**
 * Which jobs of one workflow this change needs, decided once, in the first job.
 *
 * Every job used to take a runner, check out the repository and only then learn
 * that nothing it tests had changed. On 2026-12-24 a pull request that changed
 * one gateway test file started 47 jobs that way. Now one job per workflow
 * runs this and the others wait on its outputs:
 *
 *   test:
 *     needs: plan
 *     if: ${{ !cancelled() && needs.plan.outputs.test != 'false' }}
 *
 * It holds no path list of its own. It reads the `ci-scope` steps the jobs in
 * that same workflow file already carry, so what starts a job and what gates
 * its steps cannot drift. A job with several scopes runs when any of them does.
 *
 * It prints one output per scoped job, `true` or `false`, and `everything`,
 * which is `false` only when the change was read and every path in it is known
 * (scripts/ci-known-paths.mjs). `shared` answers that for the change alone, on
 * main too, where `everything` is always true: the machine runner's Mac tests
 * are the one thing that asks. Only the exact word `false` skips a job, so a
 * plan that crashed, was cancelled or printed nothing runs the job, and the
 * workflow's required gate fails on the broken plan.
 *
 *   node scripts/ci-job-plan.mjs .github/workflows/mcp.yml
 *   node --test scripts/ci-job-plan.test.mjs
 */
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { changedFiles, decide, parseList } from "./ci-change-scope.mjs";
import { jobBlock, stepBlocks } from "./lib/workflow-jobs.mjs";

const SCOPE = "uses: ./.github/actions/ci-scope";
const INPUTS = ["packages", "paths", "entries", "push-diff"];

/** One `with:` input of a step: a plain or quoted value, or a `|` block. */
function input(step, key) {
  const lines = step.split("\n");
  const at = lines.findIndex((line) => new RegExp(`^\\s+${key}:(\\s|$)`).test(line));
  if (at === -1) return "";
  const value = lines[at].slice(lines[at].indexOf(":") + 1).trim();
  if (value !== "|") return value.replace(/^(["'])(.*)\1$/, "$2");
  const depth = lines[at].search(/\S/);
  const block = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === "") continue;
    if (line.search(/\S/) <= depth) break;
    if (!line.trim().startsWith("#")) block.push(line.trim());
  }
  return block.join("\n");
}

/** Every job of a workflow that carries a `ci-scope` step, with its scopes. */
export function scopedJobs(yaml) {
  const jobs = new Map();
  const body = yaml.slice(yaml.search(/^jobs:$/m));
  for (const [, job] of body.matchAll(/^ {2}([A-Za-z0-9_-]+):$/gm)) {
    const scopes = stepBlocks(jobBlock(body, job))
      .filter((step) => step.includes(SCOPE))
      .map((step) => Object.fromEntries(INPUTS.map((key) => [key, input(step, key)])));
    for (const scope of scopes) {
      if (!scope.packages && !scope.paths && !scope.entries) throw new Error(`${job} has a ci-scope step this reader cannot read`);
    }
    if (scopes.length) jobs.set(job, scopes);
  }
  return jobs;
}

/** { everything, reason, jobs: Map(job → boolean) } for one workflow's text. */
export function plan(yaml, { diff, root = process.cwd() }) {
  const jobs = new Map();
  for (const [job, scopes] of scopedJobs(yaml)) {
    jobs.set(job, scopes.some((scope) => {
      const { files, backstop } = diff(scope["push-diff"] === "true");
      return decide({
        packages: parseList(scope.packages),
        paths: parseList(scope.paths),
        entries: parseList(scope.entries),
        changed: files,
        backstop,
        root,
      }).affected;
    }));
  }
  const { files, backstop } = diff(false);
  const whole = decide({ changed: files, backstop, root });
  const own = diff(true);
  const shared = decide({ changed: own.files, backstop: own.backstop, root }).everything;
  return { everything: whole.everything, shared, reason: whole.everything ? whole.reason : `${files.length} known path${files.length === 1 ? "" : "s"} changed`, jobs };
}

/** The changed files, read at most once for each way of reading a push. */
export function reader(env) {
  const seen = new Map();
  return (pushDiff) => {
    if (!seen.has(pushDiff)) seen.set(pushDiff, changedFiles({ ...env, CI_SCOPE_PUSH_DIFF: String(pushDiff) }));
    return seen.get(pushDiff);
  };
}

function main(argv, env) {
  const result = plan(readFileSync(argv[0], "utf8"), { diff: reader(env) });
  const outputs = [["everything", result.everything], ["shared", result.shared], ...result.jobs].map(([name, value]) => `${name}=${value}`);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${outputs.join("\n")}\n`);
  const lines = [`${result.everything ? "Everything runs" : "Only what changed runs"}: ${result.reason}.`, ...outputs];
  console.log(lines.join("\n"));
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${argv[0]}\n\n${lines[0]}\n\n${outputs.map((line) => `- \`${line}\``).join("\n")}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main(process.argv.slice(2), process.env);
