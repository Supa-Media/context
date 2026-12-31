import assert from "node:assert/strict";
import { test } from "node:test";
import { projectsApp } from "../src/projects/rules.js";
import { contextPluginById } from "../src/plugins/catalog.js";
import { ENABLEMENT_KEY, setPluginEnabled } from "../src/plugins/enablement.js";
import { projectsOnFile } from "./helpers/projectsOn.mjs";
import { toolsForSession } from "../src/tools/advertised.js";
import { chatgptTools } from "../src/mcp/chatgpt/tools.js";
import { callToolForSession } from "../src/tools/session.js";
import { toolsManual } from "../src/orient/manual.js";
import { PRE_PARSED_RULES } from "../src/privacy/engine.js";

const owner = { scope: "private", workspaceId: "w", role: "owner", actorUserId: "a", grantId: "g",
  scopes: ["context:read", "context:write", "context:private"] };
const actionTools = projectsApp.actions.filter(a => a.mcp);
/** A workspace that chose Projects on. */
function workspace() {
  let settings = projectsOnFile();
  const store = {
    env: {},
    async get(key) {
      if (key === ENABLEMENT_KEY) return settings ? { text: async () => settings } : null;
      return { [PRE_PARSED_RULES]: { rules: [], overrides: new Map() } };
    },
    async put(key, body) {
      assert.equal(key, ENABLEMENT_KEY, "changing availability must never touch project notes");
      settings = body;
    },
    offeredTools: () => toolsForSession(owner, store),
  };
  return store;
}

test("a connection that reaches several workspaces still lists the tools when nobody chose in its own", async () => {
  const listed = async (session, store) => [
    (await toolsForSession(session, store, { shape: "all" })).some((t) => t.name === "project_ids"),
    (await chatgptTools(session, store)).some((t) => t.name === "open_project"),
  ];
  const several = { ...owner, workspaces: [{ workspaceId: "w", slug: "ada", role: "owner" }, { workspaceId: "v", slug: "orbit", role: "editor" }] };
  const store = workspace();
  await store.put(ENABLEMENT_KEY, "");
  assert.deepEqual(await listed(owner, store), [false, false]);
  assert.deepEqual(await listed({ ...several, workspaces: several.workspaces.slice(0, 1) }, store), [false, false]);
  assert.deepEqual(await listed(several, store), [true, true]);
  // Listed, and still judged by the workspace the call names.
  assert.match((await callToolForSession({ name: "manage", arguments: { action: "project_ids", args: { dry_run: true } } }, store, several)).content[0].text, /turned off/);
  // Turned off by somebody, the app or its tools alone: gone from the list.
  for (const id of ["context-app-projects", "context-projects"]) {
    await store.put(ENABLEMENT_KEY, projectsOnFile());
    await setPluginEnabled(store, id, false);
    assert.deepEqual(await listed(several, store), [false, false]);
  }
});

test("Projects contributes a dedicated tool and a write action without claiming the host's note writer", async () => {
  const id = "context-" + projectsApp.id;
  assert.deepEqual(contextPluginById(id)?.context.tools, actionTools.filter(a => !a.whenOff).map(a => a.mcp.tool));
  const store = workspace();
  for (const enabled of [true, false, true]) {
    await setPluginEnabled(store, id, enabled);
    const tools = await toolsForSession(owner, store, { shape: "all" });
    assert.equal(tools.some(t => t.name === "project_ids"), enabled);
    const fields = tools.find(t => t.name === "write_note").inputSchema.properties;
    assert.ok(fields.path);
    assert.equal(Object.hasOwn(fields, "open_project"), enabled);
    assert.equal((await chatgptTools(owner, store)).some(t => t.name === "open_project"), enabled);
    const manual = await toolsManual(store, "private");
    for (const action of actionTools) assert.equal(manual.includes(" - " + action.mcp.tool + " —"), enabled || action.whenOff === true);
    assert.ok((await toolsForSession(owner, workspace(), { shape: "all" })).some(t => t.name === "project_ids"));
  }
  const read = await toolsForSession({ ...owner, scopes: ["context:read"] }, store, { shape: "all" });
  assert.ok(!read.some(t => ["project_ids", "write_note"].includes(t.name)));
});

