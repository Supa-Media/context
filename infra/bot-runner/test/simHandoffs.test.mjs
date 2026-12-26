// Who has the ball (`sim/handoffs.mjs`): the real work list decides what a bot sees, today's way stands still as the
// real one did, and the same project is only ever faster when nobody can lose it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { utilizationOf } from "../sim/score.mjs";
import { HABITS, LIVE, handoffsOf, shownBy } from "../sim/handoffs.mjs";

const shown = await shownBy(fileURLToPath(new URL("../../../", import.meta.url)));
const today = handoffsOf("today", { shown });

test("a project is on the list of the bot that holds it, and off the list of one that passed it on", () => {
  assert.deepEqual(shown.received, { shown: "actionable", wakes: true });
  assert.deepEqual(shown.holding, { shown: "actionable", wakes: true });
  assert.equal(shown.passed.wakes, false);
});

test("today's way stands still as the real pull requests did, on the numbers it was not fitted to as well", () => {
  for (const [hour, share] of Object.entries(LIVE.open)) assert.ok(Math.abs(today.open[hour] - share) < 0.07, `${hour} hours: ${today.open[hour]}, real ${share}`);
  assert.ok(Math.abs(today.approvedShare - LIVE.approvedShare) < 0.07, `approved: ${today.approvedShare}`);
  assert.ok(Math.abs(today.sinceApprovalHours - LIVE.sinceApprovalHours) < 3, `waiting since approval: ${today.sinceApprovalHours}`);
});

test("handing the project on beats keeping it, and replays exactly", () => {
  const handoff = handoffsOf("handoff", { shown });
  assert.deepEqual(handoffsOf("handoff", { shown }), handoff);
  assert.ok(handoff.projectHours.mean < 0.65 * today.projectHours.mean);
  assert.equal(handoff.idleShare, 0);
});

test("a work list that keeps a blocked project in view takes the stall away", () => {
  const kept = handoffsOf("today", { shown: { ...shown, blocked: { shown: "actionable", wakes: true } } });
  assert.equal(kept.idleShare, 0);
  assert.ok(kept.projectHours.mean < 0.8 * today.projectHours.mean);
  assert.ok(HABITS.missed > 0);
});

test("a time limit on hand-offs pays when some are sat on, and changes nothing but the early ones when none are", () => {
  const limited = (limit, sat = HABITS.missed) => handoffsOf("handoff", { shown, sat, limit });
  const [one, two, eight, none] = [1, 2, 8, Infinity].map((limit) => limited(limit));
  assert.ok(one.projectHours.mean < two.projectHours.mean && two.projectHours.mean < eight.projectHours.mean);
  assert.ok(two.projectHours.mean < 0.6 * none.projectHours.mean);
  assert.ok(two.earlyShare < 0.6 * one.earlyShare);
  assert.equal(none.earlyShare, 0);
  assert.deepEqual(limited(Infinity, 0), handoffsOf("handoff", { shown }));
});

test("the helper utilization counts every slot of every minute once, and says why the free ones were free", () => {
  const minute = (at, more) => ({ minute: at, slots: 10, helpers: 0, waiting: 0, stopped: false, ...more });
  const found = utilizationOf([minute(1, { helpers: 4, waiting: 3 }), minute(60, { helpers: 10, waiting: 5 }), minute(61, { stopped: true, waiting: 2 }), minute(62, { waiting: 20 })]);
  assert.deepEqual(found, { slots: 40, working: 14, waited: 13, stopped: 10, empty: 3, hours: [{ slots: 20, working: 14 }, { slots: 20, working: 0 }] });
  assert.equal(found.working + found.waited + found.stopped + found.empty, found.slots);
});
