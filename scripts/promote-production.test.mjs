import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { promote } from './promote-production.mjs';
import { parseOnBlock } from './check-workflow-triggers.mjs';
import { PRODUCTION_DEPLOY_BRANCH } from './production-release.mjs';
import { MAIN_CHECKS } from './main-checks.mjs';
import { PAST_TITLE } from './release-past-check.mjs';

const TIP = 'b'.repeat(40);
const OLDER = 'a'.repeat(40);
const env = {
  EVENT_SHA: TIP,
  EVENT_WORKFLOW: 'CI',
  EVENT_EVENT: 'push',
  EVENT_BRANCH: 'main',
  EVENT_REPO: 'example/app',
  EVENT_CONCLUSION: 'success',
  GITHUB_REPOSITORY: 'example/app',
  GH_TOKEN: 'fake-test-token',
};
const green = sha => ({ head_sha: sha, head_branch: 'main', status: 'completed', conclusion: 'success', event: 'push', html_url: 'https://example.com/run' });

/**
 * CI runs keyed by sha (every other check on main is green unless `red` names
 * its workflow file), staging runs, the commits on main newest first, and
 * any production runs already open for a sha. `jobs` is keyed by run id.
 */
function github({ commits = [TIP], ci = {}, red = [], staging = {}, production = {}, jobs = {}, tip = TIP } = {}) {
  production.queued ??= [];
  const calls = [];
  const request = async (url, init = {}) => {
    assert.equal(init.headers.Authorization, 'Bearer fake-test-token');
    const path = url.pathname;
    if (path.endsWith('/commits/main')) return { ok: true, status: 200, json: async () => ({ sha: tip }) };
    if (path.endsWith('/commits')) {
      assert.equal(url.searchParams.get('sha'), 'main');
      return { ok: true, status: 200, json: async () => commits.map(sha => ({ sha })) };
    }
    if (path.endsWith('/actions/runs')) {
      const sha = url.searchParams.get('head_sha');
      assert.equal(url.searchParams.get('event'), 'push');
      return { ok: true, status: 200, json: async () => ({
        workflow_runs: [
          ...(ci[sha] ?? []).map(run => ({ ...run, path: '.github/workflows/ci.yml' })),
          ...Object.keys(MAIN_CHECKS).filter(file => file !== 'ci.yml').map(file => ({ ...green(sha), conclusion: red.includes(file) ? 'failure' : 'success', path: `.github/workflows/${file}` })),
        ],
      }) };
    }
    if (path.endsWith('/deploy-staging.yml/runs')) {
      const sha = url.searchParams.get('head_sha');
      return { ok: true, status: 200, json: async () => ({ workflow_runs: staging[sha] ?? [] }) };
    }
    if (path.endsWith('/deploy-production.yml/runs')) {
      const sha = url.searchParams.get('head_sha');
      if (!sha) return { ok: true, status: 200, json: async () => ({ workflow_runs: production.queued ?? [] }) };
      return { ok: true, status: 200, json: async () => ({ workflow_runs: production[sha] ?? [] }) };
    }
    if (path.includes('/actions/runs/') && path.endsWith('/jobs')) {
      return { ok: true, status: 200, json: async () => ({ jobs: jobs[path.split('/').at(-2)] ?? [] }) };
    }
    if (path.includes('/actions/runs/') && path.endsWith('/cancel') && init.method === 'POST') {
      calls.push({ cancel: path });
      return { ok: true, status: 202, json: async () => ({}) };
    }
    if (path.endsWith('/git/refs') && init.method === 'POST') {
      calls.push(JSON.parse(init.body));
      return { ok: true, status: 201, json: async () => ({ ref: calls.at(-1).ref }) };
    }
    if (path.endsWith('/dispatches') && init.method === 'POST') {
      calls.push(JSON.parse(init.body));
      return { ok: true, status: 204, json: async () => null };
    }
    throw new Error(`unexpected ${init.method ?? 'GET'} ${url}`);
  };
  return { request, calls };
}
const quiet = { sleep: async () => {}, log: () => {} };

test('a green CI run of the tip deploys that commit without asking staging', async () => {
  const gh = github({ ci: { [TIP]: [green(TIP)] } });
  const result = await promote(env, { ...quiet, request: gh.request });
  assert.equal(result.promoted, true);
  assert.equal(result.sha, TIP);
  assert.deepEqual(gh.calls, [
    { ref: `refs/heads/${PRODUCTION_DEPLOY_BRANCH}${TIP.slice(0, 12)}`, sha: TIP },
    { ref: `${PRODUCTION_DEPLOY_BRANCH}${TIP.slice(0, 12)}` },
  ]);
});

