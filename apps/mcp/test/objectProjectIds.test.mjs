// A workspace's project id counter and its projects, answered by the workspace object
// (packages/projects/object/projectIdFacts.js; docs/decisions/app-and-console/project-ids.md, asked for by Dev 2026-12-07).
//
// Sabotage record, each confirmed to fail a case here:
// - Raising the counter with an await between its read and its write (`const v = last(); await null; set(v + 1)`,
//   what a counter kept in a bucket, KV or the gateway amounts to) failed "concurrent asks never share a number":
//   50 asks at once got 1 distinct number.
// - Ignoring `floor` failed "a floor keeps numbers already written by hand from being handed out again".
// - Skipping the `sees` check on `projectIds` failed "a project the reader may not see is never named".
// - Deciding membership by the projects-folder shape again (`projectIdFind` over `projectPlace`) failed "the id is what
//   makes a project: an id'd note outside projects/ is found and listed"; reading a bare number as an id failed it too.
// - Dropping `own(id)` from `projectList` and `projectIdFind` failed "only the workspace's own labels…" (ENG-9 listed,
//   and n 9 found twice); not keeping the label in `projectIdNext` failed its renamed half.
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
  ["areas/finance/budget.md", "---\nid: SUPA-9\n---\n# A project kept in an area, with no status\n", 3],
  ["resources/numbers.md", "---\nid: 42\n---\n# A bare number is not a project id\n", 4],
  ["inbox/ticket.md", "---\nid: ENG-9\n---\n# Another tracker's id\n", 6],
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
  const find = await ws.facts({ ask: "projectIdFind", n: 7, label: "SUPA", roots: ["projects"], ...team });
  assert.deepEqual(find.paths, ["projects/kitchen/overview.md"]);
});

test("projectIdFind matches the number among the workspace's own ids", { skip }, async () => {
  const { ws } = await seeded();
  assert.deepEqual((await ws.facts({ ask: "projectIdFind", n: 7, label: "SUPA", roots: ["projects"], ...owner })).paths, ["projects/kitchen/overview.md"]);
  assert.deepEqual((await ws.facts({ ask: "projectIdFind", n: 8, label: "SUPA", roots: ["projects"], ...owner })).paths, []);
});

test("the id is what makes a project: an id'd note outside projects/ is found and listed", { skip }, async () => {
  const { ws } = await seeded();
  assert.deepEqual((await ws.facts({ ask: "projectIdFind", n: 9, label: "SUPA", ...owner })).paths, ["areas/finance/budget.md"]);
  assert.deepEqual((await ws.facts({ ask: "projectIdFind", n: 42, label: "SUPA", ...owner })).paths, []);
  const listed = await ws.facts({ ask: "projectList", label: "SUPA", ...owner });
  assert.equal(listed.served, true);
  assert.deepEqual(
    listed.projects.map(({ path, id }) => [path, id]),
    [
      ["areas/finance/budget.md", "SUPA-9"],
      ["projects/kitchen/overview.md", "SUPA-7"],
    ],
  );
  // A projects-folder note with no id is not one, whatever its status, until it gets one.
  assert.ok(!listed.projects.some(({ path }) => path === "projects/menu/about.md"));
  assert.ok(listed.projects.every(({ updatedAt }) => Number.isFinite(updatedAt)));
});

test("only the workspace's own labels make a project: the label asked now, and every one its counter handed out under", { skip }, async () => {
  const { ws } = await seeded();
  const ids = async (label) => (await ws.facts({ ask: "projectList", label, ...owner })).projects.map(({ id }) => id).sort();
  assert.deepEqual(await ids("SUPA"), ["SUPA-7", "SUPA-9"]);
  assert.deepEqual((await ws.facts({ ask: "projectIdFind", n: 9, label: "SUPA", ...owner })).paths, ["areas/finance/budget.md"]);
  // The highest own number anywhere, for the backfill's floor; ENG-9 is no own id, and the area's SUPA-9 counts.
  assert.equal((await ws.facts({ ask: "projectIds", roots: ["projects"], label: "SUPA", ...owner })).top, 9);
  // Renamed: numbers handed out under SUPA keep their notes on the List under the new name.
  await ws.facts({ ask: "projectIdNext", label: "SUPA", ...owner });
  assert.deepEqual(await ids("SUPAMEDIA"), ["SUPA-7", "SUPA-9"]);
  // A label nobody here handed out is somebody else's.
  assert.deepEqual(await ids("ENGX"), ["SUPA-7", "SUPA-9"]);
});

