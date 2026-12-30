import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mirrorSchedule } from '../src/workspaceStore/mirrorSchedule.js';
import { WorkspaceStore } from '../src/workspaceStore.js';
import { durableSqlite } from './durableSqlite.mjs';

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

// A real workspace object with one change owed to the mirror, its send and storage stubbed.
function owing(env) {
  const { sql, transact } = durableSqlite();
  const alarms = []; const background = []; let sends = 0; let finish;
  const storage = { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async (at) => alarms.push(at) };
  const object = new WorkspaceStore({ storage, waitUntil: (promise) => background.push(promise), getWebSockets: () => [], acceptWebSocket() {}, setWebSocketAutoResponse() {} }, env);
  const store = object.ready();
  store.mirror.count = () => 1;
  store.flushMirror = () => { sends++; return new Promise((resolve) => { finish = resolve; }); };
  return { object, store, alarms, background, sends: () => sends, finish: (result) => finish(result) };
}

// Sabotage: build `mirrorSender` without reading the flag → this test fails.
test('switched off, a write only arms the alarm now and the alarm sends the copy', async () => {
  for (const env of [{}, { CONTEXT_MIRROR_WAITUNTIL: 'off' }]) {
    const w = owing(env);
    const before = Date.now();
    await w.store.mirrorSoon();
    assert.equal(w.alarms.length, 1);
    assert.ok(w.alarms[0] >= before && w.alarms[0] <= Date.now(), 'armed for now, not for a recovery later');
    assert.equal(w.background.length, 0);
    assert.equal(w.sends(), 0);
    assert.equal(w.store.mirrorSending(), false);
    const alarm = w.object.runAlarm();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(w.sends(), 1);
    w.finish({ done: true });
    await alarm;
  }
});

// Sabotage: drop the `sending` check in `runAlarm` → this test fails.
test('switched on, a write sends in the background and the alarm does not send beside it', async () => {
  const w = owing({ CONTEXT_MIRROR_WAITUNTIL: 'on' });
  const before = Date.now();
  await w.store.mirrorSoon();
  assert.ok(w.alarms[0] >= before + 30_000, 'the alarm is a recovery, not the send');
  assert.equal(w.background.length, 1);
  await w.object.runAlarm();
  assert.equal(w.sends(), 1);
  w.finish({ done: true });
  await w.background[0];
  assert.equal(w.store.mirrorSending(), false);
});

test("a past retry does not spin the alarm while a new background send is running", async () => {
  const w = owing({ CONTEXT_MIRROR_WAITUNTIL: 'on' });
  await w.store.mirrorSoon();
  w.finish({ done: false });
  await w.background[0];
  const retry = w.store.retry.failed(Date.now() - 90_000);
  assert.ok(retry < Date.now());
  await w.store.mirrorSoon();
  assert.equal(w.store.mirrorSending(), true);
  assert.equal(w.store.due.isDue("mirror", Date.now()), false);
  w.finish({ done: true });
  await w.background[1];
});
