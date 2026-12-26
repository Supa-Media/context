import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const run = (input) => spawnSync(process.execPath, ['scripts/link-repair-queue-counts.mjs'], { input, encoding: 'utf8' });

test('prints only numeric counts, never stored error labels', () => {
  const result = run(JSON.stringify({ entries: 2, files: 3, workspaces: 1, failing: { PRIVATE_WORKSPACE_NAME: 2 } }));
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { entries: 2, files: 3, workspaces: 1 });
  assert.equal(result.stderr, '');
});

test('workflow step filters the report and propagates upstream failures', () => {
  const workflow = readFileSync('.github/workflows/link-repair-queue.yml', 'utf8');
  const match = workflow.match(/- name: Report\n\s+run: \|\n((?: {10}.+\n)+)/);
  assert.ok(match, 'the report step is present');
  const shell = match[1].split('\n').map((line) => line.slice(10)).join('\n');
  const dir = mkdtempSync(join(tmpdir(), 'repair-report-'));
  try {
    const stub = join(dir, 'npx');
    writeFileSync(stub, '#!/bin/sh\nprintf "%s" "$REPORT"\nexit "$REPORT_STATUS"\n');
    chmodSync(stub, 0o755);
    const invoke = (status) => spawnSync('bash', ['-e', '-c', shell], {
      encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REPORT: JSON.stringify({ entries: 1, files: 2, workspaces: 1, failing: { PRIVATE_WORKSPACE_NAME: 1 } }), REPORT_STATUS: String(status) },
    });
    const success = invoke(0);
    assert.equal(success.status, 0);
    assert.deepEqual(JSON.parse(success.stdout), { entries: 1, files: 2, workspaces: 1 });
    assert.notEqual(invoke(1).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects malformed or invalid reports without printing their contents', () => {
  for (const input of ['PRIVATE_WORKSPACE_NAME', JSON.stringify({ entries: -1, files: 2, workspaces: 1 }), JSON.stringify({ entries: 1, files: 'PRIVATE_WORKSPACE_NAME', workspaces: 1 }), '{}']) {
    const result = run(input);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  }
});
