import assert from "node:assert/strict";
import { test } from "node:test";
import { queryNotes } from "../packages/sdk/operations.js";
import { projectsApp } from "../packages/projects/index.js";
import { queryProjects } from "../packages/projects/projectDirectory.js";
import { translateV2Params } from "../apps/mcp/src/tools/v2/translate.js";

const folder = "work/projects";
const direct = { path: folder + "/site.md", noteId: "site", properties: { id: "TEST-3", owner: ["Pat", "Tao"] } };
const child = { path: folder + "/shop/about.md", noteId: "shop", properties: { id: "TEST-3" }, diagnosis: { state: "review", percent: 75 } };
const next = "1." + "a".repeat(64);
const page = (rows, nextCursor = null) => ({ kind: "noteQuery", rows, nextCursor });

test("each Projects view uses its manifest projection without extra reads", async () => {
  assert.deepEqual(projectsApp.views.map(view => view.id), ["controller", "list"]);
  for (const view of projectsApp.views) {
    const index = projectsApp.indexes.find(index => index.id === view.index);
    const calls = [];
    await queryProjects(async input => {
      calls.push(input);
      return page([]);
    }, folder, view.id);
    assert.deepEqual(calls, [{ app: projectsApp.id, folder, limit: 100, select: index.fields,
      ...(view.id === "controller" ? { diagnose: true } : {}) }]);
  }
});

test("undeclared views never fall back to the controller or issue any requests", async () => {
  for (const id of ["unknown", "List", "", null, false, ["list"], "constructor"]) {
    await assert.rejects(queryProjects(async () => assert.fail("sent"), folder, id), /Unknown app view/);
  }
});

test("Projects uses the same narrow notes.query on each SDK and MCP page, including short pages", async () => {
  const select = ["id", "title", "status", "owner", "assignee", "builder", "area", "priority", "percent"];
  const pages = [page([direct], next), page([child])];
  const sdk = [];
  const rows = await queryProjects(input => queryNotes.call(async (path, body) => {
    assert.equal(path, "/files/folder-notes");
    sdk.push(body);
    return pages[sdk.length - 1];
  }, input), folder + "/");
  const query = { app: "projects", where: {}, sort: {}, limit: 100, select, diagnose: true };
  assert.deepEqual(sdk, [{ folder, query }, { folder, query: { ...query, cursor: next } }]);
  assert.deepEqual(rows, [direct, child]); // Shared front matter id does not collapse distinct notes.
  let index = 0;
  const mcp = await queryProjects(async input => {
    const { params } = translateV2Params(queryNotes.mcp(input), { env: {} });
    assert.deepEqual(params, { name: "list_notes", arguments: { prefix: folder, query: sdk[index].query } });
    return pages[index++];
  }, folder);
  assert.deepEqual(mcp, rows);
});

test("a stale cursor drops the previous snapshot, including a replaced note at the same path", async () => {
  const replacement = { ...direct, noteId: "other" };
  const seen = [];
  const rows = await queryProjects(async ({ cursor }) => {
    seen.push(cursor);
    if (cursor) throw new Error("stale_cursor");
    return seen.length === 1 ? page([direct], next) : page([replacement]);
  }, folder);
  assert.deepEqual(seen, [undefined, next, undefined]);
  assert.deepEqual(rows, [replacement]);
});

test("retry_query repeats the same page, and persistent errors surface instead of looping", async () => {
  let count = 0;
  assert.deepEqual(await queryProjects(async ({ cursor }) => {
    if (!cursor) return page([direct], next);
    assert.equal(cursor, next);
    if (++count === 1) throw new Error("retry_query");
    return page([child]);
  }, folder), [direct, child]);
  for (const message of ["retry_query", "stale_cursor"]) {
    let attempts = 0;
    await assert.rejects(queryProjects(async ({ cursor }) => {
      assert.ok(++attempts <= 10);
      if (!cursor) return page([direct], next);
      throw new Error(message);
    }, folder), new Error(message));
  }
});

test("only a successful empty page yields an empty directory", async () => {
  assert.deepEqual(await queryProjects(async () => page([]), folder), []);
  for (const error of ["forbidden", "incomplete_properties", "note_query_unavailable", "folder_too_large"]) {
    const failure = new Error(error);
    await assert.rejects(queryProjects(async ({ cursor }) => {
      if (cursor) throw failure;
      return page([direct], next);
    }, folder), err => err === failure);
  }
});

