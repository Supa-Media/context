/**
 * The switch between a lifecycle's two copies, today's and the row index (`CONTEXT_LIFECYCLE_ROWS`,
 * `packages/projects/object/projectSheets.js`), through the real object. Fake values only.
 *
 * Sabotage, confirmed: write "0" for every failure count, take rows of any version, or take a file with a row left out; with `steps`, read today's copy → a test here fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { readDeclared } from "../../../packages/sdk/sheets.js";
import { sheetCatalog } from "../src/apps/sheetCatalog.js";
import { drawnRows, drawnSheet, projectSheets } from "../src/projects/objectRules.js";
import { appDb } from "../src/apps/objectDb.js";
import { objectOf } from "./texBotsWorld.mjs";

const LIFECYCLE = sheetCatalog.of("projects/a/lifecycle.csv").sheet;
const TICKET = "ab".repeat(32);
const SHEETS = {
  "owner and approvers": "id,step,type,owner,approvers,due,state,approved\nbrief,Write the brief,blocking,Ledger,Nora,,done (short),Nora\nship,\"Ship it, \"\"soon\"\"\",blocking,Helper,,Friday,active,\n",
  "assignee and depends_on": `id:text,step:text,type:text,assignee:text,estimate_min:number,state:text,depends_on:text,evidence:text,check_run:text,Notes:text\nbrief,Write,manual,Ledger,30,done,,"Commit 1 [check: ticket ${TICKET} · for wren · fails 2]",ticket ${TICKET} · for wren · fails 2,mine\nqa,Check,test,Helper,,pending,brief,,,\n`,
  "one ID twice": "id,step,state\nbrief,First,done\nbrief,Second,active\nship,Third,\n",
  "a step with no name": "id,step,state\nbrief,,active\nship,Third,\n",
  "only a header": "id,step,state\n",
  blank: "",
  "no step column": "id,state\nbrief,active\n",
  long: `id,step,state,link\nbrief,First,active,${"x".repeat(47_900)}\nship,Then,,${"y".repeat(2_000)}\n`,
};

const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const NAMES = Object.keys(SHEETS);

/** An object with one project for each of `SHEETS`, each sheet handed over as its save hands it. */
async function world(t, on) {
  t.mock.method(console, "log", () => {});
  const w = await objectOf("ws_fake", { lines: { system: null }, env: on ? { CONTEXT_LIFECYCLE_ROWS: on === true ? "on" : on } : {} });
  w.store.rows.put(["projects", ...NAMES.map((_, n) => `projects/p${n}`)].map((path, n) => ({ id: `g-${n}`, path, kind: "folder", at: 1 })));
  w.store.members.setMeta("identity", { kind: "personal", slug: "nora" });
  await w.call("ws.facts", { ask: "appsOff", off: [], on: ["projects"] });
  w.store.rows.put(NAMES.flatMap((name, n) => [
    { id: `n-${n}`, noteId: id(200 + n), path: `projects/p${n}/about.md`, kind: "file", storageKey: `notes/${id(200 + n)}.md`, etag: `n${n}`, at: 2 },
    { id: `s-${n}`, noteId: id(100 + n), path: `projects/p${n}/lifecycle.csv`, kind: "file", storageKey: `files/${id(100 + n)}.csv`, etag: `e${n}`, size: Buffer.byteLength(SHEETS[name]), at: 2 },
  ]));
  for (const n of NAMES.keys()) w.store.objects.put(`notes/${id(200 + n)}.md`, `---\nid: SUPA-${n + 1}\n---\n# P${n}\n`);
  for (const [n, name] of NAMES.entries()) await w.call("ws.form.saved", { path: `projects/p${n}/lifecycle.csv`, text: SHEETS[name], etag: `e${n}` });
  await w.settle();
  const list = async () => {
    const { projects } = await w.call("ws.facts", { ask: "projectList", label: "SUPA", index: "serve", scope: "private", groups: [], audience: "member" });
    return new Map(projects.map(({ path, lifecycle }) => [NAMES[Number(/p(\d+)/.exec(path)[1])], lifecycle]));
  };
  return { ...w, list, forget: (table) => w.store.sql.exec(`DELETE FROM ${table}`) };
}

