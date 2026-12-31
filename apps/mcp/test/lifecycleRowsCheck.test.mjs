/**
 * Projects' `lifecycle.csv` as a file it declares, kept as rows beside today's own reading of it
 * (`src/projects/object/lifecycleRowsCheck.js`), through the real object. Fake values only.
 *
 * Sabotage: drop `sheetsBehind` from `ws.lifecycle.stale`, or `sheetRead` from `ws.lifecycle.saved` → the sweep test
 * fails; leave a column out of `compareRows` → the difference test does.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { readDeclared, sheetSaveProblem } from "../../../packages/sdk/sheets.js";
import { checkDeclaredSheet } from "../src/apps/sheetCheck.js";
import { sheetCatalog } from "../src/apps/sheetCatalog.js";
import { compareRows as compare } from "../src/projects/object/lifecycleRowsCheck.js";
import { lifecycleSteps } from "../src/projects/object/lifecycleAsks.js";
import { objectOf } from "./texBotsWorld.mjs";

const SHEET = "projects/a/lifecycle.csv";
const LIFECYCLE = sheetCatalog.of(SHEET).sheet;
const OLD = "id,step,type,owner,approvers,due,state,by,at,link,approved\nbrief,Write the brief,blocking,Ledger,Nora,,active,,,,\nship,Ship it,blocking,Helper,,Friday,,,,,\n";
const NEW = "id,step,type,assignee,waiting_on,depends_on,done when,state,evidence\nbrief,Write the brief,blocking,Ledger,,,Written,done,\"check receipt\"\nship,Ship it,blocking,Helper,Nora,brief,Live,blocked (no key),\n";

async function world(t) {
  const logs = [];
  t.mock.method(console, "log", (line) => logs.push(String(line)));
  const w = await objectOf("ws_fake", { lines: { system: null }, env: {} });
  w.store.rows.put(["projects", "projects/a"].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  w.store.members.setMeta("identity", { kind: "personal", slug: "nora" });
  // Projects starts off, so this workspace turned it on.
  await w.call("ws.facts", { ask: "appsOff", off: [], on: ["projects"] });
  const file = (etag, at) => w.store.rows.put([{ id: "row-21", noteId: "0199a000-0000-7000-8000-000000000021", path: SHEET, kind: "file", storageKey: "files/0199a000-0000-7000-8000-000000000021.csv", etag, size: 300, at }]);
  const checks = () => logs.filter((line) => line.includes("lifecycle_rows_check")).map((line) => JSON.parse(line));
  return { ...w, file, logs, checks };
}
const compareRows = (text, rows) => compare(text, rows, LIFECYCLE.columns.map((column) => column.name));
const rowsOf = (text) => readDeclared(LIFECYCLE, text).rows;

test("a sheet the row index has not read is named to the sweep, read once, and held against today's reading", async (t) => {
  const w = await world(t);
  w.file("e1", 2);
  assert.deepEqual((await w.call("ws.lifecycle.stale", { scope: "private" })).paths, [SHEET]);
  await w.call("ws.lifecycle.saved", { path: SHEET, text: OLD, etag: "e1", scope: "private" });
  assert.deepEqual((await w.call("ws.lifecycle.stale", { scope: "private" })).paths, []);
  assert.deepEqual(w.store.sheets.rows("projects", "lifecycle", { where: { owner: { eq: "Helper" } } }, () => true).rows.map((row) => row.id), ["ship"]);
  assert.deepEqual(w.checks().map(({ state, same, steps }) => [state, same, steps]), [["ok", true, 2]]);
  // A later save, handed over as any sheet's is.
  w.file("e2", 3);
  await w.call("ws.form.saved", { path: SHEET, text: NEW, etag: "e2" });
  await w.settle();
  assert.equal(w.checks().length, 2);
  assert.deepEqual(w.checks().at(-1), { event: "lifecycle_rows_check", noteId: "0199a000-0000-7000-8000-000000000021", state: "ok", same: true, steps: 2, twice: 0, missing: 0, extra: 0, moved: false, columns: [], drawn: true });
  // Only the rows are behind, as they are the day the file is first declared: today's own tables have it.
  w.store.sql.exec("DELETE FROM ws_sheet_files");
  w.store.sheets.switched(["projects"]);
  assert.deepEqual((await w.call("ws.lifecycle.stale", { scope: "private" })).paths, [SHEET]);
  assert.ok(!w.logs.join("\n").includes("Write the brief"), "no words of the sheet in a log");
  assert.ok(!JSON.stringify(w.store.sheets.rows("projects", "lifecycle", {}, () => true)).includes("receipt"), "a check's receipt is never kept");
});

test("a locked or oversized sheet is named, never parsed, and one behind is not compared", async (t) => {
  const w = await world(t);
  w.file("e1", 2);
  await w.call("ws.lifecycle.saved", { path: SHEET, text: OLD, etag: "older", scope: "private" });
  assert.deepEqual(w.checks(), []);
  await w.call("ws.lifecycle.saved", { path: SHEET, text: `${OLD}${"\n".repeat(200_000)}`, etag: "e1", scope: "private" });
  assert.deepEqual(w.checks().map(({ state, same, steps }) => [state, same, steps]), [["large", false, undefined]]);
});

test("an older save arriving late, or one with Projects off, is not compared", async (t) => {
  const w = await world(t);
  w.file("e2", 3);
  await w.call("ws.lifecycle.saved", { path: SHEET, text: NEW, etag: "e2", scope: "private" });
  await w.call("ws.lifecycle.saved", { path: SHEET, text: OLD, etag: "e1", scope: "private" });
  await w.call("ws.form.saved", { path: SHEET, text: OLD, etag: "e1" });
  assert.deepEqual(w.checks().map(({ same }) => same), [true]);
  await w.call("ws.facts", { ask: "appsOff", off: ["projects"], on: [] });
  await w.call("ws.form.saved", { path: SHEET, text: NEW, etag: "e2" });
  assert.equal(w.checks().length, 1);
});

test("of a check's receipt the rows keep only how often it failed, as today's tables do", async (t) => {
  const w = await world(t);
  const ticket = "ab".repeat(32);
  const text = `id,step,state,evidence,check_run\none,Check it,failed,"Commit 123 [check: ticket ${ticket} · for wren · fails 2]",ticket ${ticket} · for wren · fails 2\ntwo,Check that,active,Commit 456 [check: see it live],\n`;
  w.file("e1", 2);
  await w.call("ws.lifecycle.saved", { path: SHEET, text, etag: "e1", scope: "private" });
  const { rows } = w.store.sheets.rows("projects", "lifecycle", {}, () => true);
  assert.deepEqual(rows.map(({ values }) => [values.evidence, values.check_run]), [["Commit 123", "2"], ["Commit 456 [check: see it live]", ""]]);
  assert.equal(w.checks()[0].same, true);
  for (const table of ["ws_sheet_rows", "ws_sheet_files"]) assert.ok(!JSON.stringify(w.store.sql.exec(`SELECT * FROM ${table}`).toArray()).includes(ticket), table);
});

test("each way the rows can differ is counted, and names only columns", () => {
  const rows = rowsOf(OLD);
  assert.deepEqual(compareRows(OLD, rows), { steps: 2, twice: 0, missing: 0, extra: 0, moved: false, columns: [] });
  assert.deepEqual(compareRows(OLD.replace("Helper", "Nora"), rows).columns, ["owner"]);
  assert.equal(compareRows(OLD, rows.slice(1)).missing, 1);
  assert.equal(compareRows(OLD.replace(/ship,.*\n/, ""), rows).extra, 1);
  assert.equal(compareRows(OLD, [{ ...rows[0], line: 9 }, rows[1]]).moved, true);
  const twice = `${OLD}ship,Ship it again,blocking,Helper,,,,,,,\n`;
  const doubled = compareRows(twice, rowsOf(twice));
  assert.deepEqual([lifecycleSteps(twice).length, doubled.twice, doubled.missing, doubled.extra], [3, 1, 0, 0], "two steps with one ID");
  assert.match(readDeclared(LIFECYCLE, twice).bad[0].why, /another row already has the id "ship"/, "and the index says so of the file");
  const spaced = NEW.replace("waiting_on", "waiting on");
  assert.deepEqual(compareRows(spaced, rowsOf(spaced)).columns, ["waiting_on"], "today's reading misses this spelling");
});

test("both shapes in use save, a file may move from one to the other, and an ID, a step's name and a state stay", () => {
  const problem = (before, after) => sheetSaveProblem(LIFECYCLE, before, after, "Projects");
  assert.deepEqual([problem(null, OLD), problem(null, NEW), problem(OLD, NEW), problem(NEW, OLD)], [null, null, null, null]);
  assert.match(problem(OLD, OLD.replace("state", "status")), /state/);
  assert.match(problem(OLD, OLD.replace("step,", "name,")), /step/);
});

test("two steps can't be given one ID, and a file that has them still takes another edit", () => {
  const problem = (before, after) => sheetSaveProblem(LIFECYCLE, before, after, "Projects");
  const twice = `${OLD}ship,Ship it again,blocking,Helper,,,,,,,\n`;
  assert.match(problem(OLD, twice), /another row already has the id "ship"/);
  assert.equal(problem(twice, twice.replace("Friday", "Monday")), null);
});

test("only a lifecycle in a projects folder is checked: anyone's own file of that name saves as any CSV does", async () => {
  let asked = 0;
  const store = { objectFacts: async () => (asked += 1, null) };
  const content = "stage,length\nlead,3 days\nlead,4 days\n";
  const refused = async (path) => "refusal" in (await checkDeclaredSheet(store, { path, previous: null, content, switchOf: () => async () => true }));
  for (const path of ["projects/a/lifecycle.csv", "projects/lifecycle.csv", "projects/quick.lifecycle.csv", "1-projects/a/b/lifecycle.csv", "archive/projects/a/lifecycle.csv"]) {
    assert.equal(await refused(path), true, path);
  }
  assert.equal(asked, 0, "the usual folders are known without asking");
  for (const path of ["lifecycle.csv", "resources/marketing/lifecycle.csv", "areas/customer.lifecycle.csv", "resources/projects/lifecycle.csv"]) {
    assert.equal(await refused(path), false, path);
  }
});
