import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitWorkspaceGrep } from '../src/workspaceStore/grepConcurrency.js';

test('large greps queue per object, recover after failures, and can be disabled', async () => {
  const a = {}, b = {};
  let release;
  const first = limitWorkspaceGrep(a, true, () => new Promise(resolve => { release = resolve; }));
  let started = false;
  const second = limitWorkspaceGrep(a, true, async () => { started = true; throw Error('failure'); });
  await Promise.resolve();
  assert.equal(started, false);
  assert.equal((await limitWorkspaceGrep(b, true, async () => 'other')).value, 'other');
  assert.equal((await limitWorkspaceGrep(a, false, async () => 'off')).value, 'off');
  release('first');
  assert.equal((await first).value, 'first');
  await assert.rejects(second, /failure/);
  assert.equal((await limitWorkspaceGrep(a, true, async () => 'next')).value, 'next');
});
