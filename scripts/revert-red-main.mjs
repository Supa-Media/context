#!/usr/bin/env node
/**
 * A red main comes out fast (Seyi, 2026-12-24; docs/decisions/testing/ci-pipelines.md,
 * "One check before a merge"). Run by `.github/workflows/revert-red-main.yml`.
 *
 * A pull request waits only for `Merge check`; every other suite runs on main in
 * full-checks.yml, and nothing deploys until that is green. So a merge that breaks a
 * suite there holds every merge after it out of production until it is undone. This
 * finds it and opens the revert, so undoing it is one press, not an investigation.
 *
 * After a failed full run on main (or by hand with no target), it reads main's
 * latest full run and the commits since the last green one:
 *
 *   - a full run still going: nothing now. Its own completion runs this again, and
 *     it may come back green (a flake), so nothing is opened against it.
 *   - main green again, or the latest run not a failure: nothing.
 *   - the suspects are the merges from the last green run up to the FIRST red one.
 *     Later red runs add merges that landed on an already red main, which are not
 *     what turned it red. Exactly one suspect: a revert pull request for it, as a
 *     draft. Several, or none found: nothing is opened, and the run summary lists
 *     them with the command that reverts one.
 *
 * By hand with a target (`gh workflow run revert-red-main.yml --ref main -f
 * target=<#PR or merge commit>`), it opens the revert for that merge, after the
 * same checks that it is a merge on main.
 *
 * It never merges and never pushes to main. The revert is a draft, so the
 * auto-merge sweep (auto-merge-on-ready.yml) leaves it alone until a person marks
 * it ready; marking it ready is the press that undoes the merge. It opens nothing
 * when any pull request (open, closed or merged) already came from its branch, or
 * an open one already says "Reverts #N" for the same pull request, or the merge
 * is itself a revert (a loop of reverts helps nobody), or the revert does not
 * apply cleanly.
 *
 * The token is GH_ADMIN_TOKEN: a pull request opened with GITHUB_TOKEN starts no
 * checks, so the revert could never merge. The workflow runs main's copy and
 * checks out main, so the token never meets branch code. Git is handed the token
 * through GIT_CONFIG_* in its own environment: never in argv, a URL, or on disk.
 *
 * That token's hourly API limit is shared with every other run and agent on its
 * account, and it does run out: on 2026-12-24 at 11:34 PM ET this stopped on a bare
 * "HTTP 403", opened nothing, and did not say why. A rate-limited call now waits for
 * the reset and tries again (github-rate-limit.mjs), up to RATE_LIMIT_WAIT_MS for the
 * whole run, and any refusal carries GitHub's own words.
 *
 *   node scripts/revert-red-main.mjs          # in CI: GH_TOKEN, GITHUB_REPOSITORY, TARGET (optional)
 *   node --test scripts/revert-red-main.test.mjs
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { responseWaitMs, retryOnRateLimit } from "./github-rate-limit.mjs";

const SHA = /^[0-9a-f]{40}$/;
export const WORKFLOW = "revert-red-main.yml";
export const FULL_CHECKS = "full-checks.yml";
export const BRANCH_PREFIX = "revert-main-";
/** GitHub's limit resets hourly, so one full wait is under this. The job's timeout is longer (revert-red-main.yml). */
export const RATE_LIMIT_WAIT_MS = 62 * 60_000;
const RUNNING = new Set(["queued", "in_progress", "waiting", "pending", "requested"]);
/** Lines the original description carries that the merge check reads, copied so the revert passes the same way. */
const COPIED_LINES = ["Project:", "UI guide:", "Mock:", "Verifier:"];
const BOT = { name: "github-actions[bot]", email: "41898282+github-actions[bot]@users.noreply.github.com" };

export const branchFor = (sha) => `${BRANCH_PREFIX}${sha.slice(0, 12)}`;

