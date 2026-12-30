import assert from "node:assert/strict";
import { test } from "node:test";
import { projectsApp } from "../../../packages/projects/manifest.js";
import { contextPluginById } from "../src/plugins/catalog.js";
import { ENABLEMENT_KEY, setPluginEnabled } from "../src/plugins/enablement.js";
import { toolsForSession } from "../src/tools/advertised.js";
import { chatgptTools } from "../src/mcp/chatgpt/tools.js";
import { callToolForSession } from "../src/tools/session.js";
import { toolsManual } from "../src/orient/manual.js";
import { PRE_PARSED_RULES } from "../src/privacy/engine.js";

const owner = { scope: "private", workspaceId: "w", role: "owner", actorUserId: "a", grantId: "g",
  scopes: ["context:read", "context:write", "context:private"] };
function workspace() {
  let settings;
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

test("Projects contributes a dedicated tool and a write action without claiming the host's note writer", async () => {
  const id = "context-" + projectsApp.id;
  assert.deepEqual(contextPluginById(id)?.context.tools, projectsApp.actions.map(a => a.mcp.tool));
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
    for (const action of projectsApp.actions) assert.equal(manual.includes(" - " + action.mcp.tool + " —"), enabled);
    assert.ok((await toolsForSession(owner, workspace(), { shape: "all" })).some(t => t.name === "project_ids"));
  }
  const read = await toolsForSession({ ...owner, scopes: ["context:read"] }, store, { shape: "all" });
  assert.ok(!read.some(t => ["project_ids", "write_note"].includes(t.name)));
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
    assert.throws(() => registerApps([{ ...app, bindings: {} }]), /Unbound/);
    assert.throws(() => registerApps([app, { ...app, manifest: { ...app.manifest, id: "another" } }]), /Duplicate app tool/);
    for (const action of app.manifest.actions) {
      const name = action.mcp.tool;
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
  const { readOpenProject } = await import("../src/tools/notes/openProject.js");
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
  const record = { version: projectsApp.version, schemaVersion: 1, indexes: { workspace: 1, controller: 1, list: 1 } };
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
