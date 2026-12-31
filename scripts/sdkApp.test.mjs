import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { defineApp, noteViewQuery } from "../packages/sdk/app.js";
import { settingsFor } from "../packages/sdk/ui.js";
import { queryNotes } from "../packages/sdk/queryNotes.js";

const manifest = () => ({
  id: "team_work", name: "Team work", version: "1.0.0", schemaVersion: 1,
  permissions: ["notes.read"],
  indexes: [{ id: "by_owner", version: 1, fields: ["title", "owner"] }],
  actions: [{ id: "list_ids", mcp: { tool: "project_ids" }, permission: "notes.read" }],
  views: [{ id: "list" }],
});

test("an action stays offered while its app is off only when it says true", () => {
  const said = value => ({ ...manifest(), actions: [{ ...manifest().actions[0], whenOff: value }] });
  assert.equal(defineApp(said(true)).actions[0].whenOff, true);
  assert.ok(!Object.hasOwn(defineApp(manifest()).actions[0], "whenOff"));
  for (const value of [false, undefined, "yes", 1]) assert.throws(() => defineApp(said(value)), /whenOff/);
});

test("defineApp takes a deeply immutable, serializable snapshot and leaves the caller's data alone", () => {
  const input = manifest();
  const app = defineApp(input);
  input.actions[0].mcp.tool = "changed";
  input.indexes[0].fields.push("extra");
  input.permissions.push("notes.write");
  assert.deepEqual(app, manifest());
  assert.deepEqual(defineApp(JSON.parse(JSON.stringify(app))), app);
  assert.throws(() => { app.id = "another"; }, TypeError);
  assert.throws(() => { app.actions[0].mcp.tool = "other"; }, TypeError);
  assert.throws(() => app.indexes[0].fields.pop(), TypeError);
  assert.throws(() => app.permissions.push("notes.write"), TypeError);
  assert.throws(() => { app.views[0].id = "edit"; }, TypeError);
});

test("the manifest accepts only explicit data and declared permissions", () => {
  const { actions, indexes } = manifest();
  for (const invalid of [
    { name: "  " }, { version: "1.0" }, { version: "01.0.0" }, { schemaVersion: 0 },
    { schemaVersion: 1.5 }, { onLoad() {} }, { permissions: ["notes.admin"] },
    { permissions: ["notes.write"] }, { permissions: ["notes.read", "notes.read"] },
    { actions: [{ ...actions[0], mcp: { tool: "read", run() {} } }] },
    { actions: [{ ...actions[0], mcp: { tool: "unsafe/path" } }] },
    { indexes: [{ ...indexes[0], fields: [] }] }, { indexes: [{ ...indexes[0], fields: ["x", "x"] }] },
    { indexes: [{ ...indexes[0], version: -1 }] }, { views: [{ id: "" }] }, { views: new Array(1) },
    { views: Array.from({ length: 65 }, (_, i) => ({ id: "v" + i })) },
  ]) assert.throws(() => defineApp({ ...manifest(), ...invalid }), TypeError);
  for (const key of ["actions", "indexes", "views"]) {
    const input = manifest();
    input[key].push(input[key][0]);
    assert.throws(() => defineApp(input), TypeError);
  }
  const input = manifest();
  Object.defineProperty(input.actions[0].mcp, "tool", { get: () => assert.fail("accessor invoked") });
  assert.throws(() => defineApp(input), TypeError);
});

test("note views resolve declared projections without requiring a matching view and index name", () => {
  const input = { ...manifest(), views: [{ id: "list", index: "by_owner" }, { id: "help" }] };
  const app = defineApp(input);
  input.views[0].index = "other";
  input.indexes[0].fields.push("extra");
  const projection = noteViewQuery(app, "list");
  assert.deepEqual(projection, { app: "team_work", select: ["title", "owner"] });
  assert.ok(Object.isFrozen(projection) && Object.isFrozen(projection.select));
  assert.deepEqual(noteViewQuery(defineApp(JSON.parse(JSON.stringify(app))), "list"), projection);
  for (const id of ["help", "by_owner", "missing", "constructor", null, undefined]) {
    assert.throws(() => noteViewQuery(app, id), TypeError);
  }
});

test("an action only an app's screens ask for is a read that names the agent's call", () => {
  const read = { id: "unreached", permission: "notes.read", agent: { tool: "orient", args: { about: "health" } } };
  const input = { ...manifest(), permissions: ["notes.read", "notes.write"], actions: [read] };
  const app = defineApp(input);
  assert.deepEqual(app.actions, [read]);
  assert.ok(Object.isFrozen(app.actions[0].agent) && Object.isFrozen(app.actions[0].agent.args));
  const refuses = (change, why) => assert.throws(() => defineApp({ ...input, actions: [{ ...read, ...change }] }), TypeError, why);
  refuses({ permission: "notes.write" }, "it may never write");
  refuses({ mcp: { tool: "unreached" } }, "a tool and a screen's read at once");
  for (const agent of [undefined, null, {}, "orient", { tool: "orient" }, { tool: "", args: {} }, { tool: "orient", args: null },
    { tool: "orient", args: { about: 3 } }, { tool: "orient", args: ["health"] }, { tool: "orient", args: {}, more: 1 }]) refuses({ agent }, JSON.stringify(agent));
  assert.throws(() => defineApp({ ...input, actions: [{ id: "unreached", permission: "notes.read" }] }), TypeError);
  // With no tool of its own an app has one switch and no words about tools.
  const ui = { description: "Shown.", offMeans: "Hidden.", surfaces: [] };
  assert.deepEqual(settingsFor(defineApp({ ...input, ui })).map(row => [row.id, row.surfaces, row.tools]), [["app-team_work", ["Console"], []]]);
});

