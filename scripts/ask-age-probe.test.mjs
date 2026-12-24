/**
 * The probe's own sums, with a stand-in for the model: a check that calls a bad verdict good is worse than none.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *   `may === true` → `may === false` in `closed` → "an ask that should stay open and would close is a miss" fails.
 *   dropping `unread` → "no answer is never counted as right" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { compare, madeUpAsks, readAll } from "./ask-age-probe.mjs";

const asks = madeUpAsks();

test("both sides are in the file, each said once", () => {
  assert.ok(asks.filter(({ stays }) => stays).length > 100);
  assert.ok(asks.filter(({ stays }) => !stays).length > 30);
  assert.equal(new Set(asks.map(({ ask }) => ask)).size, asks.length);
  for (const each of asks) assert.equal(typeof each.stays, "boolean", each.ask);
});

test("every ask is read once, in the words a workspace hands the judge", async () => {
  const seen = [];
  const read = await readAll(asks, async (words) => (seen.push(words), false));
  assert.equal(read.length, asks.length);
  assert.equal(new Set(seen).size, asks.length);
  assert.equal(seen[0], `About: a question\n\nrobin: ${asks[0].ask}`);
});

test("an ask that should stay open and would close is a miss", async () => {
  const { closed, kept, unread } = compare(await readAll(asks, async () => true));
  assert.equal(closed.length, asks.filter(({ stays }) => stays).length);
  assert.deepEqual([kept.length, unread.length], [0, 0]);
});

test("one kept that could have closed is listed apart", async () => {
  const { closed, kept } = compare(await readAll(asks, async () => false));
  assert.equal(closed.length, 0);
  assert.equal(kept.length, asks.filter(({ stays }) => !stays).length);
});

test("no answer is never counted as right", async () => {
  assert.equal(compare(await readAll(asks, async () => null)).unread.length, asks.length);
});
