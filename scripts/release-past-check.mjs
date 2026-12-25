#!/usr/bin/env node
/**
 * Releasing one commit past one failing check, by hand.
 *
 * A red workflow on main stops a release (scripts/main-checks.mjs), and most of
 * what ships can only be rolled back by a revert through main. So an unrelated
 * failure could hold an urgent fix. Deploy to Production takes a check to pass
 * over, asked for by Bug Basher and approved by Torvalds (2026-12-24). Each
 * limit they set is refused here, not only described:
 *
 * - one named check, the exact commit being deployed, and a reason, in one run;
 *   a re-run is refused, and nothing is stored, so the next release is held to
 *   the full rule again;
 * - never CI or Fast repository guards, and never a check that tests a part this
 *   release would deploy: fix or revert that instead;
 * - only a check that finished without passing. One that is still running or
 *   never ran has not said anything yet;
 * - only a login in MAY_RELEASE, which is empty: every bot starts workflows as
 *   the same GitHub App, so its login does not say who is asking.
 *
 * production-release.mjs applies the first group before the plan is made, and
 * this file runs after it, when the parts being released are known.
 * promote-production.mjs leaves such a run alone while it waits.
 */
import { appendFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * GitHub logins that belong to Bug Basher or Torvalds alone. Neither has one yet.
 *
 * The pull request that adds the first login needs its own yes from Torvalds
 * (2026-12-24). It must also deal with the two ways a waiting release can still
 * be replaced, since GitHub keeps one waiting run per concurrency group: Promote
 * starting a deploy within about a second of it, and another deploy started by
 * hand. Close both, or make a replaced release show clearly as not released, so
 * that it can be run again.
 */
export const MAY_RELEASE = [];

/** The checks that may be passed over, and the deploy-plan parts each one tests. */
export const TESTS = {
  "Browser CI": ["web", "ota", "router"],
  "Editor bundle": ["web", "ota"],
  "Email Worker": ["email"],
  "Gateway Contracts": ["convex", "gateway"],
  "MCP Gateway": ["convex", "gateway", "bot_runner", "sentry", "embed", "web", "ota"],
  "Machine runner": ["gateway"],
  Workers: ["router", "transcribe", "egress", "bot_runner"],
};

/** How the run is titled; deploy-production.yml's run-name writes it and Promote looks for it. */
export const PAST_TITLE = "Deploy to Production, past ";

/** null for an ordinary release; otherwise what was asked, or a refusal. */
export function pastCheck(env, may = MAY_RELEASE) {
  const check = (env.PAST_CHECK ?? "").trim();
  const commit = (env.PAST_COMMIT ?? "").trim();
  const reason = (env.PAST_REASON ?? "").replace(/\s+/g, " ").trim();
  if (!check || check === "none") {
    if (commit || reason) throw new Error("A commit or a reason was given with no check to pass over.");
    return null;
  }
  if (!Object.hasOwn(TESTS, check)) throw new Error(`${check} can never be passed over; fix it or revert.`);
  if (!reason) throw new Error("Say why this release cannot wait for the check.");
  if (!/^[0-9a-f]{40}$/.test(commit) || commit !== env.GITHUB_SHA) throw new Error(`This run would deploy ${env.GITHUB_SHA}, not the commit named (${commit || "none"}).`);
  if (env.GITHUB_RUN_ATTEMPT !== "1") throw new Error("Passing over a check is for one release; start a new run instead of re-running this one.");
  if (env.FULL_DEPLOY === "true") throw new Error("A full deployment releases every part, so no check may be passed over.");
  // Both: the first names who started the run, the second who is running it now.
  for (const login of [env.GITHUB_ACTOR, env.GITHUB_TRIGGERING_ACTOR]) {
    if (!login || !may.includes(login)) throw new Error(`${login || "An unknown login"} may not release past a failing check; only Bug Basher and Torvalds may.`);
  }
  return { check, commit, reason, by: env.GITHUB_ACTOR };
}

/** Refuses when the plan deploys a part the check tests, or does not say. */
export function refuseTestedParts(check, parts) {
  const tested = TESTS[check].filter((part) => parts?.[part] !== "false");
  if (tested.length) throw new Error(`${check} tests what this release would deploy (${tested.join(", ")}); fix it or revert.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const past = pastCheck(process.env);
    if (past) {
      refuseTestedParts(past.check, JSON.parse(process.env.PARTS || "{}"));
      const text = `Releasing ${past.commit} past ${past.check}, started by ${past.by}. Reason: ${past.reason}`;
      console.log(text);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text.replace(/[<>&`[\]!]/g, "\\$&")}\n`);
    } else {
      console.log("No check is passed over.");
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
