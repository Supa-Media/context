/**
 * GitHub's three datasets and how a run reads them, with a read-only installation token it mints itself
 * (`githubApp.js`). The source keeps them beside its `about.md`, in the data folder's `github/`:
 *
 * - `pull-requests.csv`: one row per pull request, keyed `<repo>#<number>`, with when it was opened, merged and
 *   deployed, the commit its merge made on the default branch, the lines it added and removed, and the kind from its
 *   `follow-up:<kind>` label (`follow_up`, for the follow-up fix rate; a label, never the body), its `project:<id>`
 *   labels (`project`, the projects it serves), and the branch it was
 *   opened from (`branch`, its head ref's name, clipped to 120 characters). Kept 400 days. A run reads the ones updated in the last three
 *   days, then carries the history back toward 90 days, a slice a run, by when they were opened. Kept rows opened before that window that still lack a merge commit are asked for it by number, the oldest 50 a run, until each has one.
 * - `deploys.csv`: one row per production deployment (an environment named production or prod), with its commit,
 *   when it started and finished, how it ended, and `run`: the Actions run that made it, from its status's log link,
 *   or "none" when no Actions run did (another app's deploy), its `task`, and for a release deployment (task
 *   "release", one a release run makes to say what it shipped) its `picks`: the main commits a cherry-picked tree
 *   carries, from its payload. Kept 90 days.
 * - `workflow-runs.csv`: one row per finished Actions run, with its commit, on the repository's default branch, and every run of its
 *   production deploy workflows on any branch, since a deploy may run on a `prod-deploy/<sha>` branch of its own. Which
 *   workflows deploy to production is read from each repository's own workflow list by name (`githubDeploys.js`), so it
 *   works for any repository; their rows say `deploy` "yes", with the run's `attempt`, and each earlier attempt of a
 *   re-run deploy is a row of its own keyed `<run id>/<attempt>`, so a failed attempt counts even when the re-run passed.
 *   `count(github/workflow-runs.started where deploy = yes and conclusion = failure)` counts every failed production
 *   deploy of every repository read. A failed deploy refused at its gate job (`GATE_JOBS`: Tex's "What this deploy
 *   includes") says `refused` "yes", read once from the run's jobs; every other failed deploy says "no". Failed deploys
 *   are that count `and refused != yes`, and refused ones a count of their own `where refused = yes`. Kept 14 days (30 until 2026-12-10, when 30 days of rows passed the 5 MB sheet write cap), and `thinRuns` keeps the
 *   busiest workflows' newest runs only once the sheet is full: a busy repository runs thousands a day.
 *
 * `deployed` is when the first production release that ships the pull request's merge finished successfully, so
 * "open to live" is `deployed - opened`. A release is a successful run of the top-level release workflow
 * (`RELEASE_WORKFLOW_NAMES`), or a deployment GitHub still says succeeded that one of its runs made, or that no
 * Actions run made. Any job that names an environment makes a deployment there, so a replay, nightly or benchmark
 * workflow that borrows the production environment's secrets is no release (Tex Worker, 2026-12-08: Tex pull requests
 * read live about 10 minutes after merge); a deployment kept before `run` was read is none either, since its deploy
 * run, kept beside it, already counts. A release run's head and its job deployments are only main's head when it
 * was dispatched, which may be ahead of what it shipped, so a run that made a release deployment is read from that
 * deployment alone: it ships its ref (the target) and every commit before it, or for a fast-lane tree cherry-picked
 * onto production (Tex, tex#678) exactly its picks and nothing merged before them. It ships the commit it deployed and every commit before it on the default
 * branch. Pull requests are squash-merged, so a release's commit is some pull request's merge commit, and the release
 * ships every pull request merged at or before that one. A release is matched by its commit, never by when it
 * started: a deploy that starts after a merge may still be shipping an older commit (2026-11-26: 104 of 573 pull
 * requests in a week read about 5 minutes early). A release whose commit is no pull request's known merge ships
 * nothing here. A deployment is no good alone: GitHub marks every older one `inactive` once a newer one goes out,
 * stamped when it was superseded. A pull request merged but not yet deployed is filled in by a later run.
 *
 * The merge commit is the pull request's own `merge_commit_sha`, from the REST list of closed pull requests, which the
 * installation's pull_requests:read covers. GraphQL's `mergeCommit` is a Commit and needs Contents, which the read-only
 * installation does not hold: asking for it failed every run (2026-11-26). The list is sorted by creation,
 * so by number, and each wanted number's page is found by galloping search: a bounded number of pages a run, never one
 * call per pull request, and history 90 days deep is reachable. That list answers with whole pull requests, bodies
 * included, since REST picks no fields: only each one's number and merge_commit_sha are taken, and nothing else is kept.
 *
 * No body, comment, review, commit message or file is read: a title, a login and a branch name are the most a row
 * says. `branch` arrived 2026-11-30 and is not backfilled: a kept row gains it when a run next reads its pull request. At most 10 repositories are read, in name order, when the owner picked none.
 */

import { cellText } from "../../sheets/csv.js";
import { appJson } from "./appFetch.js";
import { GITHUB_API, REACH_AGAIN, githubAppOf, githubHeaders, installationRepos, installationToken, withinReach } from "./githubApp.js";
import { deployWorkflows, earlierAttempts, markRefused } from "./githubDeploys.js";

