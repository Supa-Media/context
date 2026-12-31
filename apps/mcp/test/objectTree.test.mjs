// The app's whole tree, answered by the workspace's object (`src/workspaceStore/manifest.js` `treePage`, op
// `ws.rows.tree`), through the object's own front door with real rows. Parity with the control plane's
// `syncManifest` is held by `apps/convex/__tests__/workspaceObjectTree.test.ts`; these cases hold the door.
//
// Sabotage (each run alone, reverted): the home check in `serve.js` removed fails "a workspace whose notes are not in
// its object yet is not served"; `judge.sees` removed from `treePage` fails "a team reader is drawn what it may open".
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";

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
        const all = statement.all(...binds);
        return { toArray: () => all };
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
        const store = { sql, objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql) };
        objects.set(id.name, { fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(id.name);
    },
  };
}

const RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [
    { prefix: "1-projects", visibility: "team" },
    { prefix: "1-projects/secret", visibility: "private" },
  ],
  notes: [{ path: "1-projects/held.md", visibility: "private" }, { path: "1-projects/inner/only.md", visibility: "private" }],
};

async function seeded({ home = "object" } = {}) {
  const ws = workspaceClient({ WORKSPACE_STORE: namespace() }, "ws_tree");
  await ws.rows.put([
    { id: "n1", path: "1-projects/open.md", kind: "file", etag: "e1", size: 11, uploaded: 1000, at: 10 },
    { id: "n2", path: "1-projects/held.md", kind: "file", etag: "e2", at: 10 },
    { id: "n3", path: "1-projects/secret/plan.md", kind: "file", etag: "e3", at: 10 },
    { id: "n4", path: "1-projects/inner/only.md", kind: "file", etag: "e4", at: 10 },
    { id: "n5", path: "2-areas/mine.md", kind: "file", etag: "e5", at: 10 },
    { id: "n6", path: ".context/plumbing.json", kind: "file", etag: "e6", at: 10 },
    { id: "n7", path: "privacy.md", kind: "file", etag: "e7", at: 10 },
  ]);
  await ws.rules.put(RULES);
  await ws.setHome(home);
  return ws;
}

test("a team reader is drawn what it may open, with what the tree draws, and the folders a listing would show", { skip }, async () => {
  const ws = await seeded();
  const page = await ws.rows.tree({ scope: "team" });
  assert.equal(page.served, true);
  assert.deepEqual(page.entries, [{ path: "1-projects/open.md", etag: "e1", size: 11, updatedAt: 1000, visibility: "team", inherited: "team", exception: false, readOnly: false }]);
  // `1-projects/inner` holds only a private note, and is still drawn, empty, as a listing draws it.
  assert.deepEqual(page.folders.map((folder) => folder.path).sort(), ["", "1-projects", "1-projects/inner"]);
  assert.equal(page.cursor, null);
});

test("an owner is drawn every note but the rules file and plumbing, an exception marked", { skip }, async () => {
  const ws = await seeded();
  const page = await ws.rows.tree({ scope: "private" });
  assert.deepEqual(page.entries.map((entry) => entry.path), ["1-projects/held.md", "1-projects/inner/only.md", "1-projects/open.md", "1-projects/secret/plan.md", "2-areas/mine.md"]);
  assert.deepEqual(page.entries[0], { path: "1-projects/held.md", etag: "e2", visibility: "private", inherited: "team", exception: true, readOnly: false });
  assert.ok(!page.folders.some((folder) => folder.path.startsWith(".")));
});

test("a workspace whose notes are not in its object yet is not served", { skip }, async () => {
  for (const home of ["bucket", "dual"]) {
    const ws = await seeded({ home });
    assert.deepEqual(await ws.rows.tree({ scope: "private" }), { served: false });
  }
});

test("a guest with no guest rules held is not served", { skip }, async () => {
  const ws = await seeded();
  assert.deepEqual(await ws.rows.tree({ scope: "team", groups: ["@@guest"], audience: "guest" }), { served: false });
});

test("a guest's folder is listed by the guest's rules, never a member's", { skip }, async () => {
  const ws = await seeded();
  await ws.rules.put({ ...RULES, folders: [], notes: [{ path: "1-projects/open.md", visibility: "@everyone" }] }, "guest");
  const guest = { scope: "team", audience: "guest", groups: ["@#reads-as-guest", "@everyone"], folder: "1-projects" };
  assert.deepEqual((await ws.rows.tree(guest)).listing.entries.map((row) => row.path), ["1-projects/open.md"]);
  await ws.rules.put({ ...RULES, folders: [], notes: [] }, "guest");
  assert.deepEqual((await ws.rows.tree(guest)).listing.entries, []);
});

test("one folder uses the live member, never a revoked member's previous clearance", { skip }, async () => {
  const ws = await seeded();
  const read = { scope: "team", userId: "member", folder: "1-projects" };
  const answer = await ws.rows.tree(read);
  assert.deepEqual(answer.listing.entries.map(row => row.path), ["1-projects/open.md"]);
  assert.equal((await ws.rows.tree({ ...read, folder: "" })).listing.path, "");
  await ws.rows.put([{ id: "root1", path: "1-projects", kind: "folder", at: 14 }]);
  // A built-in folder's default name is carried to the folder doing the job, never to one this reader may not see.
  const carried = await ws.rows.tree({ ...read, folder: "projects" });
  assert.deepEqual([carried.listing.path, carried.carriedFrom, carried.listing.entries.length], ["1-projects", "projects", 1]);
  await ws.rows.put([{ id: "root2", path: "2-areas", kind: "folder", at: 14 }]);
  const hidden = await ws.rows.tree({ ...read, folder: "areas" });
  assert.deepEqual([hidden.listing.path, hidden.carriedFrom, hidden.listing.entries], ["areas", undefined, []]);
  await ws.members.setHome("object");
  assert.deepEqual(await ws.rows.tree({ ...read, scope: "private" }), { served: false, denied: true });
});

test("a sorted parent does not distinguish a private child from a missing sibling", { skip }, async () => {
  const ws = await seeded();
  await ws.rows.put([
    { id: "root1", path: "1-projects", kind: "folder", sort: "name-desc", at: 14 },
    { id: "inner1", path: "1-projects/inner", kind: "folder", at: 14 },
    { id: "private1", path: "1-projects/secret", kind: "folder", at: 14 },
  ]);
  const read = async name => (await ws.rows.tree({ scope: "team", userId: "member", folder: "1-projects/" + name })).listing;
  assert.equal((await read("inner")).sort, "name-desc");
  const absent = await read("absent");
  assert.equal(JSON.stringify(await read("secret")), JSON.stringify(absent).replace("absent", "secret"));
});