test("projectList names only what the reader may see", { skip }, async () => {
  const { ws } = await seeded();
  await ws.bodies.put(`notes/${ID(12)}.md`, "---\nid: SUPA-30\nstatus: to do\n---\n# Private\n");
  assert.ok((await ws.facts({ ask: "projectList", label: "SUPA", ...owner })).projects.some(({ id }) => id === "SUPA-30"));
  assert.ok(!(await ws.facts({ ask: "projectList", label: "SUPA", ...team })).projects.some(({ id }) => id === "SUPA-30"));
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

test("a number a note already holds is passed over, and the counter never goes back", { skip }, async () => {
  const { ws } = await seeded();
  const next = async (floor) => (await ws.facts({ ask: "projectIdNext", floor, label: "SUPA", ...team })).n;
  // SUPA-7 and SUPA-9 are written in notes; ENG-9's label is nobody's here.
  await ws.facts({ ask: "projectIds", ...owner });
  assert.deepEqual([await next(5), await next(), await next(), await next()], [6, 8, 10, 11]);
  // So is one typed right after the last number handed out.
  await ws.bodies.put(`notes/${ID(8)}.md`, "---\nid: SUPA-12\n---\n# Loose, numbered by hand\n");
  await ws.facts({ ask: "projectIds", ...owner });
  assert.equal(await next(), 13);
  // However it was typed.
  await ws.bodies.put(`notes/${ID(8)}.md`, "---\nid: supa-14\n---\n# Loose\n");
  await ws.bodies.put(`notes/${ID(3)}.md`, "---\nid: Supa-15\n---\n# Task\n");
  await ws.facts({ ask: "projectIds", ...owner });
  assert.equal(await next(), 16);
});

test("many numbers typed in a row are passed over a bounded share at a time", { skip }, async () => {
  const { ws } = await seeded();
  for (let n = 1; n <= 40; n++) {
    await ws.rows.put([{ id: `h${n}`, noteId: ID(100 + n), path: `projects/hand-${n}.md`, kind: "file", created: 1, at: 1 }]);
    await ws.bodies.put(`notes/${ID(100 + n)}.md`, `---\nid: SUPA-${n}\nstatus: to do\n---\n# By hand ${n}\n`);
  }
  await ws.facts({ ask: "projectIds", ...owner });
  const next = async () => (await ws.facts({ ask: "projectIdNext", label: "SUPA", ...team })).n;
  assert.deepEqual([await next(), await next(), await next()], [null, 41, 42]);
});

test("a number a note the reader may not see holds too comes with no dates, in a visible note's own spelling", { skip }, async () => {
  const held = [["projects/a/about.md", "SUPA-7", 10], ["projects/b/about.md", "SUPA-7", 20], ["projects/secret/about.md", "Supa-7", 5], ["projects/c/about.md", "SUPA-8", 10], ["projects/secret/two/about.md", "SUPA-8", 5]];
  const ws = workspaceClient({ WORKSPACE_STORE: namespace() }, "ws_held");
  await ws.rows.put(held.map(([path, , created], i) => ({ id: `n${i}`, noteId: ID(i + 1), path, kind: "file", created, at: created })));
  for (const [i, [, id]] of held.entries()) await ws.bodies.put(`notes/${ID(i + 1)}.md`, `---\nid: ${id}\nstatus: to do\n---\n# Note\n`);
  await ws.rules.put(RULES);
  await ws.setHome(HOMES.OBJECT);
  const ask = (scope, audience) => ws.facts({ ask: "projectIds", purpose: "preview", label: "SUPA", roots: ["projects"], scope, groups: [], audience });
  assert.deepEqual((await ask("team", "member")).repeats, [{ id: "SUPA-7", notes: [{ path: "projects/a/about.md", created: null }, { path: "projects/b/about.md", created: null }] }]);
  const all = (await ask("private", "member")).repeats;
  assert.deepEqual(all.map(({ notes }) => notes.map(({ created }) => created).sort((a, b) => a - b)), [[5, 10, 20], [5, 10]]);
});

test("a count asks for many numbers at once: none held, none given twice, and one ask is bounded", { skip }, async () => {
  const { ws } = await seeded();
  await ws.facts({ ask: "projectIds", ...owner });
  const ask = async (fields) => await ws.facts({ ask: "projectIdNext", label: "SUPA", ...team, ...fields });
  // SUPA-7 and SUPA-9 are written in notes.
  const first = await ask({ floor: 5, count: 4 });
  assert.deepEqual([first.n, first.ns], [6, [6, 8, 10, 11]]);
  assert.equal((await ask({})).n, 12);
  assert.equal((await ask({})).ns, undefined, "an ask without a count answers as before");
  const many = await ask({ count: 5_000 });
  assert.deepEqual([many.ns.length, many.ns[0], many.ns.at(-1)], [100, 14, 113]);
  assert.equal((await ask({ count: 0 })).n, 114);
});
