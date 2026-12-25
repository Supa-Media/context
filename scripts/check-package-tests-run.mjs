#!/usr/bin/env node
/**
 * Every workspace package that has a test suite is run by the full checks.
 *
 * ── WHAT WENT WRONG, FIVE TIMES ───────────────────────────────────────────
 *
 * `ci.yml` delegates to the framework's reusable pipeline, which filters on
 * `apps/mobile`, `apps/convex` and `packages/shared`. Nothing else under
 * `apps/`, `packages/` or `infra/` is covered by it. So a package could have a
 * green suite on a developer's machine and no CI job anywhere, and the only
 * way anybody found out was by noticing.
 *
 * Five packages were found that way, one at a time, and `mcp.yml` still
 * carries the evidence in its own comments — one per job, each opening with
 * some version of "NO CI JOB RAN THIS PACKAGE'S SUITE EITHER":
 * `packages/encryption-decryptor`, `packages/meetings`,
 * `packages/communications`, `packages/drawings`, `apps/desktop`. Two more,
 * `infra/sentry-worker` and `infra/egress-service`, were found the same way
 * and closed the same way.
 *
 * Seven discoveries of one defect, seven individual fixes, and nothing that
 * would catch the eighth. The list of covered packages lived in the workflows
 * and no check was made on the list. This is that check.
 *
 * ── WHAT IT ASSERTS ───────────────────────────────────────────────────────
 *
 * For every package under `apps/`, `packages/` or `infra/` that declares a
 * `test` script, some workflow full-checks.yml calls must show evidence
 * of RUNNING it — not of mentioning it. A path in a `paths:` filter, in a
 * concurrency group or in a comment is a mention; what counts is:
 *
 *   - `working-directory:` set to the package, or
 *   - a `run:` command naming the package's path, or
 *   - a pnpm `--filter` naming the package or its directory.
 *
 * The distinction is the whole point. `apps/convex` appears in several
 * workflows' `paths:` filters and is actually executed by exactly one job; a
 * mention-shaped check would have reported it covered for the wrong reason,
 * and would have gone on doing so after that job was deleted.
 *
 * ── WHY FULL-CHECKS.YML ───────────────────────────────────────────────────
 *
 * A pull request runs the tests its change reaches (`pnpm precheck`,
 * merge-check.yml), and full-checks.yml runs every suite on main before a
 * deploy. A suite in a workflow that file does not call runs nowhere, so only
 * the workflows it calls count, read from its `uses:` lines.
 *
 * ── AND THERE IS NO EXEMPTION LIST, DELIBERATELY ──────────────────────────
 *
 * Every package but one passed the day this was written, so an allowance
 * would have had nothing legitimate in it and would only ever be the place
 * the next gap hides — which is the defect this file exists for, wearing a
 * different hat. A package that genuinely cannot run in CI is a decision to
 * argue in `docs/decisions/testing.md`, not a line to add here.
 *
 * Run `node scripts/check-package-tests-run.mjs --self-test` to prove the
 * rule catches what it claims.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fullCheckSuites } from "./lib/workflow-jobs.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORKSPACE_DIRS = ["apps", "packages", "infra", "plugins"];

/**
 * A YAML-ish comment strip.
 *
 * Whole-line comments go, and so does a trailing ` #…`. A `#` with no space
 * before it is left alone, because it occurs inside values here (anchors,
 * colours, fragments) and dropping it would corrupt the line rather than
 * clean it.
 */
