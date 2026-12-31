// A CSV file an app declares is checked on every save, from a tool and from the app, and any other is left alone
// (SUPA-542; `src/apps/sheetCheck.js`). Tried with a made-up app; Projects' own file is in `lifecycleRowsCheck.test.mjs`.
// Sabotage, each guard taken out alone and its case seen to fail: the app's switch (2, 3), a locked file's skip (2), the
// ID a tool's row is given (2), the check on a tool's save (2), the refusal on the app's (4) and a half filled row let
// through there (4). Filling IDs on the app's save too fails nothing here: that save lands the text it was sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defineApp } from "../../../packages/sdk/app.js";
import { hostStages, hostStagesOver } from "../src/apps/hostStages.js";
import { savePipeline } from "../src/apps/saveHooks.js";
import { compileSheets, sheetCatalog } from "../src/apps/sheetCatalog.js";
import { checkDeclaredSheet } from "../src/apps/sheetCheck.js";
import { writeSheet } from "../src/live/sheetWrite.js";

const garden = (id, file) => defineApp({
  id, name: "Garden", version: "0.1.0", schemaVersion: 1, permissions: ["notes.read"], indexes: [], actions: [], views: [],
  sheets: [{ id: "beds", version: 1, file, key: "id", columns: [{ name: "id", type: "text", required: true }, { name: "state", type: "text", values: ["sown", "grown"] }] }],
});
const catalog = compileSheets([garden("garden", "beds.csv")]);
const none = { checkSave: [], prepareSave: [], sheetSaved: [] };
const PATH = "areas/plot/beds.csv";
const WRONG = 'nothing was written: row 1, state: "eaten" isn\'t one of sown, grown.';
/** `on`: what the app's switch says; `asked` counts how often it is read. */
const switches = (on) => {
  const asked = [];
  return { asked, switchOf: (app) => async () => (asked.push(app.id), on) };
};

test("two apps can't claim one file name, and Projects' lifecycle is the one shipped", () => {
  assert.throws(() => compileSheets([garden("garden", "beds.csv"), garden("park", "beds.csv")]), /one file name/);
  assert.equal(catalog.of(PATH).key, "garden/beds");
  assert.deepEqual(sheetCatalog.all.map((sheet) => sheet.key), ["projects/lifecycle"]);
});

test("a tool's save of a declared file is checked and given its missing IDs, and any other file is not looked at", async () => {
  const pipeline = savePipeline(none, hostStagesOver(catalog));
  const { asked, switchOf } = switches(true);
  const save = (over) => pipeline.checkNoteSave({}, { path: PATH, previous: null, sheet: true, options: {}, switchOf, ...over });
  assert.deepEqual(await save({ content: "id,state\na,eaten\n" }), { refusal: WRONG });
  assert.match((await save({ content: "id,state\n,sown\n" })).content, /^id,state\n[0-9a-f]{8},sown\n$/);
  assert.deepEqual(asked, ["garden", "garden"]);
  const other = "id,state\n,eaten\n";
  assert.deepEqual(await save({ path: "areas/plot/plan.csv", content: other }), { content: other });
  assert.deepEqual(await save({ sealed: true, content: other }), { content: other });
  assert.deepEqual(await savePipeline(none, hostStages).checkNoteSave({}, { path: PATH, previous: null, sheet: true, content: other, switchOf }), { content: other });
  assert.equal(asked.length, 2, "an app's switch is read only for its own file");
});

test("a file of that name outside the app's own folders is a person's own, and saves whatever it holds", async () => {
  const { asked, switchOf } = switches(true);
  const folders = { garden: async (_store, path) => path.startsWith("areas/") };
  const save = (path) => checkDeclaredSheet({}, { path, previous: null, content: "id,state\n,eaten\n", switchOf }, catalog, folders);
  assert.deepEqual(await save("resources/hotel/beds.csv"), { content: "id,state\n,eaten\n" });
  assert.deepEqual(asked, [], "nor is the switch read for it");
  assert.match((await save(PATH)).refusal, /"eaten"/);
});

test("with its app off the file is a plain CSV", async () => {
  const content = "id,state\n,eaten\n";
  assert.deepEqual(await checkDeclaredSheet({}, { path: PATH, previous: null, content, switchOf: switches(false).switchOf }, catalog), { content });
});

test("the app's save is refused for a wrong value before anything is put, and lands exactly as typed otherwise", async () => {
  const puts = [];
  const stored = { key: PATH, etag: "e1", text: async () => "id,state\na,sown\n" };
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true },
    get: async (key) => (key === PATH ? stored : null),
    put: async (path, text) => (puts.push([path, text]), { etag: "e2" }),
    list: async () => ({ objects: [] }),
  };
  const said = (name) => (...words) => [name, ...words];
  const answers = { conflict: said("conflict"), notServed: (_store, why) => ["notServed", why], written: said("written"), refusedSheet: said("refused") };
  // Its switch is the made-up app's: one the catalog of apps doesn't know reads as off.
  const check = (at, sheet) => checkDeclaredSheet(at, { ...sheet, switchOf: switches(true).switchOf }, catalog);
  const save = (text) => writeSheet(store, { scope: "private" }, [], new Map(), { path: PATH, text, expectedEtag: "e1" }, answers, check);
  assert.deepEqual(await save("id,state\na,eaten\n"), ["refused", WRONG]);
  assert.deepEqual(puts, []);
  const typed = "id,state\na,sown\n,sown\n";
  assert.deepEqual((await save(typed)).slice(0, 3), ["written", PATH, "e2"]);
  assert.deepEqual(puts[0], [PATH, typed]);
});
