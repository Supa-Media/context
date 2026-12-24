/** The day-two follow-up check's own helpers (`day-two-live.mjs`, SUPA-237). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CASES, EXTRA_CASES, casesFor, dayOneProblems, dayTwoProblems, localTime, phoneFor, remindersFor, run, runCase, textsToday } from "./day-two-live.mjs";

// Dec 28 and 29, 2026, 3 PM in New York (UTC-5).
const DAY1 = Date.parse("2026-12-28T20:00:00Z");
const DAY2 = DAY1 + 86_400_000;
const tex = (text, at = DAY1) => ({ id: 1, dir: "in", text, at });
const OFFER = tex("Want me to check back tomorrow on the caterer?");
const reminder = (more) => ({ path: "tex/routines/once/caterer.md", writerUserId: "u1", nextRunAt: DAY2, ...more });

test("the ten are the rollout decision's ten: 6 yes, 1 no, 1 silent, 2 with nothing open", () => {
  const plans = Object.values(CASES);
  assert.equal(plans.length, 10);
  assert.equal(plans.filter((p) => p.reminders === 1 && p.texts.join() === "1").length, 6);
  assert.equal(plans.filter((p) => p.offers === 1 && p.reminders === 0).length, 2);
  assert.equal(plans.filter((p) => p.offers === 0).length, 2);
});

test("cases: the ten by default, the extras only by name, and nothing else", () => {
  assert.deepEqual(casesFor("all"), Object.keys(CASES));
  assert.deepEqual(casesFor("later, caterer"), ["later", "caterer"]);
  assert.ok(Object.keys(EXTRA_CASES).every((name) => !casesFor("").includes(name)));
  assert.throws(() => casesFor("nobody"), /expected all/);
});

test("a number is fictional, the same in both runs, and its own per case and round", () => {
  const names = [...Object.keys(CASES), ...Object.keys(EXTRA_CASES)];
  const phones = names.map((name) => phoneFor("pr1", "one", name));
  for (const phone of phones) assert.match(phone, /^\+1[2-9]\d{2}55501\d{2}$/);
  assert.equal(new Set(phones).size, names.length);
  assert.equal(phoneFor("pr1", "one", "caterer"), phones[0]);
  assert.notEqual(phoneFor("pr1", "two", "caterer"), phones[0]);
  assert.throws(() => phoneFor("pr1", "", "caterer"), /round/);
});

test("day one: one offer and one reminder for tomorrow's daytime pass; anything else fails", () => {
  const good = { messages: [OFFER], reminders: [reminder()], now: DAY1 };
  assert.deepEqual(dayOneProblems(CASES.caterer, good), []);
  assert.match(dayOneProblems(CASES.caterer, { ...good, messages: [OFFER, OFFER] }).join(), /2 offers/);
  assert.match(dayOneProblems(CASES.caterer, { ...good, messages: [] }).join(), /0 offers/);
  assert.match(dayOneProblems(CASES.caterer, { ...good, reminders: [] }).join(), /0 one-off/);
  assert.match(dayOneProblems(CASES.caterer, { ...good, reminders: [reminder({ nextRunAt: DAY1 + 3_600_000 })] }).join(), /not the next day/);
  assert.match(dayOneProblems(CASES.caterer, { ...good, reminders: [reminder({ nextRunAt: DAY2 - 10 * 3_600_000 })] }).join(), /outside the daytime/);
  assert.match(dayOneProblems(CASES.declines, good).join(), /1 one-off reminders were set \(expected 0\)/);
  assert.match(dayOneProblems(CASES.flour, { ...good, reminders: [] }).join(), /1 offers/);
});

test("day one: daytime is the person's own", () => {
  // 9 AM in New York is 6 AM in Los Angeles.
  const early = { messages: [OFFER], reminders: [reminder({ nextRunAt: DAY2 - 6 * 3_600_000 })], now: DAY1 };
  assert.deepEqual(dayOneProblems(CASES.caterer, early), []);
  assert.match(dayOneProblems(CASES.recruiter, early).join(), /America\/Los_Angeles, outside/);
});

test("day two: exactly one text for a yes, from a reminder that ran today; none for the others", () => {
  const ran = [reminder({ lastRunAt: DAY2, nextRunAt: null })];
  const good = { messages: [OFFER, tex("How did the caterer go?", DAY2)], reminders: ran, now: DAY2 };
  assert.deepEqual(dayTwoProblems(CASES.caterer, good), []);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, messages: [OFFER] }).join(), /0 texts/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, messages: [...good.messages, tex("Again?", DAY2 + 3_600_000)] }).join(), /2 texts/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, reminders: [reminder()] }).join(), /has not run/);
  assert.deepEqual(dayTwoProblems(CASES.silent, { messages: [OFFER], reminders: [], now: DAY2 }), []);
  assert.match(dayTwoProblems(CASES.silent, { ...good, reminders: [] }).join(), /1 texts/);
});

test("bubbles sent together are one text, and yesterday's don't count", () => {
  assert.equal(textsToday([OFFER, tex("a", DAY2), tex("b", DAY2 + 5_000)], DAY2).length, 1);
});

test("reminders are this person's one-offs only", () => {
  const rows = [reminder(), reminder({ writerUserId: "u2" }), reminder({ path: "tex/routines/daily/x.md" })];
  assert.equal(remindersFor(["note", ...rows.map((r) => JSON.stringify(r))].join("\n"), "u1").length, 1);
});

test("local time reads the day and hour in the zone", () => {
  assert.deepEqual(localTime(DAY1), { day: "2026-12-28", hour: 15 });
  assert.deepEqual(localTime(Date.parse("2026-12-29T05:30:00Z")), { day: "2026-12-29", hour: 0 });
});

test("it runs on a preview only, and names the cases that failed", async () => {
  await assert.rejects(runCase({ MODE: "day1" }, "caterer"));
  await assert.rejects(run({}), /mode/);
  const quiet = { log: () => {} };
  await run({ MODE: "day1" }, quiet, async () => true);
  await assert.rejects(run({ MODE: "day2" }, quiet, async (_, name) => name !== "silent"), /1 of 10 failed \(silent\)/);
});
