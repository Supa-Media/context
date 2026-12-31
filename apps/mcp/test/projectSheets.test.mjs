// The project index's lifecycle part (packages/projects/object/projectSheets.js; SUPA-310, the brief at
// projects/project-metadata-index/brief.md in @supa). A project's lifecycle is served only at the version its sheet row
// holds now, from the sheet the app would read; anything else is left out, so the app reads it as before.
//
// Sabotage record, each confirmed to fail a case here (2026-12-23):
// - Dropping the row-etag check in `lifecycleOf` failed "a save since is never served stale" and "an older hand-over".
// - Dropping the hand-over's etag check in `saved` failed "an older hand-over arriving last is not kept".
// - Dropping `sees` in `lifecycleOf` failed "a sheet the reader may not see".
// - Resolving only the own copy failed "the nearest sheet governs" and "a blank sheet".
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { isEncryptedNote } from "../src/encryption/format.js";
import { appDb } from "../src/apps/objectDb.js";
import { lifecycleSteps } from "../src/projects/objectRules.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";
import { sheetCatalog } from "../src/apps/sheetCatalog.js";
import { sheetIndex } from "../src/workspaceStore/sheetIndex.js";
import { lifecycleCandidatesOf, projectSheets, drawnSheet } from "../src/projects/objectRules.js";
import { LIFECYCLE_CHECKS } from "../src/projects/objectRules.js";
import { MARKER_KEY } from "../src/encryption/primitives.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      if (!/^\s*(SELECT|INSERT|UPDATE|DELETE)/i.test(query) && query.includes(";")) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

function world() {
  const sql = durableSql();
  let facts = null;
  const kept = texObjects(sql, {
    onPut: (key, change) => change.changed && facts?.noteIndexNoted(key),
    onDelete: (key) => facts?.noteIndexNoted(key),
  });
  const rows = workspaceRows(sql);
  facts = workspaceFacts(sql, kept);
  const store = { objects: kept, rows, members: workspaceMembers(sql), facts };
  // The same promises with the steps read from the row index (`projectSheetsFromRows.test.mjs`).
  if (process.env.LIFECYCLE_ROWS === "on") {
    store.sheets = sheetIndex(sql, { catalog: sheetCatalog });
    facts.projectSheetRows((noteIds, withRows) => store.sheets.whole("projects", "lifecycle", noteIds, withRows));
  }
  // The object's part of Projects, with nothing running in it but the index above.
  const part = { app: { facts, rows, sheetsBehind: () => [], sheetRead: () => ({ served: true }), sheetRows: () => ({ rows: [], behind: true }), lifecycleAsks: { stale: () => [], unreached: () => [], unknown: () => [], saved: () => ({ watched: false }), treeChanged() {} } } };
  store.apps = { of: () => part };
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: (request) => serveWorkspaceStore(store, request) }) } };
  return { sql, store, ws: workspaceClient(env, "ws_one") };
}

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [{ prefix: "projects", visibility: "team" }],
  notes: [{ path: "projects/oven.lifecycle.csv", visibility: "private" }],
};
const NOTES = [
  ["projects/kitchen/about.md", "---\nid: SUPA-7\n---\n# Kitchen\n", 200],
  ["projects/quick.md", "---\nid: SUPA-3\n---\n# Single-note project\n", 100],
  ["projects/menu/about.md", "---\nid: SUPA-4\n---\n# No sheet of its own\n", 300],
  ["projects/oven.md", "---\nid: SUPA-5\n---\n# Its sheet is private\n", 310],
];
const SHEET = (state) => `id,step,type,owner,approvers,done when,prompt,state,by,at,link,approved\nbrief,Write the brief,blocking,Forge,Urkel,the brief exists,long words,${state},forge,2026-12-23,https://example.test/b,Urkel\ncode,Code complete,blocking,Forge,,merged,more words,,,,,\n`;
const TEMPLATE = "id,step,type,owner\nbrief,Write the brief,blocking,project owner\n";

let rowN = 0;
async function sheetRow(ws, path, etag, at = 500, size = 400) {
  rowN += 1;
  await ws.rows.put([{ id: `s${rowN}`, noteId: ID(900 + rowN), path, kind: "file", etag, size, created: at, at }]);
}
const handOver = (ws, path, etag, text) => ws.form.saved({ path, etag, text });

