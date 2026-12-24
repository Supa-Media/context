import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GREP_WAITING_MAX, limitWorkspaceGrep } from '../src/workspaceStore/grepConcurrency.js';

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

test('a grep past the longest queue is told to try again, never held; the queue takes more once one ends', async () => {
  const store = {};
  const go = [];
  const run = () => new Promise(resolve => go.push(resolve));
  const held = Array.from({ length: GREP_WAITING_MAX + 1 }, () => limitWorkspaceGrep(store, true, run));
  assert.deepEqual(await limitWorkspaceGrep(store, true, run), { full: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  go[0]('one');
  assert.equal((await held[0]).value, 'one');
  const later = limitWorkspaceGrep(store, true, async () => 'taken');
  for (let at = 1; at < held.length; at += 1) {
    await new Promise(resolve => setTimeout(resolve, 0));
    go[at](at);
    await held[at];
  }
  assert.equal((await later).value, 'taken');
});
