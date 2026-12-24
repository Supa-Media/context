import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitWorkspaceGrep } from '../src/workspaceStore/grepConcurrency.js';

test('whole-workspace greps queue per object, recover after failures, and can be disabled', async () => {
  const a = {}, b = {};
  let release;
  const first = limitWorkspaceGrep(a, {}, true, () => new Promise(resolve => { release = resolve; }));
  let started = false;
  const second = limitWorkspaceGrep(a, {}, true, async () => { started = true; throw Error('failure'); });
  await Promise.resolve();
  assert.equal(started, false);
  assert.equal(await limitWorkspaceGrep(b, {}, true, async () => 'other'), 'other');
  assert.equal(await limitWorkspaceGrep(a, { folder: 'projects' }, true, async () => 'scoped'), 'scoped');
  assert.equal(await limitWorkspaceGrep(a, {}, false, async () => 'off'), 'off');
  release('first');
  assert.equal(await first, 'first');
  await assert.rejects(second, /failure/);
  assert.equal(await limitWorkspaceGrep(a, {}, true, async () => 'next'), 'next');
});