test("invalid pages never count as complete or escape the requested folder", async () => {
  for (const path of ["about.md", "nested/tasks.md", "a/b/about.md", "../about.md", "a.csv", "/about.md", "%2e%2e/about.md"]) {
    await assert.rejects(queryProjects(async () => page([{ ...direct, path: folder + "/" + path }]), folder));
  }
  for (const bad of [
    page([{ ...direct, path: folder + "-copy/site.md" }]), page([{ ...direct, noteId: "" }]),
    page([direct, direct]), page([direct], ""), page([], next), {}, { error: "forbidden" },
  ]) await assert.rejects(queryProjects(async () => bad, folder));
  await assert.rejects(queryProjects(async ({ cursor }) => page([cursor ? child : direct], next), folder));
  await assert.rejects(queryProjects(async () => assert.fail("sent"), "@elsewhere/projects"), TypeError);
  await assert.rejects(queryProjects(async () => assert.fail("sent"), "work/%2e%2e/projects"), TypeError);
});

test("diagnosis is optional on notes.query, and a malformed opt-in never reaches a transport", async () => {
  const defaults = { folder, limit: 1 };
  assert.deepEqual(queryNotes.mcp({ ...defaults, diagnose: false }), queryNotes.mcp(defaults));
  assert.deepEqual(queryNotes.request({ ...defaults, diagnose: false }), queryNotes.request(defaults));
  for (const diagnose of ["true", 1, null, {}]) {
    const input = { ...defaults, diagnose };
    assert.throws(() => queryNotes.mcp(input), TypeError);
    await assert.rejects(queryNotes.call(() => assert.fail("sent"), input), TypeError);
  }
});

test("the list asks SDK and MCP for the same display fields, without diagnosis, on every page", async () => {
  const pages = [page([direct], next), page([child])];
  let index = 0;
  const rows = await queryProjects(input => queryNotes.call(async (_, body) => {
    const { params } = translateV2Params(queryNotes.mcp(input), { env: {} });
    assert.deepEqual(params.arguments.query, body.query);
    assert.equal(body.query.diagnose, undefined);
    assert.equal(body.query.cursor, index ? next : undefined);
    for (const field of ["id", "owner", "assignee", "size", "estimate"]) assert.ok(body.query.select.includes(field));
    return pages[index++];
  }, input), folder, "list");
  assert.deepEqual(rows, [direct, child]);
});

test("the legacy SDK paths re-export the same Projects implementations", async () => {
  const projects = await import("../packages/projects/index.js");
  const data = await import("../packages/sdk/data.js");
  const ops = await import("../packages/sdk/operations.js");
  const old = await import("../packages/sdk/projectDirectory.js");
  const diagnosis = await import("../packages/sdk/diagnoseProject.js");
  const workflow = await import("../packages/projects/workflow.js");
  const previous = await import("../packages/sdk/workflow.js");
  for (const module of [projects, data, ops, old]) assert.equal(module.queryProjects, queryProjects);
  assert.equal(data.diagnoseProject, projects.diagnoseProject);
  assert.equal(diagnosis.diagnoseProject, projects.diagnoseProject);
  assert.equal(previous.workflow, workflow.workflow);
  assert.equal(previous.diagnoseWorkflow, workflow.diagnoseWorkflow);
});

test("legacy SDK callers can still load a Projects view on demand", async () => {
  const { queryProjects: legacy } = await import("../packages/sdk/operations.js");
  const calls = [];
  const rows = await legacy(async input => { calls.push(input); return page([direct]); }, folder, "list");
  assert.deepEqual(rows, [direct]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].app, "projects");
});

test("Projects bounds a stream of unique short pages", async () => {
  let calls = 0;
  await assert.rejects(queryProjects(async () => {
    const n = ++calls;
    return page([{ ...direct, noteId: String(n), path: folder + "/" + n + ".md" }],
      n < 66 ? n + "." + "a".repeat(64) : null);
  }, folder), /query_budget_exceeded/);
  assert.equal(calls, 64);
});