test('a skipped job inside a green CI run does not block the deploy', async () => {
  const run = { ...green(TIP), jobs: [{ name: 'ci / Test Shared Package', conclusion: 'skipped' }] };
  const gh = github({ ci: { [TIP]: [run] }, staging: { [TIP]: [green(TIP)] } });
  assert.equal((await promote(env, { ...quiet, request: gh.request })).promoted, true);
});

test('a still-pending staging run does not hold the deploy', async () => {
  const gh = github({ ci: { [TIP]: [green(TIP)] } });
  const seen = [];
  const request = async (url, init) => {
    seen.push(url.pathname);
    return gh.request(url, init);
  };
  const result = await promote(env, { ...quiet, request });
  assert.equal(result.promoted, true);
  assert.equal(result.sha, TIP);
  assert.ok(seen.every(path => !path.includes('deploy-staging')));
});

test('red CI on the tip deploys nothing when it is the only commit, and deploys the older green one', async () => {
  const red = github({ ci: { [TIP]: [{ ...green(TIP), conclusion: 'failure' }] }, staging: { [TIP]: [green(TIP)] } });
  const blocked = await promote(env, { ...quiet, request: red.request });
  assert.equal(blocked.promoted, false);
  assert.deepEqual(red.calls, []);

  const older = github({
    commits: [TIP, OLDER],
    ci: { [TIP]: [{ ...green(TIP), conclusion: 'failure' }], [OLDER]: [green(OLDER)] },
    staging: { [OLDER]: [green(OLDER)] },
  });
  const result = await promote(env, { ...quiet, request: older.request });
  assert.equal(result.promoted, true);
  assert.equal(result.sha, OLDER);
});

test('a red gateway, Workers or email run on main stops the commit though CI is green', async () => {
  for (const file of Object.keys(MAIN_CHECKS).filter(each => each !== 'ci.yml')) {
    const gh = github({ ci: { [TIP]: [green(TIP)] }, red: [file] });
    const said = [];
    const result = await promote(env, { ...quiet, log: line => said.push(line), request: gh.request });
    assert.equal(result.promoted, false, file);
    assert.deepEqual(gh.calls, []);
    assert.ok(said.some(line => line.includes(`${MAIN_CHECKS[file]}: failure`)), file);
  }
});

test('the last check to finish starts the deploy, whichever it is', async () => {
  for (const name of Object.values(MAIN_CHECKS)) {
    const gh = github({ ci: { [TIP]: [green(TIP)] } });
    assert.equal((await promote({ ...env, EVENT_WORKFLOW: name }, { ...quiet, request: gh.request })).promoted, true, name);
  }
});

test('a skipped CI workflow is not a pass, so a later green commit is the one deployed', async () => {
  const gh = github({
    commits: [TIP, OLDER],
    ci: { [TIP]: [{ ...green(TIP), conclusion: 'skipped' }], [OLDER]: [green(OLDER)] },
    staging: { [OLDER]: [green(OLDER)] },
  });
  const result = await promote(env, { ...quiet, request: gh.request });
  assert.equal(result.sha, OLDER);
});

test('a green CI deploys even when staging never finishes', async () => {
  const gh = github({ ci: { [TIP]: [green(TIP)] } });
  const result = await promote(env, { ...quiet, request: gh.request });
  assert.equal(result.promoted, true);
  assert.equal(gh.calls.length, 2);
});

test('a commit already deploying or already in production is not deployed again', async () => {
  for (const run of [
    { head_sha: TIP, status: 'in_progress', conclusion: null },
    { head_sha: TIP, status: 'completed', conclusion: 'success' },
  ]) {
    const gh = github({
      ci: { [TIP]: [green(TIP)] },
      staging: { [TIP]: [green(TIP)] },
      production: { [TIP]: [run] },
    });
    const result = await promote(env, { ...quiet, request: gh.request });
    assert.equal(result.promoted, false);
    assert.deepEqual(gh.calls, []);
  }
});

test('a failed production run of the same commit is retried', async () => {
  const gh = github({
    ci: { [TIP]: [green(TIP)] },
    staging: { [TIP]: [green(TIP)] },
    production: { [TIP]: [{ head_sha: TIP, status: 'completed', conclusion: 'failure' }] },
  });
  assert.equal((await promote(env, { ...quiet, request: gh.request })).promoted, true);
  assert.equal(gh.calls.length, 2);
});

test('a newer green commit wins over an older one whose CI finished later', async () => {
  const gh = github({
    commits: [TIP, OLDER],
    ci: { [TIP]: [green(TIP)], [OLDER]: [green(OLDER)] },
    staging: { [TIP]: [green(TIP)], [OLDER]: [green(OLDER)] },
  });
  // The wake-up names the older commit. Selection still deploys the tip.
  const result = await promote({ ...env, EVENT_SHA: OLDER }, { ...quiet, request: gh.request });
  assert.equal(result.sha, TIP);
});

