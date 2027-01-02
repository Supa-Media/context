// Folder icons and a workspace's own emoji, owned by its object (src/workspaceStore/looksRows.js), carried along with a
// move from the gateway (src/controlPlane/changeReporters.js), and the icons file written behind (looksFile.js).
//
// Sabotage, each confirmed to fail a case here: let a second carry through (a removed icon comes back); answer looks
// before home is `object`; take any leaf for an emoji (a pasted picture is reachable by name); skip the control plane
// while nothing is carried (a move loses its icon); mark the file written at the newest version instead of the one
// written (a change that landed meanwhile is never filed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceLooks } from "../src/workspaceStore/looksRows.js";
import { fileIcons } from "../src/workspaceStore/looksFile.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";
import { attachChangeReporters, attachSmallData } from "../src/controlPlane/changeReporters.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { FOLDER_ICONS_KEY, parseFolderIcons, remapIcons } from "../../../packages/shared/src/folderIcons.cjs";

import { durableSqlite } from "./durableSqlite.mjs";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const WORKSPACE = "ws_fake_looks";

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

async function world({ home = HOMES.OBJECT } = {}) {
  const objects = new Map();
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => ({ name }),
      get(id) {
        if (!objects.has(id.name)) {
          const sql = durableSql();
          const store = { objects: texObjects(sql), rows: workspaceRows(sql), looks: workspaceLooks(sql) };
          objects.set(id.name, { fetch: (request) => serveWorkspaceStore(store, request) });
        }
        return objects.get(id.name);
      },
    },
  };
  const client = workspaceClient(env, WORKSPACE);
  if (home !== null) await client.setHome(home);
  return { env, client };
}

function bucket() {
  const files = new Map();
  return { files, put: async (key, text) => void files.set(key, text) };
}

/** A gateway's store with the hooks on, and what it told the control plane. */
function hooked(env, store = bucket()) {
  const told = [];
  const deferred = [];
  attachSmallData(store, WORKSPACE, { recordMoved: async (_id, moved) => void told.push(moved) }, undefined, env);
  store.defer = (work) => void deferred.push(work);
  return { store, told, settled: () => Promise.all(deferred) };
}

test("nothing is held until the control plane's rows are carried, once", async () => {
  const { client } = await world();
  assert.deepEqual(await client.looks.get(), { carried: false });
  assert.deepEqual(await client.looks.change({ kind: "icon", path: "projects", icon: "🚀" }), { carried: false });
  assert.deepEqual(await client.looks.filed({ version: 0 }), { carried: false });
  assert.equal((await client.looks.carry({ icons: { projects: "🚀", areas: "🌲" }, emoji: { ship: "emoji-ship.png" } })).kept, true);
  await client.looks.change({ kind: "icon", path: "areas", icon: null });
  await client.looks.change({ kind: "emoji", name: "ship", leaf: null });
  // The same rows again, as a carry whose answer was lost sends them: nothing removed here comes back.
  assert.equal((await client.looks.carry({ icons: { projects: "🚀", areas: "🌲" }, emoji: { ship: "emoji-ship.png" } })).kept, false);
  const held = await client.looks.get();
  assert.deepEqual([held.icons, held.emoji], [{ projects: "🚀" }, {}]);
});

test("a workspace whose notes do not live here holds nothing, and keeps nothing", async () => {
  const { client } = await world({ home: HOMES.BUCKET });
  assert.deepEqual(await client.looks.carry({ icons: { projects: "🚀" }, emoji: {} }), { carried: false });
  assert.deepEqual(await client.looks.get(), { carried: false });
});

test("icons are set, follow moves in order, and go with a deleted folder", async () => {
  const { client } = await world();
  await client.looks.carry({ icons: {}, emoji: {} });
  for (const [path, icon] of [["a", "🚀"], ["a/in", "📦"], ["ab", "🌲"]]) await client.looks.change({ kind: "icon", path, icon });
  assert.equal((await client.looks.change({ kind: "icon", path: "a", icon: "🚀" })).changed, false);
  await client.looks.change({ kind: "moved", moves: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "none", to: "other" }] });
  assert.deepEqual((await client.looks.get()).icons, { ab: "🌲", c: "🚀", "c/in": "📦" });
  await client.looks.change({ kind: "dropped", path: "c" });
  assert.deepEqual((await client.looks.get()).icons, { ab: "🌲" });
});

test("an emoji's leaf is that name's own picture, in a carry and in a change", async () => {
  const { client } = await world();
  await client.looks.carry({ icons: {}, emoji: { ship: "emoji-ship.png", sly: "paste-4b2c9f1a3d5e7081.png", other: "emoji-ship.png" } });
  assert.deepEqual((await client.looks.get()).emoji, { ship: "emoji-ship.png" });
  for (const leaf of ["paste-4b2c9f1a3d5e7081.png", "emoji-ship.png", "emoji-sly.svg", "../emoji-sly.png"]) {
    await assert.rejects(client.looks.change({ kind: "emoji", name: "sly", leaf }), leaf);
  }
  await client.looks.change({ kind: "emoji", name: "ship", leaf: "emoji-ship.gif" });
  assert.deepEqual((await client.looks.get()).emoji, { ship: "emoji-ship.gif" });
});

