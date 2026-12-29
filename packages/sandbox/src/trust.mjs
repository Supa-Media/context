#!/usr/bin/env node

/**
 * Keys never meet branch code (P-24, 2026-11-30). Static checks over .github/workflows, run in CI:
 *
 *   node packages/sandbox/src/trust.mjs
 *
 * 1. preview-build.yml, which builds any pushed branch, names no secret, no environment and no cache,
 *    asks for no write permission, installs with --ignore-scripts and keeps no checkout credential.
 * 2. In every workflow, a job that runs branch code holds no secret. A job runs branch code when its
 *    workflow runs on a branch (`pull_request`, `merge_group`, or `push` to anything but main) or when it
 *    checks out a ref other than main's. full-checks.yml and the suites it calls count too: anyone who can
 *    push can run them by hand on a branch. `secrets: inherit` counts as every secret. The one exception is
 *    deploy-preview.yml's deploy job, which checks the branch out as data only; it is held to that shape:
 *    the checkout keeps no credential and lands in .preview-branch, the job's own env holds no secret,
 *    and every step that touches .preview-branch is one of the shapes this file allows. A job that checks
 *    out a commit by sha passes when its first `run:` step proves that commit is on main.
 * 3. No preview Worker secret is fed from a production-only secret, or from one a preview must never hold
 *    (the search, maps and Anthropic credit keys, and the deploy credentials themselves).
 *
 * It reads YAML by indentation, the way these files are written (two spaces a level), and fails on a
 * shape it does not recognise rather than passing it. Problems name a file, a job and a rule.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const WORKFLOWS = `${REPO}.github/workflows/`;

export const BUILD_FILE = "preview-build.yml";
export const DEPLOY_FILE = "deploy-preview.yml";
export const FULL_CHECKS_FILE = "full-checks.yml";
export const DATA_JOB = "deploy";
export const DATA_PATH = ".preview-branch";
/** SUPA-432 route 2: its own runner deploy job, pinned to main, never touching the branch checkout. */
export const RUNNER_JOB = "deploy-runner";

/** Secret names no preview Worker may be given, whatever they are called there. */
export const NEVER_ON_PREVIEW = [
  "BRAVE_SEARCH_API_KEY",
  "TEX_BRAVE_SEARCH_API_KEY",
  "GOOGLE_MAPS_KEY",
  "ANTHROPIC_CREDIT_KEY",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_AI_TOKEN",
  "CLOUDFLARE_ANALYTICS_TOKEN",
  "CONVEX_DEPLOY_KEY",
  "CONVEX_PREVIEW_DEPLOY_KEY",
  "TEX_DISPATCH_TOKEN",
  "PREVIEW_R2_API_TOKEN",
  "MANAGED_R2_ACCOUNT_ID",
  "CLAUDE_CODE_OAUTH_TOKEN",
];

/** Names scripts/secrets-allowlist.json limits to environments a preview is not. */
export function productionOnlyNames(allowlist) {
  return Object.entries(allowlist.onlyIn ?? {})
    .filter(([, environments]) => Array.isArray(environments) && !environments.includes("preview"))
    .map(([name]) => name);
}

function strip(line) {
  return /^\s*#/.test(line) ? "" : line;
}

/** The `on:` block's trigger names and the push filter, read by indentation. */
export function triggers(text) {
  const lines = text.split("\n").map(strip);
  const start = lines.findIndex((line) => /^on:\s*$/.test(line) || /^"?on"?:/.test(line));
  if (start === -1) throw new Error("no on: block");
  const inline = /^on:\s*(\S.*)$/.exec(lines[start]);
  const names = new Map();
  if (inline) {
    for (const name of inline[1].replace(/[[\]]/g, "").split(",").map((part) => part.trim()).filter(Boolean)) names.set(name, "");
    return names;
  }
  let current = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const top = /^ {2}([a-z_]+):/.exec(line);
    if (top) {
      current = top[1];
      names.set(current, "");
    } else if (current && line.trim() !== "") {
      names.set(current, `${names.get(current)}${line.trim()}\n`);
    }
  }
  return names;
}

/** Whether the workflow runs on code that has not landed on main. */
export function runsOnBranches(text) {
  const on = triggers(text);
  if (on.has("pull_request") || on.has("pull_request_target") || on.has("merge_group")) return true;
  if (!on.has("push")) return false;
  const config = on.get("push");
  return !/^branches:\s*\[\s*main\s*\]\s*$/m.test(config);
}

