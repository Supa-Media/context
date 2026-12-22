// SUPA-281: the workspace object's permanent position counter (positionNext).
//
// Sabotage record: dropping the archive scan failed the first test (n 4, a retired number reused); counting any
// note's pos: line, not only position notes, failed it too (n 41).
// positionHeld: dropping the asker's own path from the scan failed "not the note's own"; dropping the archive scan
// failed "archived included".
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
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "organization", visibility: "team" }, { prefix: "archive", visibility: "team" }], notes: [] };
const NOTES = [
  ["organization/positions/cto/about.md", "---\npos: pos-3\n---\n# CTO\n", 1],
  ["organization/positions/forge/about.md", "---\nkind: seat\n---\n# Forge, no number\n", 2],
  ["archive/organization/positions/old/about.md", "---\npos: pos-9\n---\n# Retired\n", 3],
  ["projects/x/about.md", "---\npos: pos-40\n---\n# Not a position\n", 4],
];
async function seeded() {
  const env = { WORKSPACE_STORE: namespace() };
  const ws = workspaceClient(env, "ws_pos");
  await ws.rows.put(NOTES.map(([path, , created], i) => ({ id: `n${i}`, noteId: ID(i + 1), path, kind: "file", created, at: created })));
  await ws.rules.put(RULES);
  for (let i = 0; i < NOTES.length; i++) await ws.bodies.put(`notes/${ID(i + 1)}.md`, NOTES[i][1]);
  await ws.setHome(HOMES.OBJECT);
  return ws;
}
const team = { scope: "team", groups: [], audience: "member" };

test("positionNext is above every position number, archived included, and ignores other notes", { skip }, async () => {
  const ws = await seeded();
  assert.equal((await ws.facts({ ask: "positionNext", ...team })).n, 10);
});

test("concurrent positionNext asks never share a number, and the counter never goes back", { skip }, async () => {
  const ws = await seeded();
  const numbers = (await Promise.all(Array.from({ length: 30 }, () => ws.facts({ ask: "positionNext", ...team })))).map((a) => a.n);
  assert.equal(new Set(numbers).size, 30);
  assert.equal(Math.min(...numbers), 10);
  assert.equal((await ws.facts({ ask: "positionNext", ...team })).n, 40);
});

test("positionHeld: a number another position note holds, archived included, but not the note's own", { skip }, async () => {
  const ws = await seeded();
  const held = async (id, path) => (await ws.facts({ ask: "positionHeld", id, path, ...team })).held;
  assert.equal(await held("pos-3", "organization/positions/copy/about.md"), true);
  assert.equal(await held("pos-9", "organization/positions/copy/about.md"), true);
  assert.equal(await held("pos-3", "organization/positions/cto/about.md"), false);
  assert.equal(await held("pos-11", "organization/positions/copy/about.md"), false); // free: reserved by the ask
  assert.equal(await held("pos-40", "organization/positions/copy/about.md"), false);
  assert.equal(await held("not a number", "organization/positions/copy/about.md"), false);
});

test("a hand-typed number and a counter ask racing for the same number never both get it", { skip }, async () => {
  for (const typedFirst of [true, false]) {
    const ws = await seeded();
    const typed = () => ws.facts({ ask: "positionHeld", id: "pos-10", path: "organization/positions/new/about.md", ...team });
    const next = () => ws.facts({ ask: "positionNext", ...team });
    const [a, b] = typedFirst ? [await typed(), await next()] : [await next(), await typed()];
    const [held, n] = typedFirst ? [a.held, b.n] : [b.held, a.n];
    // Either the typed number is refused (the counter had it) or the counter moved past it: never both 10.
    assert.ok(held === true || n > 10, `typedFirst ${typedFirst}: held ${held}, next ${n}`);
    assert.ok(!(held === false && n === 10));
    // Once reserved, the same typed number from another position is held.
    const again = await ws.facts({ ask: "positionHeld", id: "pos-10", path: "organization/positions/other/about.md", ...team });
    assert.equal(again.held, true);
  }
});
