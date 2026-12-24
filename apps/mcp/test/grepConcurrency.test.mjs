import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GREP_BUSY, WIDE_GREPS, WIDE_GREPS_WAITING, limitWorkspaceGrep, takeWideGrepTurn } from '../src/workspaceStore/grepConcurrency.js';
import { GREP_LIST_ROWS, grepHere } from '../src/workspaceStore/grepHere.js';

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

// Sabotage record (temporary local edits, reverted, 2026-12-24):
//   the turn taken after `filesUnderInTurns` in `grepHere` → "lists for four at a time" fails.
//   `turn?.end()` removed  from its `finally`                 → "a search that throws gives its turn back" fails.
//   `else previous.then(leave)` made `else leave()`          → "a big search that waits too long" fails.
const tick = () => new Promise((resolve) => setImmediate(resolve));
const JUDGE = { clearance: { scope: "private", names: new Set() }, parsed: { rules: [], overrides: new Map() }, sees: () => true };
const heldStore = () => {
  const store = { listed: 0, gates: [], rows: { filesUnder: (prefix, after) => { if (after !== null) return []; store.listed += 1; return Array.from({ length: GREP_LIST_ROWS }, (_, i) => ({ path: `n${String(i).padStart(5, "0")}.md`, storageKey: null })); } }, objects: { get: () => null } };
  return store;
};
const search = (store, fields = {}) => grepHere(store, JUDGE, { pattern: "x", ...fields }, { yieldTo: () => new Promise((resolve, reject) => store.gates.push({ resolve, reject })) });

test("whole-workspace searches list for four at a time, and a folder search does not wait", async () => {
  const store = heldStore();
  const all = Array.from({ length: 10 }, () => search(store));
  await tick();
  assert.equal(store.listed, WIDE_GREPS);
  const folder = search(store, { files: "a/b/*.md" });
  await tick();
  assert.equal(store.listed, WIDE_GREPS + 1, "a search of one folder starts at once");
  let done = 0;
  for (const one of [...all, folder]) one.then(() => { done += 1; });
  let most = 0;
  while (done < 11) {
    most = Math.max(most, store.gates.length);
    for (const gate of store.gates.splice(0)) gate.resolve();
    await tick();
  }
  assert.ok(most <= WIDE_GREPS + 1, `${most} were under way at once`);
  for (const answer of await Promise.all(all)) assert.equal(answer.error, undefined);
});

test("a search that throws gives its turn back", async () => {
  const store = heldStore();
  const first = Array.from({ length: WIDE_GREPS }, () => search(store));
  await tick();
  const next = search(store);
  await tick();
  assert.equal(store.listed, WIDE_GREPS);
  for (const gate of store.gates.splice(0)) gate.reject(new Error("the object restarted"));
  for (const one of await Promise.allSettled(first)) assert.equal(one.status, "rejected");
  await tick();
  assert.equal(store.listed, WIDE_GREPS + 1);
  store.gates.splice(0).forEach((gate) => gate.reject(new Error("over")));
  await assert.rejects(next);
});

test("the line is bounded in length and in time, and the switch turns it off", async () => {
  const store = heldStore();
  const held = await Promise.all(Array.from({ length: WIDE_GREPS }, () => takeWideGrepTurn(store)));
  assert.equal(await takeWideGrepTurn(store, { waitMs: 5 }), null, "a wait ends");
  const waiting = Array.from({ length: WIDE_GREPS_WAITING }, () => takeWideGrepTurn(store));
  const { queueWaitMs, ...refused } = await search(store);
  assert.deepEqual(refused, { served: true, error: GREP_BUSY });
  assert.ok(queueWaitMs >= 0);
  assert.equal(store.listed, 0, "a refused search lists nothing");
  const off = grepHere(store, JUDGE, { pattern: "x" }, { concurrencyEnabled: false, yieldTo: async () => {} });
  await tick();
  assert.ok(store.listed > 0);
  await off;
  // Every place is handed on and given back, each once, however often a release is called.
  held.forEach(({ end, waitedMs }) => { assert.equal(waitedMs, 0, "a free place is no wait"); end(); end(); });
  for (const one of waiting) (await one).end();
  const again = await Promise.all(Array.from({ length: WIDE_GREPS }, () => takeWideGrepTurn(store, { waitMs: 5 })));
  assert.ok(again.every((turn) => turn !== null));
  assert.equal(await takeWideGrepTurn(store, { waitMs: 5 }), null);
});

test("a big search that waits too long to read gives up, and the one after it still waits for the first", async () => {
  const store = {};
  let finish;
  const first = limitWorkspaceGrep(store, true, () => new Promise((resolve) => { finish = resolve; }));
  const late = limitWorkspaceGrep(store, true, async () => assert.fail("it gave up, so it never reads"), { waitMs: 5 });
  let read = false;
  const third = limitWorkspaceGrep(store, true, async () => { read = true; return "third"; });
  assert.equal((await late).value, null);
  await tick();
  assert.equal(read, false, "two never read at once");
  finish("first");
  assert.equal((await first).value, "first");
  assert.equal((await third).value, "third");
});