/** Each job's name and its lines, by the two-space indentation under `jobs:`. */
export function jobs(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (start === -1) return [];
  const found = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line) && line.trim() !== "") break;
    const job = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (job) found.push({ name: job[1], lines: [] });
    else if (found.length > 0) found[found.length - 1].lines.push(line);
  }
  return found;
}

/** A job's steps (`      - ` at six spaces), each as its text. */
export function steps(jobLines) {
  const found = [];
  let open = false;
  for (const line of jobLines) {
    if (/^ {6}- /.test(line)) {
      found.push([line]);
      open = true;
    } else if (open && (/^ {8}/.test(line) || line.trim() === "")) {
      found[found.length - 1].push(line);
    } else if (/^ {0,5}\S/.test(line)) {
      open = false;
    }
  }
  return found.map((step) => step.map(strip).join("\n"));
}

/** The job-level block named `key` (four spaces in), as text. */
function jobBlock(jobLines, key) {
  const at = jobLines.findIndex((line) => new RegExp(`^ {4}${key}:`).test(line));
  if (at === -1) return "";
  const out = [jobLines[at]];
  for (const line of jobLines.slice(at + 1)) {
    if (/^ {0,4}\S/.test(line)) break;
    out.push(line);
  }
  return out.map(strip).join("\n");
}

