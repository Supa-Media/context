/**
 * `latest()` in `src/data/formula/`: the value from the qualifying row with the newest time in the window
 * (the `on` column, else the sheet's first date), never the largest value; no row is no data, never 0.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. Dropping "latest" from FUNCTIONS (parse.js): "latest parses, in any case, and reads back as itself" fails.
 * 2. Making latest return the max, or the first row's value: "the newest row's value, not the largest" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { parseFormula } from "../src/data/formula/parse.js";
import { evaluate, newestRowAt, series } from "../src/data/formula/evaluate.js";
import { plainReading, toText } from "../src/data/formula/render.js";
import { parseSheet } from "../src/sheets/csv.js";

const NOW = Date.parse("2026-11-25T12:00:00Z");

function ok(text) {
  const parsed = parseFormula(text);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  return parsed.ast;
}

function bad(text, pattern) {
  const parsed = parseFormula(text);
  assert.equal(parsed.ok, false, `${text} should not parse`);
  assert.match(parsed.error.message, pattern);
}

function sheet(header, rows) {
  return parseSheet([header, ...rows, ""].join("\n"));
}

const RUNS = sheet("at:date,check:text,part:text,value:number", [
  "2026-11-01T08:00:00Z,capabilities,cant,70", // outside a 7 days window
  "2026-11-20T08:00:00Z,capabilities,cant,64",
  "2026-11-24T08:00:00Z,capabilities,cant,62",
  "2026-11-25T09:00:00Z,other,cant,10", // newer but fails where check = capabilities
  "2026-11-26T08:00:00Z,capabilities,cant,1", // after NOW: outside the window
]);
const ctx = { rowsOf: () => RUNS, every: "7 days", now: NOW };
const run = (text, extra = {}) => evaluate(ok(text), { ...ctx, ...extra });

test("latest parses, in any case, and reads back as itself", () => {
  assert.equal(ok("latest(a/b.c)").fn, "latest");
  assert.equal(ok("LATEST(a/b.c)").fn, "latest");
  const text = "LATEST(evals/runs.value where check = capabilities and part = cant)";
  const ast = ok(text);
  assert.equal(toText(ast), "latest(evals/runs.value where check = capabilities and part = cant)");
  assert.deepEqual(ok(toText(ast)), ast);
  bad("last(a/b.c)", /unknown function "last"/);
  bad("latest(distinct a/b.c)", /Distinct works only with count/);
  assert.equal(plainReading(ok("latest(evals/runs.value where check = capabilities)"), "30 days"), "Latest of value in evals/runs where check is capabilities, over the last 30 days");
});

test("the newest row's value, not the largest", () => {
  const where = "evals/runs.value where check = capabilities and part = cant";
  assert.deepEqual(run(`latest(${where})`), { value: 62, status: "ok" });
  assert.deepEqual(run(`max(${where})`), { value: 64, status: "ok" });
});

test("where is applied before the newest row is picked", () => {
  assert.deepEqual(run("latest(evals/runs.value)"), { value: 10, status: "ok" });
  assert.deepEqual(run("latest(evals/runs.value where check = capabilities)"), { value: 62, status: "ok" });
  assert.deepEqual(run("latest(evals/runs.value where value > 63)"), { value: 64, status: "ok" });
});

test("on the same time, the later row in the sheet wins; a newer time beats a later row", () => {
  const tie = sheet("at:date,value:number", ["2026-11-24T08:00:00Z,5", "2026-11-24T08:00:00Z,7"]);
  assert.deepEqual(evaluate(ok("latest(evals/runs.value)"), { ...ctx, rowsOf: () => tie }), { value: 7, status: "ok" });
  const newerFirst = sheet("at:date,value:number", ["2026-11-24T09:00:00Z,9", "2026-11-24T08:00:00Z,3"]);
  assert.deepEqual(evaluate(ok("latest(evals/runs.value)"), { ...ctx, rowsOf: () => newerFirst }), { value: 9, status: "ok" });
});

test("no row in the window, or only empty values, is no data, never 0", () => {
  const early = sheet("at:date,value:number", ["2026-11-01T08:00:00Z,4"]);
  const quiet = evaluate(ok("latest(evals/runs.value)"), { rowsOf: () => early, every: "day", now: NOW });
  assert.equal(quiet.value, null);
  assert.equal(quiet.status, "no_data");
  const blank = sheet("at:date,value:number", ["2026-11-24T08:00:00Z,", "2026-11-24T09:00:00Z,"]);
  const emptyCells = evaluate(ok("latest(evals/runs.value)"), { ...ctx, rowsOf: () => blank });
  assert.equal(emptyCells.value, null);
  assert.equal(emptyCells.status, "no_data");
  const skipped = sheet("at:date,value:number", ["2026-11-24T08:00:00Z,5", "2026-11-25T08:00:00Z,"]);
  assert.deepEqual(evaluate(ok("latest(evals/runs.value)"), { ...ctx, rowsOf: () => skipped }), { value: 5, status: "ok" });
});

test("rows outside the window are ignored", () => {
  // The 70 (a week and more back) and the 1 (after NOW) never show; the newest in-window capabilities row is 62.
  assert.equal(run("latest(evals/runs.value where check = capabilities)").value, 62);
  const windows = series(ok("latest(evals/runs.value where check = capabilities)"), ctx, 2);
  assert.deepEqual(windows.map((w) => [w.value, w.status]), [[null, "no_data"], [62, "ok"]]);
});

test("a date as the value is the same error, and a sheet without dates can't say which row is newest", () => {
  const asDate = run("latest(evals/runs.at)");
  assert.equal(asDate.status, "error");
  assert.match(asDate.note, /at is a date: subtract another date/);
  const undated = sheet("name:text,value:number", ["a,1", "b,2"]);
  const noDate = evaluate(ok("latest(evals/runs.value)"), { rowsOf: () => undated, every: "7 days", now: NOW });
  assert.equal(noDate.status, "error");
  assert.match(noDate.note, /no date column to place its rows in time/);
  assert.deepEqual(run("latest(evals/runs.value * 2 where check = capabilities)"), { value: 124, status: "ok" });
});

test("on picks the column that places rows in time", () => {
  const spans = sheet("opened:date,closed:date,value:number", [
    "2026-11-24T08:00:00Z,2026-11-20T08:00:00Z,1",
    "2026-11-20T08:00:00Z,2026-11-24T08:00:00Z,2",
  ]);
  const byOpened = evaluate(ok("latest(evals/runs.value)"), { ...ctx, rowsOf: () => spans });
  assert.deepEqual(byOpened, { value: 1, status: "ok" });
  const byClosed = evaluate(ok("latest(evals/runs.value)"), { ...ctx, rowsOf: () => spans, on: "closed" });
  assert.deepEqual(byClosed, { value: 2, status: "ok" });
});

// Dev, 2026-12-24: every metric on the Areas chart showed "…"; a large sheet's dates were read again for every window
// of every metric, two thirds of the gateway's work. SABOTAGE: have `timesOf` keep nothing → this fails.
test("a sheet's dates are read once for every window, and once across metrics that share `dates`", () => {
  const spans = sheet("at:date,value:number", ["2026-11-20T08:00:00Z,1", "2026-11-24T08:00:00Z,2"]);
  let reads = 0;
  const rows = spans.rows.map((row) => Object.defineProperty({ value: row.value }, "at", { enumerable: true, get: () => ((reads += 1), row.at) }));
  const shared = { ...ctx, rowsOf: () => ({ columns: spans.columns, rows }), dates: new WeakMap() };
  assert.equal(series(ok("sum(evals/runs.value)"), shared, 7).at(-1).value, 3);
  assert.equal(evaluate(ok("latest(evals/runs.value)"), shared).value, 2);
  assert.equal(newestRowAt({ columns: spans.columns, rows }, shared.dates), Date.parse("2026-11-24T08:00:00Z"));
  assert.equal(reads, 2, "each row's date once");
});