test("an indexed view requires a declared index and notes.read", () => {
  const input = { ...manifest(), views: [{ id: "list", index: "by_owner" }] };
  assert.throws(() => defineApp({ ...input, permissions: ["notes.write"], actions: [] }), /view permission/);
  for (const index of ["missing", "", null, undefined, {}, ["by_owner"]]) {
    assert.throws(() => defineApp({ ...input, views: [{ id: "list", index }] }), TypeError);
  }
  Object.defineProperty(input.views[0], "index", { get: () => assert.fail("accessor invoked") });
  assert.throws(() => defineApp(input), TypeError);
});

test("queries accept new app IDs and retain legacy attribution without shipping a catalog", () => {
  const schema = queryNotes.schema.properties.app;
  assert.equal(schema.enum, undefined);
  assert.equal(schema.minLength, 1);
  assert.equal(schema.maxLength, 32);
  for (const app of ["projects", "bots", "areas", "organization", "mail", "meetings", "tex", "calendar", "tables", "team_work-2", "a".repeat(32)]) {
    const input = { folder: "work", app: defineApp({ ...manifest(), id: app }).id };
    assert.equal(queryNotes.request(input).query.app, app);
    assert.equal(queryNotes.mcp(input).arguments.args.query.app, app);
  }
  for (const app of ["", "a".repeat(33), "01", "a/b", "a.b", "Apps", "a\n", {}, null, ["projects"]]) {
    assert.throws(() => defineApp({ ...manifest(), id: app }), TypeError);
    assert.throws(() => queryNotes.request({ folder: "work", app }), TypeError);
  }
});

test("importing SDK operations does not eagerly load the Projects manifest or view implementation", () => {
  // Metro follows static imports and re-exports into the first web payload.
  // The legacy SDK export must still work when a caller opens Projects.
  const visited = new Set();
  function walk(file) {
    if (visited.has(file.href)) return;
    visited.add(file.href);
    const source = ts.createSourceFile(file.pathname, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    function checkRequire(node) {
      // Bundled native builds may require the implementation on the other
      // side of the split flag. An unconditional require enters both builds.
      if (ts.isConditionalExpression(node) && node.condition.getText(source).startsWith('process.env.EXPO_PUBLIC_CODE_SPLIT === "1"')) {
        checkRequire(node.whenTrue);
        return;
      }
      if (ts.isCallExpression(node) && node.expression.getText(source) === "require") {
        const specifier = node.arguments[0]?.text;
        if (specifier?.startsWith(".") && specifier.endsWith(".js")) walk(new URL(specifier, file));
      }
      ts.forEachChild(node, checkRequire);
    }
    checkRequire(source);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier?.text;
      if (specifier?.startsWith(".") && specifier.endsWith(".js")) walk(new URL(specifier, file));
    }
  }
  walk(new URL("../packages/sdk/operations.js", import.meta.url));
  for (const name of ["manifest", "queryDirectory"]) {
    assert.ok(!visited.has(new URL("../packages/projects/" + name + ".js", import.meta.url).href), name);
  }
});

test("manifest save stages and MCP routes are bounded data with explicit permissions", () => {
  const input = { ...manifest(), permissions: ["notes.read", "notes.write"], hooks: ["checkSave"] };
  const app = defineApp(input);
  input.hooks.push("appSaved");
  assert.deepEqual(app.hooks, ["checkSave"]);
  assert.ok(Object.isFrozen(app.hooks));
  for (const hooks of [["unknown"], ["appSaved", "appSaved"], [() => {}]]) {
    assert.throws(() => defineApp({ ...input, hooks }), TypeError);
  }
  assert.throws(() => defineApp({ ...manifest(), hooks: ["checkSave"] }), TypeError);
  for (const mcp of [{ family: "write" }, { tier: "team" }, { family: "manage", carrier: "write_note" }]) {
    assert.throws(() => defineApp({ ...input, actions: [{ ...input.actions[0], mcp: { tool: "read", ...mcp } }] }), TypeError);
  }
  // A read may sit with the reading tools. A change may not hide there.
  const fetches = permission => ({ ...input, actions: [{ id: "list_ids", permission, mcp: { tool: "read", family: "fetch" } }] });
  assert.equal(defineApp(fetches("notes.read")).actions[0].mcp.family, "fetch");
  assert.throws(() => defineApp(fetches("notes.write")), /tool family/);
});
