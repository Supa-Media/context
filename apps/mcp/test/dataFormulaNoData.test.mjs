/**
 * A metric says nothing rather than a 0 nobody measured (Dev2, 2026-11-25: "these metrics look fake"):
 * `evalAggregate` in `src/data/formula/evaluate.js`.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. Dropping the never-filled check: "picking rows by a column nobody has filled in is no data, never 0" fails.
 * 2. Dropping the first-row check: "a period from before a sheet's first row is no data, ..." fails, and so does
 *    dataFormula's "a period with no rows is no data; so is a count over a sheet with no rows at all".
 * 3. Dropping the empty-window division check: "a ratio over an hour with no rows yet ..." fails; returning no data for
 *    any 0 denominator: "a zero denominator from rows that are there is still an error" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { parseFormula } from "../src/data/formula/parse.js";
import { evaluate, series } from "../src/data/formula/evaluate.js";
import { parseSheet } from "../src/sheets/csv.js";

const NOW = Date.parse("2026-11-25T12:00:00Z");
function ok(text) {
  const parsed = parseFormula(text);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  return parsed.ast;
}

test("picking rows by a column nobody has filled in is no data, never 0", () => {
  // Sign-ups before their channel was recorded (2026-11-25): "Search actives 0" read as a real count.
  const signups = parseSheet(["person:text,day:date,channel:text,day1_active:number", "a,2026-11-24,,1", "b,2026-11-24,,1", ""].join("\n"));
  const ctx = { rowsOf: () => signups, every: "7 days", now: NOW };
  const none = evaluate(ok("count(usage/sign-ups.person where day1_active = 1 and channel = search)"), ctx);
  assert.equal(none.value, null);
  assert.notEqual(none.status, "ok");
  // Once any sign-up has a channel, a window with none from search is a real 0.
  const filled = parseSheet(["person:text,day:date,channel:text,day1_active:number", "a,2026-11-24,ai,1", "b,2026-11-24,,1", ""].join("\n"));
  assert.deepEqual(evaluate(ok("count(usage/sign-ups.person where day1_active = 1 and channel = search)"), { ...ctx, rowsOf: () => filled }), { value: 0, status: "ok" });
  // A != filter on an empty column passes every row, as before.
  assert.equal(evaluate(ok("count(usage/sign-ups.person where channel != search)"), ctx).value, 2);
});

test("a period from before a sheet's first row is no data, so a trend starts where the records do", () => {
  const deploys = parseSheet(["sha:text,started:date", "s1,2026-11-24T08:00:00Z", "s2,2026-11-25T08:00:00Z", ""].join("\n"));
  const ctx = { rowsOf: () => deploys, every: "day", now: NOW };
  const back = series(ok("count(distinct x/deploys.sha)"), ctx, 4);
  assert.deepEqual(back.map((p) => p.value), [null, null, 1, 1]);
  // A period after the first row with nothing in it is a real 0.
  const gap = parseSheet(["sha:text,started:date", "s1,2026-11-22T08:00:00Z", "s2,2026-11-25T08:00:00Z", ""].join("\n"));
  assert.deepEqual(series(ok("count(x/deploys.sha)"), { ...ctx, rowsOf: () => gap }, 4).map((p) => p.value), [1, 0, 0, 1]);
});

test("a ratio over an hour with no rows yet is no data, not a divide by 0", () => {
  // Scorecard writes at about :15; between :00 and then the current hour has no rows.
  const sheet = parseSheet(["at:date,reading:number,metric:text", "2026-11-25T10:15:00Z,1,a", "2026-11-25T11:15:00Z,2,b", ""].join("\n"));
  const ctx = { rowsOf: () => sheet, every: "hour", now: Date.parse("2026-11-25T12:05:00Z") };
  assert.deepEqual(evaluate(ok("count(source/ds.reading) / count(source/ds.metric)"), ctx), { value: null, status: "no_data" });
  assert.deepEqual(evaluate(ok("1 / count(source/ds.metric)"), ctx), { value: null, status: "no_data" });
  // A lone count over the empty hour is still a real 0.
  assert.deepEqual(evaluate(ok("count(source/ds.metric)"), ctx), { value: 0, status: "ok" });
});

test("a zero denominator from rows that are there is still an error", () => {
  const sheet = parseSheet(["at:date,reading:number,metric:text,usd:number", "2026-11-25T12:01:00Z,1,,0", ""].join("\n"));
  const ctx = { rowsOf: () => sheet, every: "hour", now: Date.parse("2026-11-25T12:05:00Z") };
  const err = { value: null, status: "error", note: "divides by 0" };
  assert.deepEqual(evaluate(ok("count(source/ds.reading) / count(source/ds.metric)"), ctx), err);
  assert.deepEqual(evaluate(ok("count(source/ds.reading) / sum(source/ds.usd)"), ctx), err);
  assert.deepEqual(evaluate(ok("1 / 0"), ctx), err);
});

test("hold: last carries only no data, from the newest earlier period with a value", async () => {
  const { held } = await import("../src/data/formula/evaluate.js");
  const periods = [
    { from: "2026-12-06T00:00:00.000Z", value: 0.5, status: "ok" },
    { from: "2026-12-07T00:00:00.000Z", value: null, status: "no_data" },
    { from: "2026-12-08T00:00:00.000Z", value: 0.98, status: "ok" },
    { from: "2026-12-09T00:00:00.000Z", value: null, status: "no_data" },
  ];
  assert.deepEqual(held({ value: null, status: "no_data" }, periods), { value: 0.98, status: "ok", held: true, from: "2026-12-08T00:00:00.000Z" });
  const error = { value: null, status: "error", note: "can't read a/b" };
  assert.equal(held(error, periods), error);
  const real = { value: 0, status: "ok" };
  assert.equal(held(real, periods), real);
  const none = { value: null, status: "no_data" };
  assert.equal(held(none, periods.filter((p) => p.status !== "ok")), none);
});