test('a queued deploy of another commit is cancelled, and one that has started is not', async () => {
  const queued = { id: 5, head_sha: OLDER, status: 'queued' };
  const waiting = { id: 6, head_sha: 'd'.repeat(40), status: 'waiting' };
  const started = { id: 7, head_sha: 'e'.repeat(40), status: 'in_progress' };
  const same = { id: 8, head_sha: TIP, status: 'queued' };
  const gh = github({
    ci: { [TIP]: [green(TIP)] },
    production: { queued: [queued, waiting, started, same] },
  });
  const result = await promote(env, { ...quiet, request: gh.request });
  assert.equal(result.promoted, true);
  assert.equal(result.sha, TIP);
  assert.deepEqual(gh.calls.filter(call => call.cancel).map(call => call.cancel), [
    '/repos/example/app/actions/runs/5/cancel',
    '/repos/example/app/actions/runs/6/cancel',
  ]);
});

test('a deploy that shows as queued between its jobs is not cancelled', async () => {
  const gh = github({
    ci: { [TIP]: [green(TIP)] },
    production: {
      queued: [
        { id: 21, head_sha: OLDER, status: 'queued' },
        { id: 22, head_sha: 'd'.repeat(40), status: 'queued' },
        { id: 23, head_sha: 'e'.repeat(40), status: 'queued' },
      ],
    },
    jobs: {
      21: [{ status: 'completed', conclusion: 'success' }, { status: 'queued' }],
      22: [{ status: 'in_progress' }, { status: 'queued' }],
      23: [{ status: 'queued' }],
    },
  });
  const result = await promote(env, { ...quiet, request: gh.request });
  assert.equal(result.promoted, true);
  assert.deepEqual(gh.calls.filter(call => call.cancel).map(call => call.cancel), ['/repos/example/app/actions/runs/23/cancel']);
});

test('a waiting release past a failing check is never cancelled, by asking or by starting another', async () => {
  const past = { id: 7, head_sha: OLDER, status: 'pending', display_title: `${PAST_TITLE}Email Worker` };
  const waiting = github({ ci: { [TIP]: [green(TIP)] }, production: { queued: [past, { id: 8, head_sha: OLDER, status: 'queued' }] } });
  const held = await promote(env, { request: waiting.request, log: () => {} });
  assert.equal(held.promoted, false);
  assert.match(held.reason, /past a failing check is waiting/);
  assert.deepEqual(waiting.calls, []);
  // One that appears while Promote is working is seen before the dispatch.
  let reads = 0;
  const late = github({ ci: { [TIP]: [green(TIP)] } });
  const request = async (url, init) => url.pathname.endsWith('/deploy-production.yml/runs') && !url.searchParams.get('head_sha') && ++reads > 2
    ? { ok: true, status: 200, json: async () => ({ workflow_runs: [past] }) }
    : late.request(url, init);
  assert.equal((await promote(env, { request, log: () => {} })).promoted, false);
  assert.deepEqual(late.calls, []);
  // Once it has started, the next release queues behind it as usual.
  const started = github({ ci: { [TIP]: [green(TIP)] }, production: { queued: [past] }, jobs: { 7: [{ status: 'in_progress' }] } });
  assert.equal((await promote(env, { request: started.request, log: () => {} })).promoted, true);
  assert.ok(!started.calls.some(call => call.cancel));
});

test('the newest commit already deploying still cancels a queued older deploy', async () => {
  const gh = github({
    ci: { [TIP]: [green(TIP)] },
    production: {
      [TIP]: [{ head_sha: TIP, status: 'in_progress', conclusion: null }],
      queued: [{ id: 11, head_sha: OLDER, status: 'pending' }],
    },
  });
  const result = await promote(env, { ...quiet, request: gh.request });
  assert.equal(result.promoted, false);
  assert.deepEqual(gh.calls, [{ cancel: '/repos/example/app/actions/runs/11/cancel' }]);
});