test("the List is told the same of every sheet from either copy, and turning the switch changes nothing", async (t) => {
  const [on, off] = [await world(t, true), await world(t, false)];
  const answer = await on.list();
  assert.equal(answer.size, NAMES.length);
  // A sheet without a row has no steps, whichever columns it names.
  const plain = (list) => new Map([...list].map(([name, told]) => [name, name === "only a header" ? { ...told, text: "id,step\n" } : told]));
  assert.deepEqual(plain(answer), plain(await off.list()));
  assert.equal(answer.get("assignee and depends_on").text, "id,step,type,state,estimate_min,depends_on,assignee,evidence,check_failures\nbrief,Write,manual,done,30,,Ledger,Commit 1,2\nqa,Check,test,pending,,brief,Helper,,0\n");
  assert.match(answer.get("one ID twice").text, /First[^]*Second/, "a step the index leaves out is still told");
});

test("each side of the switch reads its own copy, and the rows leave the rest to the other", async (t) => {
  const on = await world(t, true);
  const whole = ["owner and approvers", "assignee and depends_on", "only a header"];
  on.forget("ws_project_sheets");
  const told = (answer) => NAMES.filter((name) => answer.get(name) !== undefined);
  assert.deepEqual(told(await on.list()), whole);
  // The rows gone too, and a sheet is behind for the reader, never told as empty.
  on.forget("ws_sheet_files");
  assert.deepEqual(told(await on.list()), []);

  const off = await world(t, false);
  const before = await off.list();
  off.forget("ws_sheet_files");
  assert.deepEqual(await off.list(), before);
  off.forget("ws_project_sheets");
  assert.deepEqual(told(await off.list()), []);
});

test("with `steps` the rows alone answer, and a sheet they can't tell is left to be read as a file", async (t) => {
  const w = await world(t, "steps");
  const on = await (await world(t, true)).list();
  const whole = ["owner and approvers", "assignee and depends_on", "only a header"];
  const expected = new Map(NAMES.map((name) => [name, whole.includes(name) ? on.get(name) : undefined]));
  assert.deepEqual(await w.list(), expected);
  const paths = NAMES.map((_, n) => `projects/p${n}/lifecycle.csv`);
  const sheets = projectSheets({ db: appDb(w.store.sql) });
  sheets.readRows((noteIds, withRows) => w.store.sheets.whole("projects", "lifecycle", noteIds, withRows), true);
  for (const [n, name] of NAMES.entries()) {
    const text = expected.get(name)?.text ?? null;
    assert.deepEqual([sheets.versions(paths).get(paths[n]).told, sheets.own(paths[n]).text, sheets.ownPage(paths).get(paths[n])?.text ?? null], [text !== null, text, text], name);
  }
  // One whose row doesn't say how long it is, too.
  w.store.sql.exec("UPDATE ws_rows SET size = NULL WHERE path = ?", paths[0]);
  assert.deepEqual([sheets.versions(paths).get(paths[0]).told, sheets.own(paths[0]).text], [true, expected.get(NAMES[0]).text]);
  // Nothing there changes what it says, and turned back, its own copy answers again.
  w.forget("ws_project_sheets");
  assert.deepEqual(await w.list(), expected);
});

test("one sheet, a page of sheets and their versions are read from the rows too, and never told where no text is", async (t) => {
  const w = await world(t, true);
  const paths = NAMES.map((_, n) => `projects/p${n}/lifecycle.csv`);
  const [today, rows] = [projectSheets({ db: appDb(w.store.sql) }), projectSheets({ db: appDb(w.store.sql) })];
  rows.readRows((noteIds, withRows) => w.store.sheets.whole("projects", "lifecycle", noteIds, withRows));
  const said = (sheets) => paths.map((path) => [sheets.versions(paths).get(path).told, sheets.own(path).text, sheets.ownPage(paths).get(path)?.text ?? null]);
  const before = said(today);
  before[NAMES.indexOf("only a header")] = [true, "id,step\n", "id,step\n"];
  assert.deepEqual(said(rows), before);
  w.forget("ws_project_sheets");
  assert.deepEqual(said(rows), before.map((each, n) => (["owner and approvers", "assignee and depends_on", "only a header"].includes(NAMES[n]) ? each : [false, null, null])));
  assert.deepEqual(said(today), before.map(() => [false, null, null]));
});

