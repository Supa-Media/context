/**
 * `data/narrowSheet.js` reads a sheet as `parseSheet` does, for the columns asked and no others.
 *
 * SABOTAGE: treat a quote inside an unquoted field as opening one, stop dropping blank lines, or stop filling a short
 * row → "the same cells as parseSheet" fails; keep every column → "only the columns asked" fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { narrowSheet } from "../src/data/narrowSheet.js";
import { columnKey } from "../src/data/formula/parse.js";
import { MAX_SHEET_BYTES, MAX_SHEET_ROWS, parseSheet } from "../src/sheets/csv.js";

/** What `parseSheet` says, cut to the columns `names` picks and the first date column. */
function expected(text, names) {
  const sheet = parseSheet(text);
  if (sheet.tooLarge) return null;
  const firstDate = sheet.columns.find((column) => column.type === "date")?.name;
  const wanted = new Set(names.map(columnKey));
  const kept = sheet.columns.filter((column) => column.name === firstDate || wanted.has(columnKey(column.name))).map((column) => column.name);
  return { columns: sheet.columns, rows: sheet.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => kept.includes(name)))) };
}
const same = (text, names) => assert.deepEqual(narrowSheet(text, new Set(names.map(columnKey))), expected(text, names), JSON.stringify(text.slice(0, 200)));

test("only the columns asked and the first date column are in a row, and every column is named", () => {
  const sheet = narrowSheet("id,at:date,Tool Name,ms:number,paid:date\nx1,2026-12-01,fetch,12,2026-12-02\n", new Set([columnKey("tool_name")]));
  assert.deepEqual(sheet.rows, [{ at: "2026-12-01", "Tool Name": "fetch" }]);
  assert.deepEqual(sheet.columns.map((column) => column.name), ["id", "at", "Tool Name", "ms", "paid"]);
});

test("the same cells as parseSheet, by hand", () => {
  const head = "a,b:number,c:date\n";
  for (const text of ["", "\n", "a", "a,b", "a,", head, `${head}1,2,3`, `${head}1,2,3\n`, `${head}\n\n1,2,3\n\n`, `${head}1\n`, `${head}1,2,3,4\n`, `${head},,\n`, `${head}"",2,3\n`,
    `${head}"x,""y""\nz",2,3\n`, `${head}x"y",2,3\n`, `${head}"x"y,2,3\n`, `${head}"""",2,3\n`, `${head}"open,2,3\n`, `${head}1,2,3\r\n4,5,6\r\n`, `${head}1,2,3\r4,5,6`, `${head}x\ry,2,3\n`,
    `\uFEFF${head}1,2,3\n`, "\n\na,b\n1,2\n", "a,a,b\n1,2,3\n4\n", ",b\n1,2\n", `${head}"a"\r\n`, `${head}é,ü,2026-01-01\n`, "a,b\r\n\r\n1,\r\n", '""\na,b\n1,2\n', `${head}1,2,`, "\r\n", "\r", "a\r"]) {
    for (const names of [["a", "b"], ["b"], [], ["column 1"]]) same(text, names);
  }
});

test("the same cells as parseSheet, over made-up text", () => {
  const parts = ["a", "b", "12", ",", ",", "\n", "\r\n", "\r", '"', '""', " ", "2026-12-01", "é"];
  let seed = 7;
  const next = (n) => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648), Math.floor((seed / 2_147_483_648) * n));
  for (let n = 0; n < 20_000; n += 1) {
    same(`a,b:number,c:date\n${Array.from({ length: next(14) }, () => parts[next(parts.length)]).join("")}`, n % 2 === 0 ? ["a"] : ["a", "b", "c"]);
  }
});

test("a sheet over the size or row limit is not read, as parseSheet refuses it", () => {
  const rows = (n) => `a\n${"1\n".repeat(n)}`;
  assert.equal(narrowSheet(rows(MAX_SHEET_ROWS + 1), new Set(["a"])), null);
  assert.equal(narrowSheet(rows(MAX_SHEET_ROWS), new Set(["a"])).rows.length, MAX_SHEET_ROWS);
  assert.equal(narrowSheet(`a\n${"x".repeat(MAX_SHEET_BYTES)}`, new Set(["a"])), null);
});