async function seeded() {
  const made = world();
  await made.ws.rows.put(NOTES.map(([path, , at], i) => ({ id: `n${i}`, noteId: ID(i + 1), path, kind: "file", created: at, at })));
  await made.ws.rules.put(RULES);
  for (let i = 0; i < NOTES.length; i++) await made.ws.bodies.put(`notes/${ID(i + 1)}.md`, NOTES[i][1]);
  await made.ws.setHome(HOMES.OBJECT);
  await sheetRow(made.ws, "projects/lifecycle.csv", "t1");
  await handOver(made.ws, "projects/lifecycle.csv", "t1", TEMPLATE);
  await sheetRow(made.ws, "projects/kitchen/lifecycle.csv", "k1");
  await handOver(made.ws, "projects/kitchen/lifecycle.csv", "k1", SHEET("active"));
  await sheetRow(made.ws, "projects/quick.lifecycle.csv", "q1");
  await handOver(made.ws, "projects/quick.lifecycle.csv", "q1", SHEET("done"));
  await sheetRow(made.ws, "projects/oven.lifecycle.csv", "o1");
  await handOver(made.ws, "projects/oven.lifecycle.csv", "o1", SHEET("active"));
  return made;
}

const team = { scope: "team", groups: [], audience: "member" };
const owner = { scope: "private", groups: [], audience: "member" };
const list = (ws, index, reader = owner) => ws.facts({ ask: "projectList", label: "SUPA", index, ...reader });
const byPath = (answer) => new Map(answer.projects.map((project) => [project.path, project.lifecycle]));

test("candidates are the app's: own copy, then each folder above; archive and _ folders only their own", () => {
  assert.deepEqual(lifecycleCandidatesOf("projects/kitchen/about.md"), {
    project: "projects/kitchen",
    kind: "folder",
    paths: ["projects/kitchen/lifecycle.csv", "projects/lifecycle.csv", "lifecycle.csv"],
  });
  assert.deepEqual(lifecycleCandidatesOf("projects/quick.md").paths, ["projects/quick.lifecycle.csv", "projects/lifecycle.csv", "lifecycle.csv"]);
  assert.deepEqual(lifecycleCandidatesOf("areas/a/README.md").paths, ["areas/a/lifecycle.csv", "areas/lifecycle.csv", "lifecycle.csv"]);
  assert.deepEqual(lifecycleCandidatesOf("archive/projects/old/about.md").paths, ["archive/projects/old/lifecycle.csv"]);
  assert.deepEqual(lifecycleCandidatesOf("projects/_templates/x.md").paths, ["projects/_templates/x.lifecycle.csv"]);
});

const stateOf = (lifecycle) => lifecycleSteps(lifecycle.text)[0].state;

test("what is kept is the sheet's own words, never done-when, prompt or template", () => {
  assert.equal(
    drawnSheet(SHEET("active")),
    "id,step,type,owner,approvers,state,by,at,link,approved\nbrief,Write the brief,blocking,Forge,Urkel,active,forge,2026-12-23,https://example.test/b,Urkel\ncode,Code complete,blocking,Forge,,,,,,\n",
  );
  // Typed headers, a quoted cell, a long cell and every row past sixty are all kept whole.
  const long = "x".repeat(900);
  const rows = Array.from({ length: 70 }, (_, i) => `s${i},"Say ""go"", then\nwait",${long}`).join("\n");
  const kept = drawnSheet(`id:text,Step,note\n${rows}\n`);
  assert.equal(kept.split(long).length, 71);
  assert.ok(kept.startsWith('id,step,note\ns0,"Say ""go"", then\nwait",xxx'));
  assert.equal(drawnSheet("  \n"), "");
  assert.equal(drawnSheet("name,colour\na,b\n"), "");
});

test("a sheet kept in the older shape is left out and named stale until it is handed over again", { skip }, async () => {
  const { ws, sql } = await seeded();
  if (process.env.LIFECYCLE_ROWS === "on") sql.exec("DELETE FROM ws_sheet_files");
  sql.exec("UPDATE ws_project_sheets SET steps = ? WHERE path = 'projects/kitchen/lifecycle.csv'", JSON.stringify([{ id: "brief", step: "Write the brief", state: "active" }]));
  assert.equal(byPath(await list(ws, "serve")).get("projects/kitchen/about.md"), undefined);
  const sheets = projectSheets({ isSealed: isEncryptedNote, db: appDb(sql) });
  assert.deepEqual(sheets.stale(), ["projects/kitchen/lifecycle.csv"]);
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k1", SHEET("active"));
  assert.deepEqual(sheets.stale(), []);
  assert.equal(stateOf(byPath(await list(ws, "serve")).get("projects/kitchen/about.md")), "active");
});