test("a sheet above many projects is read once an answer", async (t) => {
  const w = await world(t, true);
  w.store.rows.put([
    { id: "s-top", noteId: id(300), path: "projects/lifecycle.csv", kind: "file", storageKey: `files/${id(300)}.csv`, etag: "top", size: 40, at: 2 },
    ...[7, 8, 9].map((n) => ({ id: `n-1${n}`, noteId: id(310 + n), path: `projects/q${n}/about.md`, kind: "file", storageKey: `notes/${id(310 + n)}.md`, etag: `q${n}`, at: 2 })),
  ]);
  for (const n of [7, 8, 9]) w.store.objects.put(`notes/${id(310 + n)}.md`, `---\nid: SUPA-5${n}\n---\n# Q${n}\n`);
  await w.call("ws.form.saved", { path: "projects/lifecycle.csv", text: "id,step\nbrief,Write\n", etag: "top" });
  await w.settle();
  const { whole } = w.store.sheets;
  let reads = 0;
  w.store.sheets.whole = (...asked) => ((reads += asked[2].includes(id(300)) ? 1 : 0), whole(...asked));
  const { projects } = await w.call("ws.facts", { ask: "projectList", label: "SUPA", index: "serve", scope: "private", groups: [], audience: "member" });
  assert.deepEqual(projects.filter(({ path }) => path.startsWith("projects/q")).map(({ lifecycle }) => lifecycle.text), Array(3).fill("id,step\nbrief,Write\n"));
  assert.equal(reads, 1);
});

test("a header today's copy can't read shows its steps, and one it can loses none of them", () => {
  const rowsOf = (head) => drawnRows(readDeclared(LIFECYCLE, `${head}\na,Write,Wren\n`).rows);
  for (const head of ["id,step,owner:foo", "id:text,step:text,owner:select", "id,step,owner"]) assert.equal(rowsOf(head), drawnSheet(`${head}\na,Write,Wren\n`), head);
  for (const head of ["\nid,step,owner", "id,step:text:w320,owner:text:nowrap", "id: text,step,owner"]) assert.equal(rowsOf(head), "id,step,owner\na,Write,Wren\n", head);
});

test("a newer save is never told from older rows, nor any with Projects off", async (t) => {
  const on = await world(t, true);
  on.forget("ws_project_sheets");
  on.store.rows.put([{ id: "s-0", noteId: id(100), path: "projects/p0/lifecycle.csv", kind: "file", storageKey: `files/${id(100)}.csv`, etag: "newer", size: 90, at: 3 }]);
  assert.equal((await on.list()).get(NAMES[0]), undefined);
  assert.notEqual((await on.list()).get(NAMES[1]), undefined);
  assert.equal(on.store.sheets.whole("projects", "lifecycle", [id(101)]).size, 1);
  await on.call("ws.facts", { ask: "appsOff", off: ["projects"], on: [] });
  assert.equal(on.store.sheets.whole("projects", "lifecycle", [id(101)]).size, 0);
});

test("the text written from rows is today's to the letter, whatever a cell holds", () => {
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const cells = ["", " ", "a", "a,b", 'say "so"', "two\nlines", " padded ", "done (x)", "[check: see it]", `Commit [check: ticket ${TICKET} · for wren · fails 3]`, `ticket ${TICKET} · for wren · fails 12`, "fails 0", "007", "é"];
  const names = LIFECYCLE.columns.map(({ name }) => name).filter((name) => name !== "id" && name !== "step");
  const quoted = (value) => `"${value.replaceAll('"', '""')}"`;
  let whole = 0;
  for (let round = 0; round < 1_500; round += 1) {
    const head = ["id", "step", ...names.filter(() => Math.random() < 0.4), "my own"].sort(() => Math.random() - 0.5);
    const body = Array.from({ length: 1 + Math.floor(Math.random() * 4) }, (_, n) => head.map((name) => quoted(name === "id" ? `s${n}` : name === "step" ? pick(cells.slice(2)) : pick(cells))).join(","));
    const text = `${head.join(",")}\n${body.join("\n")}\n`;
    const read = readDeclared(LIFECYCLE, text);
    if (read.bad.length) continue;
    whole += 1;
    assert.equal(drawnRows(read.rows), drawnSheet(text), text);
  }
  assert.ok(whole > 1_000, `${whole} of 1,500 read whole`);
});
