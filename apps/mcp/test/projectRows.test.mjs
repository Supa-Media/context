// The projects table (packages/projects/object/projectRows.js, projectColumns.js, projectRowsCheck.js; SUPA-474,
// docs/decisions/app-and-console/one-projects-table.md): one row a project, never an old one, judged live for each reader.
//
// Sabotage record, each confirmed to fail a case here (2026-12-26):
// - `filled` not comparing the index's etag with the stored note's, or `answer` not judging `open` again → "finished ones
//   only when asked"; `filledAt` without the etag → "a row written by the code before the columns".
// - No `stepPassed` → "the next step moves on"; no `sheetMoved` → "the sheet: steps closed"; no `changed` in
//   `lifecycleAsks.js` → "the open steps read after the sheet was kept".
// - No `sees` on the row → "each reader gets only"; none on the sheet → "a sheet the reader may not see".
// - The sheet's step kept for a reader who may not see it, or a Timeline step hidden with it → the same case.
// - The id told whoever's it is → "which notes are projects"; no `row.top === row.key` → "two live notes at one path".
// - `page` left out of `abouts`, or `held` kept with it → "only the pages asked for".
// - `area` not asked of a row, or a note behind left out of it, or `sees` not passed on → "one area's projects".
// - A tie given to the lifecycle, or an owner waited on by their own step → "on a tie".
import { sheetCatalog } from "../src/apps/sheetCatalog.js";
import { sheetIndex } from "../src/workspaceStore/sheetIndex.js";
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { lifecycleAsksWatch } from "../src/projects/objectRules.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { projectRowsCheck } from "../src/projects/objectRules.js";
import { FILL_ROWS } from "../src/projects/objectRules.js";
import { projectColumns } from "../src/projects/rules.js";
import { parseDue } from "../src/workspaceStore/dueWords.js";