// Sabotage: drop the early return on `sweepDue`, never clear it, or never set it in `treeChanged` → this fails.
test("a sweep reads nothing until a sheet's row changes, and waits where only a sheet the reader may not see is behind", { skip }, async () => {
  const { ws, sql } = await seeded();
  let clock = 1_000;
  let looks = 0;
  const counted = { ...sql, exec: (query, ...binds) => ((looks += /LEFT JOIN ws_project_sheets/.test(query) ? 1 : 0), sql.exec(query, ...binds)) };
  const sheets = projectSheets({ isSealed: isEncryptedNote, db: appDb(counted), now: () => clock });
  assert.deepEqual(sheets.stale(), []);
  assert.equal(looks, 1, "a start looks once");
  sheets.stale();
  sheets.treeChanged({ paths: ["projects/kitchen/about.md"] });
  sheets.stale();
  assert.equal(looks, 1, "nothing flagged: no row is read");
  await sheetRow(ws, "projects/kitchen/lifecycle.csv", "k2", 600);
  sheets.treeChanged({ paths: ["projects/kitchen/lifecycle.csv"] });
  assert.deepEqual(sheets.stale(() => false), []);
  assert.equal(looks, 2);
  assert.deepEqual(sheets.stale(() => false), []);
  assert.equal(looks, 2, "a sheet this reader may not see is not looked for on every check-in");
  clock += 11 * 60_000;
  assert.deepEqual(sheets.stale(), ["projects/kitchen/lifecycle.csv"]);
  assert.deepEqual(sheets.stale(), ["projects/kitchen/lifecycle.csv"], "still behind until it is handed over");
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k2", SHEET("done"));
  assert.deepEqual(sheets.stale(), []);
  looks = 0;
  sheets.stale();
  assert.equal(looks, 0);
});

test("a sheet too long to keep, a blank one and a sealed one are not named stale for ever", { skip }, async () => {
  const { ws, sql } = await seeded();
  const sheets = projectSheets({ isSealed: isEncryptedNote, db: appDb(sql) });
  await sheetRow(ws, "projects/kitchen/lifecycle.csv", "k2", 600, 60_020);
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k2", `id,step,note\na,A,${"x".repeat(60_000)}\n`);
  assert.deepEqual(sheets.stale(), []);
  assert.equal(byPath(await list(ws, "serve")).get("projects/kitchen/about.md"), undefined);
  await sheetRow(ws, "projects/kitchen/lifecycle.csv", "k3", 700);
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k3", "");
  assert.deepEqual(sheets.stale(), []);
  await sheetRow(ws, "projects/kitchen/lifecycle.csv", "k4", 800);
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k4", `---\n${MARKER_KEY}: 1\n---\nsealed\n`);
  assert.deepEqual(sheets.stale(), []);
});

test("an archived project carries no lifecycle and is not counted", { skip }, async () => {
  const { ws } = await seeded();
  await ws.rows.put([{ id: "arch", noteId: ID(77), path: "archive/projects/old/about.md", kind: "file", created: 1, at: 1 }]);
  await ws.bodies.put(`notes/${ID(77)}.md`, "---\nid: SUPA-9\n---\n# Old\n");
  const answer = await list(ws, "serve");
  assert.ok(byPath(answer).has("archive/projects/old/about.md"));
  assert.equal(byPath(answer).get("archive/projects/old/about.md"), undefined);
  assert.deepEqual(answer.index.lifecycles, { told: 4, untold: 0 });
});

test("project-index backfill finds old and changed sheets, respects visibility and retries after a pass", { skip }, async () => {
  const { ws, sql } = await seeded();
  const sheets = projectSheets({ isSealed: isEncryptedNote, db: appDb(sql) });
  await sheetRow(ws, "archive/old/lifecycle.csv", "a1");
  await sheetRow(ws, "lifecycle.csv", "root1");
  await sheetRow(ws, "projects/kitchen/lifecycle.csv", "k2", 600);
  const visible = (path) => !path.startsWith("archive/");
  assert.deepEqual(sheets.stale(visible, 1), ["lifecycle.csv"]);
  assert.deepEqual(sheets.stale(visible, 1), ["projects/kitchen/lifecycle.csv"]);
  // Past the last one it starts over, so a sheet that could not be read is named again.
  assert.deepEqual(sheets.stale(visible, 10), ["lifecycle.csv", "projects/kitchen/lifecycle.csv"]);
  assert.deepEqual(sheets.stale(() => true, 1), ["archive/old/lifecycle.csv"]);
  sheets.saved({ path: "archive/old/lifecycle.csv", etag: "a1", text: SHEET("done") });
  assert.deepEqual(sheets.stale(() => true, 10), ["lifecycle.csv", "projects/kitchen/lifecycle.csv"]);
  assert.deepEqual(sheets.stale(() => true, 10), ["lifecycle.csv", "projects/kitchen/lifecycle.csv"]);
});