test("a malformed change is refused and changes nothing", async () => {
  const { client } = await world();
  await client.looks.carry({ icons: { a: "🚀" }, emoji: {} });
  for (const change of [{ kind: "toString" }, { kind: "icon", path: "", icon: "🚀" }, { kind: "icon", path: "a", icon: 4 }, { kind: "moved", moves: [{ from: "a" }] }, { kind: "dropped" }, { kind: "emoji", name: "a" }]) {
    await assert.rejects(client.looks.change(change), JSON.stringify(change));
  }
  assert.deepEqual((await client.looks.get()).icons, { a: "🚀" });
});

test("an icon past the most a workspace keeps is refused, and none held is dropped for it", async () => {
  const { client } = await world();
  const icons = Object.fromEntries(Array.from({ length: 2000 }, (_, at) => [`p${String(at).padStart(4, "0")}`, "🚀"]));
  await client.looks.carry({ icons, emoji: {} });
  for (const path of ["a", "zz"]) await assert.rejects(client.looks.change({ kind: "icon", path, icon: "🌲" }));
  assert.equal((await client.looks.change({ kind: "icon", path: "p0000", icon: "🌲" })).changed, true);
  assert.equal(Object.keys((await client.looks.get()).icons).length, 2000);
});

test("a move in the gateway carries icons in the object, writes the file behind, and tells the control plane nothing", async () => {
  const { env, client } = await world();
  await client.looks.carry({ icons: { a: "🚀" }, emoji: {} });
  const { store, told, settled } = hooked(env);
  await remapIcons(store, [{ from: "a", to: "b" }]);
  assert.deepEqual((await client.looks.get()).icons, { b: "🚀" });
  await settled();
  assert.deepEqual(parseFolderIcons(store.files.get(FOLDER_ICONS_KEY)), { b: "🚀" });
  assert.deepEqual(told, []);
  const { version, filed } = await client.looks.get();
  assert.equal(filed, version);
});

test("until the rows are carried, or with no object that answers, the control plane carries the icons", async () => {
  const { env } = await world();
  const failing = { WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: async () => { throw new Error("overloaded"); } }) } };
  for (const where of [env, {}, undefined, failing]) {
    const { store, told } = hooked(where);
    await remapIcons(store, [{ from: "a", to: "b" }]);
    assert.deepEqual(told, [{ icons: [{ from: "a", to: "b" }] }]);
    assert.equal(store.files.size, 0);
  }
});

test("a change that lands while the file is written is written too", async () => {
  const { client } = await world();
  await client.looks.carry({ icons: { a: "🚀" }, emoji: {} });
  const files = [];
  const store = {
    put: async (_key, text) => {
      files.push(parseFolderIcons(text));
      if (files.length === 1) await client.looks.change({ kind: "icon", path: "b", icon: "🌲" });
    },
  };
  assert.equal(await fileIcons(client, store), true);
  assert.deepEqual(files, [{ a: "🚀" }, { a: "🚀", b: "🌲" }]);
  assert.equal(await fileIcons(client, store), true);
  assert.equal(files.length, 2, "nothing owed, nothing written");
  await fileIcons(client, store, { always: true });
  assert.equal(files.length, 3, "a new bucket is written anyway");
});

test("a slow write of an older file is followed by the newest", async () => {
  const { client } = await world();
  await client.looks.carry({ icons: { a: "🚀" }, emoji: {} });
  const fast = bucket();
  const slow = {
    put: async (key, text) => {
      if (slow.passed !== true) {
        slow.passed = true;
        await client.looks.change({ kind: "icon", path: "b", icon: "🌲" });
        await fileIcons(client, fast);
      }
      await fast.put(key, text);
    },
  };
  assert.equal(await fileIcons(client, slow), true);
  assert.deepEqual(parseFolderIcons(fast.files.get(FOLDER_ICONS_KEY)), { a: "🚀", b: "🌲" });
});

test("a file that could not be written stays owed", async () => {
  const { client } = await world();
  await client.looks.carry({ icons: { a: "🚀" }, emoji: {} });
  await assert.rejects(fileIcons(client, { put: async () => { throw new Error("down"); } }));
  const store = bucket();
  assert.equal(await fileIcons(client, store), true);
  assert.deepEqual(parseFolderIcons(store.files.get(FOLDER_ICONS_KEY)), { a: "🚀" });
});

test("as built: the real object holds them, and a store opened for a request or for another context reaches it", async () => {
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-looks" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil() {}, getWebSockets: () => [], acceptWebSocket() {}, setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
  const env = { WORKSPACE_STORE: { idFromName: (name) => name, get: () => object } };
  const client = workspaceClient(env, WORKSPACE);
  await client.setHome(HOMES.OBJECT);
  await client.looks.carry({ icons: { a: "🚀" }, emoji: {} });
  const told = [];
  const controlPlane = { recordMoved: async (_id, moved) => void told.push(moved) };
  for (const [deps, from, to] of [[{ env }, "a", "b"], [{ searchEnv: env }, "b", "c"]]) {
    const store = bucket();
    attachChangeReporters(store, WORKSPACE, controlPlane, deps);
    await remapIcons(store, [{ from, to }]);
  }
  assert.deepEqual((await client.looks.get()).icons, { c: "🚀" });
  assert.deepEqual(told, []);
});