test("only a seat's check stays while its app is off, and it widens nothing", async () => {
  const { bundledApps } = await import("../src/apps/catalog.js");
  const { registerApps, appTool } = await import("../src/apps/tools.js");
  // Every such action is named here, so adding one is a decision somebody reads.
  assert.deepEqual(bundledApps.flatMap(app => app.manifest.actions.filter(a => a.whenOff).map(a => a.mcp.tool)), ["seat_check"]);
  const check = { action: "seat_check", args: { op: "start", project: "gate", step: "code-check", version: "projects/gate/brief.md" } };
  const store = workspace();
  const { get } = store;
  store.get = async key => (key.startsWith("projects/") ? null : get(key));
  const said = async (session) => (await callToolForSession({ name: "write", arguments: check }, store, session)).content[0].text;
  const reader = { ...owner, scopes: ["context:read"] };
  const answers = [];
  for (const enabled of [true, false]) {
    await setPluginEnabled(store, "context-projects", enabled);
    await setPluginEnabled(store, "context-app-projects", enabled);
    const fields = (await toolsForSession(owner, store, { shape: "all" })).find(t => t.name === "write_note").inputSchema.properties;
    assert.ok(fields.seat_check, `offered with Projects ${enabled ? "on" : "off"}`);
    assert.ok(!(await toolsForSession(reader, store, { shape: "all" })).some(t => t.name === "write_note"));
    answers.push([await said(owner), await said(reader)]);
  }
  assert.deepEqual(answers[0], answers[1], "the same answer, and the same refusal, on and off");
  assert.match(answers[0][0], /^not found/);
  assert.doesNotMatch(answers[0][1], /^not found/);
  // Taken out of the build, the action goes with it.
  const without = registerApps([]);
  assert.deepEqual([without.nestedFields("write_note"), without.appTool("write_note", { seat_check: {} })], [{}, null]);
  assert.equal(appTool("write_note", { seat_check: {} }).app, "projects");
});

test("cached legacy, manage and write calls are checked against the workspace on every invocation", async () => {
  const store = workspace();
  await setPluginEnabled(store, "context-projects", false);
  const args = { slug: "new", title: "New", builder: "Alex", priority: "P1" };
  for (const [name, input] of [
    ["manage", { action: "project_ids", args: { dry_run: true } }],
    ["project_ids", { dry_run: true }],
    ["write", { action: "open_project", args }],
    ["write_note", { path: "projects/new/about.md", open_project: args }],
  ]) {
    const result = await callToolForSession({ name, arguments: input }, store, owner);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /turned off/, name);
  }
});

test("each shipped action resolves to a unique MCP schema and the same server binding", async () => {
  const { bundledApps } = await import("../src/apps/catalog.js");
  const { registerApps, appTool } = await import("../src/apps/tools.js");
  const { ACTIONS } = await import("../src/tools/v2/actions.js");
  const { toolDefinitions } = await import("../src/tools/registry.js");
  const tools = toolDefinitions();
  assert.equal(new Set(tools.map(t => t.name)).size, tools.length);
  for (const app of bundledApps) {
    assert.throws(() => registerApps([app, app]), /Duplicate app/);
    // Areas has no tool of its own: `manage area` is Context's.
    if (!app.manifest.actions.some(action => action.mcp)) continue;
    assert.throws(() => registerApps([{ ...app, bindings: {} }]), /Unbound/);
    assert.throws(() => registerApps([app, { ...app, manifest: { ...app.manifest, id: "another" } }]), /Duplicate app tool/);
    for (const action of app.manifest.actions.filter(a => a.mcp)) {
      const name = action.mcp.tool;
      if (action.mcp.family === "fetch") {
        // A fetch names an address, not an action: `v2SearchFetch.test.mjs` holds which tool each one reaches.
        assert.ok(tools.some(t => t.name === name), name);
        assert.deepEqual([appTool(name, {}).app, appTool(name, {}).action], [app.manifest.id, action.id]);
        continue;
      }
      const [entry, ...others] = Object.values(ACTIONS).map(family => family[name]).filter(Boolean);
      assert.ok(entry, name);
      assert.deepEqual(others, []);
      const schema = tools.find(t => t.name === entry.tool);
      const binding = appTool(entry.tool, { [name]: {} });
      assert.equal(binding.app, app.manifest.id);
      assert.equal(binding.action, action.id);
      if (binding.carrier) {
        assert.deepEqual(schema.inputSchema.properties[name], binding.schema());
        assert.ok(!tools.some(t => t.name === name));
      } else assert.equal(schema.name, name);
    }
  }
});

