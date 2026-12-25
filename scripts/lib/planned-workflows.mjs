/**
 * The rules for a workflow whose first job decides what the others do, and for
 * the full run on main. Held by scripts/check-ci-path-gates.mjs, whose self-test
 * breaks each one.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAIN_CHECKS, RUNS_WITHOUT_HOLDING } from "../main-checks.mjs";
import { jobBlock } from "./workflow-jobs.mjs";

/**
 * The workflows whose jobs wait for a plan (scripts/ci-job-plan.mjs): the job
 * that runs it, and the outputs its required gate reads. The CI workflow's gate
 * is not here to be skipped: some of its jobs always run.
 */
export const PLANNED = {
  "browser.yml": { host: "plugin_sandbox_scope", gate: ["webkit_build", "affected"] },
  "ci.yml": { host: "macos-scope", gate: null },
  "cli.yml": { host: "no-dependencies", gate: ["test"] },
  "editor-bundle.yml": { host: "editor-bundle", gate: ["editor-bundle"] },
  "email-worker.yml": { host: "test", gate: ["test"] },
  "gateway-contracts.yml": { host: "contracts", gate: ["contracts"] },
  "machine-runner.yml": { host: "changes", gate: ["code"] },
  "mcp.yml": { host: "no-nul-bytes", gate: ["test", "unit", "packages", "desktop"] },
  "workers.yml": { host: "test", gate: ["test"] },
};

const jobIf = (block) => /\n    if: (.*)\n/.exec(block)?.[1].replace(/^\$\{\{ (.*) \}\}$/, "$1") ?? "";

/**
 * A job that does not start must be one the plan said is not needed, and a
 * required gate that does not start must mean every job behind it was.
 *
 * GitHub counts a skipped check as passing, so a wrong `if:` here is a green
 * check that ran nothing. Held for each workflow in PLANNED:
 *
 * - the host runs the plan for this same file, publishes what it decided under
 *   the job's own name, and has no `if:` of its own;
 * - a job with a `ci-scope` step waits for the host, and is skipped only by the
 *   exact word `false` under its own name;
 * - no check named after a matrix is behind the plan if its name is one the
 *   branch protection could require: a skipped matrix reports one check with
 *   the unexpanded name;
 * - the gate needs every job, and its `if:` is exactly "the host did not
 *   succeed, or it said something is needed".
 */
export function assertPlanned(yaml, workflow, { host, gate }) {
  const body = yaml.slice(yaml.search(/^jobs:$/m));
  const ids = [...body.matchAll(/^ {2}([A-Za-z0-9_-]+):$/gm)].map((match) => match[1]);
  const hostBlock = jobBlock(body, host);
  if (jobIf(hostBlock)) throw new Error(`${workflow}:${host} decides for the others, so it may not have an if:`);
  if (!hostBlock.includes(`run: node scripts/ci-job-plan.mjs .github/workflows/${workflow}\n`)) {
    throw new Error(`${workflow}:${host} no longer plans ${workflow}`);
  }
  const decided = new Set();
  for (const job of ids) {
    const block = jobBlock(body, job);
    if (job === host || !block.includes("uses: ./.github/actions/ci-scope")) continue;
    if (!new RegExp(`\\n    needs: (${host}|\\[[^\\]]*\\b${host}\\b[^\\]]*\\])\\n`).test(block)) throw new Error(`${workflow}:${job} does not wait for ${host}`);
    const expected = `!cancelled() && needs.${host}.outputs.${job} != 'false'`;
    if (jobIf(block) !== expected) throw new Error(`${workflow}:${job} may be skipped only when ${host} said false: if: ${expected}`);
    if (!hostBlock.includes(`\n      ${job}: \${{ steps.plan.outputs.${job} }}\n`)) throw new Error(`${workflow}:${host} does not publish ${job}`);
    decided.add(job);
  }
  const gateBlock = jobBlock(body, "required-gate");
  const needed = new Set(/\n    needs: \[([^\]]+)\]/.exec(gateBlock)?.[1].split(",").map((id) => id.trim()));
  const forgotten = ids.filter((id) => id !== "required-gate" && !needed.has(id));
  if (forgotten.length) throw new Error(`${workflow}: the required gate does not wait for ${forgotten.join(", ")}`);
  for (const job of decided) {
    if (gate && !gate.includes(job)) throw new Error(`${workflow}: the required gate may skip while ${job} is needed`);
  }
  const expected = gate ? `always() && (needs.${host}.result != 'success' || ${gate.map((output) => `needs.${host}.outputs.${output} != 'false'`).join(" || ")})` : "always()";
  const loose = /--allow-skip \S*!=/.exec(gateBlock);
  if (loose) throw new Error(`${workflow}: the required gate may allow a skip only for an answer the plan gave, never for a missing one`);
  if (jobIf(gateBlock) !== expected) throw new Error(`${workflow}: the required gate's if: must be ${expected}`);
}

