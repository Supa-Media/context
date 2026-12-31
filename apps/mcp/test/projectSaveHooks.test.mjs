import { ENABLEMENT_KEY, projectsOnFile } from "./helpers/projectsOn.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkProjectSave, prepareProjectSave, afterProjectEdit } from "../../../packages/projects/save.js";
import { prepareNoteSave } from "../src/apps/saveHooks.js";

test("writers keep their authority checks and do not dispatch Projects internals directly", () => {
  for (const name of ["live/noteWriteRoute", "live/collaborationRoute", "tools/notes/write", "tools/session"]) {
    const source = readFileSync(new URL("../src/" + name + ".js", import.meta.url), "utf8");
    assert.match(source, /apps\/(?:save|edit)Hooks\.js/, name);
    assert.doesNotMatch(source, /from ["'][^"']*(?:\/projects\/|\/workspaceStore\/lifecycleActivity)|lifecycle\.csv/, name);
  }
});

test("migration precedes lifecycle gates and the first refusal stops all further work", async () => {
  const seen = [];
  const input = { path: "projects/p/lifecycle.csv", sheet: true, previous: "old", content: "new" };
  const checks = {
    migrate: text => text + " + comments",
    evidence: text => { seen.push(text); return "missing evidence"; },
    seatStep: () => assert.fail("seat step check after refusal"),
    inbox: () => assert.fail("mail lookup after refusal"),
  };
  assert.deepEqual(await checkProjectSave(input, checks), { refusal: "missing evidence" });
  assert.deepEqual(seen, ["new + comments"]);
  assert.match((await checkProjectSave(input, { ...checks, migrate: () => null })).refusal, /commented/);
  assert.deepEqual(seen, ["new + comments"]);
});

test("project preparation preserves the submitted text separately from the numbered one", async () => {
  const prepared = await prepareProjectSave("original", {
    assignId: text => text + ":id",
    fillOwner: (asked, content) => {
      assert.equal(asked, "original");
      assert.equal(content, "original:id");
      return { newProject: true, content: content + ":owner" };
    },
  });
  assert.deepEqual(prepared, { content: "original:id:owner", startLifecycle: true });
});

test("the gateway binds lifecycle creation only after a successful save and delivers once", async () => {
  const phases = [];
  const reads = [];
  const store = {
    actor: { workspaceSlug: "demo" },
    phase: (name, run) => { phases.push(name); return run(); },
    objectFacts: async ({ ask }) => { reads.push(ask); return { n: 12 }; },
    get: async (key) => { reads.push("get"); return key === ENABLEMENT_KEY ? { etag: "on", text: async () => projectsOnFile() } : null; },
    put: async () => { reads.push("put"); return null; },
  };
  const prepared = await prepareNoteSave(store, {
    path: "projects/p/about.md", previous: null, stamp: true,
    content: "---\nid:\nowner: Alex\npriority: P1\nbuilder: Pat\n---\n# Project", access: { scope: "private" },
  });
  assert.match(prepared.content, /^id: DEMO-12$/m);
  assert.deepEqual(phases, ["write_project_id", "write_project_fields", "write_position_number"]);
  const saved = { content: "committed without fields", tier: "private", sealed: true };
  const [one, two] = await Promise.all([prepared.afterCommit(saved), prepared.afterCommit(saved)]);
  assert.deepEqual(one, two);
  assert.match(one.join(" "), /owner/);
  assert.deepEqual(phases.slice(3), ["write_lifecycle"]);
  // The app's switch, asked once and only because a number was due.
  assert.deepEqual(reads, ["get", "projectIdNext"]);
});

test("existing notes, sheets and selected cells have no follow-up lifecycle write", async () => {
  const text = "---\nid: USER-1\n---\n# Still here";
  for (const stamp of [false, true]) {
    const calls = [];
    const unexpected = () => calls.push("I/O");
    const store = { get: unexpected, put: unexpected, treeFacts: unexpected, objectFacts: unexpected };
    const prepared = await prepareNoteSave(store, { path: "inbox/file.md", previous: text, content: text, stamp });
    assert.equal(prepared.content, text);
    assert.equal(prepared.afterCommit, undefined);
    assert.deepEqual(calls, []);
  }
});

test("only a whole app save stamps IDs. Planning watches changed text including collaboration", () => {
  for (const [mode, changed, expected] of [
    ["whole", true, ["id", "plan"]],
    ["whole", false, ["id"]],
    ["selected", true, ["plan"]],
    ["selected", false, []],
    ["collaboration", true, ["plan"]],
  ]) {
    const calls = [];
    afterProjectEdit({ mode, changed }, {
      stampId: () => calls.push("id"),
      closePlanning: () => calls.push("plan"),
    });
    assert.deepEqual(calls, expected);
  }
});

test("generic host registers only declared stages, bounds fan-out and forwards content in order", async () => {
  const { bindStages } = await import("../src/apps/server.js");
  const app = (id) => ({ manifest: { id, hooks: ["checkSave"] } });
  const a = app("a"), b = app("b");
  const append = id => ({ checkSave: (_store, save) => ({ content: save.content + id }) });
  const bind = handlers => bindStages([a, b], ["checkSave"], handlers);
  assert.throws(() => bind({ a: append("a") }), /Missing/);
  assert.throws(() => bind({ a: append("a"), b: { ...append("b"), other() {} } }), /Undeclared/);
  assert.throws(() => bindStages(Array.from({ length: 9 }, (_, i) => app("app" + i)), ["checkSave"],
    Object.fromEntries(Array.from({ length: 9 }, (_, i) => ["app" + i, append(i)]))), /Too many/);
  const { savePipeline } = await import("../src/apps/saveHooks.js");
  const order = bind({ b: append("b"), a: append("a") });
  assert.deepEqual(await savePipeline(order).checkNoteSave({}, { content: "x" }), { content: "xab" });
  const refuse = bind({ a: { checkSave: () => ({ refusal: "stop" }) }, b: { checkSave: () => assert.fail() } });
  assert.deepEqual(await savePipeline(refuse).checkNoteSave({}, { content: "x" }), { refusal: "stop" });
});

test("one app invocation bounds attempts across nested store views and denied writes never reach storage", async () => {
  const { boundedStore } = await import("../src/apps/budget.js");
  const calls = [];
  const raw = {
    get: async () => { calls.push("get"); throw new Error("failed read"); },
    oneWrite: outer => Object.create(outer, { get: { value: async () => calls.push("view") } }),
    put: async () => calls.push("put"),
    replaceInObject: async () => calls.push("replace"),
  };
  const store = boundedStore(raw, { reads: 2, writes: 1 });
  await assert.rejects(store.get("a"), /failed read/);
  const nested = store.oneWrite(store);
  await nested.get("b");
  await assert.rejects(boundedStore(nested).get("c"), /limit/);
  const watched = Object.create(nested);
  watched.put = (...args) => nested.put(...args);
  await watched.put("a", "ok");
  await assert.rejects(store.replaceInObject("b", {}), /limit/);
  assert.deepEqual(calls, ["get", "view", "put"]);
  await raw.put("ok");
});

test("a declared read action cannot mutate notes, even inside a write action's store view", async () => {
  const { actionStore, boundedStore } = await import("../src/apps/budget.js");
  let mutations = 0;
  const parent = boundedStore({
    get: async () => "note",
    put: async () => mutations++,
    replaceInObject: async () => mutations++,
    oneWrite: outer => Object.create(outer),
  });
  const read = actionStore(parent, { permission: "notes.read" });
  assert.equal(await read.get("path"), "note");
  await assert.rejects(read.put("path", "other"), /limit/);
  await assert.rejects(read.oneWrite(read).replaceInObject("path", {}), /limit/);
  assert.equal(mutations, 0);
});
