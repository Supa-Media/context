/**
 * The look over every lifecycle sheet for steps that reach others now (`packages/projects/object/stepsLook.js`, SUPA-542):
 * how it goes on, rests and fails. What it finds is in `stepsAnswered.test.mjs`. Fake values only.
 *
 * Sabotage, confirmed, each caught here: never move on from the first sheets; stop after them; look with the inbox off; try again at
 * once after an error; throw into the check-in; forget its place at a restart.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { appDb } from "../src/apps/objectDb.js";
import { stepsLook } from "../src/projects/objectRules.js";
import { durableSqlite } from "./durableSqlite.mjs";

const HOUR = 3_600_000;

/** `count` sheets read at some save; `start()` is the look of an object starting again, `look` what a sheet's reading says. */
function looks(t, count, { look = () => "same", enabled = () => true } = {}) {
  const lines = [];
  t.mock.method(console, "log", (line) => void lines.push(JSON.parse(line)));
  const { sql } = durableSqlite();
  const db = appDb(sql);
  const ids = Array.from({ length: count }, (_, n) => `n${String(n).padStart(2, "0")}`);
  for (const id of ids) db.lastRead().keep("lifecycle", id, { etag: "e", said: "now" });
  const clock = { now: 1_000 };
  const read = [];
  const start = () => stepsLook({ db: appDb(sql), steps: { look: (id) => (read.push(id), look(id)) }, enabled, now: () => clock.now });
  return { ids, clock, read, start, lines };
}

test("the look goes on where it stood after a restart, to the last sheet, then rests an hour", (t) => {
  const w = looks(t, 23, { look: (id) => ({ n03: "moved", n12: "unsure", n22: "gone" })[id] ?? "same" });
  w.start()();
  assert.deepEqual(w.read, w.ids.slice(0, 10), "a few a check-in");
  for (let n = 0; n < 5; n += 1) w.start()();
  assert.deepEqual(w.read, w.ids, "each sheet once");
  assert.deepEqual(w.lines, [{ event: "lifecycle_steps_looked", sheets: 22, moved: 1, unsure: 1 }]);
  w.clock.now += HOUR;
  w.start()();
  assert.equal(w.read.length, 33, "and again an hour later");
});

test("with the inbox off nothing is looked at", (t) => {
  const w = looks(t, 3, { enabled: () => false });
  w.start()();
  assert.deepEqual([w.read, w.lines], [[], []]);
});

test("a look that fails is told in the log and never to the check-in, and is not tried again at once", (t) => {
  const w = looks(t, 3, { look: () => { throw new RangeError("no"); } });
  const some = w.start();
  some();
  some();
  assert.deepEqual(w.lines, [{ event: "lifecycle_look_failed", error: "RangeError" }]);
  w.clock.now += HOUR;
  some();
  assert.equal(w.lines.length, 2);
});
