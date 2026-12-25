import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { allProblems, fullCheckFiles, NEVER_ON_PREVIEW, previewSecretProblems, productionOnlyNames, workflowProblems } from "./trust.mjs";
import { PREVIEW_WORKER_SECRET_NAMES } from "./guards.mjs";

const read = (name) => readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), "utf8");
const BUILD = read("preview-build.yml");
const DEPLOY = read("deploy-preview.yml");
const allowlist = JSON.parse(readFileSync(new URL("../../../scripts/secrets-allowlist.json", import.meta.url), "utf8"));
const secretsOptions = { productionOnly: productionOnlyNames(allowlist), allowedTargets: new Set(PREVIEW_WORKER_SECRET_NAMES) };

/** Replaces one exact piece of a real workflow, failing loudly if the piece is not there. */
function sabotage(text, from, to) {
  assert.ok(text.includes(from), `the workflow no longer has: ${from}`);
  return text.replace(from, to);
}

test("this repository's workflows hand no key to branch code", async () => {
  assert.deepEqual(await allProblems(), []);
});

test("the keyless build fails the guard the moment it names a secret, an environment or a cache", () => {
  const install = "run: pnpm install --frozen-lockfile --ignore-scripts";
  const cases = [
    sabotage(BUILD, "      GH_TOKEN: ${{ github.token }}", "      GH_TOKEN: ${{ github.token }}\n      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}"),
    sabotage(BUILD, "    timeout-minutes: 20", "    timeout-minutes: 20\n    environment: preview"),
    sabotage(BUILD, "          package-manager-cache: false", "          cache: pnpm"),
    sabotage(BUILD, install, "run: pnpm install --frozen-lockfile"),
    sabotage(BUILD, "      pull-requests: read", "      pull-requests: write"),
    sabotage(BUILD, "          fetch-depth: 0\n          persist-credentials: false", "          fetch-depth: 0"),
  ];
  for (const text of cases) assert.notDeepEqual(workflowProblems("preview-build.yml", text), [], text.slice(0, 0));
  assert.deepEqual(workflowProblems("preview-build.yml", BUILD), []);
});

test("the deploy may read the branch only as data, in the shapes the guard allows", () => {
  assert.deepEqual(workflowProblems("deploy-preview.yml", DEPLOY), []);
  // A build pushed before its pull request opened uploads nothing; the deploy skips it rather than failing.
  assert.match(DEPLOY, /actions\/runs\/\$BUILD_RUN\/artifacts/);
  const jobKey = "    env:\n      PR: ${{ needs.resolve.outputs.pr }}";
  const cases = [
    // A key on the job's env reaches the data-only install too.
    sabotage(DEPLOY, jobKey, `${jobKey}\n      CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}`),
    // Running the branch's own scripts or tools in its directory.
    sabotage(DEPLOY, "--config.manage-package-manager-versions=false", "--config.manage-package-manager-versions=false\n          pnpm exec convex deploy"),
    sabotage(DEPLOY, "pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile", "pnpm install --frozen-lockfile --ignore-pnpmfile"),
    sabotage(DEPLOY, 'node "$GITHUB_WORKSPACE/node_modules/convex/bin/main.js" deploy', "pnpm exec convex deploy"),
    sabotage(DEPLOY, "--typecheck disable --codegen disable", "--codegen disable"),
    // The checkout keeping its credential, or landing anywhere else.
    sabotage(DEPLOY, "          path: .preview-branch\n          persist-credentials: false", "          path: .preview-branch"),
    // A new step that runs something in the branch's directory.
    sabotage(DEPLOY, "      # The subdomain names the account", "      - name: Build\n        working-directory: .preview-branch\n        run: node scripts/anything.mjs\n\n      # The subdomain names the account"),
  ];
  for (const text of cases) assert.notDeepEqual(workflowProblems("deploy-preview.yml", text), []);
});

