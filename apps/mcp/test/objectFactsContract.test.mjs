/**
 * The questions an app answers inside a workspace object, registered and never named there (`src/apps/objectFacts.js`,
 * `src/apps/bindings/facts.js`, SUPA-542). Fake values only.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { appFacts } from "../src/apps/bindings/facts.js";
import { objectFacts } from "../src/apps/objectFacts.js";
import { OBJECT_FACT_ASKS, workspaceFacts } from "../src/workspaceStore/facts.js";
import { positionNumberAsks } from "../src/workspaceStore/positionNumbers.js";
import { objectOf } from "./texBotsWorld.mjs";

const PROJECT_ASKS = ["projectIdNext", "workspaceIndex", "projectIds", "projectIdFind", "projectList", "projectSheetsHeld", "projectIndexParity", "areaProjects"];
const PROJECT_OPS = ["ws.lifecycle.stale", "ws.lifecycle.saved", "ws.lifecycle.unknown", "ws.lifecycle.unreached"];

test("Projects answers the same asks and calls as before, and each is charged as it was", () => {
  assert.deepEqual([...appFacts.asks].sort(), [...PROJECT_ASKS].sort());
  for (const ask of PROJECT_ASKS) assert.ok(OBJECT_FACT_ASKS.has(ask), ask);
  assert.deepEqual([...appFacts.budgeted].sort(), PROJECT_ASKS.filter((ask) => ask !== "projectIdNext").sort(), "each reads inside one allowance");
  for (const op of PROJECT_OPS) assert.equal(typeof appFacts.op(op), "function", op);
  assert.equal(appFacts.op("ws.read"), null);
  const reads = { op: "indexes", app: "projects" };
  assert.deepEqual(appFacts.charge({ ask: "projectIdNext" }), { op: "maintenance", app: "projects", batch: false });
  assert.deepEqual(appFacts.charge({ ask: "projectIds", lifecyclePass: true }), { op: "maintenance", app: "projects", batch: true });
  assert.deepEqual(appFacts.charge({ ask: "projectIds" }), reads);
  assert.deepEqual(appFacts.charge({ ask: "workspaceIndex", app: "another" }), { op: "indexes", app: "another" });
  assert.deepEqual(appFacts.charge({ ask: "props", projectList: true }), reads);
  for (const ask of ["props", "links", "positionNext", "queryNotes"]) assert.equal(appFacts.charge({ ask }), null, ask);
});

test("two apps can't answer one name, and an app that leaves an ask out is refused as the object wakes", () => {
  const app = (id, asks, start = () => ({}), ops = {}) => ({ id, asks, start, ops });
  assert.throws(() => objectFacts([app("one", ["same"]), app("two", ["same"])]), /Two asks named same/);
  assert.throws(() => objectFacts([app("one", [], undefined, { "ws.same": () => ({}) }), app("two", [], undefined, { "ws.same": () => ({}) })]), /Two asks named ws\.same/);
  assert.throws(() => objectFacts([app("one", ["asked"])]).start({}), /one answers no asked/);
});

test("a second app fits: position numbers run through the contract beside the object's own readers", async () => {
  const { store, put } = await objectOf("ws_fake");
  store.rows.put(["organization", "organization/positions", "organization/positions/helping"].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  await put(30, "organization/positions/helping/about.md", "---\nid: helping\npos: pos-7\n---\n");
  await put(31, "aRchive/organization/positions/gone/about.md", "---\nid: gone\npos: pos-9\n---\n");
  await put(32, "notes/organization/positions/not-one/about.md", "---\npos: pos-40\n---\n");
  const organization = { id: "organization", asks: ["positionNext", "positionHeld"], budgeted: ["positionHeld"], start: (parts) => positionNumberAsks(parts) };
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
