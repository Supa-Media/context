import { pathToFileURL } from 'node:url';
import { PRODUCTION_DEPLOY_BRANCH } from './production-release.mjs';
import { responseWaitMs, retryOnRateLimit } from './github-rate-limit.mjs';

// After the full checks (full-checks.yml) succeed on a push to main, start Deploy to Production for the
// newest commit on main they succeeded on (decided by the owner, 2026-11-17;
// docs/decisions/repository-and-review.md). Staging is not consulted. A
// collapsed or still-pending staging run must not hold a release.
//
// The commit deployed is that SHA, not the branch tip at dispatch time.
// workflow_dispatch cannot take a SHA, and `ref: main` would ship whatever
// landed in the gap, including a commit they have not passed. A `prod-deploy/`
// branch at the commit pins it. The deployment event is not used, because
// that runs the workflow file at the SHA and a same-repo branch could carry
// a modified one. Deploy to Production checks them and that the commit is
// still on main before it changes anything.
//
// Only the workflow's conclusion is read: its last job already failed the run
// if a suite was skipped that should not have been (scripts/full-checks.mjs).
// One run covers a group of merges, so many commits have no run of their own;
// they are passed over, and ship inside the next green commit.
//
// One starter runs and one waits. Each pass picks the newest green commit,
// so a burst leaves at most one production run in progress and one queued.
// A queued deploy of any other commit is cancelled here. Concurrency on
// Deploy to Production does the same, and this does not depend on it.
// An in-progress production run is not cancelled: it may already have
// deployed. Its own first step stops instead, before it changes anything,
// when a newer commit is already green (scripts/production-release.mjs).

const API = 'https://api.github.com';
const COMMIT_LIMIT = 30;
// 2026-11-19: the repository's GITHUB_TOKEN limit ran out, and a rate-limited
// call failed the start. A rate-limited call now waits for the reset, up to
// this long in all for one promote, instead of failing.
const RATE_LIMIT_WAIT_MS = 15 * 60_000;

function client(env, request, { deadline, sleep, now, log }) {
  const headers = { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  return (path, init = {}) => {
    let attempt = 0;
    return retryOnRateLimit(async () => {
      const response = await request(new URL(`${API}/repos/${env.GITHUB_REPOSITORY}${path}`), { ...init, headers: { ...headers, ...init.headers } });
      if (!response.ok) {
        const body = await response.text?.().catch(() => '') ?? '';
        const error = new Error(`GitHub ${init.method ?? 'GET'} ${path} failed (HTTP ${response.status}).`);
        error.status = response.status;
        error.body = body;
        error.rateLimitWaitMs = responseWaitMs({ status: response.status, headers: response.headers, body, now: now(), attempt });
        attempt += 1;
        throw error;
      }
      return response.status === 204 ? null : response.json();
    }, { deadline, waitFor: error => error.rateLimitWaitMs ?? null, sleep, now, log });
  };
}

function refuse(env) {
  if (!/^[a-f0-9]{40}$/.test(env.EVENT_SHA ?? '') || !/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY ?? '')) {
    throw new Error('Missing or invalid commit/repository.');
  }
  if (env.EVENT_REPO !== env.GITHUB_REPOSITORY) return `event repository ${env.EVENT_REPO}`;
  if (env.EVENT_BRANCH !== 'main') return `branch ${env.EVENT_BRANCH}`;
  if (env.EVENT_CONCLUSION !== 'success') return `conclusion ${env.EVENT_CONCLUSION}`;
  if (env.EVENT_WORKFLOW !== 'Full checks') return `workflow ${env.EVENT_WORKFLOW}`;
  if (env.EVENT_EVENT !== 'push') return `the full checks ran for ${env.EVENT_EVENT}, not a push to main`;
  return null;
}

function onMain(run, sha) {
  return run?.head_sha === sha && run.head_branch === 'main';
}

async function newestRun(api, sha) {
  const params = new URLSearchParams({ branch: 'main', head_sha: sha, event: 'push', per_page: '20' });
  const data = await api(`/actions/workflows/full-checks.yml/runs?${params}`);
  return (data.workflow_runs ?? []).find(run => onMain(run, sha) && run.event === 'push') ?? null;
}