/** The pull request a squash merge's subject names, `Title (#123)`, or 0. */
export function prFromSubject(message) {
  const subject = String(message ?? "").split("\n")[0];
  return Number(/\(#(\d{1,7})\)\s*$/.exec(subject)?.[1] ?? 0);
}

/** A revert of a revert is a loop, not a fix. */
export function isRevertSubject(message) {
  return /^Revert\b/i.test(String(message ?? "").split("\n")[0].trim());
}

/** What `target` names: `{ pr }`, `{ sha }` (7 to 40 hex) or `{ problem }`. Empty is `{}`. */
export function readTarget(target) {
  const text = String(target ?? "").trim();
  if (!text) return {};
  if (/^#?\d{1,6}$/.test(text)) return { pr: Number(text.replace("#", "")) };
  if (/^[0-9a-f]{7,40}$/i.test(text)) return { sha: text.toLowerCase() };
  return { problem: `"${text.slice(0, 60).replace(/[<>`]/g, "")}" is neither a pull request number nor a commit` };
}

/** The newest run of each commit, from runs listed newest first. Cancelled and skipped runs were replaced, so they say nothing. */
export function runsByCommit(runs) {
  const map = new Map();
  for (const run of runs) {
    if (run.event !== "push" || run.head_branch !== "main" || !SHA.test(run.head_sha ?? "")) continue;
    if (run.status === "completed" && ["cancelled", "skipped"].includes(run.conclusion)) continue;
    if (!map.has(run.head_sha)) map.set(run.head_sha, run);
  }
  return map;
}

/**
 * What to do about main. `runs`: full-checks runs on main, newest first. `history(sha)`: main's commits from `sha`
 * back, newest first, `{ sha, commit: { message } }`.
 * Returns `{ action: "wait" | "none" | "open" | "report", reason, suspects, commit }`.
 */
export async function analyse(runs, history) {
  const ours = runs.filter((run) => run.event === "push" && run.head_branch === "main");
  const going = ours.find((run) => RUNNING.has(run.status));
  if (going) return { action: "wait", reason: `the full run for ${going.head_sha?.slice(0, 7)} is still ${going.status}; its result decides`, suspects: [] };
  const byCommit = runsByCommit(ours);
  const latest = ours.find((run) => byCommit.get(run.head_sha) === run);
  if (!latest) return { action: "none", reason: "no full run on main to read", suspects: [] };
  if (latest.conclusion === "success") return { action: "none", reason: "main's latest full run passed", suspects: [] };
  if (latest.conclusion !== "failure") return { action: "none", reason: `main's latest full run ended ${latest.conclusion}, not failure`, suspects: [] };
  const commits = await history(latest.head_sha);
  const since = [];
  let green = null;
  for (const commit of commits) {
    if (byCommit.get(commit.sha)?.conclusion === "success") {
      green = commit.sha;
      break;
    }
    since.push(commit);
  }
  if (!green) return { action: "report", reason: `no green full run among the last ${commits.length} commits, so the merge that turned main red cannot be placed`, suspects: since };
  since.reverse();
  const firstRed = since.findIndex((commit) => byCommit.get(commit.sha)?.conclusion === "failure");
  const suspects = since.slice(0, firstRed + 1);
  if (firstRed === -1 || suspects.length === 0) return { action: "report", reason: "no failed run after the last green one", suspects: since };
  if (suspects.length > 1) return { action: "report", reason: `${suspects.length} merges landed between the last green run and the first red one`, suspects, green };
  return { action: "open", reason: "one merge landed between the last green run and the first red one", suspects, commit: suspects[0], green, red: since[firstRed].sha };
}

/** The description line starting with `start`, as written, or "". */
export function lineOf(body, start) {
  return String(body ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.replace(/^[-*]\s+/, "").replace(/\*\*/g, "").toLowerCase().startsWith(start.toLowerCase())) ?? "";
}

/** The revert pull request's title and description. Every line the merge check reads is here. */
export function revertText({ pr, title, body, sha, why }) {
  const subject = `Revert "${String(title).replace(/"/g, "'")}"`;
  const copied = COPIED_LINES.map((start) => lineOf(body, start)).filter(Boolean);
  if (!copied.some((line) => line.startsWith("Project:"))) copied.unshift("Project: none (reverts a merge that turned main's full checks red)");
  const lines = [
    `Reverts #${pr}`,
    "",
    `This undoes ${sha.slice(0, 12)}, the merge of #${pr}. ${why}`,
    "",
    "Opened by revert-red-main.yml as a draft: it never merges by itself. Mark it ready to undo the merge (the auto-merge sweep",
    "then merges it once Merge check is green), or close it and fix forward. Reopening the change is a new pull request.",
    "",
    `Follows: #${pr} (incomplete)`,
    ...copied,
    "Size: L",
  ];
  return { title: subject.length > 250 ? `${subject.slice(0, 247)}...` : subject, body: lines.join("\n") };
}

/** Markdown for the run summary: the suspects and the command that reverts each. */
export function summary({ reason, suspects = [], opened, repo }) {
  const lines = ["## Revert a red main", "", reason.charAt(0).toUpperCase() + reason.slice(1) + "."];
  if (opened) lines.push("", `Opened ${opened}, as a draft. Mark it ready to undo the merge.`);
  if (suspects.length) {
    lines.push("", `Merges since the last green full run (${suspects.length}), oldest first:`, "");
    for (const commit of suspects) lines.push(`- ${commit.sha.slice(0, 7)} ${commit.commit.message.split("\n")[0].replace(/[<>`]/g, "")}`);
    if (!opened) {
      lines.push("", "To open the revert of one of them:", "", "```");
      for (const commit of suspects) lines.push(`gh workflow run ${WORKFLOW} --repo ${repo} --ref main -f target=${commit.sha}`);
      lines.push("```");
    }
  }
  return lines.join("\n");
}

