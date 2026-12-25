import { pathToFileURL } from 'node:url';
import { judgeMain, mainRunsQuery } from './main-checks.mjs';
import { MAY_RELEASE, pastCheck } from './release-past-check.mjs';

// An automatic release is dispatched on `prod-deploy/<sha>`, a branch the
// starter creates at that exact commit. workflow_dispatch cannot take a SHA,
// and dispatching `main` would ship the tip at creation time. The deployment
// event is not used: it runs the workflow file at the SHA, so a same-repo
// branch could carry a modified one. This ref is only created for a commit
// already on main, and the file that runs is the one that commit merged.
export const PRODUCTION_DEPLOY_BRANCH = 'prod-deploy/';

// The run's commit is the one this release ships. A manual press is the tip
// of main. An automatic release is the commit the pin branch points at.
export async function requireStagingRelease(env, request = fetch, may = MAY_RELEASE) {
  const ref = env.GITHUB_REF ?? '';
  const sha = env.GITHUB_SHA ?? '';
  const pin = ref.startsWith(`refs/heads/${PRODUCTION_DEPLOY_BRANCH}`) ? ref.slice(`refs/heads/${PRODUCTION_DEPLOY_BRANCH}`.length) : '';
  const manual = env.GITHUB_EVENT_NAME === 'workflow_dispatch' && ref === 'refs/heads/main';
  const pinned = env.GITHUB_EVENT_NAME === 'workflow_dispatch' && /^[0-9a-f]{12}$/.test(pin) && sha.startsWith(pin);
  if (!manual && !pinned) {
    throw new Error('Run Deploy to Production manually from main.');
  }
  if (!/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') || !/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY ?? '')) {
    throw new Error('Missing or invalid release commit/repository.');
  }
  if (!env.GH_TOKEN) throw new Error('Missing GitHub Actions read token.');
  const past = pastCheck(env, may);
  const onMain = await assertCommitOnMain(env, request, env.GITHUB_SHA);
  // Staging is not a gate (owner, 2026-11-17): a collapsed or pending staging
  // run was holding every release. Deploy Staging still runs on its own.
  // A pull request runs only the checks for what it touches; main runs them
  // all, and this is where that run stops a release (scripts/main-checks.mjs).
  // Only each workflow's conclusion counts, so a job skipped inside a green run
  // does not fail it. A missing run, a failed newest run, or a run that was not
  // a push to main is a failure: a skipped workflow did not prove the commit.
  const { ok, url, missing } = await mainVerdict(env, request, env.GITHUB_SHA, past?.check);
  if (!ok) throw new Error(`The full run on main has not passed on this commit (${missing.join('; ')}); fix or rerun it before promoting.`);
  await stopIfNewerGreen(env, request, onMain);
  return url;
}

function authHeaders(env) {
  return { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}

// `ahead` means main contains the commit. `identical` means it is the tip.
// Returns the compare payload so the caller can see the commits ahead of this one.
export async function assertCommitOnMain(env, request, sha) {
  const url = new URL(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/compare/${sha}...main`);
  const response = await request(url, { headers: authHeaders(env) });
  if (!response.ok) throw new Error(`Unable to verify the commit is on main (HTTP ${response.status}).`);
  const data = await response.json();
  if (data.status === 'ahead' || data.status === 'identical') return data;
  throw new Error(`Commit is not on main (${data.status ?? 'unknown'}).`);
}

// A deploy that has not changed anything yet must not roll an older commit
// out over one whose full run is already green. Cancelling the run keeps the
// conclusion off the failure list; the throw stops the plan step either way.
async function stopIfNewerGreen(env, request, compare) {
  if (compare.status !== 'ahead') return;
  if (!Array.isArray(compare.commits)) throw new Error('Unable to list commits newer than this deploy.');
  for (const commit of [...compare.commits].reverse()) {
    const sha = commit?.sha;
    if (!/^[a-f0-9]{40}$/.test(sha ?? '')) continue;
    if ((await mainVerdict(env, request, sha)).ok) {
      await cancelThisRun(env, request);
      throw new Error(`A newer commit on main (${sha}) is already green. This deploy is superseded.`);
    }
  }
}

async function cancelThisRun(env, request) {
  if (!env.GITHUB_RUN_ID) return;
  const url = new URL(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/cancel`);
  const response = await request(url, { method: 'POST', headers: authHeaders(env) });
  if (!response.ok) throw new Error(`Unable to cancel the superseded deploy (HTTP ${response.status}).`);
}

async function mainVerdict(env, request, sha, past = null) {
  const url = new URL(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/runs`);
  url.search = mainRunsQuery(sha);
  const response = await request(url, { headers: authHeaders(env) });
  if (!response.ok) throw new Error(`Unable to verify the full run on main (HTTP ${response.status}).`);
  return judgeMain((await response.json()).workflow_runs, sha, past);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(`Releasing ${process.env.GITHUB_SHA}: ${await requireStagingRelease(process.env)}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