test("the tool switch does not grant write access or change the public folder schema", async () => {
  const store = workspace();
  await setPluginEnabled(store, "context-projects", true);
  const reader = { ...owner, scopes: ["context:read"] };
  const result = await callToolForSession({ name: "manage", arguments: { action: "project_ids", args: {} } }, store, reader);
  assert.equal(result.isError, true);
  const before = await toolsForSession(reader, store, { shape: "all" });
  await setPluginEnabled(store, "context-projects", false);
  const after = await toolsForSession(reader, store, { shape: "all" });
  assert.deepEqual(after.find(t => t.name === "list_notes"), before.find(t => t.name === "list_notes"));
});

test("discovery and help do not suggest disabled actions", async () => {
  const { orgGuideSection } = await import("../src/orient/orgGuide.js");
  const store = workspace();
  const chart = { version: 1, seats: [{ id: "pos-3", title: "Lead", holder: "Alex" }], links: [] };
  await setPluginEnabled(store, "context-projects", false);
  const guide = await orgGuideSection(store, { chart });
  assert.match(guide, /Link every pull request/);
  const hidden = /\b(open_project|project_ids)\b/;
  assert.doesNotMatch(guide, hidden);
  assert.doesNotMatch(JSON.stringify(await store.offeredTools()), hidden);
  assert.doesNotMatch(await toolsManual(store, "private"), hidden);
  for (const name of ["write", "manage"]) {
    const result = await callToolForSession({ name, arguments: { action: "missing" } }, store, owner);
    assert.equal(result.isError, true);
    assert.doesNotMatch(result.content[0].text, hidden);
  }
});

test("the write carrier and Projects agree on the note for each supported slug form", async () => {
  const { translateV2Params } = await import("../src/tools/v2/translate.js");
  const { readOpenProject } = await import("../src/projects/rules.js");
  for (const slug of ["build-cmd", "Build-Cmd.md", "projects/Build-Cmd/about.md", "build-cmd/overview.md",
    "projects/build-cmd/README.md", "build-cmd/index.md"]) {
    const args = { slug, title: "Build", priority: "P1", builder: "Wren" };
    const translated = translateV2Params({ name: "write", arguments: { action: "open_project", args } });
    const path = translated.params.arguments.path;
    assert.equal(path, "projects/build-cmd/about.md", slug);
    assert.equal(path, `projects/${readOpenProject(args).fields.slug}/about.md`, slug);
  }
});

test("removal and reinstall share one record, keep data and preserve an owner's tools preference", async () => {
  const id = "context-app-projects";
  const store = workspace();
  const put = store.put;
  let writes = 0;
  store.put = async (key, value) => { writes++; return put(key, value); };
  const installed = await setPluginEnabled(store, id, false);
  const record = { version: projectsApp.version, schemaVersion: 5, indexes: { workspace: 1, controller: 1, list: 1, lifecycle: 3 },
    bindings: { folder: "list", controller: "controller" } };
  assert.deepEqual(installed.apps.projects, record);
  await setPluginEnabled(store, id, false);
  assert.equal(writes, 1);
  const advertised = async () => (await toolsForSession(owner, store, { shape: "all" })).some(t => t.name === "project_ids");
  assert.equal(await advertised(), false);
  for (const [name, args] of [["project_ids", {}], ["write_note", { path: "projects/x/about.md", open_project: { slug: "x", title: "X", builder: "Alex", priority: "P1" } }]]) {
    const result = await callToolForSession({ name, arguments: args }, store, owner);
    assert.match(result.content[0].text, /turned off/);
  }
  await assert.rejects(setPluginEnabled(store, "context-projects", true), /Enable the app/);
  const on = await setPluginEnabled(store, id, true);
  assert.deepEqual(on.apps.projects, record);
  assert.equal(await advertised(), true);
  await setPluginEnabled(store, "context-projects", false);
  await setPluginEnabled(store, id, false);
  await setPluginEnabled(store, id, true);
  assert.equal(await advertised(), false);
  assert.equal(writes, 5);
});

test("reinstall will not downgrade an incompatible schema or replace unreadable settings", async () => {
  const store = workspace();
  for (const newer of [null, [], "bad", {}, { version: "1", schemaVersion: 20, indexes: {} }, { version: "1", schemaVersion: 1, indexes: { workspace: 9 } }]) {
    const original = JSON.stringify({version: 1, apps: {projects: newer}});
    await store.put(ENABLEMENT_KEY, original);
    await assert.rejects(setPluginEnabled(store, "context-app-projects", true), /migrate|compatible/);
    assert.equal(await (await store.get(ENABLEMENT_KEY)).text(), original);
    assert.equal((await toolsForSession(owner, store, {shape:"all"})).some(t => t.name === "project_ids"), false);
  }
  await store.put(ENABLEMENT_KEY, '{"version":20}');
  await assert.rejects(setPluginEnabled(store, "context-app-projects", true), /Repair/);
  assert.equal(await (await store.get(ENABLEMENT_KEY)).text(), '{"version":20}');
});

