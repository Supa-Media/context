// The control plane's tree listing (`ws.rows.files`) is the largest load on a busy workspace object: tens of
// thousands of pages a day, each re-stamping and re-reading every row (gateway object overload, 2026-12-09). Where
// `CONTEXT_BATCH_READS` covers the workspace, a page asked again with nothing written since is answered from memory
// (`workspaceStore/treeFilesCache.js`); any write moves SQLite's change count and the next page is built afresh.
// Sabotage: make `listing` return a kept entry without comparing its change count → "a renamed row is listed at
// its new path at once", "a new rule ..." and "a stamped body ..." fail. Drop the `batchReadsCover` check → "off
// unless the flag covers this workspace" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { texObjects } from "../src/texStore/objects.js";
import { texBucket } from "../src/texStore/wire.js";
import { R2Store } from "../src/store/r2.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { treeFilesCache, TREE_PAGES_KEPT } from "../src/workspaceStore/treeFilesCache.js";
import { durableSqlite } from "./durableSqlite.mjs";

const NOTE_ID = "0199a000-0000-7000-8000-000000000001";
const KEY = `notes/${NOTE_ID}.md`;
const RULES = { accessVersion: 1, folders: [{ prefix: "plans/", visibility: "private" }], notes: [] };

async function treeObject({ flag = "@supa", slug = "supa" } = {}) {
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, objects: texObjects(sql), rows: workspaceRows(sql), members: { getMeta: () => (slug === null ? null : { slug, kind: "shared" }) } };
  store.treeFiles = treeFilesCache({ env: { CONTEXT_BATCH_READS: flag } });
  store.rows.pinWorkspace("ws");
  store.rows.put([
    { id: "row-1", noteId: NOTE_ID, path: "plans/a.md", kind: "file", at: 1, storageKey: KEY },
    { id: "row-2", path: "plans", kind: "folder", at: 1 },
  ]);
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  const stub = { fetch: (request) => serveWorkspaceStore(store, request) };
  const bodies = new R2Store(texBucket(stub));
  await bodies.put(KEY, "# A\n\nthe plan\n");
  let builds = 0;
  const filesPage = store.rows.filesPage.bind(store.rows);
  store.rows.filesPage = (fields) => {
    builds += 1;
    return filesPage(fields);
  };
  const ask = async (op, fields = {}) =>
    await (await stub.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ ...fields, workspaceId: "ws" }) }))).json();
  return { store, bodies, ask, builds: () => builds };
}

test("the same page asked twice with nothing written between is built once", async () => {
  const { ask, builds } = await treeObject();
  const first = await ask("ws.rows.files", { audience: "member" });
  const second = await ask("ws.rows.files", { audience: "member" });
  assert.equal(first.served, true);
  assert.deepEqual(second, first);
  assert.equal(builds(), 1);
  // Another page is its own entry.
  await ask("ws.rows.files", { audience: "member", root: "plans" });
  assert.equal(builds(), 2);
});

test("a renamed row is listed at its new path at once", async () => {
  const { store, ask } = await treeObject();
  await ask("ws.rows.files", { audience: "member" });
  store.rows.put([{ id: "row-1", noteId: NOTE_ID, path: "plans/b.md", kind: "file", at: Date.now() + 60_000, storageKey: KEY }]);
  const page = await ask("ws.rows.files", { audience: "member" });
  assert.deepEqual(page.rows.map((row) => row.path), ["plans/b.md"]);
});

test("a new rule is listed at once", async () => {
  const { store, ask } = await treeObject();
  const before = await ask("ws.rows.files", { audience: "member" });
  assert.equal(before.rules, null);
  store.rows.putRules(RULES, "member");
  const after = await ask("ws.rows.files", { audience: "member" });
  assert.deepEqual(after.rules, RULES);
});

test("a stamped body is listed with its new version at once", async () => {
  const { bodies, ask } = await treeObject();
  await ask("ws.rows.files", { audience: "member" });
  await bodies.put(KEY, "# A\n\nthe plan, changed\n");
  const page = await ask("ws.rows.files", { audience: "member" });
  assert.equal(page.rows[0].etag, (await bodies.get(KEY)).etag);
});

test("off unless the flag covers this workspace", async () => {
  for (const setup of [{ flag: "" }, { flag: "@alice" }, { flag: "@supa", slug: null }]) {
    const { ask, builds } = await treeObject(setup);
    await ask("ws.rows.files", { audience: "member" });
    await ask("ws.rows.files", { audience: "member" });
    assert.equal(builds(), 2, JSON.stringify(setup));
  }
  const { ask, builds } = await treeObject({ flag: "on", slug: "anyone" });
  await ask("ws.rows.files", { audience: "member" });
  await ask("ws.rows.files", { audience: "member" });
  assert.equal(builds(), 1);
});

test("a change count that cannot be read keeps nothing", async () => {
  const { store, ask, builds } = await treeObject();
  const exec = store.sql.exec.bind(store.sql);
  store.sql.exec = (query, ...binds) => {
    if (/total_changes/.test(query)) throw new Error("not allowed");
    return exec(query, ...binds);
  };
  await ask("ws.rows.files", { audience: "member" });
  await ask("ws.rows.files", { audience: "member" });
  assert.equal(builds(), 2);
});

test("it keeps a bounded number of pages", async () => {
  const { store, ask } = await treeObject();
  for (let index = 0; index < TREE_PAGES_KEPT + 5; index += 1) await ask("ws.rows.files", { audience: "member", after: `a${index}` });
  assert.equal(store.treeFiles.stats().pages, TREE_PAGES_KEPT);
});