test('a red or foreign wake-up starts nothing', async () => {
  for (const change of [
    { EVENT_CONCLUSION: 'failure' },
    { EVENT_CONCLUSION: 'skipped' },
    { EVENT_CONCLUSION: 'cancelled' },
    { EVENT_EVENT: 'pull_request' },
    // The merge queue's trial commit: a green CI run there is not main's.
    { EVENT_EVENT: 'merge_group' },
    { EVENT_EVENT: 'merge_group', EVENT_BRANCH: 'gh-readonly-queue/main/pr-1-0123456789abcdef0123456789abcdef01234567' },
    { EVENT_BRANCH: 'gh-readonly-queue/main/pr-1-0123456789abcdef0123456789abcdef01234567' },
    { EVENT_BRANCH: 'feature' },
    { EVENT_REPO: 'other/app' },
    { EVENT_WORKFLOW: 'Deploy Staging', EVENT_EVENT: 'pull_request' },
    { EVENT_WORKFLOW: 'Deploy Staging', EVENT_EVENT: 'workflow_dispatch' },
    { EVENT_WORKFLOW: 'Deploy Staging', EVENT_EVENT: 'push' },
  ]) {
    const result = await promote({ ...env, ...change }, { ...quiet, request: () => assert.fail('must decide before any API call') });
    assert.equal(result.promoted, false);
  }
  await assert.rejects(promote({ ...env, EVENT_SHA: 'main' }, quiet), /invalid commit/);
});

test('the workflow follows the full run on main only, and stays off when the variable says so', () => {
  const text = readFileSync(new URL('../.github/workflows/promote-production.yml', import.meta.url), 'utf8');
  assert.deepEqual([...parseOnBlock(text).keys()], ['workflow_run']);
  assert.doesNotMatch(text, /Deploy Staging/);
  assert.match(text, /vars\.AUTO_DEPLOY_PRODUCTION != 'off'/);
  assert.match(text, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(text, /github\.event\.workflow_run\.head_branch == 'main'/);
  assert.match(text, /github\.event\.workflow_run\.event == 'push'/);
  assert.match(text, /cancel-in-progress: false/);
  assert.match(text, /EVENT_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  assert.match(text, /run: node scripts\/promote-production\.mjs/);
  assert.doesNotMatch(text, /gh workflow run deploy-/);
});

test('a rate-limited call waits for the reset, and the deploy still happens', async () => {
  const gh = github({ ci: { [TIP]: [green(TIP)] } });
  let limited = false;
  const request = async (url, init) => {
    if (!limited && url.pathname.endsWith('/commits') && url.searchParams.get('sha') === 'main') {
      limited = true;
      const reset = String(Math.floor(Date.now() / 1000) + 60);
      return { ok: false, status: 403, headers: new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }), text: async () => 'API rate limit exceeded' };
    }
    return gh.request(url, init);
  };
  const sleeps = [];
  const result = await promote(env, { request, log: () => {}, sleep: async ms => sleeps.push(ms) });
  assert.equal(result.promoted, true);
  assert.equal(sleeps.length, 1);
  assert.ok(sleeps[0] > 0 && sleeps[0] <= 15 * 60_000);
  assert.equal(gh.calls.length, 2);
});

test('a plain 403 without rate-limit signs still fails at once, and never waits', async () => {
  const gh = github({ ci: { [TIP]: [green(TIP)] } });
  const request = async (url, init) => {
    if (url.pathname.endsWith('/commits') && url.searchParams.get('sha') === 'main') {
      return { ok: false, status: 403, text: async () => 'Resource not accessible by integration' };
    }
    return gh.request(url, init);
  };
  const sleeps = [];
  await assert.rejects(promote(env, { request, log: () => {}, sleep: async ms => sleeps.push(ms) }), /failed \(HTTP 403\)/);
  assert.deepEqual(sleeps, []);
  assert.deepEqual(gh.calls, []);
});

test('an existing prod-deploy branch is moved to the sha; any other 422 fails the promote', async () => {
  const ref422 = body => async (url, init = {}) => {
    if (url.pathname.endsWith('/git/refs') && init.method === 'POST') {
      return { ok: false, status: 422, text: async () => body, json: async () => ({}), headers: new Map() };
    }
    return gh.request(url, init);
  };
  const patched = [];
  const gh = github({ ci: { [TIP]: [green(TIP)] }, staging: { [TIP]: [green(TIP)] } });
  const existing = async (url, init = {}) => {
    if (url.pathname.endsWith(`/git/refs/heads/prod-deploy/${TIP.slice(0, 12)}`) && init.method === 'PATCH') {
      patched.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return ref422('{"message":"Reference already exists"}')(url, init);
  };
  const result = await promote(env, { ...quiet, request: existing });
  assert.equal(result.promoted, true);
  assert.deepEqual(patched, [{ sha: TIP, force: true }]);

  const other = github({ ci: { [TIP]: [green(TIP)] }, staging: { [TIP]: [green(TIP)] } });
  const badSha = ref422('{"message":"Object does not exist"}');
  const failing = async (url, init = {}) => (url.pathname.endsWith('/git/refs') && init.method === 'POST') ? badSha(url, init) : other.request(url, init);
  await assert.rejects(promote(env, { ...quiet, request: failing }), /failed \(HTTP 422\)/);
  assert.deepEqual(other.calls, []);
});