/** GitHub's own words for a refusal, on one line, or "". */
function refusalWords(body) {
  let message = "";
  try {
    message = JSON.parse(body)?.message;
  } catch {}
  return typeof message === "string" ? message.replace(/\s+/g, " ").trim().slice(0, 200) : "";
}

/** Calls GitHub. A rate limit is waited out, up to one deadline for the whole run; any other refusal fails at once. */
export function api(env, request = fetch, { now = Date.now, sleep, log = console.log } = {}) {
  const deadline = now() + RATE_LIMIT_WAIT_MS;
  return (path, init = {}) => {
    let attempt = 0;
    return retryOnRateLimit(
      async () => {
        const response = await request(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}${path}`, {
          ...init,
          headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...init.headers },
        });
        if (response.ok) return response.status === 204 ? null : response.json();
        const body = await response.text().catch(() => "");
        const words = refusalWords(body);
        const error = new Error(`GitHub ${init.method ?? "GET"} ${path.split("?")[0]} failed (HTTP ${response.status})${words ? `: ${words}` : ""}`);
        error.status = response.status;
        error.waitMs = responseWaitMs({ status: response.status, headers: response.headers, body, now: now(), attempt });
        attempt += 1;
        throw error;
      },
      { deadline, waitFor: (error) => error.waitMs ?? null, now, log, ...(sleep && { sleep }) },
    );
  };
}

/** Git with the token in its own environment only. */
export function gitRunner(env, exec = execFileSync) {
  const basic = Buffer.from(`x-access-token:${env.GH_TOKEN}`).toString("base64");
  const gitEnv = {
    ...process.env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.https://github.com/.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    GIT_AUTHOR_NAME: BOT.name,
    GIT_AUTHOR_EMAIL: BOT.email,
    GIT_COMMITTER_NAME: BOT.name,
    GIT_COMMITTER_EMAIL: BOT.email,
    GIT_TERMINAL_PROMPT: "0",
  };
  return (args) => exec("git", args, { encoding: "utf8", env: gitEnv, stdio: ["ignore", "pipe", "pipe"] });
}

/** Why the merge `sha` of `pull` must not get a revert opened now, or "". */
async function refusal(get, env, { sha, pr, message }) {
  if (isRevertSubject(message)) return `${sha.slice(0, 7)} is itself a revert; undo it by hand if it must go`;
  const owner = env.GITHUB_REPOSITORY.split("/")[0];
  const fromBranch = await get(`/pulls?state=all&head=${encodeURIComponent(`${owner}:${branchFor(sha)}`)}&per_page=10`);
  if (fromBranch.length) return `#${fromBranch[0].number} already came from ${branchFor(sha)} (${fromBranch[0].state}${fromBranch[0].merged_at ? ", merged" : ""})`;
  if (pr) {
    const open = await get("/pulls?state=open&base=main&per_page=100");
    const says = new RegExp(`^\\s*(?:[-*]\\s+)?Reverts\\s+(?:${env.GITHUB_REPOSITORY.replace(/[.]/g, "\\.")})?#${pr}\\b`, "im");
    const same = open.find((pull) => says.test(pull.body ?? ""));
    if (same) return `#${same.number} already reverts #${pr}`;
  }
  return "";
}

/** The merge to revert, from a target, after checking it is a single-parent commit on main. */
async function resolve(get, target) {
  let sha = target.sha;
  if (target.pr) {
    const pull = await get(`/pulls/${target.pr}`);
    if (!pull.merged_at || pull.base?.ref !== "main" || !SHA.test(pull.merge_commit_sha ?? "")) throw new Error(`#${target.pr} was not merged into main`);
    sha = pull.merge_commit_sha;
  }
  const commit = await get(`/commits/${sha}`);
  if (!SHA.test(commit.sha ?? "")) throw new Error(`no commit ${sha}`);
  if ((commit.parents ?? []).length !== 1) throw new Error(`${commit.sha.slice(0, 7)} has ${(commit.parents ?? []).length} parents; only a squash merge is reverted here`);
  const { status } = await get(`/compare/${commit.sha}...main`);
  if (status !== "ahead" && status !== "identical") throw new Error(`${commit.sha.slice(0, 7)} is not on main`);
  return commit;
}

/**
 * Opens the draft revert of `commit`; returns its URL, or a reason it was not opened. `stale` is asked last, before
 * anything is pushed: a wait for the hourly limit can outlast the red it started from, and it says why to stop, or "".
 */
export async function openRevert(env, { get, git, commit, why, stale = async () => "", log = console.log }) {
  const sha = commit.sha;
  let pr = prFromSubject(commit.commit.message);
  if (!pr) pr = (await get(`/commits/${sha}/pulls`)).find((pull) => pull.merged_at && pull.base?.ref === "main")?.number ?? 0;
  if (!pr) return { reason: `${sha.slice(0, 7)} names no pull request, so its revert would say "Reverts" nothing` };
  const refused = await refusal(get, env, { sha, pr, message: commit.commit.message });
  if (refused) return { reason: refused };
  const pull = await get(`/pulls/${pr}`);
  const branch = branchFor(sha);
  git(["fetch", "--no-tags", "--quiet", "--depth=1", "origin", "main"]);
  git(["checkout", "--quiet", "--detach", "FETCH_HEAD"]);
  git(["fetch", "--no-tags", "--quiet", "--depth=2", "origin", sha]);
  try {
    git(["revert", "--no-edit", sha]);
  } catch {
    try {
      git(["revert", "--abort"]);
    } catch {}
    return { reason: `${sha.slice(0, 7)} does not revert cleanly on main's tip; undo it by hand` };
  }
  const over = await stale();
  if (over) return { reason: over };
  git(["push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`]);
  const text = revertText({ pr, title: pull.title ?? commit.commit.message.split("\n")[0], body: pull.body, sha, why });
  const opened = await get("/pulls", { method: "POST", body: JSON.stringify({ ...text, head: branch, base: "main", draft: true }) });
  // The project-link guard reads labels live; a hotfix label lets a revert of untracked work through.
  await get(`/issues/${opened.number}/labels`, { method: "POST", body: JSON.stringify({ labels: ["hotfix"] }) }).catch((error) => {
    log(`::warning::revert-red-main: opened #${opened.number} without the hotfix label: ${error.message}`);
  });
  return { url: opened.html_url, number: opened.number };
}

export async function main(env, { request = fetch, git = gitRunner(env), log = console.log, now, sleep } = {}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY ?? "")) throw new Error("GITHUB_REPOSITORY is missing");
  if (!env.GH_TOKEN) {
    log("::warning::No GH_ADMIN_TOKEN, so no revert can be opened that starts its checks.");
    return { text: summary({ reason: "no GH_ADMIN_TOKEN; nothing was read", repo: env.GITHUB_REPOSITORY }) };
  }
  const get = api(env, request, { now, sleep, log });
  const target = readTarget(env.TARGET);
  if (target.problem) throw new Error(target.problem);
  if (target.pr || target.sha) {
    const commit = await resolve(get, target);
    const result = await openRevert(env, { get, git, commit, why: "Asked for by hand (workflow_dispatch).", log });
    return { ...result, text: summary({ reason: result.url ? `asked to revert ${commit.sha.slice(0, 7)}` : result.reason, suspects: [commit], opened: result.url, repo: env.GITHUB_REPOSITORY }) };
  }
  const history = async (sha) => get(`/commits?sha=${sha}&per_page=100`);
  const readMain = async () => analyse((await get(`/actions/workflows/${FULL_CHECKS}/runs?branch=main&event=push&per_page=100`)).workflow_runs ?? [], history);
  const plan = await readMain();
  if (plan.action !== "open") return { text: summary({ reason: plan.reason, suspects: plan.suspects, repo: env.GITHUB_REPOSITORY }) };
  const why = `It is the only merge between the last green full run (${plan.green.slice(0, 7)}) and the first red one (${plan.red.slice(0, 7)}).`;
  const stale = async () => {
    const then = await readMain();
    return then.action === "open" && then.commit.sha === plan.commit.sha ? "" : `main changed while this ran: ${then.reason}`;
  };
  const result = await openRevert(env, { get, git, commit: plan.commit, why, stale, log });
  const reason = result.url ? plan.reason : `${plan.reason}, but no revert was opened: ${result.reason}`;
  return { ...result, text: summary({ reason, suspects: plan.suspects, opened: result.url, repo: env.GITHUB_REPOSITORY }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const { text } = await main(process.env);
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  } catch (error) {
    console.error(`::error::revert-red-main: ${error.message}`);
    process.exitCode = 1;
  }
}