test("the inbox sweep hands an old sheet to the project index even when routing is already current", { skip }, async () => {
  const { ws, store } = await seeded();
  store.apps.of("projects").app.lifecycleAsks = { stale: () => [], saved: () => ({ watched: true }) };
  await sheetRow(ws, "projects/menu/lifecycle.csv", "m1", 700);
  assert.deepEqual((await ws.lifecycle.stale(owner)).paths, ["projects/menu/lifecycle.csv"]);
  await ws.lifecycle.saved({ path: "projects/menu/lifecycle.csv", text: SHEET("active"), etag: "m1", ...owner });
  assert.deepEqual((await ws.lifecycle.stale(owner)).paths, []);
  assert.equal(byPath(await list(ws, "serve")).get("projects/menu/about.md").etag, "m1");
});

test("served: each project's governing sheet at its current version, own or the folder's", { skip }, async () => {
  const { ws } = await seeded();
  const answer = await list(ws, "serve");
  assert.equal(answer.index.answered, "index");
  const lifecycles = byPath(answer);
  const kitchen = lifecycles.get("projects/kitchen/about.md");
  assert.equal(kitchen.path, "projects/kitchen/lifecycle.csv");
  assert.equal(kitchen.own, true);
  assert.equal(kitchen.etag, "k1");
  assert.equal(kitchen.text, drawnSheet(SHEET("active")));
  assert.equal(lifecycles.get("projects/quick.md").path, "projects/quick.lifecycle.csv");
  assert.equal(stateOf(lifecycles.get("projects/quick.md")), "done");
  // No sheet of its own: the folder's template, not its own.
  const menu = lifecycles.get("projects/menu/about.md");
  assert.equal(menu.path, "projects/lifecycle.csv");
  assert.equal(menu.own, false);
  assert.deepEqual(answer.index.lifecycles, { told: 4, untold: 0 });
});

test("a save since is never served stale: left out until its hand-over, then the new steps (read-your-writes)", { skip }, async () => {
  const { ws } = await seeded();
  await sheetRow(ws, "projects/kitchen/lifecycle.csv", "k2", 600);
  const before = byPath(await list(ws, "serve"));
  assert.equal(before.get("projects/kitchen/about.md"), undefined);
  assert.ok(before.get("projects/quick.md"));
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k2", SHEET("done"));
  const after = byPath(await list(ws, "serve")).get("projects/kitchen/about.md");
  assert.equal(after.etag, "k2");
  assert.equal(stateOf(after), "done");
});

test("an older hand-over arriving last is not kept", { skip }, async () => {
  const { ws } = await seeded();
  await sheetRow(ws, "projects/kitchen/lifecycle.csv", "k2", 600);
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k2", SHEET("done"));
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k1", SHEET("blocked"));
  const kitchen = byPath(await list(ws, "serve")).get("projects/kitchen/about.md");
  assert.equal(kitchen.etag, "k2");
  assert.equal(stateOf(kitchen), "done");
});

test("the nearest sheet governs: a nearer one created later takes over at once, left out until handed over", { skip }, async () => {
  const { ws } = await seeded();
  assert.equal(byPath(await list(ws, "serve")).get("projects/menu/about.md").path, "projects/lifecycle.csv");
  await sheetRow(ws, "projects/menu/lifecycle.csv", "m1", 700);
  assert.equal(byPath(await list(ws, "serve")).get("projects/menu/about.md"), undefined);
  await handOver(ws, "projects/menu/lifecycle.csv", "m1", SHEET("active"));
  const menu = byPath(await list(ws, "serve")).get("projects/menu/about.md");
  assert.equal(menu.path, "projects/menu/lifecycle.csv");
  assert.equal(menu.own, true);
});

