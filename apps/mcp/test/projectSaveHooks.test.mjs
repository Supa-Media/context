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
    decisions: () => assert.fail("decision check after refusal"),
    inbox: () => assert.fail("mail lookup after refusal"),
  };
  assert.deepEqual(await checkProjectSave(input, checks), { refusal: "missing evidence" });
  assert.deepEqual(seen, ["new + comments"]);
  assert.match((await checkProjectSave(input, { ...checks, migrate: () => null })).refusal, /commented/);
  assert.deepEqual(seen, ["new + comments"]);
});

test("project preparation preserves the submitted text separately from both numbering steps", async () => {
  const prepared = await prepareProjectSave("original", {
    assignId: text => text + ":id",
    stampOtherFields: text => text + ":pos",
    fillOwner: (asked, content) => {
      assert.equal(asked, "original");
      assert.equal(content, "original:id:pos");
      return { newProject: true, content: content + ":owner" };
    },
  });
  assert.deepEqual(prepared, { content: "original:id:pos:owner", startLifecycle: true });
});

test("the gateway binds lifecycle creation only after a successful save and delivers once", async () => {
  const phases = [];
  const reads = [];
  const store = {
    actor: { workspaceSlug: "demo" },
    phase: (name, run) => { phases.push(name); return run(); },
    objectFacts: async ({ ask }) => { reads.push(ask); return { n: 12 }; },
    get: async () => { reads.push("get"); return null; },
    put: async () => { reads.push("put"); return null; },
  };
  const prepared = await prepareNoteSave(store, {
    path: "projects/p/about.md", previous: null, stamp: true,
    content: "---\nid:\nowner: Alex\npriority: P1\nbuilder: Pat\n---\n# Project", access: { scope: "private" },
  });
  assert.match(prepared.content, /^id: DEMO-12$/m);
  assert.deepEqual(phases, ["write_project_id", "write_position_number", "write_project_fields"]);
  const saved = { content: "committed without fields", tier: "private", sealed: true };
  const [one, two] = await Promise.all([prepared.afterCommit(saved), prepared.afterCommit(saved)]);
  assert.deepEqual(one, two);
  assert.match(one.join(" "), /owner/);
  assert.deepEqual(phases.slice(3), ["write_lifecycle"]);
  assert.deepEqual(reads, ["projectIdNext"]);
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
    ["whole", true, ["id", "position", "plan"]],
    ["whole", false, ["id", "position"]],
    ["selected", true, ["plan"]],
    ["selected", false, []],
    ["collaboration", true, ["plan"]],
  ]) {
    const calls = [];
    afterProjectEdit({ mode, changed }, {
      stampId: () => calls.push("id"),
      stampOtherFields: () => calls.push("position"),
      closePlanning: () => calls.push("plan"),
    });
    assert.deepEqual(calls, expected);
  }
});
