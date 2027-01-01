// What a check-in note says, when it asks, and who still has to answer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { answersOf, checkInOf, isAsked, roundAt, stillToAnswer, whenChanges, whenWords } from "../rules/checkIns.js";

const STANDING = { name: "standing", ask: "How’s it going?", type: "select", required: true, options: ["Good", "Slipping"] };
const HAPPENING = { name: "happening", ask: "What’s happening?", type: "text", required: false, max: 600 };
const AWAY = { name: "away", type: "number", required: false };
const AREA = { name: "area", type: "line", required: true, max: 200 };
const form = (...fields) => ({ config: { id: "team", responses: "data/team/answers.csv", fields } });
const LINES = { source: "check-in", areas: ["areas/team-energy"], every: "week", on: "Monday", at: "9:00 AM", timezone: "America/New_York", asks: ["@ada", "@kim"] };
const read = (lines = {}, block = form(STANDING, HAPPENING, AWAY)) => checkInOf("data/team", { ...LINES, ...lines }, block);
const made = (lines, block) => { const got = read(lines, block); assert.ok(got?.checkIn, got?.problem ?? "not a check-in"); return got.checkIn; };
const at = (iso) => Date.parse(iso);

test("a note that isn't a check-in is nothing, and a whole one reads", () => {
  assert.equal(checkInOf("data/sales", { source: "stripe" }, null), null);
  assert.equal(checkInOf("data/sales", {}, form(HAPPENING)), null);
  const c = made({ title: "Team check-in", areas: ["areas/team-energy/", "areas/team-energy"] });
  assert.deepEqual({ ...c, questions: c.questions.map((q) => q.ask) }, {
    folder: "data/team", title: "Team check-in", areas: ["areas/team-energy"], every: "week", on: 1, at: { hour: 9, minute: 0 }, timeZone: "America/New_York",
    asks: ["@ada", "@kim"], remind: true, paused: false, formId: "team", answersFrom: "member", responses: "data/team/answers.csv", questions: ["How’s it going?", "What’s happening?", "away"],
  });
});

test("what is left out has its usual answer", () => {
  const c = made({ on: undefined, at: undefined, timezone: undefined, asks: undefined });
  assert.deepEqual([c.title, c.on, c.at, c.timeZone, c.asks], ["team", 1, { hour: 9, minute: 0 }, "America/New_York", []]);
  assert.equal(made({ every: "month", on: undefined }).on, 1);
  assert.equal(made({ every: "day", on: "Friday" }).on, null);
  assert.equal(made({ remind: "off" }).remind, false);
  assert.equal(made({ paused: "true" }).paused, true);
  assert.deepEqual(made({ areas: undefined }).areas, []);
});

