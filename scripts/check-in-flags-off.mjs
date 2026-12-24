/**
 * The off switch for the two check-in flags (`.github/workflows/check-in-flags-off.yml`). They change how bots check
 * in, including the bots that would revert them, so turning one off must not wait for a deploy.
 *
 * `off` puts the time in the flag's own Convex setting. `functions/lib/featureFlags.ts` reads it before the console's
 * row and the code. `clear` removes it; a console row set to `off` still holds. Neither can turn on a flag the code
 * and the console leave off, and no other flag is accepted.
 *
 * On production `clear` needs a review on the pull request that turns the flags on, made after the `off`. Bots share
 * one GitHub login, so that can't prove who approved: it is a record, not a lock.
 *
 * Then it walks every person with the existing hourly reconcile, which writes only where a person's set moved, until
 * one whole walk finds nothing left to write and no failure. Only that proves the change reached everybody.
 *
 * THIS REPOSITORY IS PUBLIC, AND SO IS EVERY WORKFLOW LOG: only the flag id, counts and seconds are printed. The CLI's
 * stderr is dropped (`scripts/check-convex-run-stderr.mjs`), and the deployment's settings never leave this process.
 *
 *   cd apps/convex && CONVEX_DEPLOY_KEY=... ENVIRONMENT=staging FLAG=... ACTION=off node ../../scripts/check-in-flags-off.mjs
 */

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Each flag and its own setting, so two runs at once cannot write back each other's old copy. */
export const SETTINGS = Object.freeze({
  "mcp.orient-one-trip-check": "CHECK_IN_FLAGS_OFF_ONE_TRIP",
  "mcp.orient-check-once": "CHECK_IN_FLAGS_OFF_CHECK_ONCE",
});
const REPO = "Supa-Media/context";
/** The pull request that turns both flags on for staff: an approval to restart is a review there. */
export const TRIAL_PR = 1724;
const REVIEW = new RegExp(`^https://github\\.com/${REPO}/pull/${TRIAL_PR}#pullrequestreview-(\\d{1,20})$`);
export const DEADLINE_MS = 5 * 60 * 1000;
const RETRY_MS = 5000;
const MAX_PAGES = 1000;

/** The inputs, or a refusal before anything is read or changed. */
export function checkInputs({ environment, flag, action, approval }) {
  if (environment !== "staging" && environment !== "production") throw new Error("the environment is staging or production");
  if (!Object.hasOwn(SETTINGS, flag)) throw new Error("only the two check-in flags can be switched here");
  if (action !== "off" && action !== "clear") throw new Error("the action is off or clear");
  const review = action === "clear" && environment === "production" ? (REVIEW.exec(approval ?? "")?.[1] ?? null) : undefined;
  if (review === null) throw new Error(`clear needs a link to the new approval: a review on pull request ${TRIAL_PR}`);
  return { flag, action, setting: SETTINGS[flag], review };
}

/**
 * When the setting was switched off, or null when it is not, from `convex env list`. Every deployment has
 * ADMIN_EMAILS, so a list without it was not really read, and must not pass for "not switched off".
 */
