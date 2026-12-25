/**
 * The full run on main, and what it means for a release.
 *
 * A pull request runs only the checks for the folders it touches, so main is
 * where a commit is proven whole: after every merge each workflow here runs
 * every job, with no path filter; only the editor's browser tests and the
 * machine runner's Mac tests are narrowed there
 * (docs/decisions/testing/ci-pipelines.md). A commit may be deployed only when
 * the newest push run of every one of them succeeded on that exact commit. A
 * run that failed, was cancelled, was skipped, is still going or never started
 * holds that commit back. Nothing else is stopped: a later merge that is green
 * throughout still ships, and re-running the failed job releases this one.
 *
 * promote-production.mjs asks before it starts a deploy, and
 * production-release.mjs asks again as the deploy's first step, so a deploy
 * started by hand is held to the same rule. promote-production.yml must wake on
 * each workflow name below; scripts/main-checks.test.mjs compares the two.
 */
export const MAIN_CHECKS = {
  "browser.yml": "Browser CI",
  "ci.yml": "CI",
  "editor-bundle.yml": "Editor bundle",
  "email-worker.yml": "Email Worker",
  "fast-guards.yml": "Fast repository guards",
  "gateway-contracts.yml": "Gateway Contracts",
  "machine-runner.yml": "Machine runner",
  "mcp.yml": "MCP Gateway",
  "workers.yml": "Workers",
};

/**
 * These run in full on every merge too, and a red one is somebody's to fix, but
 * neither tests what a deploy ships: cli.yml tests a package published on its
 * own, and web-budget.yml measures a size (Bug Basher, 2026-12-24).
 */
export const RUNS_WITHOUT_HOLDING = ["cli.yml", "web-budget.yml"];

/** The one request that lists every push run of a commit on main. */
export function mainRunsQuery(sha) {
  return new URLSearchParams({ branch: "main", head_sha: sha, event: "push", per_page: "100" }).toString();
}

/**
 * { ok, url, missing } for one commit, from the runs GitHub lists, newest
 * first. `missing` names each check that is not green and why. `past` is the
 * one check a release by hand may pass over (scripts/release-past-check.mjs),
 * and only once it has finished.
 */
export function judgeMain(runs, sha, past = null) {
  const missing = [];
  let url = null;
  for (const [file, name] of Object.entries(MAIN_CHECKS)) {
    // The newest run counts. A pending or failed one must not be hidden by an
    // older run of the same commit that passed.
    const run = (runs ?? []).find((each) =>
      each.path?.split("@")[0] === `.github/workflows/${file}` && each.head_sha === sha && each.head_branch === "main" && each.event === "push");
    if (run?.status === "completed" && run.conclusion === "success") {
      if (file === "ci.yml") url = run.html_url;
      continue;
    }
    if (name === past && run?.status === "completed") continue;
    missing.push(`${name}: ${!run ? "no run" : run.status !== "completed" ? run.status : run.conclusion}`);
  }
  return { ok: missing.length === 0, url, missing };
}
