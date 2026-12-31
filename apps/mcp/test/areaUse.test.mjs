// SUPA-553: how much of Areas a workspace uses, in numbers (`src/workspaceStore/areaUse.js`).
//
// Sabotage: the window dropped from the query → the old run counts too; the bots' folder let in → a card counts as an area.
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

/** Each object's own database, to lay a routine's last run in. */
const made = new Map();
function namespace() {
  const objects = new Map();
  return {
    idFromName: (name) => ({ name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const kept = texObjects(sql);
        made.set(id.name, sql);
        const store = { objects: kept, rows: workspaceRows(sql), members: workspaceMembers(sql), facts: workspaceFacts(sql, kept) };
        objects.set(id.name, { fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(id.name);
    },
  };
}

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const DAY = 24 * 60 * 60 * 1000;
const note = (lines) => `---\n${lines}\n---\n# Hush\n\nSecret words.\n`;
const ASK = { ask: "areaUse", scope: "private", groups: [], audience: "member" };

/** A workspace of these notes under its Areas folder, and what it answers. */
async function use(name, notes, runs = [], home = HOMES.OBJECT) {
  const ws = workspaceClient({ WORKSPACE_STORE: namespace() }, name);
  await ws.rows.put([
    ...(notes === null ? [] : [{ id: "root", noteId: null, path: "areas", kind: "folder", role: "areas", created: 1, at: 1 }]),
    ...Object.keys(notes ?? {}).map((path, i) => ({ id: `n${i}`, noteId: ID(i + 1), path, kind: "file", created: 1, at: 1 })),
  ]);
  await ws.rules.put({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "private" }], notes: [] });
  for (const [i, text] of Object.values(notes ?? {}).entries()) await ws.bodies.put(`notes/${ID(i + 1)}.md`, text);
  await ws.setHome(home);
  const sql = made.get(`workspace:${name}`);
  if (runs.length > 0) sql.exec("CREATE TABLE ws_area_routines (path TEXT PRIMARY KEY, last_at INTEGER, last_outcome TEXT)");
  for (const [path, at, outcome] of runs) sql.exec("INSERT INTO ws_area_routines VALUES (?, ?, ?)", path, at, outcome);
  return await ws.facts(ASK);
}

test("areas, owners, goals and due routines are counted, and no name or word is answered", { skip }, async () => {
  const answer = await use("ws_used", {
    "areas/about.md": note("owner: '@ada'\nmetric: Everything"),
    "areas/ops/about.md": note("owner: '@ada'\nmetric: Hush rate · target 3"),
    "areas/ops/deep/about.md": note("metrics:\n  - Quiet days"),
    "areas/ops/deep/plan.md": note("owner: '@ada'"),
    "areas/ops/files/about.md": note("target: 4"),
    "areas/off/about.md": note("area: false\nowner: '@ada'"),
    "areas/mail/about.md": note("owner: '@ada'"),
    "areas/plain/about.md": "# Hush\n",
    "areas/blank/about.md": note("owner:\nmetrics: []"),
    "areas/bots/ada/orbit/about.md": note("owner: '@ada'"),
    "areas/people/ada/about.md": note("owner: '@ada'"),
    "projects/x/about.md": note("owner: '@ada'"),
  }, [
    ["areas/ops/routines/daily/a.md", Date.now() - DAY, "sent"],
    ["areas/ops/routines/daily/old.md", Date.now() - 31 * DAY, "sent"],
    ["areas/ops/routines/daily/held.md", Date.now() - DAY, "held"],
    ["areas/ops/routines/daily/nobody.md", Date.now() - DAY, "no_bot"],
    ["areas/ops/routines/daily/new.md", null, null],
    ["organization/positions/cto/routines/daily/b.md", Date.now() - DAY, "sent"],
  ]);
  assert.deepEqual(answer, { served: true, folder: true, areas: 4, owned: 1, measured: 2, routines: 5, due: 2, unread: 0 });
});

test("a workspace with no Areas folder, and one that never kept a routine", { skip }, async () => {
  const zero = { served: true, areas: 0, owned: 0, measured: 0, routines: 0, due: 0, unread: 0 };
  assert.deepEqual(await use("ws_none", null), { ...zero, folder: false });
  assert.deepEqual(await use("ws_empty", { "areas/about.md": "# Areas\n" }), { ...zero, folder: true });
});

test("notes that don't live in the object yet are not counted as nothing", { skip }, async () => {
  assert.equal((await use("ws_bucket", {}, [], HOMES.DUAL)).served, false);
});