const NAME = "GitHub";
const DAY_MS = 86_400_000;
/** How far back a new source reads, then each run carries it to. */
export const GITHUB_DAYS = 90;
const RECENT_MS = 3 * DAY_MS;
export const MAX_REPOS = 10;
/** Kept merged pull requests, oldest first, whose merge commit a run asks for by number when the read window did not reach them. */
export const MERGE_BACKFILL_PER_RUN = 50;
const MAX_PAGES = 10;
const PRODUCTION = ["production", "Production", "prod", "Prod"];
/**
 * The top-level release workflow, by the name a run row keeps: its successful run, or a deployment one of its jobs
 * made, fills a pull request's `deployed`. The row keeps the run's name, which a workflow's `run-name` may extend, so
 * the name is matched as a prefix: Tex's fast lane runs as "Deploy to Production (fast lane)" (Bug Basher, 2026-12-08). Other production deploy workflows (`deploy` "yes") are counted as deploys
 * but release nothing alone: Tex's "Deploy Tex Lab Runner (production)" is dispatched from main to update its runner
 * only and ships no Worker (Tex Worker, 2026-12-08). A component deploy Deploy to Production calls runs inside the
 * caller's run, so its deployment names the caller's run id and counts.
 */
const RELEASE_WORKFLOW_NAMES = Object.freeze(["Deploy to Production"]);
const isRelease = (workflow) => RELEASE_WORKFLOW_NAMES.some((name) => workflow === name || String(workflow ?? "").startsWith(`${name} `));
/** The branch a deploy runs on names its commit, so a run kept before `sha` was read still says what it shipped. */
const DEPLOY_BRANCH = "prod-deploy/";

const text = (name) => ({ name, type: "text" });
const date = (name) => ({ name, type: "date" });
const number = (name) => ({ name, type: "number" });

export const GITHUB_SETS = Object.freeze([
  Object.freeze({
    dataset: "pull-requests",
    key: "id",
    date: "opened",
    keepDays: 400,
    columns: Object.freeze([text("id"), text("repo"), number("number"), text("title"), text("author"), date("opened"), date("merged"), date("deployed"), number("lines_added"), number("lines_removed"), text("merge_commit"), text("follow_up"), text("branch"), text("project")]),
    added: Object.freeze(["merge_commit", "follow_up", "branch", "project"]),
  }),
  Object.freeze({
    dataset: "deploys",
    key: "id",
    date: "started",
    keepDays: 90,
    columns: Object.freeze([text("id"), text("repo"), text("sha"), text("environment"), date("started"), date("finished"), text("status"), text("run"), text("task"), text("picks")]),
    added: Object.freeze(["run", "task", "picks"]),
  }),
  Object.freeze({
    dataset: "workflow-runs",
    key: "id",
    date: "started",
    keepDays: 14,
    thin: (rows) => thinRuns(rows),
    columns: Object.freeze([text("id"), text("repo"), text("workflow"), text("branch"), date("started"), date("finished"), text("conclusion"), text("sha"), number("attempt"), text("deploy"), text("refused")]),
    added: Object.freeze(["sha", "attempt", "deploy", "refused"]),
  }),
]);

export const GITHUB_SOURCE = Object.freeze({ app: "github", name: NAME, dataset: "pull-requests", key: "id", date: "opened", columns: GITHUB_SETS[0].columns, sets: GITHUB_SETS });

const iso = (value) => {
  const ms = Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") : "";
};
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const clip = (value, length) => String(value ?? "").replace(/[\r\n]+/g, " ").slice(0, length);

const PR_FIELDS = "number title headRefName createdAt mergedAt updatedAt additions deletions author { login } labels(first: 20) { nodes { name } }";

/** A label `follow-up:<kind>` names what the pull request follows up (the repository's own convention; Context's is `scripts/pr-follows.mjs`). */
const FOLLOW_UP = "follow-up:";

/** The kind from a pull request's first `follow-up:` label, or "" when it has none. A label is metadata: no body is read. */
export function followUpOf(pr) {
  const names = Array.isArray(pr?.labels?.nodes) ? pr.labels.nodes.map((node) => String(node?.name ?? "")) : [];
  const label = names.find((name) => name.toLowerCase().startsWith(FOLLOW_UP));
  return label === undefined ? "" : clip(label.slice(FOLLOW_UP.length).trim().toLowerCase(), 40);
}

/** A label `project:<id>` names a project the pull request serves (Context's is `scripts/pr-project.mjs`). */
const PROJECT = "project:";

/**
 * The projects a pull request's `project:` labels name, comma-separated (`SUPA-12, SUPA-40`, `none`, `unstated`), or ""
 * when it has none. A label is metadata: no body is read.
 */
export function projectOf(pr) {
  const names = Array.isArray(pr?.labels?.nodes) ? pr.labels.nodes.map((node) => String(node?.name ?? "")) : [];
  const ids = names.filter((name) => name.toLowerCase().startsWith(PROJECT)).map((name) => name.slice(PROJECT.length).trim()).filter(Boolean);
  return clip([...new Set(ids)].join(", "), 200);
}

/**
 * `mergeSha` is the pull request's REST `merge_commit_sha`: a string, `null` when GitHub names none, or `undefined`
 * when this run did not reach it, which leaves a merged row's `merge_commit` empty so a later run reads it again.
 */
