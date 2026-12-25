/**
 * The off switch for the two check-in flags (`.github/workflows/check-in-flags-off.yml`). They change how bots check
 * in, including the bots that would revert them, so turning one off must not wait for a deploy.
 *
 * `off` puts the time in the flag's own Convex setting. `functions/lib/featureFlags.ts` reads it before the console's
 * row and the code. `clear` removes it; a console row set to `off` still holds. Neither can turn on a flag the code
 * and the console leave off, and no other flag is accepted.
 *
 * On production `clear` needs a review on the pull request that turns the flags on, made after the `off`, on its newest
 * commit, whose whole text is "Approved to clear <flag>", with no later review that may object. Bots share one GitHub
 * login, so that can't prove who approved: it is a record, not a lock. It sees reviews only, not comments or mail.
 *
 * Then it writes every person's set, page after page, until one whole walk has written everybody and failed nobody.
 * What Convex recorded about earlier writes is not trusted: a write whose answer was lost is in the person's object
 * and not in that record.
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

/** The whole text of a review that approves restarting one flag. Nothing beside it, so nothing can say otherwise. */
export const approvalText = (flag) => `Approved to clear ${flag}`;

/**
 * Whose approval counts: our bots' login, or somebody GitHub lists as owner, member or collaborator. Anybody at all can
 * review a public repository. GitHub can list an admin as CONTRIBUTOR, so an admin's own approval may not count, which
 * only leaves the flag off. That is why this never decides whose objection counts.
 */
const ours = (review) => review?.user?.login === "context-bots[bot]" || ["OWNER", "MEMBER", "COLLABORATOR"].includes(review?.author_association);
const says = (review) => String(review?.body ?? "").trim();

/**
 * Refuses the linked review unless it is ours, says only that it approves this flag, is on the trial's newest commit,
 * was made after the off, and nothing but another approval has followed it, whoever wrote it. `trial` is the pull
 * request's newest commit and all its reviews.
 */
export function checkReview(id, trial, since, flag) {
  const review = trial?.reviews?.find((each) => String(each?.id) === id);
  const [made, off] = [Date.parse(review?.submitted_at ?? ""), Date.parse(since)];
  if (!trial?.head || Number.isNaN(made)) throw new Error("that approval could not be read");
  if (!ours(review)) throw new Error("that review isn't from our bots or somebody GitHub lists as owner, member or collaborator");
  if (Number.isNaN(off) || made <= off) throw new Error("that approval is older than the off it would clear; it needs a new one");
  // Bots' reviews all arrive as COMMENTED, so the words decide; one that asks for changes or was dismissed never counts.
  if (review.state !== "COMMENTED" && review.state !== "APPROVED") throw new Error("that review asks for changes or was dismissed");
  if (says(review) !== approvalText(flag)) throw new Error(`that review doesn't approve it; its whole text must be "${approvalText(flag)}"`);
  if (review.commit_id !== trial.head) throw new Error(`that approval is on an older commit of pull request ${TRIAL_PR}; it needs a new one`);
  // Who objected can't be told: bots share one login, and GitHub can list an admin as a stranger. So anything later that
  // isn't an approval stops it, whoever wrote it.
  const approvals = Object.keys(SETTINGS).map(approvalText);
  const later = trial.reviews.filter((each) => each !== review && each.state !== "DISMISSED" && !(Date.parse(each.submitted_at ?? "") < made));
  if (later.some((each) => each.state === "CHANGES_REQUESTED" || !approvals.includes(says(each)))) {
    throw new Error("a later review may object to it; once that is settled, it needs a new approval");
  }
}