export function stripComments(text) {
  return text
    .split("\n")
    .map((line) => (line.trim().startsWith("#") ? "" : line.replace(/\s#.*$/, "")))
    .join("\n");
}

/** A call to the framework's reusable CI pipeline. */
const FRAMEWORK_CI = /^\s*uses:\s*Supa-Media\/supa-framework\/\.github\/workflows\/ci\.yml@/m;

/**
 * Which of `workflows` shows evidence of running `pkg`, and how.
 *
 * Exported and pure so the self-test drives the same function the real run
 * does. A guard whose rules are only reachable through the filesystem is one
 * whose rules are only ever checked against the filesystem's current state.
 */
export function evidenceOfExecution(pkg, workflows) {
  const path = pkg.path.replace(/\\/g, "/");
  const found = [];
  for (const workflow of workflows) {
    if (!workflow.inFullChecks) continue;
    const text = workflow.text;
    const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const name = pkg.name ? pkg.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : null;
    // `- ` because both spellings are valid YAML: a plain key under a step,
    // and the first key of the step itself. The self-test caught this file
    // matching only the first before it had run against the repository once.
    if (new RegExp(`^\\s*(- )?working-directory:\\s*${escaped}\\s*$`, "m").test(text)) {
      found.push({ workflow: workflow.name, how: "working-directory" });
    } else if (new RegExp(`^\\s*(- )?run:.*${escaped}`, "m").test(text)) {
      found.push({ workflow: workflow.name, how: "run" });
    } else if (name && new RegExp(`--filter\\s+["']?(\\./)?(${name}|${escaped})`).test(text)) {
      found.push({ workflow: workflow.name, how: "filter" });
    } else if (path === "apps/convex" && FRAMEWORK_CI.test(text)) {
      // The framework's reusable pipeline runs `Test Convex Backend` as
      // `cd apps/convex && pnpm run test` when no `convex-package` is passed
      // (supa-framework .github/workflows/ci.yml). Since 2026-10-07 that is
      // the only place the control-plane suite runs whole;
      // Gateway Contracts used to run it a second time.
      found.push({ workflow: workflow.name, how: "framework ci" });
    }
  }
  return found;
}

/** Every package with a `test` script, and every workflow, read from disk. */
function readRepository(root) {
  const packages = [];
  for (const area of WORKSPACE_DIRS) {
    const areaPath = join(root, area);
    if (!existsSync(areaPath)) continue;
    for (const entry of readdirSync(areaPath, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = join(areaPath, entry.name, "package.json");
      if (!existsSync(manifest)) continue;
      let parsed;
      try {
        parsed = JSON.parse(readFileSync(manifest, "utf8"));
      } catch {
        throw new Error(`${area}/${entry.name}/package.json does not parse`);
      }
      const test = parsed?.scripts?.test;
      if (typeof test !== "string" || test.trim() === "") continue;
      packages.push({ path: `${area}/${entry.name}`, name: parsed.name ?? null });
    }
  }
  const workflows = [];
  const dir = join(root, ".github", "workflows");
  const suites = fullCheckSuites(readFileSync(join(dir, "full-checks.yml"), "utf8"));
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".yml") && !file.endsWith(".yaml")) continue;
    const text = stripComments(readFileSync(join(dir, file), "utf8"));
    workflows.push({ name: file, text, inFullChecks: suites.includes(file) });
  }
  return { packages, workflows };
}

/** The packages nothing in the full checks runs. */
export function uncovered(packages, workflows) {
  return packages.filter((pkg) => evidenceOfExecution(pkg, workflows).length === 0);
}

function selfTest() {
  const caller = "jobs:\n  a:\n    uses: ./.github/workflows/a.yml\n  ci:\n    uses: ./.github/workflows/ci.yml\n  # uses: ./.github/workflows/b.yml\n";
  if (fullCheckSuites(caller).join() !== "a.yml,ci.yml") throw new Error("self-test: the full checks' suites were misread");
  const workflow = (name, on, body) => ({
    name,
    text: stripComments(`${on}\n${body}`),
    inFullChecks: fullCheckSuites(caller).includes(name),
  });
  const SUITE = "on:\n  workflow_call:\njobs:";
  const pkg = { path: "packages/thing", name: "@context/thing" };

  const cases = [
    [
      "a working-directory at the package counts",
      [workflow("a.yml", SUITE, "      - working-directory: packages/thing\n        run: node test/test.mjs")],
      true,
    ],
    [
      "a run command naming the path counts",
      [workflow("a.yml", SUITE, "      - run: node packages/thing/test/test.mjs")],
      true,
    ],
    [
      "a pnpm filter naming the package counts",
      [workflow("a.yml", SUITE, "      - run: pnpm --filter @context/thing test")],
      true,
    ],
    [
      // The rule this file exists for. A paths: filter is the most common way
      // a package is named by a workflow that never runs it.
      "a paths: filter is a mention and does not count",
      [workflow("a.yml", "on:\n  push:\n    paths:\n      - packages/thing/**\njobs:", "      - run: echo hi")],
      false,
    ],
    [
      "a workflow the full checks do not call does not count",
      [workflow("b.yml", SUITE, "      - working-directory: packages/thing\n        run: node test/test.mjs")],
      false,
    ],
    [
      "a comment naming the package does not count",
      [workflow("a.yml", SUITE, "      # working-directory: packages/thing\n      - run: echo hi")],
      false,
    ],
    [
      "the framework's CI pipeline runs apps/convex",
      [workflow("ci.yml", SUITE, "  ci:\n    uses: Supa-Media/supa-framework/.github/workflows/ci.yml@main")],
      true,
      { path: "apps/convex", name: "@context/convex" },
    ],
    [
      "and no other package",
      [workflow("ci.yml", SUITE, "  ci:\n    uses: Supa-Media/supa-framework/.github/workflows/ci.yml@main")],
      false,
    ],
    [
      "no workflows at all is not coverage",
      [],
      false,
    ],
  ];

  for (const [label, workflows, expected, subject = pkg] of cases) {
    const got = evidenceOfExecution(subject, workflows).length > 0;
    if (got !== expected) {
      throw new Error(`self-test: ${label} — expected ${expected}, got ${got}`);
    }
  }

  // A guard that reports nothing because it found nothing to check is the
  // failure this repository keeps meeting. Prove the reporting path fires.
  const missed = uncovered([pkg], [workflow("a.yml", SUITE, "      - run: echo hi")]);
  if (missed.length !== 1) throw new Error("self-test: an uncovered package must be reported");

  console.log(`ok   self-test passed (${cases.length + 1} cases)`);
}

function main() {
  if (process.argv.slice(2).includes("--self-test")) {
    selfTest();
    return;
  }
  const { packages, workflows } = readRepository(ROOT);
  if (packages.length === 0) {
    console.error("FAIL — no package with a test script was found, which cannot be right.");
    process.exit(1);
  }
  const missing = uncovered(packages, workflows);
  if (missing.length > 0) {
    console.error(
      `FAIL — ${missing.length} package(s) with a test suite are not run by any workflow full-checks.yml calls:\n` +
        missing.map((pkg) => `  ${pkg.path} (${pkg.name ?? "unnamed"})`).join("\n") +
        "\n\nAdd a job that runs the suite to a workflow full-checks.yml calls.\n" +
        "See the header of this file for why an exemption list is not the answer.",
    );
    process.exit(1);
  }
  const suiteCount = workflows.filter((one) => one.inFullChecks).length;
  console.log(
    `OK — ${packages.length} package(s) with a test suite, each run by one of ${suiteCount} workflow(s) in the full checks.`,
  );
}

main();