export function pullRequestRow(repo, pr, mergeSha = undefined) {
  if (!pr || !Number.isInteger(pr.number)) return null;
  const opened = iso(pr.createdAt);
  if (opened === "") return null;
  return {
    id: `${repo}#${pr.number}`,
    repo,
    number: String(pr.number),
    title: clip(pr.title, 200),
    author: clip(pr.author?.login, 60),
    opened,
    merged: iso(pr.mergedAt),
    deployed: "",
    lines_added: Number.isFinite(pr.additions) ? String(pr.additions) : "",
    lines_removed: Number.isFinite(pr.deletions) ? String(pr.deletions) : "",
    merge_commit: iso(pr.mergedAt) === "" ? "" : mergeCommitOf(mergeSha),
    follow_up: followUpOf(pr),
    branch: clip(pr.headRefName, 120),
    project: projectOf(pr),
  };
}

/** A merged pull request GitHub names no merge commit for says "none", so it is not read again for one; one not reached says "". */
function mergeCommitOf(mergeSha) {
  if (mergeSha === undefined) return "";
  return clip(mergeSha, 40) || "none";
}

/** The Actions run a deployment status's log link names (`…/actions/runs/<id>/job/<job>`), or "none". */
const ACTIONS_RUN = /\/actions\/runs\/(\d+)(?:[/?#]|$)/;
const runOfStatus = (status) => ACTIONS_RUN.exec(String(status?.logUrl ?? ""))?.[1] ?? "none";
/** A release deployment's task: one the release run makes itself to say what it shipped (its ref is the target). */
export const RELEASE_TASK = "release";
/** The most picks a release deployment's row keeps. */
export const MAX_PICKS = 20;
const FULL_SHA = /^[0-9a-f]{40}$/;

/**
 * The main commits a release deployment's payload says it cherry-picked (`{"picks": [sha, ...]}`), space-separated, or
 * "" for one that shipped its target in order. Only full lowercase shas are kept; anything else in the payload is not.
 */
export function picksOf(payload) {
  // GitHub's GraphQL `payload` is the deployment's JSON as a string, and for a deployment made over REST with an object
  // payload it can come back encoded twice (a JSON string holding the JSON), so a string is read at most twice.
  let parsed = payload;
  for (let depth = 0; depth < 2 && typeof parsed === "string"; depth += 1) {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return "";
    }
  }
  const picks = Array.isArray(parsed?.picks) ? parsed.picks : [];
  return [...new Set(picks.map((sha) => String(sha).trim().toLowerCase()).filter((sha) => FULL_SHA.test(sha)))].slice(0, MAX_PICKS).join(" ");
}

export function deployRow(repo, node) {
  if (!node || !Number.isInteger(node.databaseId)) return null;
  const started = iso(node.createdAt);
  if (started === "") return null;
  const state = String(node.latestStatus?.state ?? "").toLowerCase();
  const ended = ["success", "failure", "error", "inactive"].includes(state);
  return {
    id: String(node.databaseId),
    repo,
    sha: clip(node.commitOid, 40),
    environment: clip(node.environment, 60),
    started,
    finished: ended ? iso(node.latestStatus?.createdAt) : "",
    status: clip(state, 20),
    run: runOfStatus(node.latestStatus),
    task: clip(node.task, 40),
    picks: String(node.task ?? "") === RELEASE_TASK ? picksOf(node.payload) : "",
  };
}

/** `deploy` says the run's workflow releases to production (`githubDeploys.js`). */
export function workflowRunRow(repo, run, deploy = false) {
  if (!run || !Number.isInteger(run.id)) return null;
  const started = iso(run.run_started_at ?? run.created_at);
  if (started === "") return null;
  return {
    id: String(run.id),
    repo,
    workflow: clip(run.name, 120),
    branch: clip(run.head_branch, 120),
    started,
    finished: iso(run.updated_at),
    conclusion: clip(run.conclusion, 30),
    sha: clip(run.head_sha, 40),
    attempt: Number.isInteger(run.run_attempt) ? String(run.run_attempt) : "",
    deploy: deploy ? "yes" : "",
    refused: "",
  };
}

async function graphql(fetcher, token, query, variables) {
  const answered = await appJson(fetcher, `${GITHUB_API}/graphql`, { method: "POST", headers: { ...githubHeaders(token), "content-type": "application/json" }, body: JSON.stringify({ query, variables }) }, NAME);
  if (!answered.ok) return answered;
  if (Array.isArray(answered.body?.errors) && answered.body.errors.length > 0) return { ok: false, status: 200, said: "GitHub couldn't answer that question" };
  return { ok: true, data: answered.body?.data ?? null };
}

const parts = (repo) => {
  const [owner, name] = repo.split("/");
  return { owner, name };
};

/** Pull requests updated since `sinceMs`, newest first. */
async function recentPulls({ fetcher, token, repo, sinceMs }) {
  const query = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){pullRequests(first:100,after:$after,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{${PR_FIELDS}} pageInfo{hasNextPage endCursor}}}}`;
  const rows = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const got = await graphql(fetcher, token, query, { ...parts(repo), after });
    if (!got.ok) return got;
    const block = got.data?.repository?.pullRequests;
    const nodes = Array.isArray(block?.nodes) ? block.nodes : [];
    for (const pr of nodes) {
      if (!(Date.parse(pr?.updatedAt) >= sinceMs)) return { ok: true, rows, more: false };
      const row = pullRequestRow(repo, pr);
      if (row !== null) rows.push(row);
    }
    if (block?.pageInfo?.hasNextPage !== true) return { ok: true, rows, more: false };
    after = block.pageInfo.endCursor;
  }
  return { ok: true, rows, more: true };
}

/** Pull requests opened from `fromMs` up to `beforeMs`, through GitHub's search: the history a run carries back. */
async function olderPulls({ fetcher, token, repo, fromMs, beforeMs }) {
  const query = `query($q:String!,$after:String){search(query:$q,type:ISSUE,first:100,after:$after){nodes{... on PullRequest{${PR_FIELDS}}} pageInfo{hasNextPage endCursor}}}`;
  const q = `repo:${repo} is:pr created:${day(fromMs)}..${day(beforeMs)} sort:created-desc`;
  const rows = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const got = await graphql(fetcher, token, query, { q, after });
    if (!got.ok) return got;
    const nodes = Array.isArray(got.data?.search?.nodes) ? got.data.search.nodes : [];
    for (const pr of nodes) {
      const row = pullRequestRow(repo, pr);
      if (row !== null) rows.push(row);
    }
    if (got.data?.search?.pageInfo?.hasNextPage !== true) return { ok: true, rows, more: false };
    after = got.data.search.pageInfo.endCursor;
  }
  return { ok: true, rows, more: true };
}

/** Closed pull requests a REST page holds, newest first: 50, since each carries both repositories and stays well under the answer cap. */
const SHA_PAGE = 50;
/** The most REST pages one repository's merge commits read in a run. */
const MAX_SHA_READS = 4 * MAX_PAGES;

/**
 * The REST `merge_commit_sha` of each merged pull request in `numbers`, by number: `{ok: true, shas}` with a string or
 * null for each one reached, or the failed read. The closed list sorted by creation descends by number, so the page
 * holding a number is the first whose lowest number is at or below it, found by galloping from the last page found.
 */
export async function mergeShas({ fetcher, token, repo, numbers }) {
  const shas = new Map();
  const wanted = [...new Set(numbers)].filter(Number.isInteger).sort((a, b) => b - a);
  const pages = new Map();
  let reads = 0;
  let failed = null;
  const read = async (page) => {
    if (pages.has(page)) return pages.get(page);
    if (failed !== null || reads >= MAX_SHA_READS) return null;
    reads += 1;
    const query = new URLSearchParams({ state: "closed", sort: "created", direction: "desc", per_page: String(SHA_PAGE), page: String(page) });
    const got = await appJson(fetcher, `${GITHUB_API}/repos/${repo}/pulls?${query}`, { headers: githubHeaders(token) }, NAME);
    if (!got.ok) {
      failed = got;
      return null;
    }
    const pulls = (Array.isArray(got.body) ? got.body : []).filter((pull) => Number.isInteger(pull?.number));
    for (const pull of pulls) shas.set(pull.number, typeof pull.merge_commit_sha === "string" && pull.merge_commit_sha !== "" ? pull.merge_commit_sha : null);
    pages.set(page, pulls);
    return pulls;
  };
  const reaches = (pulls, number) => pulls.length === 0 || pulls[pulls.length - 1].number <= number;
  // Every page at or before `base` holds only numbers above the one sought.
  let base = 0;
  for (const number of wanted) {
    if (shas.has(number)) continue;
    let low = base;
    let step = 1;
    let high = base + step;
    let pulls = await read(high);
    while (pulls !== null && !reaches(pulls, number)) {
      low = high;
      step *= 2;
      high = base + step;
      pulls = await read(high);
    }
    if (pulls === null) break;
    let found = true;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      const at = await read(mid);
      if (at === null) {
        found = false;
        break;
      }
      if (reaches(at, number)) high = mid;
      else low = mid;
    }
    // Out of reads, or past the last page: no smaller number is reached either.
    if (!found || pages.get(high).length === 0) break;
    base = high - 1;
  }
  if (failed !== null) return failed;
  return { ok: true, shas: new Map(wanted.filter((number) => shas.has(number)).map((number) => [number, shas.get(number)])) };
}

/** Production deployments created since `sinceMs`, newest first. */
async function deployments({ fetcher, token, repo, sinceMs }) {
  const query = `query($owner:String!,$name:String!,$envs:[String!],$after:String){repository(owner:$owner,name:$name){deployments(first:100,after:$after,environments:$envs,orderBy:{field:CREATED_AT,direction:DESC}){nodes{databaseId commitOid environment createdAt task payload latestStatus{state createdAt logUrl}} pageInfo{hasNextPage endCursor}}}}`;
  const rows = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const got = await graphql(fetcher, token, query, { ...parts(repo), envs: PRODUCTION, after });
    if (!got.ok) return got;
    const block = got.data?.repository?.deployments;
    const nodes = Array.isArray(block?.nodes) ? block.nodes : [];
    for (const node of nodes) {
      if (!(Date.parse(node?.createdAt) >= sinceMs)) return { ok: true, rows, more: false };
      const row = deployRow(repo, node);
      if (row !== null) rows.push(row);
    }
    if (block?.pageInfo?.hasNextPage !== true) return { ok: true, rows, more: false };
    after = block.pageInfo.endCursor;
  }
  return { ok: true, rows, more: true };
}

/**
 * Finished runs created from `fromMs` (up to `beforeMs`, when given): on `branch` of all the repository's workflows,
 * or, when `workflow` is set, that workflow's runs on any branch. A repository without that workflow answers 404,
 * which is no rows, not a failure. A run of `workflow`, or of a workflow in `deployIds`, is a production deploy.
 */
async function workflowRuns({ fetcher, token, repo, branch = null, workflow = null, deployIds = new Set(), fromMs, beforeMs = null }) {
  const rows = [];
  const created = beforeMs === null ? `>=${new Date(fromMs).toISOString()}` : `${new Date(fromMs).toISOString()}..${new Date(beforeMs).toISOString()}`;
  const path = workflow === null ? "actions/runs" : `actions/workflows/${encodeURIComponent(workflow)}/runs`;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ ...(workflow === null && branch !== null ? { branch } : {}), status: "completed", per_page: "100", page: String(page), created });
    const got = await appJson(fetcher, `${GITHUB_API}/repos/${repo}/${path}?${query}`, { headers: githubHeaders(token) }, NAME);
    if (!got.ok) return workflow !== null && got.status === 404 ? { ok: true, rows: [], more: false } : got;
    const runs = Array.isArray(got.body?.workflow_runs) ? got.body.workflow_runs : [];
    for (const run of runs) {
      const row = workflowRunRow(repo, run, workflow !== null || deployIds.has(run.workflow_id));
      if (row !== null) rows.push(row);
    }
    if (runs.length < 100) return { ok: true, rows, more: false };
  }
  return { ok: true, rows, more: true };
}

const short = (sha) => String(sha ?? "").trim().toLowerCase().slice(0, 12);
/** The commit a run deployed: its own `sha`, or for a run kept before that was read, the one its branch names. */
const runSha = (run) => run.sha || (String(run.branch ?? "").startsWith(DEPLOY_BRANCH) ? String(run.branch).slice(DEPLOY_BRANCH.length) : "");

/**
 * `deployed` for each merged pull request: when the first production release of its repository that ships its merge
 * finished. A release ships a pull request when its commit is the merge commit of one merged at or after it (`known`
 * holds every pull request whose merge commit places a release; by default `pulls`). A release is a successful run of
 * the release workflow (`RELEASE_WORKFLOW_NAMES`), or a deployment still marked success that such a run made, or that
 * no Actions run made (`run` "none"). A row that already has a time is checked again once the releases read reach
 * back to its merge, so a time filled wrong is corrected, and emptied when no release ships its known merge commit;
 * one merged before them keeps what it had. Answers the rows it filled or changed.
 */
export function fillDeployed(pulls, deploys, runs = [], known = pulls) {
  const mergedAt = new Map();
  for (const pull of known) {
    const at = Date.parse(pull.merged);
    const sha = short(pull.merge_commit);
    if (sha.length === 12 && Number.isFinite(at)) mergedAt.set(`${pull.repo} ${sha}`, at);
  }
  const byRepo = new Map();
  const add = (repo, sha, started, finished, picks = "") => {
    const at = Date.parse(started);
    const done = Date.parse(finished);
    if (!Number.isFinite(at) || !Number.isFinite(done)) return;
    const list = byRepo.get(repo) ?? [];
    const picked = picks === "" ? null : new Set(picks.split(" ").map(short));
    list.push({ started: at, done, finished, picked, ships: mergedAt.get(`${repo} ${short(sha)}`) ?? Number.NaN });
    byRepo.set(repo, list);
  };
  // A run id is its repository's own: a deployment names a run of the repository it was made in.
  const runKey = (repo, id) => `${repo} ${String(id).split("/")[0]}`;
  const releaseRuns = new Set(runs.filter((run) => isRelease(run.workflow)).map((run) => runKey(run.repo, run.id)));
  const released = (deploy) => deploy.run === "none" || releaseRuns.has(runKey(deploy.repo, deploy.run));
  // A release run that made a release deployment said what it shipped: its ref (the target) or, for a tree, its picks.
  // Its head commit and its other deployments are only main's head when it was dispatched, so they ship nothing. A
  // release deployment counts when GitHub has since marked it inactive too, from when it was made (once its deploys
  // were done): a later deployment to the environment supersedes it, which takes nothing back.
  const isReleaseDeploy = (deploy) => deploy.task === RELEASE_TASK && deploy.run !== "none" && releaseRuns.has(runKey(deploy.repo, deploy.run)) && ["success", "inactive"].includes(deploy.status);
  const said = new Set(deploys.filter(isReleaseDeploy).map((deploy) => runKey(deploy.repo, deploy.run)));
  for (const deploy of deploys) {
    if (isReleaseDeploy(deploy)) add(deploy.repo, deploy.sha, deploy.started, deploy.started, deploy.picks ?? "");
    else if (deploy.status === "success" && released(deploy) && !said.has(runKey(deploy.repo, deploy.run))) add(deploy.repo, deploy.sha, deploy.started, deploy.finished);
  }
  for (const run of runs) if (run.conclusion === "success" && isRelease(run.workflow) && !said.has(runKey(run.repo, run.id))) add(run.repo, runSha(run), run.started, run.finished);
  for (const list of byRepo.values()) list.sort((a, b) => a.started - b.started);
  const filled = [];
  for (const pull of pulls) {
    if (pull.merged === "") continue;
    const merged = Date.parse(pull.merged);
    const releases = byRepo.get(pull.repo) ?? [];
    if (pull.deployed !== "" && !(releases.length > 0 && merged >= releases[0].started)) continue;
    let first = null;
    const ships = (release) => (release.picked === null ? release.ships >= merged : release.picked.has(short(pull.merge_commit)));
    for (const release of releases) if (ships(release) && (first === null || release.done < first.done)) first = release;
    if (first && first.finished !== pull.deployed) filled.push({ ...pull, deployed: first.finished });
    // A time no release read accounts for came from one that was none (a replay's deployment): the pull request is not live yet.
    else if (!first && pull.deployed !== "" && short(pull.merge_commit).length === 12) filled.push({ ...pull, deployed: "" });
  }
  return filled;
}

const cellOf = (value) => cellText(value).trim();
/** A kept sheet row as a pull request row of plain text cells. */
const pullOfSheet = (row) => Object.fromEntries(GITHUB_SETS[0].columns.map(({ name }) => [name, cellOf(row[name])]));
const deployOfSheet = (row) => Object.fromEntries(GITHUB_SETS[1].columns.map(({ name }) => [name, cellOf(row[name])]));
const runOfSheet = (row) => Object.fromEntries(GITHUB_SETS[2].columns.map(({ name }) => [name, cellOf(row[name])]));

/** When the newest kept pull request of `repo` merged since `sinceMs` with no `merge_commit` was opened (ms); NaN for none. */
function unplacedSince(rows, repo, sinceMs) {
  let newest = Number.NaN;
  for (const row of rows) {
    if (cellOf(row.repo) !== repo || cellOf(row.merged) === "" || cellOf(row.merge_commit) !== "") continue;
    const merged = Date.parse(cellOf(row.merged));
    const opened = Date.parse(cellOf(row.opened));
    if (merged >= sinceMs && Number.isFinite(opened) && !(opened <= newest)) newest = opened;
  }
  return newest;
}

/** The most kept runs a sync starts from. The 5 MB cap is about 33,000 rows, and a sheet near it ran the sync object out of memory (2026-12-24). */
export const RUNS_KEPT = 20_000;

/**
 * The kept runs, at most `most`. Every deploy and release run stays: the deploy counts and `deployed` read them. Past
 * that, the busiest workflows give up their oldest runs, down to one same number each, so a workflow with few runs
 * keeps them all. `rows` are oldest first, as the sheet is written.
 */
export function thinRuns(rows, most = RUNS_KEPT) {
  if (rows.length <= most) return rows;
  const stays = (row) => cellOf(row.deploy) === "yes" || isRelease(cellOf(row.workflow));
  const named = (row) => `${cellOf(row.repo)} ${cellOf(row.workflow)}`;
  const counts = new Map();
  let room = most;
  for (const row of rows) {
    if (stays(row)) room -= 1;
    else counts.set(named(row), (counts.get(named(row)) ?? 0) + 1);
  }
  // Smallest first: each workflow is offered an even share of what is left, and what it doesn't need goes to the busier ones.
  let each = 0;
  const sizes = [...counts.values()].sort((a, b) => a - b);
  for (const [index, size] of sizes.entries()) {
    each = Math.max(0, Math.floor(room / (sizes.length - index)));
    if (size > each) break;
    room -= size;
  }
  const spare = new Map([...counts].map(([name, size]) => [name, size - each]));
  return rows.filter((row) => {
    if (stays(row)) return true;
    const left = spare.get(named(row));
    if (left <= 0) return true;
    spare.set(named(row), left - 1);
    return false;
  });
}

const failedOf = (got) => ({ ok: false, refused: got.refused === true, said: got.said ?? "GitHub didn't answer" });

/** The newest and oldest `started` (ms) over the sheet rows `keep` passes; NaN for none. */
function runSpan(rows, keep) {
  const times = rows.filter(keep).map((row) => Date.parse(cellOf(row.started))).filter(Number.isFinite);
  return times.length === 0 ? { newestMs: Number.NaN, oldestMs: Number.NaN } : { newestMs: Math.max(...times), oldestMs: Math.min(...times) };
}

/**
 * A run's catch-up for one read: the window since the newest kept run (a day back, for late finishes), then the
 * history back toward `runFloor` when the kept rows do not reach it yet. `read({fromMs, beforeMs?})` is one read.
 */
async function catchUpRuns({ read, span, runFloor }) {
  const fresh = await read({ fromMs: Number.isFinite(span.newestMs) ? Math.max(span.newestMs - DAY_MS, runFloor) : runFloor });
  if (!fresh.ok) return fresh;
  if (!(Number.isFinite(span.oldestMs) && span.oldestMs > runFloor + 60 * 60_000)) return fresh;
  const older = await read({ fromMs: runFloor, beforeMs: span.oldestMs });
  if (!older.ok) return older;
  return { ok: true, rows: [...fresh.rows, ...older.rows], more: fresh.more || older.more };
}

/**
 * One run's reading: `{ok: true, sets: {<dataset>: {rows, more}}}` or `{ok: false, said, refused}`. `spans` are each
 * kept sheet's newest and oldest dates; `sheets` the kept rows, read so a pull request merged earlier gets its
 * `deployed` once a later deployment ships it.
 */
export async function readGithub({ kept, spans = {}, sheets = {}, now, fetcher, env }) {
  const app = githubAppOf(env);
  if (app === null) return { ok: false, refused: false, said: "This deployment has no GitHub App set up" };
  const minted = await installationToken({ app, installation: kept?.installation, fetcher, nowMs: now });
  if (!minted.ok) return failedOf(minted);
  const listed = await installationRepos({ token: minted.token, fetcher });
  if (!listed.ok) return failedOf(listed);
  const reached = withinReach(kept, listed.repos);
  if (reached === null) return failedOf({ refused: true, said: REACH_AGAIN });
  const picked = Array.isArray(kept.repos) ? new Set(kept.repos) : null;
  const repos = reached.filter((repo) => picked === null || picked.has(repo.name)).slice(0, MAX_REPOS);
  const floor = now - GITHUB_DAYS * DAY_MS;
  const span = (dataset) => spans[dataset] ?? { newestMs: Number.NaN, oldestMs: Number.NaN };
  const out = { "pull-requests": { rows: [], more: false }, deploys: { rows: [], more: false }, "workflow-runs": { rows: [], more: false } };
  const add = (dataset, got) => {
    out[dataset].rows.push(...got.rows);
    out[dataset].more ||= got.more;
  };
  for (const { name: repo, branch } of repos) {
    const pulls = span("pull-requests");
    const recent = await recentPulls({ fetcher, token: minted.token, repo, sinceMs: Number.isFinite(pulls.newestMs) ? Math.max(now - RECENT_MS, floor) : floor });
    if (!recent.ok) return failedOf(recent);
    add("pull-requests", recent);
    if (Number.isFinite(pulls.oldestMs) && pulls.oldestMs > floor + DAY_MS) {
      const older = await olderPulls({ fetcher, token: minted.token, repo, fromMs: floor, beforeMs: pulls.oldestMs });
      if (!older.ok) return failedOf(older);
      add("pull-requests", older);
    }
    // Pull requests kept before `merge_commit` was read are read again, newest first, a slice a run, so every
    // release can be placed by its commit.
    const unplaced = unplacedSince(sheets["pull-requests"] ?? [], repo, Math.max(floor, now - GITHUB_SETS[1].keepDays * DAY_MS));
    if (Number.isFinite(unplaced)) {
      const again = await olderPulls({ fetcher, token: minted.token, repo, fromMs: floor, beforeMs: Math.min(unplaced + DAY_MS, now) });
      if (!again.ok) return failedOf(again);
      add("pull-requests", again);
    }
    // Merge commits come from the REST pull request field, joined by number: GraphQL's mergeCommit needs Contents.
    const pullRows = out["pull-requests"].rows.filter((row) => row.repo === repo && row.merged !== "");
    if (pullRows.length > 0) {
      const named = await mergeShas({ fetcher, token: minted.token, repo, numbers: pullRows.map((row) => Number(row.number)) });
      if (!named.ok) return failedOf(named);
      for (const row of pullRows) if (named.shas.has(Number(row.number))) row.merge_commit = mergeCommitOf(named.shas.get(Number(row.number)));
    }
    // Kept merged pull requests the read window did not reach keep an empty merge commit: the sheet's own empty cell is
    // the cursor, so the oldest few are asked for by number each run. A row GitHub names no commit for gets "none", so
    // it is not picked again. The backfill itself never changes a row's `deployed`; `fillDeployed` may still fill an empty one.
    const readNow = new Set(out["pull-requests"].rows.map((row) => row.id));
    const opened = (row) => {
      const at = Date.parse(cellOf(row.opened));
      return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
    };
    const picked = (sheets["pull-requests"] ?? [])
      .filter((row) => cellOf(row.repo) === repo && cellOf(row.merged) !== "" && cellOf(row.merge_commit) === "" && !readNow.has(String(row.id)))
      .sort((a, b) => opened(a) - opened(b))
      .slice(0, MERGE_BACKFILL_PER_RUN);
    if (picked.length > 0) {
      const named = await mergeShas({ fetcher, token: minted.token, repo, numbers: picked.map((row) => Number(cellOf(row.number))) });
      if (!named.ok) return failedOf(named);
      for (const row of picked) {
        const number = Number(cellOf(row.number));
        if (named.shas.has(number)) out["pull-requests"].rows.push({ ...pullOfSheet(row), merge_commit: mergeCommitOf(named.shas.get(number)) });
      }
    }
    const kept = span("deploys");
    const fullDeploys = !Number.isFinite(kept.oldestMs) || kept.oldestMs > floor + DAY_MS;
    const deploys = await deployments({ fetcher, token: minted.token, repo, sinceMs: fullDeploys ? floor : Math.max(now - RECENT_MS, floor) });
    if (!deploys.ok) return failedOf(deploys);
    add("deploys", deploys);
    // Each read keeps its own span per repository, from the kept rows it could have written (default-branch rows for
    // the branch read, other-branch rows for the deploy read), so deploy history neither hides a gap in default-branch
    // runs nor is cut to the last day by a busy default branch.
    const runFloor = now - GITHUB_SETS[2].keepDays * DAY_MS;
    const keptRuns = (sheets["workflow-runs"] ?? []).filter((row) => cellOf(row.repo) === repo);
    const found = await deployWorkflows({ fetcher, token: minted.token, repo, said: NAME });
    if (!found.ok) return failedOf(found);
    const deployIds = new Set(found.workflows.map((workflow) => workflow.id));
    const runsBefore = out["workflow-runs"].rows.length;
    const defaultRuns = await catchUpRuns({ read: (window) => workflowRuns({ fetcher, token: minted.token, repo, branch, deployIds, ...window }), span: runSpan(keptRuns, (row) => cellOf(row.branch) === branch), runFloor });
    if (!defaultRuns.ok) return failedOf(defaultRuns);
    add("workflow-runs", defaultRuns);
    // A deploy on the default branch is found by both reads; `mergeSynced` keys the sheet by run id, so it is stored once.
    for (const workflow of found.workflows) {
      const deployRuns = await catchUpRuns({ read: (window) => workflowRuns({ fetcher, token: minted.token, repo, workflow: String(workflow.id), deployIds, ...window }), span: runSpan(keptRuns, (row) => cellOf(row.branch) !== branch), runFloor });
      if (!deployRuns.ok) return failedOf(deployRuns);
      add("workflow-runs", deployRuns);
    }
    // Each earlier attempt of a re-run deploy is read once, and kept as a row of its own.
    const readRuns = out["workflow-runs"].rows.slice(runsBefore);
    const have = new Set([...keptRuns.map((row) => cellOf(row.id)), ...readRuns.map((row) => row.id)]);
    const attempts = await earlierAttempts({ fetcher, token: minted.token, repo, rows: readRuns, have, rowOf: (run) => workflowRunRow(repo, run, true), said: NAME });
    if (!attempts.ok) return failedOf(attempts);
    add("workflow-runs", { rows: attempts.rows, more: false });
    // Kept runs of a deploy workflow read before `deploy` was are marked once, so a count over the sheet sees them.
    const deployNames = new Set(found.workflows.map((workflow) => workflow.name));
    const readIds = new Set(readRuns.map((row) => row.id));
    for (const row of keptRuns) {
      if (cellOf(row.deploy) !== "" || !deployNames.has(cellOf(row.workflow)) || readIds.has(cellOf(row.id))) continue;
      out["workflow-runs"].rows.push({ ...runOfSheet(row), deploy: "yes" });
    }
    // A failed deploy refused at its gate says `refused` "yes", read once from its jobs: a row read again keeps what
    // was found, and a kept failed deploy not yet looked at is read now (`markRefused`).
    // A run re-run since is a new attempt, and is read again.
    const keptRefused = new Map(keptRuns.map((row) => [`${cellOf(row.id)} ${cellOf(row.attempt)} ${cellOf(row.conclusion)}`, cellOf(row.refused)]));
    const repoRows = out["workflow-runs"].rows.filter((row) => row.repo === repo);
    for (const row of repoRows) if (!row.refused) row.refused = keptRefused.get(`${row.id} ${row.attempt} ${row.conclusion}`) ?? "";
    const inRun = new Set(repoRows.map((row) => row.id));
    const unread = keptRuns.filter((row) => !inRun.has(cellOf(row.id)) && cellOf(row.refused) === "" && cellOf(row.deploy) === "yes" && cellOf(row.conclusion) === "failure").map(runOfSheet);
    const refused = await markRefused({ fetcher, token: minted.token, repo, rows: [...repoRows, ...unread], said: NAME });
    if (!refused.ok) return failedOf(refused);
    out["workflow-runs"].rows.push(...unread.filter((row) => row.refused !== ""));
  }
  // A pull request read now, or kept from before, gets `deployed` from any release read now or kept.
  // A pull request read again keeps the `deployed` it already had unless the releases kept reach back to its merge.
  const keptById = new Map((sheets["pull-requests"] ?? []).map((row) => [String(row.id), row]));
  out["pull-requests"].rows = out["pull-requests"].rows.map((row) => {
    const before = keptById.get(row.id);
    if (!before || cellOf(before.merged) !== row.merged) return row;
    // A merge commit this run did not reach keeps the one already read.
    const commit = row.merge_commit === "" ? cellOf(before.merge_commit) : row.merge_commit;
    return { ...row, merge_commit: commit, deployed: cellOf(before.deployed) !== "" ? cellOf(before.deployed) : row.deployed };
  });
  const incomingIds = new Set(out["pull-requests"].rows.map((row) => row.id));
  const keptPulls = (sheets["pull-requests"] ?? []).filter((row) => !incomingIds.has(String(row.id))).map(pullOfSheet);
  const allDeploys = [...(sheets.deploys ?? []).map(deployOfSheet), ...out.deploys.rows];
  // Only release runs say what shipped (`fillDeployed`), so no other kept run is copied for it.
  const allRuns = [...(sheets["workflow-runs"] ?? []).filter((row) => isRelease(cellOf(row.workflow))).map(runOfSheet), ...out["workflow-runs"].rows];
  const known = [...out["pull-requests"].rows, ...keptPulls];
  const filledNow = new Map(fillDeployed(out["pull-requests"].rows, allDeploys, allRuns, known).map((row) => [row.id, row]));
  out["pull-requests"].rows = out["pull-requests"].rows.map((row) => filledNow.get(row.id) ?? row);
  out["pull-requests"].rows.push(...fillDeployed(keptPulls, allDeploys, allRuns, known));
  return { ok: true, sets: out, repos: repos.map((repo) => repo.name) };
}