const SECRET = /\$\{\{[^}]*\bsecrets\.([A-Za-z0-9_]+)|^\s*secrets:\s*inherit\b/m;

/** The checkouts in a job that are not main's: an explicit `ref:` that is not main. */
function branchCheckouts(jobSteps) {
  return jobSteps.filter((step) => /uses:\s*actions\/checkout@/.test(step) && /\bref:\s*(\S+)/.test(step) && !/\bref:\s*["']?(main|refs\/heads\/main)["']?\s*$/m.test(step));
}

/** The three shapes a step in the data job may take when it names the branch's directory. */
const DATA_STEPS = [
  {
    what: "the branch's checkout",
    ok: (step) => /uses:\s*actions\/checkout@/.test(step) && new RegExp(`path:\\s*${DATA_PATH.replace(".", "\\.")}\\s*$`, "m").test(step) && /persist-credentials:\s*false/.test(step),
  },
  {
    what: "the data-only install",
    ok: (step) =>
      !SECRET.test(step) &&
      /build-artifact\.mjs" convex-json \./.test(step) &&
      /-name \.npmrc -o -name \.pnpmfile\.cjs -o -name '\.env\*'/.test(step) &&
      /pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile --config\.manage-package-manager-versions=false\s*$/m.test(step) &&
      !/\b(npx|pnpm (exec|run|dlx)|yarn|npm (run|exec))\b/.test(step),
  },
  {
    what: "main's Convex CLI",
    ok: (step) =>
      /run: PREVIEW_WORKERS_DEV=\S+ node "\$GITHUB_WORKSPACE\/node_modules\/convex\/bin\/main\.js" deploy --yes --typecheck disable --codegen disable /.test(step) &&
      /--cmd "node \$GITHUB_WORKSPACE\/packages\/sandbox\/src\/convex-env\.mjs"/.test(step) &&
      step.split("\n").filter((line) => /^\s+run:/.test(line)).length === 1 &&
      !/run: \|/.test(step),
  },
  {
    what: "main's config renderer",
    ok: (step) => /run: node packages\/sandbox\/src\/config\.mjs render .* --source-root \.preview-branch(?:\s+--preview-runner\s+(?:"[^"]*"|'[^']*'|\S+))?\s*$/m.test(step) && !/run: \|/.test(step),
  },
];

/** The full set of checks: full-checks.yml and every workflow it calls. */
export function fullCheckFiles(text) {
  return new Set([FULL_CHECKS_FILE, ...[...text.matchAll(/^    uses: \.\/\.github\/workflows\/([\w.-]+)$/gm)].map((match) => match[1])]);
}

/** Problems in one workflow file. `byHand` names the files a branch can be run through by hand. */
export function workflowProblems(name, text, byHand = new Set()) {
  const problems = [];
  const code = text.split("\n").map(strip).join("\n");
  if (name === BUILD_FILE) {
    if (SECRET.test(code)) problems.push(`${name}: names a secret; the keyless build must name none`);
    if (/^\s+environment:/m.test(code)) problems.push(`${name}: names an environment; the keyless build must run in none`);
    if (/^\s+cache:|actions\/cache@|cache-dependency-path/m.test(code)) problems.push(`${name}: uses a cache, which a branch could poison for main`);
    if (/:\s*write\s*$/m.test(code)) problems.push(`${name}: asks for a write permission`);
    for (const line of code.split("\n").filter((l) => /\bpnpm install\b/.test(l))) {
      if (!/--ignore-scripts/.test(line)) problems.push(`${name}: installs without --ignore-scripts`);
    }
    for (const job of jobs(code)) {
      for (const step of steps(job.lines)) {
        if (/uses:\s*actions\/checkout@/.test(step) && !/persist-credentials:\s*false/.test(step)) problems.push(`${name}: a checkout keeps its credential`);
      }
    }
    if (jobs(code).length === 0) problems.push(`${name}: no jobs found; the checker did not understand the file`);
  }
  let onBranches;
  try {
    onBranches = runsOnBranches(code) || byHand.has(name);
  } catch (error) {
    return [...problems, `${name}: ${error.message}`];
  }
  for (const job of jobs(text)) {
    const jobSteps = steps(job.lines);
    const checkouts = branchCheckouts(jobSteps);
    const branchCode = onBranches || checkouts.length > 0;
    const jobText = job.lines.map(strip).join("\n");
    if (!branchCode || !SECRET.test(jobText)) continue;
    // SUPA-432 route 2 (brief 2c, T1): the runner deploy job is its own job, on main pinned by SHA, with one
    // checkout and no reference to the branch checkout at all. It runs only main's scripts and branch artifacts
    // are validated as data by main's script.
    if (name === DEPLOY_FILE && job.name === RUNNER_JOB && !onBranches && !jobText.includes(DATA_PATH)) {
      const checkoutSteps = jobSteps.filter((step) => /uses:\s*actions\/checkout@/.test(step));
      const pinned = checkoutSteps.length === 1 && /^\s+ref:\s*["']?\$\{\{\s*github\.sha\s*\}\}["']?\s*$/m.test(checkoutSteps[0]) && /persist-credentials:\s*false/.test(checkoutSteps[0]);
      if (!pinned) problems.push(`${name} ${job.name}: the runner deploy job must have exactly one checkout of main pinned by github.sha with no credential`);
      continue;
    }
    // SUPA-432 route 2 teardown: preview-cleanup listens to pull_request only for close and label removal, and
    // checks out main explicitly (never the merge commit) so its keys only meet main's scripts.
    if (name === "preview-cleanup.yml") {
      const checkoutSteps = jobSteps.filter((step) => /uses:\s*actions\/checkout@/.test(step));
      const mainOnly = checkoutSteps.length === 1 && /^\s+ref:\s*main\s*$/m.test(checkoutSteps[0]) && /persist-credentials:\s*false/.test(checkoutSteps[0]);
      if (!mainOnly) problems.push(`${name} ${job.name}: preview-cleanup must check out main explicitly with no credential`);
      continue;
    }
    // A checkout of a commit main already holds, by sha, proven before any other step runs.
    const firstRun = jobSteps.find((step) => /^\s+(?:- )?run:/m.test(step));
    if (!onBranches && checkouts.length > 0 && firstRun && /git fetch --no-tags --quiet origin main/.test(firstRun) && /git merge-base --is-ancestor "\$\w+" FETCH_HEAD/.test(firstRun)) continue;
    if (name === DEPLOY_FILE && job.name === DATA_JOB && !onBranches) {
      if (SECRET.test(jobBlock(job.lines, "env"))) problems.push(`${name} ${job.name}: holds a secret in the job's env, which every step sees`);
      for (const step of jobSteps) {
        if (!step.includes(DATA_PATH)) continue;
        const shape = DATA_STEPS.find((candidate) => candidate.ok(step));
        if (!shape) problems.push(`${name} ${job.name}: a step touches ${DATA_PATH} in a way this guard does not allow: ${step.split("\n")[0].trim()}`);
      }
      if (checkouts.length !== 1 || !DATA_STEPS[0].ok(checkouts[0])) problems.push(`${name} ${job.name}: the branch must be checked out once, into ${DATA_PATH}, with no credential`);
      continue;
    }
    const reason = onBranches ? "runs on a branch" : "checks out a branch";
    problems.push(`${name} ${job.name}: ${reason} and names a secret (${SECRET.exec(jobText)[0]}); keys never meet branch code`);
  }
  return problems;
}

/** Problems with what feeds the preview Workers' secrets in deploy-preview.yml. */
export function previewSecretProblems(text, { productionOnly, allowedTargets }) {
  const problems = [];
  // A Worker secret's own name may match a production one (CONTROL_PLANE_URL): what matters is its source.
  const neverTarget = new Set(NEVER_ON_PREVIEW);
  const neverSource = new Set([...NEVER_ON_PREVIEW, ...productionOnly]);
  // Wrangler itself needs these to set the secrets; they are never put on a Worker (the target check).
  const wranglerCredentials = new Set(["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]);
  for (const job of jobs(text)) {
    for (const step of steps(job.lines)) {
      if (!/wrangler\s+secret\s+(bulk|put)|scripts\/worker-secrets\.mjs/.test(step)) continue;
      for (const match of step.matchAll(/\bsecrets\.([A-Za-z0-9_]+)/g)) {
        if (neverSource.has(match[1]) && !wranglerCredentials.has(match[1])) {
          problems.push(`${DEPLOY_FILE}: a step that sets a preview Worker's secrets reads ${match[1]}, which a preview must never hold`);
        }
      }
      const call = /scripts\/worker-secrets\.mjs([^|]*)/.exec(step.replace(/\\\n/g, " "));
      const tokens = call ? call[1].split(/\s+/).filter(Boolean) : [];
      for (const raw of tokens) {
        const spec = raw.replace(/^['"]+|['"]+$/g, "").replace(/^[?!]/, "");
        const [target, source = target] = spec.split("=");
        if (neverTarget.has(target) || neverSource.has(source)) {
          problems.push(`${DEPLOY_FILE}: puts ${target} on a preview Worker from ${source}, a name a preview must never hold`);
        }
        if (!allowedTargets.has(target)) problems.push(`${DEPLOY_FILE}: puts ${target} on a preview Worker, which guards.mjs does not allow`);
      }
      for (const match of step.matchAll(/wrangler\s+secret\s+put\s+([A-Za-z0-9_]+)/g)) {
        if (neverTarget.has(match[1])) problems.push(`${DEPLOY_FILE}: puts ${match[1]} on a preview Worker, a name a preview must never hold`);
      }
    }
  }
  return problems;
}

export async function allProblems() {
  const { PREVIEW_WORKER_SECRET_NAMES } = await import("./guards.mjs");
  const allowlist = JSON.parse(readFileSync(`${REPO}scripts/secrets-allowlist.json`, "utf8"));
  const productionOnly = productionOnlyNames(allowlist);
  const problems = [];
  const names = readdirSync(WORKFLOWS).filter((file) => /\.ya?ml$/.test(file)).sort();
  for (const name of [BUILD_FILE, DEPLOY_FILE, FULL_CHECKS_FILE]) if (!names.includes(name)) problems.push(`${name} is missing`);
  const byHand = fullCheckFiles(readFileSync(`${WORKFLOWS}${FULL_CHECKS_FILE}`, "utf8"));
  if (byHand.size < 5) problems.push(`${FULL_CHECKS_FILE}: only ${byHand.size - 1} suites found; the checker did not understand the file`);
  for (const name of names) problems.push(...workflowProblems(name, readFileSync(`${WORKFLOWS}${name}`, "utf8"), byHand));
  const deploy = readFileSync(`${WORKFLOWS}${DEPLOY_FILE}`, "utf8");
  problems.push(...previewSecretProblems(deploy, { productionOnly, allowedTargets: new Set(PREVIEW_WORKER_SECRET_NAMES) }));
  for (const name of PREVIEW_WORKER_SECRET_NAMES) {
    if (NEVER_ON_PREVIEW.includes(name)) problems.push(`guards.mjs allows ${name} on a preview Worker, a name a preview must never hold`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = await allProblems();
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  if (problems.length === 0) process.stdout.write("ok: no workflow hands a key to branch code\n");
  process.exitCode = problems.length > 0 ? 1 : 0;
}
