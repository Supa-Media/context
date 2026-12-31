/**
 * The questions an app answers inside a workspace object, registered and never named there (`src/apps/objectFacts.js`,
 * `src/apps/bindings/facts.js`, SUPA-542). Fake values only.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { appFacts } from "../src/apps/bindings/facts.js";
import { objectFacts } from "../src/apps/objectFacts.js";
import { OBJECT_FACT_ASKS, workspaceFacts } from "../src/workspaceStore/facts.js";
import { projectFacts } from "../src/projects/object/projectFacts.js";
import { positionNumberAsks } from "../src/workspaceStore/positionNumbers.js";
import { objectOf } from "./texBotsWorld.mjs";

const PROJECT_ASKS = ["projectIdNext", "projectIds", "projectIdFind", "projectList", "projectSheetsHeld", "projectIndexParity", "areaProjects"];
const PROJECT_OPS = ["ws.lifecycle.stale", "ws.lifecycle.saved", "ws.lifecycle.unknown", "ws.lifecycle.unreached"];

test("Projects answers the same asks and calls as before, and each is charged as it was", () => {
  // `appUsed` is the contract's own, asked of any app.
  assert.deepEqual([...appFacts.asks].sort(), ["appUsed", ...PROJECT_ASKS].sort());
  for (const ask of PROJECT_ASKS) assert.ok(OBJECT_FACT_ASKS.has(ask), ask);
  assert.deepEqual([...appFacts.budgeted].sort(), ["appUsed", ...PROJECT_ASKS.filter((ask) => ask !== "projectIdNext")].sort(), "each reads inside one allowance");
  for (const op of PROJECT_OPS) assert.equal(typeof appFacts.op(op), "function", op);
  assert.equal(appFacts.op("ws.read"), null);
  const reads = { op: "indexes", app: "projects" };
  assert.deepEqual(appFacts.charge({ ask: "projectIdNext" }), { op: "maintenance", app: "projects", batch: false });
  assert.deepEqual(appFacts.charge({ ask: "projectIds", lifecyclePass: true }), { op: "maintenance", app: "projects", batch: true });
  assert.deepEqual(appFacts.charge({ ask: "projectIds" }), reads);
  assert.deepEqual(appFacts.charge({ ask: "props", projectList: true }), reads);
  for (const ask of ["props", "links", "positionNext", "queryNotes", "workspaceIndex"]) assert.equal(appFacts.charge({ ask }), null, ask);
});

test("two apps can't answer one name, and an app that leaves an ask out is refused as the object wakes", () => {
  const app = (id, asks, start = () => ({ serve: () => ({}) }), ops = {}) => ({ id, asks, start, ops });
  assert.throws(() => objectFacts([app("one", ["same"]), app("two", ["same"])]), /Two asks named same/);
  assert.throws(() => objectFacts([app("one", [], undefined, { "ws.same": () => ({}) }), app("two", [], undefined, { "ws.same": () => ({}) })]), /Two asks named ws\.same/);
  assert.throws(() => objectFacts([app("one", ["asked"])]).start({}).serve({}), /one answers no asked/);
});

test("a second app fits: position numbers run through the contract beside the object's own readers", async () => {
  const { store, put } = await objectOf("ws_fake");
  store.rows.put(["organization", "organization/positions", "organization/positions/helping"].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  await put(30, "organization/positions/helping/about.md", "---\nid: helping\npos: pos-7\n---\n");
  await put(31, "aRchive/organization/positions/gone/about.md", "---\nid: gone\npos: pos-9\n---\n");
  await put(32, "notes/organization/positions/not-one/about.md", "---\npos: pos-40\n---\n");
  const organization = { id: "organization", asks: ["positionNext", "positionHeld"], budgeted: ["positionHeld"], start: (parts) => ({ serve: () => positionNumberAsks({ ...parts, sql: parts.db }) }) };
  const facts = workspaceFacts(store.sql, store.objects, { apps: objectFacts([organization]) });
  assert.deepEqual(facts.positionNext(), { served: true, n: 10 }, "above an archived one, and not above a note that only looks like one");
  assert.deepEqual(facts.positionHeld({ id: "pos-7", path: "elsewhere" }), { served: true, held: true });
  assert.equal(facts.projectList, undefined, "and Projects, left out, answers nothing");
  assert.equal(facts.props({ paths: ["organization/positions/helping/about.md"] }, () => true).props.length, 1, "the object's own asks still answer");
});

test("an app's call is not served while the notes live elsewhere, and names nothing its reader can't see", async () => {
  const { store, call } = await objectOf("ws_fake");
  assert.deepEqual(await call("ws.lifecycle.saved", { path: "projects/hidden/lifecycle.csv", text: "step\n", scope: "team" }), { served: true, watched: false });
  assert.equal((await call("ws.lifecycle.stale", { scope: "team" })).served, true);
  store.rows.setHome("bucket");
  for (const op of PROJECT_OPS) assert.deepEqual(await call(op, { scope: "private", path: "a.csv" }), { served: false }, op);
});

test("a position number is found by folder: the query never goes through every note", async () => {
  const { store } = await objectOf("ws_fake");
  store.rows.put(Array.from({ length: 900 }, (_, i) => ({ id: `z-${i}`, noteId: `0199a000-0000-7000-8000-${String(i).padStart(12, "0")}`, path: `notes/n${i}.md`, kind: "file", at: i })));
  const asked = [];
  const sql = { exec: (query, ...binds) => { if (/^\s*SELECT r\.path/.test(query)) asked.push([query, binds]); return store.sql.exec(query, ...binds); } };
  workspaceFacts(sql, store.objects).positionNext();
  assert.equal(asked.length, 1);
  const plan = store.sql.exec(`EXPLAIN QUERY PLAN ${asked[0][0]}`, ...asked[0][1]).toArray().map(({ detail }) => detail).filter((detail) => /\br\b/.test(detail));
  assert.equal(plan.length, 2, plan.join("; "));
  for (const step of plan) assert.match(step, /^SEARCH r USING INDEX ws_rows_path_folded /);
});

test("a second app keeps its own columns in the index beside Projects, and the index works with neither", async () => {
  const { store, put } = await objectOf("ws_fake");
  store.rows.put(["areas", "areas/one", "projects", "projects/first"].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  await put(40, "areas/one/about.md", "---\nlead: Someone\nowner: Not a project\n---\n");
  await put(41, "projects/first/about.md", "---\nid: WS-1\nowner: Somebody\n---\n");
  const areas = {
    id: "areas", asks: ["areaLeads"],
    start: ({ db: sql }) => ({
      index: {
        columns: [["area_lead", "TEXT"]],
        holds: (path) => path.startsWith("areas/"),
        columnsOf: ({ facts }) => ({ area_lead: JSON.parse(facts.props).properties.lead }),
      },
      serve: (index) => ({ areaLeads: () => ({ served: index.settled(500), leads: sql.exec("SELECT area_lead FROM ws_project_index WHERE area_lead IS NOT NULL").toArray().map((row) => row.area_lead) }) }),
    }),
  };
  const both = workspaceFacts(store.sql, store.objects, { apps: objectFacts([projectFacts, areas]) });
  both.noteIndexNoted("notes/none.md");
  store.sql.exec("DELETE FROM ws_project_index");
  assert.deepEqual(both.areaLeads(), { served: true, leads: ["Someone"] });
  const row = (path) => store.sql.exec("SELECT i.id, i.owner, i.area_lead FROM ws_project_index i JOIN ws_rows r ON i.key = 'notes/' || r.note_id || '.md' WHERE r.path = ?", path).toArray()[0];
  assert.deepEqual({ ...row("projects/first/about.md") }, { id: "WS-1", owner: "Somebody", area_lead: null });
  assert.deepEqual({ ...row("areas/one/about.md") }, { id: null, owner: null, area_lead: "Someone" });

  const { store: bare, put: write } = await objectOf("ws_other");
  await write(42, "areas/one/about.md", "---\nid: WS-1\nlead: Someone\n---\n");
  const none = workspaceFacts(bare.sql, bare.objects, { apps: objectFacts([]) });
  none.noteIndexNoted(bare.sql.exec("SELECT key FROM objects WHERE key LIKE 'notes/%'").toArray()[0].key);
  assert.equal(none.props({ paths: ["areas/one/about.md"] }, () => true).props.length, 1);
  assert.deepEqual(none.workspaceIndex({ app: "projects", indexId: "workspace", version: 1 }, () => true), { served: true, error: "unknown_index" }, "a list by id is refused with nobody numbering");
});

test("an id saved while the app that reads ids was out is found once it is back", async () => {
  const { store, put } = await objectOf("ws_fake");
  store.rows.put(["projects", "projects/first", "projects/second"].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  await put(50, "projects/first/about.md", "---\nid: WS-1\n---\n");
  await put(51, "projects/second/about.md", "---\nid: WS-2\n---\n");
  const wake = (...apps) => workspaceFacts(store.sql, store.objects, { apps: objectFacts(apps) });
  const list = (facts) => facts.projectList({ label: "WS", index: "serve", sheets: false }, () => true);
  assert.deepEqual(list(wake(projectFacts)).projects.map(({ id }) => id), ["WS-1", "WS-2"]);
  const keys = store.sql.exec("SELECT key FROM ws_project_index WHERE id IS NOT NULL ORDER BY key").toArray().map((row) => row.key);
  const settle = { id: "other", asks: ["settle"], start: () => ({ serve: (index) => ({ settle: () => index.settled(500) }) }) };
  const without = wake(settle);
  without.noteIndexNoted(keys[0]);
  assert.equal(without.settle(), true);
  assert.equal(store.sql.exec("SELECT count(*) AS n FROM ws_project_index WHERE id IS NOT NULL").toArray()[0].n, 1, "read with nobody to say what an id is");
  const back = list(wake(projectFacts));
  assert.deepEqual(back.projects.map(({ id }) => id), ["WS-1", "WS-2"]);
  assert.equal(back.index.answered, "index");
  store.sql.exec("INSERT INTO ws_project_index_state (k, v) VALUES ('kept', '1')");
  list(wake(projectFacts));
  assert.equal(store.sql.exec("SELECT v FROM ws_project_index_state WHERE k = 'kept'").toArray()[0]?.v, "1", "and read again only once");
});

test("two apps can't declare one index column, a column every row has, or a second reader of ids", async () => {
  const { store } = await objectOf("ws_fake");
  const app = (id, index) => ({ id, asks: [], start: () => ({ index, serve: () => ({}) }) });
  const wake = (...apps) => () => workspaceFacts(store.sql, store.objects, { apps: objectFacts(apps) });
  assert.throws(wake(app("one", { columns: [["same", "TEXT"]] }), app("two", { columns: [["same", "TEXT"]] })), /Two index columns named same/);
  assert.throws(wake(app("one", { columns: [["etag", "TEXT"]] })), /Two index columns named etag/);
  assert.throws(wake(app("one", { idOf: () => null }), app("two", { idOf: () => null })), /Two apps read a note's id/);
  const lister = (id) => ({ id, asks: [], start: () => ({ serve: () => ({ lists: { numbered: () => ({ projects: [] }) } }) }) });
  assert.throws(wake(lister("one"), lister("two")), /Two apps list notes by id/);
});
