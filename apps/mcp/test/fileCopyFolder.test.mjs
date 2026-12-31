// Copy and Duplicate of a folder, asked as the app asks (`POST /files/copy`, `/files/duplicate`) of the gateway's front
// door, against a workspace object holding the notes, their access and their rows. Proves: every note lands at its new
// name with its own text; a subfolder and a note held back in the original are held back in the copy, by settings of
// their own that outlast the wait for them; the original is as it was; and the control plane, which answers nobody here,
// is not needed.
//
// Sabotage, confirmed to fail here: `ws.write.adopt` without `takePending` for the folders it makes, `copyPlan.js`
// closing no folder, and `land` closing no file.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { SCOPE_PRIVATE, SCOPE_READ, SCOPE_WRITE } from "../src/session.js";
import { idKeyFor } from "../src/store/noteIdKeys.js";
import { keepRules } from "../src/workspaceStore/accessWrite.js";
import { frontDoorWorld, liveAt, post, skip } from "./frontDoorWorld.mjs";

// The bucket behind the object is empty and the control plane is not there.
const realFetch = globalThis.fetch;
before(() => { globalThis.fetch = async () => new Response("", { status: 404 }); });
after(() => { globalThis.fetch = realFetch; });

const TEXTS = {
  "projects/set/plain.md": "# Plain\n",
  "projects/set/held.md": "# Held back\n",
  "projects/set/in/deep.md": "# Deep\n",
  "projects/set/in/further/last.md": "# Last\n",
};
const idOf = (n) => `0190aaaa-0000-7000-8000-${String(n).padStart(12, "0")}`;
const FOLDERS = ["projects", "projects/set", "projects/set/in", "projects/set/in/further"];

async function world(texts = TEXTS, closed = ["projects/set/held.md"]) {
  const files = Object.entries(texts).map(([path, text], n) => ({ path, text, noteId: idOf(n + 100), key: idKeyFor(idOf(n + 100), path) }));
  const rules = {
    etag: "m.1",
    accessVersion: 1,
    folders: [{ prefix: "projects", visibility: "team" }, { prefix: "projects/set/in", visibility: "private" }],
    notes: closed.map((path) => ({ path, visibility: "private" })),
  };
  const w = await frontDoorWorld({
    rules,
    backfilled: true,
    scopes: [SCOPE_READ, SCOPE_WRITE, SCOPE_PRIVATE],
    rows: [
      ...FOLDERS.map((path, n) => ({ id: idOf(n + 1), path, kind: "folder", at: 1 })),
      ...files.map(({ path, noteId, key }) => ({ id: `row-${noteId}`, path, kind: "file", at: 2, storageKey: key, noteId, etag: `e-${noteId}` })),
    ],
    bodies: files.map(({ key, text }) => [key, text]),
  });
  const access = {
    version: 2,
    pending: [],
    accounts: false,
    sealsChats: false,
    moving: 0,
    rows: [
      { token: idOf(1), kind: "folder", path: "projects", base: "team", grantees: [] },
      { token: idOf(3), kind: "folder", path: "projects/set/in", base: "private", grantees: [] },
      ...files.filter(({ path }) => closed.includes(path)).map(({ path, noteId }) => ({ token: noteId, kind: "file", path, base: "private", grantees: [] })),
    ],
  };
  const { store } = w.object;
  store.access.put(access);
  store.access.recordParity({ version: 2, audiences: { member: { equal: true }, guest: { equal: true } } }, 1);
  keepRules({ access: store.access, rows: store.rows, now: Date.now() }, 2);
  return w;
}

const textAt = async (w, path) => {
  const row = liveAt(w, path);
  return row === null ? null : await (await w.client.bodies.get(row.storageKey)).text();
};
/** What the team is judged by, an hour and a half on: a setting still waiting for its row would be gone by then. */
const later = (w) => w.object.store.access.render("member", undefined, Date.now() + 90 * 60 * 1000);

test("a copied folder has every note, holds back what the original does, and leaves the original as it was", { skip }, async () => {
  const w = await world();
  const response = await post(w, "/files/copy", { from: "projects/set", to: "projects/new/set 2" });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(body, { kind: "moved", from: "projects/set", to: "projects/new/set 2", paths: Object.keys(TEXTS).sort().map((path) => path.replace("projects/set", "projects/new/set 2")) });
  for (const [path, text] of Object.entries(TEXTS)) {
    assert.equal(await textAt(w, path.replace("projects/set", "projects/new/set 2")), text);
    assert.equal(await textAt(w, path), text);
  }
  const rules = later(w);
  assert.deepEqual(rules.folders.filter(({ prefix }) => prefix.startsWith("projects/new")), [{ prefix: "projects/new/set 2/in", visibility: "private" }]);
  assert.deepEqual(rules.notes.map(({ path }) => path).sort(), ["projects/new/set 2/held.md", "projects/set/held.md"]);
  assert.deepEqual(w.object.store.access.set().pending, []);
});

test("a duplicated folder lands beside it, and one with more held back than can wait at once is copied whole", { skip }, async () => {
  const many = Object.fromEntries(Array.from({ length: 130 }, (_, n) => [`projects/set/${n}.md`, `# ${n}\n`]));
  const w = await world(many, Object.keys(many));
  const response = await post(w, "/files/duplicate", { path: "projects/set" });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.to, "projects/set copy");
  assert.equal(body.paths.length, 130);
  assert.equal(later(w).notes.filter(({ path }) => path.startsWith("projects/set copy/")).length, 130);
});

test("a copy into a folder in the way, or of what is not there, makes nothing", { skip }, async () => {
  const w = await world();
  const rows = w.object.store.sql.exec("SELECT path FROM ws_rows WHERE gone = 0").toArray();
  assert.equal((await post(w, "/files/copy", { from: "projects/set/in", to: "projects/set" })).status, 409);
  assert.equal((await post(w, "/files/copy", { from: "projects/none", to: "projects/some" })).status, 404);
  assert.deepEqual(w.object.store.sql.exec("SELECT path FROM ws_rows WHERE gone = 0").toArray(), rows);
});
