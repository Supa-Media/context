// Copy and Duplicate of a folder, asked as the app asks (`POST /files/copy`, `/files/duplicate`) of the gateway's front
// door, against a workspace object holding the notes, their access and their rows. Proves: every note lands at its new
// name with its own text; a subfolder and a note held back in the original are held back in the copy, by settings of
// their own that outlast the wait for them; the original is as it was; and the control plane, which answers nobody here,
// is not needed.
//
// Sabotage, confirmed to fail here: `ws.write.adopt` without `takePending` for the folders it makes, `copyPlan.js`
// closing no folder, `land` closing no file, a file put without its type, and a setting left waiting relied on (`lasting`
// in the plan and `late` in `adopt`, both gone).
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

test("a picture and a PDF are stored as what they are, never as Markdown", { skip }, async () => {
  const w = await world({ "projects/a.png": "PNG", "projects/b.pdf": "PDF" }, []);
  const outside = globalThis.fetch;
  const puts = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "PUT") {
      puts.push([new URL(request.url).pathname.split(".").at(-1), request.headers.get("content-type")]);
      return new Response("", { status: 200, headers: { etag: '"e"' } });
    }
    // The original's bytes, as the bucket holds them.
    const type = request.url.includes(".png") ? "image/png" : request.url.includes(".pdf") ? "application/pdf" : null;
    return type === null ? new Response("", { status: 404 }) : new Response("bytes", { headers: { etag: '"o"', "content-type": type } });
  };
  try {
    for (const path of ["projects/a.png", "projects/b.pdf"]) assert.equal((await post(w, "/files/duplicate", { path })).status, 200, path);
  } finally {
    globalThis.fetch = outside;
  }
  assert.deepEqual(puts.filter(([end]) => end === "png" || end === "pdf"), [["png", "image/png"], ["pdf", "application/octet-stream"]]);
});

test("a private copy that stopped before its text landed is private when it is made again, however much later", { skip }, async () => {
  for (const [from, to, note] of [
    ["projects/set/held.md", "projects/held 2.md", "projects/held 2.md"],
    ["projects/set/in", "projects/in 2", "projects/in 2/deep.md"],
  ]) {
    const w = await world();
    const { rows } = w.object.store;
    const { byNoteId } = rows;
    rows.byNoteId = () => { throw new Error("the object stopped"); };
    assert.equal((await post(w, "/files/copy", { from, to })).status, 503);
    rows.byNoteId = byNoteId;
    assert.equal(w.object.store.access.set().pending.length, 1, "closed, and still waiting for what never landed");
    assert.equal(liveAt(w, note), null);
    // An hour and more goes by: the setting has run out, and the rules last rendered still show it.
    const { access } = w.object.store;
    const set = access.set();
    access.amend({ rows: set.rows, pending: set.pending.map((entry) => ({ ...entry, at: entry.at - 61 * 60 * 1000 })) });
    assert.equal((await post(w, "/files/copy", { from, to })).status, 200);
    const rules = later(w);
    assert.ok([...rules.folders.map(({ prefix }) => prefix), ...rules.notes.map(({ path }) => path)].includes(to), `${to} keeps a setting of its own`);
  }
});
