// A workspace's project id counter and its projects, answered by the workspace object
// (src/workspaceStore/projectIdFacts.js; docs/decisions/app-and-console/project-ids.md, asked for by Dev 2026-12-07).
//
// Sabotage record, each confirmed to fail a case here:
// - Raising the counter with an await between its read and its write (`const v = last(); await null; set(v + 1)`,
//   what a counter kept in a bucket, KV or the gateway amounts to) failed "concurrent asks never share a number":
//   50 asks at once got 1 distinct number.
// - Ignoring `floor` failed "a floor keeps numbers already written by hand from being handed out again".
// - Skipping the `sees` check on `projectIds` failed "a project the reader may not see is never named".
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

function namespace() {
  const objects = new Map();
  return {
    idFromName: (name) => ({ name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const kept = texObjects(sql);
        const store = { objects: kept, rows: workspaceRows(sql), members: workspaceMembers(sql), facts: workspaceFacts(sql, kept) };
        objects.set(id.name, { fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(id.name);
    },
  };
}

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }, { prefix: "projects/secret", visibility: "private" }, { prefix: "archive", visibility: "team" }], notes: [] };
// [path, text, created]
const NOTES = [
  ["projects/menu/about.md", "---\nstatus: in progress\n---\n# Menu\n", 300],
  ["projects/menu/README.md", "# Second front note\n", 50],
  ["projects/menu/task.md", "---\nstatus: to do\n---\n# A task, not a project\n", 10],
  ["projects/kitchen/overview.md", "---\nid: SUPA-7\n---\n# Kitchen\n", 200],
  ["projects/kitchen/oven/about.md", "---\nstatus: to do\n---\n# Oven, a sub-project\n", 250],
  ["projects/kitchen/notes/about.md", "# Not a sub-project: no status\n", 260],
  ["projects/quick.md", "---\nstatus: done\n---\n# Single-file project\n", 100],
  ["projects/loose.md", "# No status, no project\n", 90],
  ["projects/backlog/parked.md", "---\nstatus: backlog\n---\n# Parked\n", 150],
  ["projects/_templates/brief/about.md", "---\nstatus: to do\n---\n# Template\n", 5],
  ["archive/projects/old/about.md", "---\nstatus: done\n---\n# Old\n", 1],
  ["projects/secret/about.md", "---\nstatus: to do\n---\n# Private\n", 400],
  ["areas/finance/about.md", "---\nstatus: on\n---\n# Not under projects\n", 2],
];

async function seeded({ home = HOMES.OBJECT, workspaceId = "ws_one" } = {}) {
  const env = { WORKSPACE_STORE: namespace() };
  const ws = workspaceClient(env, workspaceId);
  await ws.rows.put(NOTES.map(([path, , created], i) => ({ id: `n${i}`, noteId: ID(i + 1), path, kind: "file", created, at: created })));
  await ws.rules.put(RULES);
  for (let i = 0; i < NOTES.length; i++) await ws.bodies.put(`notes/${ID(i + 1)}.md`, NOTES[i][1]);
  await ws.setHome(home);
  return { env, ws };
}

const team = { scope: "team", groups: [], audience: "member" };
const owner = { scope: "private", groups: [], audience: "member" };

test("concurrent asks never share a number", { skip }, async () => {
  const { ws } = await seeded();
  const answers = await Promise.all(Array.from({ length: 50 }, () => ws.facts({ ask: "projectIdNext", ...team })));
  const numbers = answers.map((answer) => answer.n);
  assert.equal(new Set(numbers).size, 50);
  assert.deepEqual([...numbers].sort((a, b) => a - b), Array.from({ length: 50 }, (_, i) => i + 1));
  assert.equal((await ws.facts({ ask: "projectIdNext", ...team })).n, 51);
});