/**
 * Main is where a commit is proven whole, so nothing narrows a run there: no
 * path filter on the push, no newer merge cancelling an older run, and no
 * `push-diff` outside the browser workflow (Dev2, 2026-10-07).
 */
export function assertFullOnMain(yaml, workflow) {
  const push = /\n  push:\n((?: {4}.*\n)*)/.exec(yaml.slice(yaml.indexOf("\non:"), yaml.search(/^jobs:$/m)))?.[1];
  if (push !== "    branches: [main]\n") throw new Error(`${workflow} must run on every push to main, with no path filter`);
  const group = /\nconcurrency:\n  group: (.*)\n  cancel-in-progress: (.*)\n/.exec(yaml);
  if (group && (!group[1].includes("github.sha") || group[2] !== "${{ github.event_name == 'pull_request' }}")) {
    throw new Error(`${workflow}: a newer merge would cancel or replace this run on main`);
  }
  if (workflow !== "browser.yml" && /\n\s+push-diff: "true"/.test(yaml)) throw new Error(`${workflow} narrows its run on main`);
}

/** Every rule above on the real workflows, and what else a skipped or narrowed job must not lose. */
export function checkPlanned(root) {
  const read = (workflow) => readFileSync(join(root, ".github/workflows", workflow), "utf8");
  const ci = read("ci.yml");
  const browser = read("browser.yml");
  for (const [workflow, rule] of Object.entries(PLANNED)) {
    assertPlanned(read(workflow), workflow, rule);
  }
  for (const workflow of [...Object.keys(MAIN_CHECKS), ...RUNS_WITHOUT_HOLDING]) {
    assertFullOnMain(read(workflow), workflow);
  }
  // Every suite list opens with the line that runs it when the change is not narrowed.
  const suites = /\n {6}change-filters: \|\n((?: {8}.*\n)+)/.exec(ci)?.[1] ?? "";
  for (const suite of ["shared", "mobile", "convex"]) {
    if (!suites.includes(`        ${suite}:\n          - "\${{ needs.macos-scope.outputs.everything == 'false' && '.ci-matches-nothing' || '**' }}"\n`)) {
      throw new Error(`ci.yml's ${suite} filter no longer runs the suite for a shared, unknown or unreadable change`);
    }
  }
  if (!/\n  ci:\n    needs: macos-scope\n(?:    #.*\n)*    if: \$\{\{ !cancelled\(\) \}\}\n/.test(ci)) {
    throw new Error("ci.yml:ci may be skipped, and `ci / Test Summary` would then never report");
  }
  // It tests the deploy scripts and the guards' own code, so every change starts it, one under scripts/** above all.
  if (jobIf(jobBlock(ci, "desktop-bridge")) || jobBlock(ci, "desktop-bridge").includes("\n    needs:")) throw new Error("Test Desktop Bridge must start on every change");
  if (!jobBlock(browser, "plugin_sandbox_scope").includes("node scripts/last-green.mjs browser.yml") || !jobBlock(browser, "webkit_build").includes("CI_SCOPE_PUSH_BASE: ")) {
    throw new Error("the browser run on main is no longer diffed against the commit it was last green on");
  }
  const release = read("release-machine-runner.yml");
  if (!/\n    needs: \[[^\]]*\btest-macos\b/.test(jobBlock(release, "release"))) throw new Error("the machine runner is released without its Mac tests");
  for (const platform of ["ios", "android"]) {
    if (!jobBlock(ci, `native-${platform}`).includes(`\n    name: The native bundle still builds (${platform})\n`)) {
      throw new Error(`The native bundle still builds (${platform}) is a required check and must be a job's own name`);
    }
  }
}
