import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * The sweep's report (`.github/workflows/tex-folder-edit-grants.yml`): the lines from the counts line on, run as the
 * workflow runs them. It goes red on a grant it could not take away, and on any edit grant above a Tex folder, which
 * nothing handles because production held none (Architect, 2026-11-30).
 */
const workflow = readFileSync(new URL('../.github/workflows/tex-folder-edit-grants.yml', import.meta.url), 'utf8');
const lines = workflow.split('\n');
const from = lines.findIndex(l => l.trim().startsWith('line="dry_run='));
assert.ok(from > 0, 'the counts line is in the workflow');
const report = lines.slice(from).filter(l => /^ {10}\S/.test(l)).map(l => l.slice(10)).join('\n');

function run(counts) {
  const env = { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: join(mkdtempSync(join(tmpdir(), 'texsweep-')), 'summary'), DRY_RUN: 'true', people: '3', found: '0', revoked: '0', teamBases: '0', teamOther: '0', narrowed: '0', above: '0', failed: '0', detail: '[]', ...counts };
  return spawnSync('bash', ['-c', report], { env, encoding: 'utf8' });
}

test('passes when nothing failed and nothing sits above a Tex folder', () => {
  const r = run({});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /above=0 failed=0/);
  assert.match(r.stdout, /team_detail=\[\]/);
});

test('a run that changes things prints no team detail', () => {
  const r = run({ DRY_RUN: 'false' });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /team_detail/);
});

test('goes red on an edit grant above a Tex folder', () => {
  const r = run({ above: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /edit grant on a folder above the Tex folder/);
});

test('goes red on a grant it could not take away', () => {
  const r = run({ failed: '2' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /could not be taken away/);
});