test("each workspace has a counter of its own", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const one = workspaceClient(env, "ws_one");
  const two = workspaceClient(env, "ws_two");
  for (const ws of [one, two]) {
    await ws.rows.put([]);
    await ws.rules.put(RULES);
    await ws.setHome(HOMES.OBJECT);
  }
  assert.equal((await one.facts({ ask: "projectIdNext", ...team })).n, 1);
  assert.equal((await one.facts({ ask: "projectIdNext", ...team })).n, 2);
  assert.equal((await two.facts({ ask: "projectIdNext", ...team })).n, 1);
});

test("a floor keeps numbers already written by hand from being handed out again", { skip }, async () => {
  const { ws } = await seeded();
  assert.equal((await ws.facts({ ask: "projectIdNext", floor: 7, ...team })).n, 8);
  assert.equal((await ws.facts({ ask: "projectIdNext", ...team })).n, 9);
  // A floor below the counter changes nothing.
  assert.equal((await ws.facts({ ask: "projectIdNext", floor: 3, ...team })).n, 10);
});

test("projectIds: every project oldest first, archive included, tasks and templates left out", { skip }, async () => {
  const { ws } = await seeded();
  const answer = await ws.facts({ ask: "projectIds", roots: ["projects"], ...owner });
  assert.equal(answer.served, true);
  assert.deepEqual(answer.projects, [
    { path: "archive/projects/old/about.md", created: 1, id: null },
    { path: "projects/quick.md", created: 100, id: null },
    { path: "projects/backlog/parked.md", created: 150, id: null },
    { path: "projects/kitchen/overview.md", created: 200, id: "SUPA-7" },
    { path: "projects/kitchen/oven/about.md", created: 250, id: null },
    { path: "projects/menu/about.md", created: 300, id: null },
    { path: "projects/secret/about.md", created: 400, id: null },
  ]);
  assert.equal(answer.last, 0);
});

test("a project the reader may not see is never named", { skip }, async () => {
  const { ws } = await seeded();
  const answer = await ws.facts({ ask: "projectIds", roots: ["projects"], ...team });
  assert.ok(!answer.projects.some((project) => project.path.includes("secret")));
  const find = await ws.facts({ ask: "projectIdFind", n: 7, roots: ["projects"], ...team });
  assert.deepEqual(find.paths, ["projects/kitchen/overview.md"]);
});

test("projectIdFind matches the number under any prefix", { skip }, async () => {
  const { ws } = await seeded();
  assert.deepEqual((await ws.facts({ ask: "projectIdFind", n: 7, roots: ["projects"], ...owner })).paths, ["projects/kitchen/overview.md"]);
  assert.deepEqual((await ws.facts({ ask: "projectIdFind", n: 8, roots: ["projects"], ...owner })).paths, []);
});

test("project id asks are not served before the notes live in the object", { skip }, async () => {
  const { ws } = await seeded({ home: HOMES.BUCKET });
  assert.equal((await ws.facts({ ask: "projectIdNext", ...team })).served, false);
  assert.equal((await ws.facts({ ask: "projectIds", ...owner })).served, false);
});

test("twenty projects created at once through write_note's stamp get twenty different ids", { skip }, async () => {
  const { projectIdForWrite } = await import("../src/projects/projectIds.js");
  const { ws } = await seeded();
  const store = {
    actor: { workspaceSlug: "supa", workspaceId: "ws_one" },
    async objectFacts(request) {
      const answer = await ws.facts({ ...request, ...owner });
      return answer?.served ? answer : null;
    },
  };
  const texts = await Promise.all(
    Array.from({ length: 20 }, (_, i) => projectIdForWrite(store, `projects/new-${i}/about.md`, `---\nstatus: to do\n---\n# New ${i}\n`, null)),
  );
  const ids = texts.map((text) => /\nid: (SUPA-\d+)\n/.exec(text)?.[1]);
  assert.ok(ids.every((id) => typeof id === "string"));
  assert.equal(new Set(ids).size, 20);
});