test("a wrong line is named", () => {
  const said = (lines, block) => read(lines, block).problem;
  assert.equal(said({ every: undefined }), '"every: " isn\'t one of day, week, 2 weeks or month.');
  assert.equal(said({ every: "fortnight" }), '"every: fortnight" isn\'t one of day, week, 2 weeks or month.');
  assert.equal(said({ on: "Mondy" }), '"on: Mondy" isn\'t a day of the week.');
  assert.equal(said({ every: "month", on: "32" }), '"on: 32" isn\'t a day of the month.');
  assert.equal(said({ at: "nine" }), '"at: nine" isn\'t a time. Write it like 9:00 AM.');
  assert.equal(said({ timezone: "New York" }), '"timezone: New York" isn\'t a time zone. Write it like America/New_York.');
  assert.equal(said({ remind: "2 days" }), '"remind: 2 days" isn\'t 1 day or off.');
  assert.equal(said({}, null), "It asks nothing yet: the note has no form block.");
  assert.equal(said({}, { error: '"id" is required' }), "Its questions can't be read: \"id\" is required.");
  assert.equal(said({}, form({ ...STANDING, options: ["Good", "Bad"] })), 'The question "standing" has to be a select with the options Good and Slipping.');
  assert.equal(said({ areas: ["areas/a", "areas/b"] }), "It is about more than one area, so its form needs a field called area.");
  // A name every object has is not one of ours.
  assert.match(said({ every: "constructor" }), /isn't one of/);
});

test("the area field is never read out as a question", () => {
  assert.deepEqual(made({ areas: ["areas/a", "areas/b"] }, form(AREA, STANDING)).questions.map((q) => q.name), ["standing"]);
});

test("a round opens on its day and time, and stays the same one until the next", () => {
  const c = made();
  const week = { opened: at("2026-12-28T14:00:00Z"), remindAt: at("2026-12-29T14:00:00Z"), next: at("2027-01-04T14:00:00Z") };
  assert.deepEqual(roundAt(c, at("2026-12-28T14:00:00Z")), week);
  assert.deepEqual(roundAt(c, at("2027-01-04T13:59:59Z")), week);
  assert.equal(roundAt(c, at("2026-12-28T13:59:59Z")).opened, at("2026-12-21T14:00:00Z"));
  assert.equal(roundAt(made({ remind: "off" }), week.opened).remindAt, null);
  // Every day has no room to ask again before the next.
  assert.deepEqual(roundAt(made({ every: "day" }), at("2026-12-30T20:00:00Z")), { opened: at("2026-12-30T14:00:00Z"), remindAt: null, next: at("2026-12-31T14:00:00Z") });
  const two = made({ every: "2 weeks" });
  const first = roundAt(two, at("2027-01-06T00:00:00Z"));
  assert.equal(first.next - first.opened, 14 * 86400000);
  assert.deepEqual(roundAt(two, first.next - 1), first);
  const month = made({ every: "month", on: "31" });
  assert.equal(roundAt(month, at("2027-03-05T00:00:00Z")).opened, at("2027-02-28T14:00:00Z"));
  assert.equal(roundAt(month, at("2027-03-31T12:00:00Z")).opened, at("2027-02-28T14:00:00Z"));
  // Nine in the morning stays nine when the clocks change.
  assert.equal(roundAt(c, at("2027-03-16T00:00:00Z")).opened, at("2027-03-15T13:00:00Z"));
});

test("answers keep who, when, which area and the words", () => {
  const rows = [
    { id: "r2", by: "kim", at: "2026-12-29T10:00:00Z", values: { standing: "Slipping", happening: " Two people were away. ", away: "2" } },
    { id: "r1", by: "ada", at: "2026-12-28T15:00:00Z", values: { standing: "Good", happening: "", away: "" } },
    { id: "r3", by: "ada", at: "", values: { standing: "Good" } },
  ];
  assert.deepEqual(answersOf(made(), rows), [
    { id: "r1", by: "ada", at: at("2026-12-28T15:00:00Z"), area: "areas/team-energy", standing: "Good", words: "", wordsFrom: null, rest: [] },
    { id: "r2", by: "kim", at: at("2026-12-29T10:00:00Z"), area: "areas/team-energy", standing: "Slipping", words: "Two people were away.", wordsFrom: "happening", rest: [{ ask: "away", value: "2" }] },
  ]);
  const two = made({ areas: ["areas/a", "areas/b"] }, form(AREA, HAPPENING));
  const about = (area) => ({ id: area, by: "ada", at: "2026-12-28T15:00:00Z", values: { area, happening: "x" } });
  assert.deepEqual(answersOf(two, [about("areas/b/"), about("areas/gone"), about("")]).map((a) => [a.area, a.standing]), [["areas/b", null]]);
});

test("each person answers each area once a round", () => {
  const c = made({ areas: ["areas/b", "areas/a"] }, form(AREA, STANDING));
  const row = (by, area, when) => ({ id: `${by}${area}`, by, at: when, values: { area, standing: "Good" } });
  const answers = answersOf(c, [row("ada", "areas/a", "2026-12-28T15:00:00Z"), row("ada", "areas/b", "2026-12-27T15:00:00Z"), row("kim", "areas/b", "2026-12-28T15:00:00Z")]);
  const now = at("2026-12-30T00:00:00Z");
  assert.deepEqual(stillToAnswer(c, answers, "@Ada", now), ["areas/b"]);
  assert.deepEqual(stillToAnswer(c, answers, "@lin", now), ["areas/b", "areas/a"]);
  assert.deepEqual(stillToAnswer(c, answers, "@ada", at("2027-01-04T14:00:00Z")), ["areas/b", "areas/a"]);
  assert.deepEqual(stillToAnswer({ ...c, paused: true }, answers, "@lin", now), []);
});

test("who is asked", () => {
  assert.equal(isAsked(made(), "@ADA", [], null), true);
  assert.equal(isAsked(made(), "ada", [], null), true);
  assert.equal(isAsked(made(), "@lin", [], "@lin"), false);
  assert.equal(isAsked(made({ asks: "everyone" }), "@lin", [], null), true);
  assert.equal(isAsked(made({ asks: ["Head of Sales"] }), "@lin", ["head of sales"], null), true);
  assert.equal(isAsked(made({ asks: ["Head of Sales"] }), "@lin", [], "@lin"), false);
  // A position called like a person is not that person.
  assert.equal(isAsked(made({ asks: ["lin"] }), "@lin", [], null), false);
  assert.equal(isAsked(made({ asks: undefined }), "@lin", [], "@Lin"), true);
  assert.equal(isAsked(made({ asks: undefined }), "@lin", [], null), false);
});

test("how often, in words, and back into the note", () => {
  assert.equal(whenWords(made()), "Every Monday at 9:00 AM");
  assert.equal(whenWords(made({ every: "day", at: "7:30 pm" })), "Every day at 7:30 PM");
  assert.equal(whenWords(made({ every: "2 weeks", on: "friday", at: "noon" })), "Every other Friday at 12:00 PM");
  assert.equal(whenWords(made({ every: "month" , on: "22" })), "The 22nd of every month at 9:00 AM");
  assert.equal(whenWords(made({ every: "month", on: "last" })), "The last day of every month at 9:00 AM");
  for (const lines of [{}, { every: "day" }, { every: "2 weeks", on: "Sunday", at: "12:05 AM" }, { every: "month", on: "last" }, { every: "month", on: "3" }]) {
    const c = made(lines);
    assert.deepEqual(made(Object.fromEntries(whenChanges(c).map(([key, value]) => [key, value ?? undefined]))), c);
  }
  assert.deepEqual(whenChanges({ every: "day", on: null, at: { hour: 9, minute: 0 } }), [["every", "day"], ["on", null], ["at", "9:00 AM"]]);
});
