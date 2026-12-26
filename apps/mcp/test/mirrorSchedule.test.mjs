import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mirrorSchedule } from '../src/workspaceStore/mirrorSchedule.js';

test('a write arms recovery before starting one background flush, without waiting for the send', async () => {
  const events = []; let finish; const waiting = []; let clock = 1000;
  const store = { flushMirror: () => { events.push('send'); return new Promise((resolve) => { finish = resolve; }); }, retryLater: async () => events.push('retry'), retry: { cleared: () => events.push('clear') }, mirror: { count: () => 0 }, members: { pending: () => [] } };
  const scheduler = mirrorSchedule(store, { getAlarm: async () => null, setAlarm: async (at) => events.push(at) }, (promise) => waiting.push(promise), () => clock);
  await scheduler.soon();
  await scheduler.soon();
  assert.deepEqual(events, [31000, 'send', 31000]);
  assert.equal(waiting.length, 1);
  assert.equal(scheduler.wake(), 31000);
  clock = 31000; assert.equal(scheduler.wake(), 61000);
  finish({ done: true }); await waiting[0];
  assert.equal(events.at(-1), 'clear');
  assert.equal(scheduler.wake(), null);
});

test('a failed background flush schedules retry and keeps shared reach retry state', async () => {
  let retried = 0; let cleared = 0; const waiting = [];
  const store = { flushMirror: async () => ({ done: false }), retryLater: async () => { retried++; }, retry: { cleared: () => { cleared++; } }, mirror: { count: () => 1 }, members: { pending: () => [1] } };
  const scheduler = mirrorSchedule(store, { getAlarm: async () => 10, setAlarm: async () => assert.fail('must keep earlier alarm') }, (promise) => waiting.push(promise), () => 1000);
  await scheduler.soon(); await waiting[0];
  assert.equal(retried, 1); assert.equal(cleared, 0);
});

test('an alarm write failure does not prevent a background send', async () => {
  let sent = 0; const waiting = [];
  const store = { flushMirror: async () => { sent++; return { done: true }; }, retryLater: async () => {}, retry: { cleared: () => {} }, mirror: { count: () => 0 }, members: { pending: () => [] } };
  const scheduler = mirrorSchedule(store, { getAlarm: async () => { throw Error('storage'); } }, (promise) => waiting.push(promise));
  await scheduler.soon(); await waiting[0]; assert.equal(sent, 1);
});