let durableSqlite = null;
try {
  await import("node:sqlite");
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

const everyone = () => true;
const T0 = Date.parse("2026-12-20T12:00:00Z");
const due = (words) => parseDue(words);
const about = (front, steps = []) =>
  `---\n${front}\n---\n${steps.length === 0 ? "" : `\n## Timeline\n\`\`\`csv\nstep,owner,due\n${steps.map(([step, at]) => `${step},Forge,${at}`).join("\n")}\n\`\`\`\n`}\n# Heading\n`;
const SHEET = (rows) => `id,step,type,owner,approvers,state,due,approved,waiting_on\n${rows.join("\n")}\n`;

/** One workspace object's rows, text, facts and lifecycle watch, wired as `workspaceStore.js` wires them. */
function world() {
  const { sql } = durableSqlite();
  let facts = null;
  let marking = true;
  const objects = texObjects(sql, {
    onPut: (key, change) => marking && change.changed && facts?.noteIndexNoted(key),
    onDelete: (key) => marking && facts?.noteIndexNoted(key),
  });
  const rows = workspaceRows(sql);
  facts = workspaceFacts(sql, objects);
  facts.projectIdNext({ label: "SUPA" });
  const card = { slug: "forge", path: "bots/forge/about.md", ownerFolder: "ada", props: { holder: "Forge", bot: "forge" } };
  const byName = (name) => (String(name).toLowerCase() === "forge" ? card : null);
  const inbox = botInbox(sql, { rows });
  const sheets = sheetIndex(sql, { catalog: sheetCatalog });
  const whole = (noteIds, withRows) => sheets.whole("projects", "lifecycle", noteIds, withRows);
  facts.projectSheetRows(whole);
  const lifecycle = lifecycleAsksWatch(appDb(sql), { rows, sheets: (noteIds) => whole(noteIds, true), ...objectPeople({ facts, rows, bots: () => ({ cardOf: byName, cardOfMail: byName }) }), returned: () => facts.projectsReturned(), inbox: () => inbox, bots: () => ({ cardOf: byName, cardOfMail: byName }), areasRoot: () => null, projectsRoot: () => "projects", changed: (path) => facts.projectStepsNoted(path) });
  const ids = new Map();
  const idOf = (path) => ids.get(path) ?? ids.set(path, `0199a000-0000-7000-8000-${String(ids.size + 1).padStart(12, "0")}`).get(path);
  const write = async (path, body, at = T0) => {
    const noteId = idOf(path);
    const { etag } = await objects.put(`notes/${noteId}.md`, body);
    rows.put([{ id: `row-${noteId}`, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag, at }]);
    return noteId;
  };
  const sheetRow = (path, etag, at = T0) => rows.put([{ id: `row-${idOf(path)}`, noteId: idOf(path), path, kind: "file", etag, at }]);
  /** A sheet's save handed over, as `serve.js` does it. */
  const handOver = (path, etag, text) => {
    sheets.saved({ path, etag, text });
    lifecycle.saved({ path, text });
  };
  facts.projectStepsFrom(lifecycle.nextDue);
  return { sql, objects, rows, facts, lifecycle, sheets, write, sheetRow, handOver, idOf, unmarked: async (work) => ((marking = false), await work(), (marking = true)) };
}

/** Asked until the first fill is over, as a workspace's calls do. */
function listed(facts, fields = {}, sees = everyone) {
  for (let turn = 0; turn < 20; turn += 1) {
    const rows = facts.projectRows(fields, sees);
    if (rows !== null) return rows;
  }
  throw new Error("never filled");
}
const at = (rows, path) => rows.find((row) => row.path === path);
const KITCHEN = "projects/kitchen/about.md";

test("a row says what the page says, as written", { skip }, async () => {
  const w = world();
  const note = await w.write(KITCHEN, about('id: SUPA-7\ntitle: The kitchen\nstatus: in progress\npriority: P1\ndue: 2026-12-30\nlook_again: 2026-12-28\nowner: "@ada"\nassignee: Forge\nbuilder: [Forge, Anvil]\narea: devops\nask: Build the first step\npercent: 40', [["brief", "2026-12-19 9:00 AM ET"], ["code", "2026-12-22 9:00 AM ET"]]));
  assert.deepEqual(listed(w.facts), [
    { note, path: KITCHEN, id: "SUPA-7", title: "The kitchen", status: "in progress", priority: "P1", due: "2026-12-30", look_again: "2026-12-28", owner: "@ada", assignee: "Forge", builder: "Forge, Anvil", area: "devops", ask: "Build the first step", progress: "40%", next_step: "code", step_due: due("2026-12-22 9:00 AM ET"), waiting_on: null, updated_at: T0, steps_known: true },
  ]);
});

test("which notes are projects: a page with no id, a backlog one and a sub-project; never another tracker's id or a plain note", { skip }, async () => {
  const w = world();
  await w.write(KITCHEN, about("status: to do"));
  await w.write("projects/kitchen/oven/about.md", about("id: SUPA-8\nstatus: to do"));
  await w.write("projects/backlog/pan/about.md", about("status: backlog"));
  await w.write("areas/finance/budget.md", about("id: SUPA-9"));
  await w.write("areas/finance/about.md", about("owner: Ada"));
  await w.write("inbox/ticket.md", about("id: ENG-9\nstatus: open"));
  await w.write("projects/kitchen/notes.md", about("status: draft"));
  await w.write("projects/borrowed/about.md", about("id: ENG-10\nstatus: to do"));
  const rows = listed(w.facts);
  assert.deepEqual(rows.map(({ path, id }) => [path, id]), [
    ["areas/finance/budget.md", "SUPA-9"],
    ["projects/backlog/pan/about.md", null],
    ["projects/borrowed/about.md", null],
    [KITCHEN, null],
    ["projects/kitchen/oven/about.md", "SUPA-8"],
  ]);
  assert.equal(at(rows, KITCHEN).title, "Heading");
});

test("only the pages asked for, with no other row read, even one that is behind", { skip }, async () => {
  const w = world();
  const id = await w.write(KITCHEN, about("id: SUPA-7\nstatus: to do"));
  await w.write("projects/kitchen/oven/about.md", about("id: SUPA-8\nstatus: to do"));
  await w.write("areas/finance/budget.md", about("id: SUPA-9"));
  const all = listed(w.facts);
  const top = (path) => path.split("/").length === 3;
  assert.deepEqual(w.facts.projectRows({ page: top }, everyone), [at(all, KITCHEN)]);
  assert.deepEqual(w.facts.projectRows({ page: top }, () => false), []);
  w.sql.exec("UPDATE ws_project_index SET filled = NULL");
  assert.deepEqual(w.facts.projectRows({ page: top }, everyone), [at(all, KITCHEN)]);
  const filled = w.sql.exec("SELECT key FROM ws_project_index WHERE filled IS NOT NULL").toArray().map(({ key }) => key);
  assert.deepEqual(filled, [`notes/${id}.md`]);
});

test("one area's projects: its own and its sub-areas', finished ones too, judged for each reader, and a moved one at once", { skip }, async () => {
  const w = world();
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: to do\nowner: ada\narea: '@Areas/Finance/'"));
  await w.write("projects/audit/about.md", about("status: done\narea: areas/finance/payroll"));
  await w.write("projects/other/about.md", about("status: to do\narea: areas/financeX"));
  await w.write("projects/none/about.md", about("status: to do"));
  const ask = (sees = everyone, area = "areas/finance") => w.facts.areaProjects({ area }, sees);
  await w.write("projects/two/about.md", about("status: to do\narea: [areas/finance, areas/ops]"));
  const [audit, two] = ["projects/audit/about.md", "projects/two/about.md"];
  assert.deepEqual(ask(), { served: true, paths: [audit, KITCHEN, two] });
  assert.deepEqual(ask((path) => path !== KITCHEN).paths, [audit, two]);
  // A list's first item is the area, as every reader of the notes takes it.
  assert.deepEqual(ask(everyone, "areas/ops").paths, []);
  await w.unmarked(() => w.write("projects/other/about.md", about("status: to do\narea: areas/finance"), T0 + 1));
  await w.unmarked(() => w.write(KITCHEN, about("id: SUPA-7\nstatus: to do\narea: areas/ops"), T0 + 1));
  assert.deepEqual(ask().paths, [audit, "projects/other/about.md", two]);
  for (const area of ["", "/", null, "x".repeat(5_000)]) assert.deepEqual(ask(everyone, area), { served: false });
});

test("finished ones only when asked, and one that reopens is open at the next read", { skip }, async () => {
  const w = world();
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: done Dec 8"));
  assert.deepEqual(listed(w.facts), []);
  assert.equal(listed(w.facts, { open: false }).length, 1);
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: in progress"), T0 + 1);
  assert.equal(listed(w.facts)[0].status, "in progress");
  await w.unmarked(() => w.write(KITCHEN, about("id: SUPA-7\nstatus: done"), T0 + 2));
  assert.deepEqual(listed(w.facts), []);
  // Reopened by a write no mark saw: only the etag says so, and the row is hidden as finished until it is read again.
  await w.unmarked(() => w.write(KITCHEN, about("id: SUPA-7\nstatus: in progress"), T0 + 3));
  assert.equal(listed(w.facts)[0].status, "in progress");
});

test("each reader gets only what it may see now, and the row keeps nothing about it", { skip }, async () => {
  const w = world();
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: to do"));
  await w.write("projects/secret/about.md", about("id: SUPA-12\nstatus: to do\nowner: Ada"));
  const sees = (path) => !path.startsWith("projects/secret/");
  assert.equal(listed(w.facts).length, 2);
  assert.deepEqual(listed(w.facts, {}, sees).map(({ id }) => id), ["SUPA-7"]);
  assert.deepEqual(w.facts.projectRowsFor({ ids: ["SUPA-12"], paths: ["projects/secret/about.md"] }, sees), []);
  assert.equal(listed(w.facts).length, 2);
});

test("a move, a delete and a restore follow the tree, and a note renamed to about.md becomes a project", { skip }, async () => {
  const w = world();
  const note = await w.write("projects/kitchen/plan.md", about("status: to do\nowner: Forge"));
  assert.deepEqual(listed(w.facts), []);
  const move = (path) => w.sql.exec("UPDATE ws_rows SET path = ? WHERE id = ?", path, `row-${note}`);
  move(KITCHEN);
  assert.equal(listed(w.facts)[0].owner, "Forge");
  move("areas/kitchen/about.md");
  assert.deepEqual(listed(w.facts), []);
  move("projects/stove/about.md");
  assert.equal(listed(w.facts)[0].path, "projects/stove/about.md");
  w.sql.exec("UPDATE ws_rows SET gone = 1 WHERE id = ?", `row-${note}`);
  assert.deepEqual(listed(w.facts), []);
  w.sql.exec("UPDATE ws_rows SET gone = 0 WHERE id = ?", `row-${note}`);
  assert.equal(listed(w.facts).length, 1);
});

test("the next step moves on when the project is updated past it, though its text stands", { skip }, async () => {
  const w = world();
  const note = await w.write(KITCHEN, about("status: in progress", [["brief", "2026-12-21 9:00 AM ET"], ["code", "2026-12-23 9:00 AM ET"]]));
  assert.equal(listed(w.facts)[0].next_step, "brief");
  const later = due("2026-12-22 9:00 AM ET");
  w.sql.exec("INSERT INTO ws_project_saves (note_id, at) VALUES (?, ?)", note, later);
  const [row] = listed(w.facts);
  assert.deepEqual([row.next_step, row.step_due, row.updated_at], ["code", due("2026-12-23 9:00 AM ET"), later]);
});

test("`updated:` counts as an update, as the stall watch counts it", { skip }, async () => {
  const w = world();
  await w.write(KITCHEN, about("status: in progress\nupdated: 2026-12-22 9:00 AM ET", [["brief", "2026-12-21 9:00 AM ET"], ["code", "2026-12-23 9:00 AM ET"]]));
  const [row] = listed(w.facts);
  assert.deepEqual([row.next_step, row.updated_at], ["code", due("2026-12-22 9:00 AM ET")]);
});

test("the sheet: steps closed, who it waits on, and its step when sooner; unknown until its newest save is handed over", { skip }, async () => {
  const w = world();
  const sheet = "projects/kitchen/lifecycle.csv";
  await w.write(KITCHEN, about("status: in progress", [["code", "2026-12-23 9:00 AM ET"]]));
  w.sheetRow(sheet, "s1");
  const [before] = listed(w.facts);
  assert.deepEqual([before.steps_known, before.progress, before.waiting_on, before.next_step], [false, null, null, "code"]);
  w.handOver(sheet, "s1", SHEET(["brief,Write the brief,blocking,Forge,,done,,,", "qa,Check it,verification,Forge,Ada; Grace,active,2026-12-22 9:00 AM ET,Ada,", "ux,Look at it,verification,Forge,,active,,,Lin"]));
  const [row] = listed(w.facts);
  assert.deepEqual([row.steps_known, row.progress, row.waiting_on, row.next_step, row.step_due], [true, "1/3", "Grace, Lin", "Check it", due("2026-12-22 9:00 AM ET")]);
  // Saved since: what the last save said is not told.
  w.sheetRow(sheet, "s2", T0 + 1);
  const [behind] = listed(w.facts);
  assert.deepEqual([behind.steps_known, behind.progress, behind.waiting_on], [false, null, null]);
  w.handOver(sheet, "s2", SHEET(["brief,Write the brief,blocking,Forge,,done,,,", "qa,Check it,verification,Forge,,done,,,"]));
  const [after] = listed(w.facts);
  assert.deepEqual([after.steps_known, after.progress, after.waiting_on, after.next_step], [true, "2/2", null, "code"]);
  w.sql.exec("UPDATE ws_rows SET gone = 1 WHERE path = ?", sheet);
  assert.deepEqual([listed(w.facts)[0].steps_known, listed(w.facts)[0].progress], [true, null]);
});

test("the open steps read after the sheet was kept still reach the row, though the sheet stands", { skip }, async () => {
  const w = world();
  const sheet = "projects/kitchen/lifecycle.csv";
  const text = SHEET(["brief,Write the brief,blocking,Forge,,active,2026-12-22 9:00 AM ET,,"]);
  await w.write(KITCHEN, about("status: in progress"));
  w.sheetRow(sheet, "s1");
  w.sheets.saved({ path: sheet, etag: "s1", text });
  assert.equal(listed(w.facts)[0].next_step, null);
  w.lifecycle.saved({ path: sheet, text });
  assert.equal(listed(w.facts)[0].next_step, "Write the brief");
});

test("two live notes at one path: the newer row's is the project, once", { skip }, async () => {
  const w = world();
  await w.write("projects/other/about.md", about("id: SUPA-8\nstatus: to do\nowner: Old"));
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: to do\nowner: New"), T0 + 1);
  assert.equal(listed(w.facts).length, 2);
  w.sql.exec("UPDATE ws_rows SET path = ?", KITCHEN);
  assert.deepEqual(listed(w.facts).map(({ owner }) => owner), ["New"]);
});

test("a sheet the reader may not see tells them nothing of it; the page's own Timeline step stays", { skip }, async () => {
  const w = world();
  const sheet = "projects/kitchen/lifecycle.csv";
  await w.write(KITCHEN, about("status: in progress"));
  w.sheetRow(sheet, "s1");
  w.handOver(sheet, "s1", SHEET(["brief,Write the brief,blocking,Forge,Grace,active,2026-12-22 9:00 AM ET,,"]));
  assert.deepEqual([listed(w.facts)[0].waiting_on, listed(w.facts)[0].next_step], ["Grace", "Write the brief"]);
  const hides = (path) => path !== sheet;
  const [row] = listed(w.facts, {}, hides);
  assert.deepEqual([row.steps_known, row.progress, row.waiting_on, row.next_step, row.step_due], [false, null, null, null, null]);
  await w.write(KITCHEN, about("status: in progress", [["mine", "2026-12-21 9:00 AM ET"]]), T0 + 1);
  const [own] = listed(w.facts, {}, hides);
  assert.deepEqual([own.next_step, own.step_due], ["mine", due("2026-12-21 9:00 AM ET")]);
});

test("a lookup by id or path: any spelling of the number, finished ones too, nothing for a note that is no project", { skip }, async () => {
  const w = world();
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: done"));
  await w.write("projects/menu/about.md", about("status: to do"));
  await w.write("inbox/ticket.md", about("id: ENG-7"));
  listed(w.facts);
  const paths = (fields) => w.facts.projectRowsFor(fields, everyone).map(({ path }) => path);
  assert.deepEqual(paths({ ids: ["SUPA-7"] }), [KITCHEN]);
  assert.deepEqual(paths({ ids: ["7"] }), [KITCHEN]);
  assert.deepEqual(paths({ ids: ["SUPA-70", "nonsense"] }), []);
  assert.deepEqual(paths({ paths: ["projects/menu/about.md", "inbox/ticket.md", "projects/none/about.md"] }), ["projects/menu/about.md"]);
});

test("a sealed page has no row, as no reader is told its front matter", { skip }, async () => {
  const w = world();
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: to do"));
  await w.write("projects/huge/about.md", about(`status: to do\nask: ${"long ".repeat(8_000)}`));
  assert.deepEqual(listed(w.facts).map(({ path }) => path), [KITCHEN]);
});

test("a workspace whose index is from before the columns adds and fills them itself, a few rows a call", { skip }, async () => {
  const w = world();
  const many = FILL_ROWS * 2 + 5;
  for (let n = 0; n < many; n += 1) await w.write(`projects/p${n}/about.md`, about(`id: SUPA-${n + 1}\nstatus: to do\nowner: Forge`));
  // As context's production index stands: built, nothing marked, no columns.
  w.facts.projectList({ label: "SUPA", index: "serve" }, everyone);
  w.sql.exec("CREATE TABLE before_columns AS SELECT key, id, etag FROM ws_project_index");
  w.sql.exec("DROP TABLE ws_project_index");
  w.sql.exec("CREATE TABLE ws_project_index (key TEXT PRIMARY KEY, id TEXT, etag TEXT NOT NULL)");
  w.sql.exec("INSERT INTO ws_project_index SELECT * FROM before_columns");
  const facts = workspaceFacts(w.sql, w.objects);
  assert.equal(facts.projectRows({}, everyone), null);
  const filled = () => Number(w.sql.exec("SELECT count(*) AS n FROM ws_project_index WHERE filled IS NOT NULL").toArray()[0].n);
  assert.equal(filled(), FILL_ROWS);
  assert.equal(facts.projectRows({}, everyone), null);
  const rows = facts.projectRows({}, everyone);
  assert.equal(rows.length, many);
  assert.ok(rows.every((row) => row.owner === "Forge" && row.status === "to do"));
  // The list by id answers from the index all along.
  assert.equal(facts.projectList({ label: "SUPA", index: "serve" }, everyone).index.answered, "index");
});

test("a row written by the code before the columns, after a rollback, is read again and never told", { skip }, async () => {
  const w = world();
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: to do\nowner: Forge"));
  listed(w.facts);
  await w.unmarked(() => w.write(KITCHEN, about("id: SUPA-7\nstatus: to do\nowner: Anvil"), T0 + 1));
  // The old upsert: the new etag, the columns untouched.
  w.sql.exec("UPDATE ws_project_index SET etag = (SELECT etag FROM objects WHERE key = ws_project_index.key)");
  assert.equal(listed(w.facts)[0].owner, "Anvil");
});

test("a page that cannot be read leaves the answer to the old way, and does not throw", { skip }, async () => {
  const w = world();
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: to do"));
  listed(w.facts);
  w.sql.exec("UPDATE ws_project_index SET filled = NULL");
  const get = w.objects.get;
  w.objects.get = () => {
    throw new Error("unreadable");
  };
  assert.equal(w.facts.projectRows({}, everyone), null);
  w.objects.get = get;
});

test("the check counts the table against the notes, and names what differs without a word of a note", { skip }, async (t) => {
  const w = world();
  await w.write(KITCHEN, about("id: SUPA-7\nstatus: in progress\nowner: Forge", [["code", "2026-12-23 9:00 AM ET"]]));
  await w.write("projects/menu/about.md", about("status: to do"));
  listed(w.facts);
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  const props = () => new Map(w.facts.props({ paths: [KITCHEN, "projects/menu/about.md"] }, everyone).props.map((each) => [each.path, JSON.parse(each.props).properties]));
  const rows = () => w.rows.filesUnder("projects/");
  const deps = { facts: w.facts, textOf: (id) => new TextDecoder().decode(w.objects.get(`notes/${id}.md`).body), updatedAt: (row) => row.at, lifecycleDue: () => null };
  const check = projectRowsCheck(deps);
  assert.deepEqual(check(rows, props, T0), { compared: 2, differ: {} });
  assert.equal(check(rows, props, T0 + 1), null, "not again so soon");
  w.sql.exec("UPDATE ws_project_index SET owner = 'Somebody else', next_step = 'x' WHERE id = 'SUPA-7'");
  assert.deepEqual(projectRowsCheck(deps)(rows, props, T0), { compared: 2, differ: { owner: 1, next_step: 1 } });
  assert.deepEqual(w.facts.projectList({ label: "SUPA", index: "serve" }, everyone).index.tableParity, { same: 1, differ: 1 });
  assert.ok(lines.some((line) => line.includes("project_index_table_parity") && line.includes('"owner":1')));
  assert.ok(!lines.some((line) => line.includes("Forge") || line.includes("Somebody") || line.includes("kitchen")), lines.join("\n"));
  const broken = projectRowsCheck({ ...deps, facts: { projectRows: () => { throw new Error("no"); } } });
  assert.equal(broken(rows, props, T0), null);
});

test("on a tie the Timeline's step is next, and a step waiting on its own owner waits on nobody", () => {
  const same = "2026-12-22 9:00 AM ET";
  const columns = projectColumns({
    properties: {},
    heading: null,
    text: about("status: to do", [["mine", same]]),
    stood: T0,
    sheet: { etag: "s", text: SHEET([`a,Do it,blocking,Forge,,active,${same},,@forge`]) },
    open: { due: due(same), step: "Do it" },
  });
  assert.deepEqual([columns.next_step, columns.waiting_on, columns.progress], ["mine", null, "0/1"]);
});