function succeeded(run) {
  return run?.status === 'completed' && run.conclusion === 'success';
}

// Newest commit on main whose newest full run succeeded. A red, skipped, or
// still-running tip is skipped so an older green commit can still ship.
async function select(api) {
  const commits = await api(`/commits?sha=main&per_page=${COMMIT_LIMIT}`);
  if (!Array.isArray(commits)) throw new Error('Commit list was not a list.');
  for (const commit of commits) {
    const sha = commit.sha;
    if (!/^[a-f0-9]{40}$/.test(sha ?? '')) continue;
    if (succeeded(await newestRun(api, sha))) return sha;
  }
  return null;
}

const QUEUED = new Set(['queued', 'waiting', 'pending', 'requested']);

// GitHub also reports a deploy that is under way as `queued` while its next
// jobs wait for a runner. On 2026-12-24 that cancelled run 51494745887 after
// Convex had deployed and before the gateway had. A run has started once any
// of its jobs has, whatever status the run itself shows. The newest attempt's
// jobs are the ones that count, which is what this endpoint returns.
async function hasStarted(api, run) {
  const data = await api(`/actions/runs/${run.id}/jobs?per_page=100`);
  return (data.jobs ?? []).some(job => job.status === 'in_progress' || job.status === 'completed');
}

// A queued run has not deployed. Cancelling it lets the newest pin take
// the one waiting slot. A run that has started is left alone.
async function cancelQueuedOthers(api, sha) {
  const data = await api('/actions/workflows/deploy-production.yml/runs?per_page=30');
  let cancelled = 0;
  for (const run of data.workflow_runs ?? []) {
    if (run.head_sha === sha || !QUEUED.has(run.status) || !run.id) continue;
    if (await hasStarted(api, run)) continue;
    await api(`/actions/runs/${run.id}/cancel`, { method: 'POST' });
    cancelled += 1;
  }
  return cancelled;
}

async function dispatchDecision(api, sha) {
  const data = await api(`/actions/workflows/deploy-production.yml/runs?head_sha=${sha}&per_page=5`);
  const newest = (data.workflow_runs ?? []).find(run => run.head_sha === sha);
  if (newest && newest.status !== 'completed') return `deploy already ${newest.status} for ${sha}`;
  if (newest?.conclusion === 'success') return `production already succeeded for ${sha}`;
  return 'dispatch';
}

async function openDeployment(api, sha) {
  const branch = `${PRODUCTION_DEPLOY_BRANCH}${sha.slice(0, 12)}`;
  const ref = `refs/heads/${branch}`;
  try {
    await api('/git/refs', { method: 'POST', body: JSON.stringify({ ref, sha }) });
  } catch (error) {
    // Only GitHub's "this ref exists" answer means the branch is already there.
    // Any other 422 (a bad sha, a rejected name) must fail the promote.
    if (!(error.status === 422 && /Reference already exists/.test(error.body ?? ''))) throw error;
    await api(`/git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha, force: true }) });
  }
  await api('/actions/workflows/deploy-production.yml/dispatches', {
    method: 'POST',
    body: JSON.stringify({ ref: branch }),
  });
}

export async function promote(env, { request = fetch, log = console.log, sleep, now = Date.now } = {}) {
  const skipped = refuse(env);
  if (skipped) return { promoted: false, reason: skipped };
  if (!env.GH_TOKEN) throw new Error('Missing GitHub Actions token.');
  const api = client(env, request, { deadline: now() + RATE_LIMIT_WAIT_MS, sleep, now, log });
  const sha = await select(api);
  if (!sha) return { promoted: false, reason: 'no commit on main has a green full run' };
  const cancelled = await cancelQueuedOthers(api, sha);
  if (cancelled) log(`Cancelled ${cancelled} queued deploy${cancelled === 1 ? '' : 's'} of an older commit.`);
  const decision = await dispatchDecision(api, sha);
  if (decision !== 'dispatch') return { promoted: false, reason: decision, sha };
  await openDeployment(api, sha);
  log(`The full checks passed on ${sha}.`);
  return { promoted: true, sha, reason: `The full checks passed on ${sha}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { promoted, reason } = await promote(process.env);
    console.log(promoted ? `Started Deploy to Production: ${reason}.` : `Not promoting: ${reason}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
