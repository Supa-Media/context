// When an area is slipping, when it is fine, and when nobody can say.
import assert from "node:assert/strict";
import { test } from "node:test";
import { byStanding, homeWords, standingOf } from "../rules/standing.js";

const AREA = "areas/signups";
const NOW = Date.parse("2026-12-30T12:00:00Z");
const CHECK = { folder: "data/w", title: "w", areas: [AREA], every: "week", on: 1, at: { hour: 9, minute: 0 }, timeZone: "America/New_York", asks: [], remind: true, paused: false, formId: "w", responses: "data/w/answers.csv", questions: [] };
const number = (...goods) => goods.map((good, i) => ({ good, when: `Dec ${i + 1}` }));
const said = (by, when, standing, words = "") => ({ id: `${by}${when}`, by, at: Date.parse(when), area: AREA, standing, words, rest: [] });
const asked = (answers, more = {}) => [{ checkIn: { ...CHECK, ...more }, answers }];
const is = (readings, checkIns = []) => { const { state, since, quiet } = standingOf(AREA, readings, checkIns, NOW); return [state, since, quiet]; };

test("a number slips at its second miss in a row, from the first of them", () => {
  assert.deepEqual(is(number(true, true)), ["fine", "", ""]);
  assert.deepEqual(is(number(true, false)), ["fine", "", ""]);
  assert.deepEqual(is(number(false)), ["fine", "", ""]);
  assert.deepEqual(is(number(true, false, false, false)), ["slipping", "Dec 2", ""]);
  assert.deepEqual(is(number(false, false, true)), ["fine", "", ""]);
  // A reading nobody can judge neither mends a run nor breaks one.
  assert.deepEqual(is(number(true, false, null, false)), ["slipping", "Dec 2", ""]);
  assert.deepEqual(is(number(null, null)), ["quiet", "", "Nothing to go by yet"]);
});

test("somebody saying Slipping is enough, from when they first said so", () => {
  const two = [said("ada", "2026-12-14T15:00:00Z", "Good"), said("ada", "2026-12-21T15:00:00Z", "Slipping"), said("ada", "2026-12-28T15:00:00Z", "Slipping"), said("kim", "2026-12-28T16:00:00Z", "Good")];
  assert.deepEqual(is(number(true, true), asked(two)), ["slipping", "Dec 21", ""]);
  // Their own newest answer counts, and nobody else's undoes it.
  assert.deepEqual(is([], asked([said("ada", "2026-12-21T15:00:00Z", "Slipping"), said("@Ada", "2026-12-28T15:00:00Z", "Good")])), ["fine", "", ""]);
  // The number's own date goes first.
  assert.deepEqual(is(number(false, false), asked(two)), ["slipping", "Dec 1", ""]);
});

test("an answer counts for its own round and the next, then it is old", () => {
  assert.deepEqual(is([], asked([said("ada", "2026-12-21T15:00:00Z", "Slipping")])), ["slipping", "Dec 21", ""]);
  assert.deepEqual(is([], asked([said("ada", "2026-12-20T15:00:00Z", "Slipping")])), ["quiet", "", "No check-in"]);
  assert.deepEqual(is([], asked([said("ada", "2026-12-14T15:00:00Z", "Good")])), ["quiet", "", "No check-in"]);
});

test("no answer is never Good, and a paused check-in asks nobody", () => {
  assert.deepEqual(is([], asked([])), ["quiet", "", "No check-in"]);
  assert.deepEqual(is([], asked([said("ada", "2026-12-28T15:00:00Z", null, "Busy.")])), ["quiet", "", "No check-in"]);
  assert.deepEqual(is([], asked([said("ada", "2026-12-28T15:00:00Z", "Slipping")], { paused: true })), ["quiet", "", "Nothing to go by yet"]);
  assert.deepEqual(is([]), ["quiet", "", "Nothing to go by yet"]);
  // Another area's check-in says nothing about this one.
  assert.deepEqual(is([], asked([], { areas: ["areas/other"] })), ["quiet", "", "Nothing to go by yet"]);
});

test("the newest words are shown, old or not", () => {
  const answers = [said("ada", "2026-11-02T15:00:00Z", "Good", "All calm."), said("kim", "2026-12-28T15:00:00Z", "Good", "")];
  assert.equal(standingOf(AREA, [], asked(answers), NOW).said.words, "All calm.");
  assert.equal(standingOf(AREA, [], asked([]), NOW).said, null);
});

test("the three groups and the home page's words", () => {
  const area = (name, state) => ({ name, standing: { state, since: "", said: null, quiet: "" } });
  const got = byStanding([area("Website", "fine"), area("Signups", "slipping"), area("Hiring", "quiet"), area("Cash", "fine"), area("Calls", "slipping")]);
  assert.deepEqual([got.slipping, got.quiet, got.fine].map((list) => list.map((a) => a.name)), [["Calls", "Signups"], ["Hiring"], ["Cash", "Website"]]);
  const words = (slipping, quiet, fine) => Object.values(homeWords({ slipping, quiet, fine }));
  assert.deepEqual(words(3, 0, 6), ["3 areas are slipping", "The other 6 are doing fine."]);
  assert.deepEqual(words(1, 0, 1), ["1 area is slipping", "The other 1 is doing fine."]);
  assert.deepEqual(words(2, 1, 4), ["2 areas are slipping", "4 are doing fine, 1 has no check-in yet."]);
  assert.deepEqual(words(0, 0, 6), ["Nothing is slipping", "All 6 areas are doing fine."]);
  assert.deepEqual(words(0, 2, 1), ["Nothing is slipping", "1 is doing fine, 2 have no check-in yet."]);
  assert.deepEqual(words(0, 2, 0), ["Nobody has said how it’s going yet", "2 have no check-in yet."]);
  assert.deepEqual(words(1, 0, 0), ["1 area is slipping", ""]);
});