export function offSince(listed, setting) {
  const lines = listed.split("\n");
  if (!lines.some((line) => line.startsWith("ADMIN_EMAILS="))) throw new Error("the deployment's settings could not be read");
  const line = lines.find((each) => each.startsWith(`${setting}=`));
  return line?.slice(setting.length + 1).replace(/["']/g, "").trim() || null;
}

/** Refuses a review that is not on the trial's pull request, or was made before the flag was switched off. */
export function checkReview(review, since) {
  const [made, off] = [Date.parse(review?.submitted_at ?? ""), Date.parse(since)];
  if (review?.pull_request_url !== `https://api.github.com/repos/${REPO}/pulls/${TRIAL_PR}` || Number.isNaN(made)) {
    throw new Error("that approval could not be read");
  }
  if (Number.isNaN(off) || made <= off) throw new Error("that approval is older than the off it would clear; it needs a new one");
}

/** One walk over every person: how many were written, already right, and could not be written, page after page. */
export function walk(run) {
  let after = null;
  const total = { pushed: 0, same: 0, failed: 0, skipped: 0 };
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = JSON.parse(run(["convex", "run", "functions/flagObjects:reconcile", JSON.stringify({ after, chain: false })]));
    const counts = [answer?.pushed, answer?.same, answer?.failed, answer?.skipped];
    if (!counts.every(Number.isInteger) || !(answer.next === null || typeof answer.next === "string")) {
      throw new Error("unexpected answer");
    }
    total.pushed += answer.pushed;
    total.same += answer.same;
    total.failed += answer.failed;
    total.skipped += answer.skipped;
    if (answer.next === null) return total;
    after = answer.next;
  }
  throw new Error("too many pages");
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Make the change, then walk until a whole walk writes nothing and fails nobody, or the deadline passes. */
export async function switchFlag(inputs, { run = npx, readReview = githubReview, now = Date.now, wait = pause, log = console.log } = {}) {
  const { flag, action, setting, review } = checkInputs(inputs);
  const started = now();
  const read = () => {
    let listed;
    try {
      listed = run(["convex", "env", "list"]);
    } catch {
      throw new Error("the deployment's settings could not be read");
    }
    return offSince(listed, setting);
  };
  const since = read();
  if (action === "clear" && since !== null && review !== undefined) checkReview(await readReview(review), since);
  // Off is written every time, so its time is always the last press and an older approval can't clear it.
  if (action === "off" || since !== null) {
    try {
      run(action === "off" ? ["convex", "env", "set", setting, new Date(started).toISOString()] : ["convex", "env", "remove", setting]);
    } catch {
      throw new Error("the setting could not be changed; run it again");
    }
    if ((read() !== null) !== (action === "off")) throw new Error("the setting did not take the change; run it again");
  }
  log(`${flag}: ${action}, setting saved after ${Math.round((now() - started) / 1000)} s`);

  let written = 0;
  let last = "no walk finished";
  while (now() - started < DEADLINE_MS) {
    try {
      const { pushed, same, failed, skipped } = walk(run);
      written += pushed;
      // Nobody at all is not everybody: it means the walk could not open anyone's object.
      last = pushed + same + failed === 0 ? "nobody could be checked" : `${failed} could not be written`;
      if (pushed === 0 && failed === 0 && same > 0) {
        const seconds = Math.round((now() - started) / 1000);
        return { seconds, written, checked: same, skipped };
      }
      if (failed === 0 && pushed > 0) continue;
    } catch {
      // Never quoted: the CLI's error may name a deployment or a person.
      last = "a walk did not finish";
    }
    await wait(RETRY_MS);
  }
  throw new Error(`the setting is saved, but not everybody has it after ${DEADLINE_MS / 60000} minutes (${last}). Run it again; the hourly reconcile also retries`);
}

/** One review, read with the run's own read-only token. The error is ours: GitHub's could quote anything. */
async function githubReview(id) {
  try {
    const answer = await fetch(`https://api.github.com/repos/${REPO}/pulls/${TRIAL_PR}/reviews/${id}`, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${process.env.GITHUB_TOKEN}` },
      signal: AbortSignal.timeout(20_000),
    });
    return answer.ok ? await answer.json() : null;
  } catch {
    return null;
  }
}

function npx(args) {
  return execFileSync("npx", args, { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024, timeout: 120_000 }).toString();
}

async function main(env) {
  if (!env.CONVEX_DEPLOY_KEY) throw new Error("CONVEX_DEPLOY_KEY is not set");
  const inputs = { environment: env.ENVIRONMENT, flag: env.FLAG, action: env.ACTION, approval: env.APPROVAL };
  const { seconds, written, checked, skipped } = await switchFlag(inputs);
  const lines = [
    `${inputs.flag}: ${inputs.action} reached everybody in ${seconds} s (${written} written, ${checked} checked, ${skipped} with nothing to write to).`,
    "The gateway can keep a session for up to 10 seconds more.",
    ...(inputs.action === "clear" && inputs.environment === "production" ? [`Approval: ${inputs.approval}`] : []),
  ];
  console.log(lines.join("\n"));
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join("\n\n")}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.env);
  } catch (error) {
    console.error(`::error::check-in-flags-off: ${error.message}`);
    process.exitCode = 1;
  }
}