test("a branch-triggered or branch-checking-out job with a secret fails, and inherit counts as every secret", () => {
  const ci = "on:\n  pull_request:\n  push:\n    branches: [main]\njobs:\n  ci:\n    uses: o/r/.github/workflows/ci.yml@main\n    secrets: inherit\n";
  assert.notDeepEqual(workflowProblems("ci.yml", ci), []);
  const push = "on:\n  push:\n    branches-ignore: [main]\njobs:\n  b:\n    runs-on: x\n    steps:\n      - run: echo hi\n        env:\n          K: ${{ secrets.K }}\n";
  assert.notDeepEqual(workflowProblems("other.yml", push), []);
  const sha = "on:\n  workflow_dispatch:\njobs:\n  p:\n    runs-on: x\n    env:\n      K: ${{ secrets.K }}\n    steps:\n      - uses: actions/checkout@v5\n        with:\n          ref: ${{ inputs.sha }}\n      - run: pnpm install\n";
  assert.notDeepEqual(workflowProblems("deploy-x.yml", sha), []);
  const proven = sha.replace("      - run: pnpm install\n", '      - run: |\n          git fetch --no-tags --quiet origin main\n          git merge-base --is-ancestor "$SHA" FETCH_HEAD\n      - run: pnpm install\n');
  assert.deepEqual(workflowProblems("deploy-x.yml", proven), []);
  // A file name with "secrets." in it is not a secret.
  assert.deepEqual(workflowProblems("ok.yml", "on:\n  pull_request:\njobs:\n  t:\n    steps:\n      - run: node --test scripts/worker-secrets.mjs\n"), []);
});

test("no preview Worker secret comes from a production-only name or one a preview must never hold", () => {
  assert.deepEqual(previewSecretProblems(DEPLOY, secretsOptions), []);
  const call = "GATEWAY_SECRET AGENT_WORKER_SECRET";
  for (const name of ["BRAVE_SEARCH_API_KEY", "GOOGLE_MAPS_KEY", "ANTHROPIC_CREDIT_KEY"]) {
    assert.notDeepEqual(previewSecretProblems(sabotage(DEPLOY, call, `${call} '?${name}'`), secretsOptions), [], name);
    const env = "          AGENT_WORKER_SECRET: ${{ env.SCOPED_AGENT_WORKER_SECRET }}\n        run: |";
    assert.notDeepEqual(previewSecretProblems(sabotage(DEPLOY, env, `          ${name}: \${{ secrets.${name} }}\n${env}`), secretsOptions), [], name);
  }
  // A production-only source under an allowed name is still refused.
  assert.notDeepEqual(previewSecretProblems(sabotage(DEPLOY, call, `${call} 'GATEWAY_SECRET=RESEND_API_KEY'`), secretsOptions), []);
  for (const name of NEVER_ON_PREVIEW) assert.ok(!PREVIEW_WORKER_SECRET_NAMES.includes(name), name);
});

test("the full set of checks, which can be run by hand on a branch, holds no secret", () => {
  const caller = "on:\n  push:\n    branches: [main]\n  workflow_dispatch:\njobs:\n  mcp:\n    uses: ./.github/workflows/mcp.yml\n";
  const byHand = fullCheckFiles(caller);
  assert.deepEqual([...byHand], ["full-checks.yml", "mcp.yml"]);
  const suite = "on:\n  workflow_call:\njobs:\n  t:\n    steps:\n      - env:\n          K: ${{ secrets.SOME_KEY }}\n        run: pnpm test\n";
  assert.notDeepEqual(workflowProblems("mcp.yml", suite, byHand), []);
  assert.deepEqual(workflowProblems("deploy-x.yml", suite, byHand), []);
  assert.deepEqual(workflowProblems("full-checks.yml", caller, byHand), []);
  assert.notDeepEqual(workflowProblems("full-checks.yml", `${caller}    secrets: inherit\n`, byHand), []);
});