/** One walk that writes every person's set, page after page: how many were written, and how many could not be. */
export function walk(run) {
  let after = null;
  const total = { pushed: 0, failed: 0, skipped: 0 };
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = JSON.parse(run(["convex", "run", "functions/flagObjects:reconcile", JSON.stringify({ after, all: true, chain: false })]));
    const counts = [answer?.pushed, answer?.failed, answer?.skipped];
    if (!counts.every(Number.isInteger) || !(answer.next === null || typeof answer.next === "string")) {
      throw new Error("unexpected answer");
    }
    total.pushed += answer.pushed;
    total.failed += answer.failed;
    total.skipped += answer.skipped;
    if (answer.next === null) return total;
    after = answer.next;
  }
  throw new Error("too many pages");
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Make the change, then walk until one whole walk writes everybody and fails nobody, or the deadline passes. */
export async function switchFlag(inputs, { run = npx, readTrial = githubTrial, now = Date.now, wait = pause, log = console.log } = {}) {
  const { flag, action, setting, review } = checkInputs(inputs);
  const started = now();
  /** Tries again until the deadline. The error is `why`, never the CLI's, which could quote a setting. */
  const keepTrying = async (attempt, why) => {
    for (;;) {
      try {
        return await attempt();
      } catch {
        if (now() - started >= DEADLINE_MS) throw new Error(why);
        await wait(RETRY_MS);
      }
    }
  };
  const read = () => offSince(run(["convex", "env", "list"]), setting);

  // An off reads nothing first, so a failed read can't stop it.
  if (action === "clear" && review !== undefined) {
    const since = await keepTrying(read, "the deployment's settings could not be read; nothing was changed, run it again");
    if (since !== null) checkReview(review, await keepTrying(() => readTrial(), "the approval could not be read; nothing was changed, run it again"), since, flag);
  }
  const want = action === "off" ? new Date(started).toISOString() : null;
  const change = want === null ? ["convex", "env", "remove", setting] : ["convex", "env", "set", setting, want];
  await keepTrying(() => {
    try {
      run(change);
    } catch {
      // It may have been saved with its answer lost, or already be gone: what the setting holds now decides.
    }
    // This press's own time: an earlier off left in the setting is not this one saved.
    if (read() !== want) throw new Error("not changed yet");
  }, `the setting could not be confirmed, so ${flag} may not be ${action === "off" ? "off" : "cleared"} for anybody yet; run it again`);
  log(`${flag}: ${action}, setting saved after ${Math.round((now() - started) / 1000)} s`);

  let last = "no walk finished";
  do {
    try {
      const { pushed, failed, skipped } = walk(run);
      if (pushed > 0 && failed === 0) return { seconds: Math.round((now() - started) / 1000), written: pushed, skipped };
      // Nobody at all is not everybody: it means there was no one to write to.
      last = pushed + failed === 0 ? "nobody could be written" : `${failed} could not be written`;
    } catch {
      // Never quoted: the CLI's error may name a deployment or a person.
      last = "a walk did not finish";
    }
    await wait(RETRY_MS);
  } while (now() - started < DEADLINE_MS);
  throw new Error(`the setting is saved, but not everybody has it after ${DEADLINE_MS / 60000} minutes (${last}). Run it again; the hourly reconcile can miss somebody`);
}

/** The trial's newest commit and every review on it, read with the run's own read-only token. */
export async function githubTrial(get = githubGet) {
  const pull = `pulls/${TRIAL_PR}`;
  const reviews = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const some = await get(`${pull}/reviews?per_page=100&page=${page}`);
    if (!Array.isArray(some)) throw new Error("not read");
    reviews.push(...some);
    // The commit is read last, so a push meanwhile makes an approval old, never new.
    if (some.length < 100) return { head: (await get(pull))?.head?.sha, reviews };
  }
  throw new Error("too many pages");
}

async function githubGet(path) {
  const answer = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${process.env.GITHUB_TOKEN}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!answer.ok) throw new Error("not read");
  return await answer.json();
}

function npx(args) {
  return execFileSync("npx", args, { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024, timeout: 120_000 }).toString();
}

async function main(env) {
  if (!env.CONVEX_DEPLOY_KEY) throw new Error("CONVEX_DEPLOY_KEY is not set");
  const inputs = { environment: env.ENVIRONMENT, flag: env.FLAG, action: env.ACTION, approval: env.APPROVAL };
  const { seconds, written, skipped } = await switchFlag(inputs);
  const lines = [
    `${inputs.flag}: ${inputs.action} reached everybody in ${seconds} s (${written} written, ${skipped} with nothing to write to).`,
    "A session already open can keep the old answer for up to 10 seconds more, or up to a minute for Tex's own.",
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