test("re-enabling a v1 installation upgrades only the settings object, once and conditionally", async () => {
  const app = "context-app-projects";
  const legacy = { version: "0.1.0", schemaVersion: 1, indexes: { workspace: 1, controller: 1, list: 1 } };
  const other = { version: "99.0.0", settings: { untouched: true } };
  let text = JSON.stringify({ version: 1, disabled: [app, "context-projects"], apps: { projects: legacy, other } });
  let writes = 0;
  let conflict = true;
  const store = {
    capabilities: { conditionalWrite: true },
    async get(key) {
      assert.equal(key, ENABLEMENT_KEY);
      return { etag: "old", text: async () => text };
    },
    async put(key, body, options) {
      assert.equal(key, ENABLEMENT_KEY);
      assert.deepEqual(options, { onlyIf: { etagMatches: "old" } });
      writes++;
      if (conflict) return null;
      text = body;
      return { etag: "new" };
    },
  };
  const { resolveContextPlugins } = await import("../src/plugins/enablement.js");
  await resolveContextPlugins(store);
  assert.equal(writes, 0);
  await assert.rejects(setPluginEnabled(store, app, true), /changed/);
  assert.deepEqual(JSON.parse(text).apps.projects, legacy);
  conflict = false;
  const next = await setPluginEnabled(store, app, true);
  assert.deepEqual(next.apps.projects, { ...legacy, schemaVersion: 5, version: projectsApp.version, indexes: { ...legacy.indexes, lifecycle: 3 },
    bindings: { folder: "list", controller: "controller" } });
  assert.deepEqual(next.apps.other, other);
  assert.deepEqual(next.disabled, ["context-projects"]);
  await setPluginEnabled(store, app, true);
  assert.equal(writes, 2);
});

test("gateway actions require an exact shipped handler, private tier and workspace admission", async () => {
  const { bindActions } = await import("../src/apps/server.js");
  const { runAppTool } = await import("../src/apps/run.js");
  const { appTool, privateAppTools } = await import("../src/apps/tools.js");
  const tools = [{ manifest: projectsApp }];
  const fake = { create: () => 1, number: () => 2 };
  assert.throws(() => bindActions(tools, { projects: { create: fake.create } }), /Missing/);
  assert.throws(() => bindActions(tools, { projects: { ...fake, other() {} } }), /Undeclared/);
  const number = appTool("project_ids");
  assert.ok(privateAppTools.includes(number.name));
  const calls = [];
  const store = {
    objectReading: { client: { facts: async input => { calls.push(input); return { served: true, admitted: false }; } } },
    objectFacts: () => assert.fail("executed despite denied admission"),
  };
  for (const scope of ["team", "private"]) {
    const result = await runAppTool(number, { scope, store, args: {} });
    assert.equal(result.isError, true);
    if (scope === "team") assert.equal(calls.length, 0);
  }
  assert.deepEqual(calls, [{ ask: "appAction", app: "projects", action: "number" }]);
  await assert.rejects(runAppTool({ ...number, action: "create" }, { scope: "private", store }), /Unregistered/);
});

test("a real object-backed session admits each app action once and an identical retry creates no second ID", async t => {
  try {
    await import("node:sqlite");
  } catch (error) {
    if (error.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw error;
    return t.skip("node:sqlite unavailable");
  }
  const { inWorld } = await import("./planningCloseWorld.mjs");
  const calls = [];
  const analytics = { writeDataPoint: ({ blobs }) => {
    if (blobs?.[0] === "sdk" && blobs[4] === "projects") calls.push(blobs.slice(1, 4));
  } };
  await inWorld({ notes: {}, env: { CALL_COUNTS: analytics } }, async w => {
    const input = { action: "open_project", args: { slug: "draft", title: "Draft", builder: "Forge", priority: "P1" } };
    const first = await w.write(input);
    assert.match(first.text, /opened project: projects\/draft\/about.md \(ALICE-1\)/);
    const again = await w.write(input);
    assert.match(again.text, /already exists: projects\/draft\/about.md \(ALICE-1\)/);
    assert.deepEqual(calls.filter(([op]) => op === "actionWrite"), Array(2).fill(["actionWrite", "mcp", "admitted"]));
    assert.equal(calls.filter(([op]) => op === "maintenance").length, 1);
  });
});