test("a blank sheet governs as it does where the app reads it; a sealed one is named sealed", { skip }, async () => {
  const { ws, store } = await seeded();
  await sheetRow(ws, "projects/kitchen/lifecycle.csv", "k2", 600);
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k2", "  \n");
  assert.deepEqual(byPath(await list(ws, "serve")).get("projects/kitchen/about.md"), { path: "projects/kitchen/lifecycle.csv", own: true, etag: "k2", text: "" });
  await sheetRow(ws, "projects/quick.lifecycle.csv", "q2", 600);
  const apps = store.apps;
  store.apps = { of: () => null };
  await ws.lifecycle.saved({ path: "projects/quick.lifecycle.csv", text: "", etag: "q2", sealed: true, ...owner });
  store.apps = apps;
  // Projects runs nothing on this object yet: the sweep's hand-over is not served, and the sheet stays behind.
  assert.equal(byPath(await list(ws, "serve")).get("projects/quick.md"), undefined);
  await handOver(ws, "projects/quick.lifecycle.csv", "q2", `---\n${MARKER_KEY}: 1\n---\nsealed\n`);
  const quick = byPath(await list(ws, "serve")).get("projects/quick.md");
  assert.deepEqual(quick, { path: "projects/quick.lifecycle.csv", own: true, etag: "q2", sealed: true, text: null });
});

test("a sheet the reader may not see is never read for them", { skip }, async () => {
  const { ws } = await seeded();
  const asTeam = byPath(await list(ws, "serve", team));
  assert.ok(asTeam.has("projects/oven.md"));
  assert.equal(asTeam.get("projects/oven.md"), undefined);
  assert.equal(asTeam.get("projects/kitchen/about.md").path, "projects/kitchen/lifecycle.csv");
  assert.equal(byPath(await list(ws, "serve", owner)).get("projects/oven.md").path, "projects/oven.lifecycle.csv");
});

test("a deleted sheet goes; the next one up governs", { skip }, async () => {
  const { ws, sql } = await seeded();
  sql.exec("UPDATE ws_rows SET gone = 1 WHERE path = 'projects/kitchen/lifecycle.csv'");
  assert.equal(byPath(await list(ws, "serve")).get("projects/kitchen/about.md").path, "projects/lifecycle.csv");
});

test("shadow answers the old way, and hands a few lifecycles over for the gateway's check, which is counted", { skip }, async () => {
  const { ws } = await seeded();
  const old = await list(ws, "off");
  const shadow = await list(ws, "shadow");
  assert.deepEqual(shadow.projects, old.projects);
  assert.ok(shadow.projects.every((project) => project.lifecycle === undefined));
  assert.equal(shadow.lifecycleCheck.length, LIFECYCLE_CHECKS);
  const next = await list(ws, "shadow");
  assert.notDeepEqual(next.lifecycleCheck.map(({ path }) => path), shadow.lifecycleCheck.map(({ path }) => path));
  for (const check of shadow.lifecycleCheck) assert.ok(check.etag && typeof check.text === "string");
  await ws.facts({ ask: "projectIndexParity", same: true, paths: [], ...owner });
  await ws.facts({ ask: "projectIndexParity", same: false, paths: ["projects/kitchen/lifecycle.csv"], ...owner });
  const health = (await list(ws, "shadow")).index;
  assert.deepEqual(health.lifecycleParity, { same: 1, differ: 1 });
  // Lifecycles a team reader may not see are not handed over for them.
  for (let i = 0; i < 4; i++) {
    const asTeam = await list(ws, "shadow", team);
    assert.ok(!(asTeam.lifecycleCheck ?? []).some(({ path }) => path === "projects/oven.lifecycle.csv"));
  }
});

