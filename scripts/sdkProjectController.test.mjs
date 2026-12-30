import test from "node:test";
import assert from "node:assert/strict";
import { readController } from "../packages/projects/controller.js";
import { createReadBudget } from "../packages/sdk/readNoteRows.js";

const item = (id, path) => ({ noteId: String(id), path, properties: { id: "APP-" + id } });
const direct = item(1, "projects/one.md");
const outside = item(2, "elsewhere/two.md");
const page = { kind: "noteQuery", rows: [direct], nextCursor: null };
const options = { folder: "projects", include: () => true };
const queryNotes = async () => page;
const fail = message => async () => { throw new Error(message); };

test("the controller shares the budget across its directory and signed-in workspace index", async () => {
  let calls = 0;
  const source = { queryNotes, loadProjects: async () => { calls++; return [direct, outside]; } };
  await assert.rejects(readController(source, options, createReadBudget({ attempts: 1 })), /query_budget_exceeded/);
  assert.equal(calls, 0);
  await assert.rejects(readController(source, options, createReadBudget({ rows: 2 })), /query_budget_exceeded/);
  assert.equal(calls, 1);
  const result = await readController(source, options);
  assert.deepEqual(result.rows.map(row => row.noteId), ["1", "2"]);
  assert.equal(result.fallback, false);
});

test("one project reads only the relevant source", async () => {
  const unused = async () => assert.fail("unneeded read");
  const selected = project => ({ ...options, project: project.path });
  const one = await readController({ queryNotes, loadProjects: unused }, selected(direct));
  const two = await readController({ queryNotes: unused, loadProjects: async () => [direct, outside] }, selected(outside));
  assert.deepEqual(one.rows.map(row => row.noteId), ["1"]);
  assert.deepEqual(two.rows.map(row => row.noteId), ["2"]);
});

test("controller never publishes rows on denied or over-budget requests", async () => {
  for (const message of ["folder_query_refused", "query_budget_exceeded", "index_unavailable"]) {
    const error = new Error(message);
    const denied = async () => { throw error; };
    await assert.rejects(readController({ queryNotes: denied, loadProjects: async () => assert.fail("widened") }, options), e => e === error);
    await assert.rejects(readController({ queryNotes, loadProjects: denied }, options), e => e === error);
  }
  const fallback = { queryNotes: fail("incomplete_properties"), loadProjects: async () => [direct] };
  assert.equal((await readController(fallback, options)).fallback, true);
  await assert.rejects(readController({ ...fallback, loadProjects: async () => null }, options), /index_unavailable/);
  await assert.rejects(readController({ ...fallback, loadProjects: async () => Array(2001).fill(direct) }, options), /query_budget_exceeded/);
  await assert.rejects(readController({ ...fallback, loadProjects: async () => [{ ...direct, noteId: undefined }] }, options));
});

test("invalid selection never widens to the workspace, and ambiguous indexes fail closed", async () => {
  const unused = async () => assert.fail("unneeded read");
  for (const project of ["", "bad/../path.md", "@elsewhere/one.md", ".hidden/one.md"]) {
    await assert.rejects(readController({ queryNotes: unused, loadProjects: unused }, { ...options, project }), TypeError);
  }
  const loadProjects = async () => [outside, { ...outside, path: "new/two.md" }];
  await assert.rejects(readController({ queryNotes, loadProjects }, options), /project_index_unavailable/);
});