// Sabotage, each confirmed to fail this case: `told` not asked, `sees` not asked of a sheet, `listed` not asked, the
// folder not compared, the switch not read.
test("a folder page is told which sheets the List already holds: at their newest save, a listed project's own, this reader's", { skip }, async () => {
  const { ws } = await seeded();
  await sheetRow(ws, "projects/stray/lifecycle.csv", "x1");
  await handOver(ws, "projects/stray/lifecycle.csv", "x1", SHEET("active"));
  const paths = ["projects/lifecycle.csv", "projects/kitchen/lifecycle.csv", "projects/quick.lifecycle.csv", "projects/oven.lifecycle.csv", "projects/stray/lifecycle.csv", "projects/gone.lifecycle.csv"];
  const held = async (reader = owner, asked = {}) => (await ws.facts({ ask: "projectSheetsHeld", folder: "projects", paths, label: "SUPA", index: "serve", ...asked, ...reader })).held.map(({ path }) => path);
  assert.deepEqual(await held(), ["projects/kitchen/lifecycle.csv", "projects/quick.lifecycle.csv", "projects/oven.lifecycle.csv"]);
  assert.deepEqual(await held(team), ["projects/kitchen/lifecycle.csv", "projects/quick.lifecycle.csv"]);
  // Each one held is one the List tells the same reader of.
  for (const reader of [owner, team]) {
    const told = new Set([...byPath(await list(ws, "serve", reader)).values()].map((lifecycle) => lifecycle?.path));
    for (const path of await held(reader)) assert.ok(told.has(path), path);
  }
  for (const asked of [{ folder: "areas" }, { folder: "" }, { index: "shadow" }, { index: "off" }, { paths: "projects" }, { label: "OTHER" }]) assert.deepEqual(await held(owner, asked), [], JSON.stringify(asked));
  await sheetRow(ws, "projects/kitchen/lifecycle.csv", "k2", 600);
  assert.deepEqual(await held(team), ["projects/quick.lifecycle.csv"]);
  await handOver(ws, "projects/kitchen/lifecycle.csv", "k2", SHEET("done"));
  assert.deepEqual(await held(team), ["projects/kitchen/lifecycle.csv", "projects/quick.lifecycle.csv"]);
});

// Bug Basher's review of context#2268: a sheet saved between the two answers was named with nothing to say it was newer
// than the list the reader holds. Sabotage, confirmed: `etag` left out, or the kept one of an older save.
test("a sheet saved after the List was read is held at its new save, so the reader can tell its list is older", { skip }, async () => {
  const { ws } = await seeded();
  const path = "projects/kitchen/lifecycle.csv";
  const listed = async () => [...byPath(await list(ws, "serve", team)).values()].find((lifecycle) => lifecycle?.path === path);
  const held = async () => (await ws.facts({ ask: "projectSheetsHeld", folder: "projects", paths: [path], label: "SUPA", index: "serve", ...team })).held;
  const before = await listed();
  assert.deepEqual(await held(), [{ path, etag: before.etag }]);
  await sheetRow(ws, path, "k2", 600);
  assert.deepEqual(await held(), [], "saved and not handed over: read as stored");
  await handOver(ws, path, "k2", SHEET("done"));
  const [now] = await held();
  assert.notEqual(now.etag, before.etag);
  const after = await listed();
  assert.equal(now.etag, after.etag);
  assert.notEqual(after.text, before.text);
});

test("projection preserves invalid input as unavailable and retains only failure counts", () => {
  for (const text of ['id,step,state,link\nb,Build,done,"PR\nq,QA,waiting,', "id,state,state\na,done,waiting", "id,state\na,done,blocked"]) {
    assert.equal(drawnSheet(text), "");
  }
  assert.equal(drawnSheet("id,state,check_run\na,failed,private-marker · fails 3"), "id,state,check_failures\na,failed,3\n");
});

test("projection distinguishes empty lines from invalid rows with hidden content", () => {
  assert.equal(drawnSheet("id,step,state,link,prompt\na,Test,done,https://example.org,\n,,,,missing"), "");
  assert.equal(drawnSheet("id,step,state,check_run\n,,,\na,Test,waiting,"),"id,step,state,check_failures\na,Test,waiting,0\n");
});

test("nameless rows remain visible to the List without authorizing completion", async () => {
  const { diagnoseProject } = await import("../../../packages/projects/diagnoseProject.js");
  const raw = "id,step,state,link\r\na,Build,done,https://example.org\r\n\r\n,Review,waiting,\r\n";
  const projection = drawnSheet(raw);
  assert.match(projection, /,Review,waiting,/);
  assert.equal(diagnoseProject({status: "finished"}, projection).state, "unavailable");
});

test("project index carries workflow facts without instructions or check receipts", async () => {
  const { diagnoseProject } = await import("../../../packages/projects/diagnoseProject.js");
  const raw = "id,step,state,type,assignee,blocked_by,depends_on,estimate_min,evidence,instructions\na,Compose,done,work,builder,,,20,demo.wav,internal\nb,Review,blocked,review,subagent:producer,Studio offline,a,20, [check: fails 2],internal";
  const projection = drawnSheet(raw);
  assert.doesNotMatch(projection, /internal|check:/);
  const d = diagnoseProject({}, projection);
  assert.deepEqual([d.percent, d.reason, d.owner], [50, "Studio offline", "subagent:producer"]);
});
