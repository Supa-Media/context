// THE OBJECT SPLIT, M1: THE ROUTER AND A ONE-PATH NOTE READ (projects/gateway-do-overload/split.md).
//
// A workspace's notes are split over four shard objects, `workspace:<id>:<n>`, beside the root `workspace:<id>`.
// Which shard holds a note is picked from its path's first segment and the nine-entry map the binding carries, with
// no call to the root. Everything is behind `gateway.workspace-shards`, off on merge.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient, workspaceObjectName } from "../src/workspaceStore/api.js";
import { DEFAULT_SHARD_MAP, WORKSPACE_SHARDS_FLAG, segmentOf, shardMapOf, shardOfPath } from "../src/workspaceStore/shards.js";
import { shardedWorkspaceClient, workspaceShardsFor } from "../src/store/workspaceShards.js";
import { durableSqlite } from "./durableSqlite.mjs";

let sqliteOk = true;
try {
  durableSqlite();
} catch {
  sqliteOk = false;
}
const skip = sqliteOk ? false : "node:sqlite is not in this Node";

/** A fake WORKSPACE_STORE namespace: one object per name, each with its own SQLite, and every call logged by object name and op. */
function namespace() {
  const objects = new Map();
  const calls = [];
  return {
    calls,
    callsTo: (name) => calls.filter((call) => call.name === name),
    names: () => [...objects.keys()],
    idFromName: (name) => ({ name }),
    get(id) {
      if (!objects.has(id.name)) {
        const { sql, transact } = durableSqlite();
        const store = { sql, transact, objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql) };
        objects.set(id.name, {
          fetch: (request) => {
            const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
            calls.push({ name: id.name, op: call.op ?? new URL(request.url).pathname });
            return serveWorkspaceStore(store, request);
          },
        });
      }
      return objects.get(id.name);
    },
  };
}

const MAP = DEFAULT_SHARD_MAP.map((entry) => ({ ...entry }));
const BINDING = { workspaceId: "ws_a", notesHome: "object", notesBackfilledAt: 1, shardMap: MAP, shardMapVersion: 3 };
const ON = { flags: [WORKSPACE_SHARDS_FLAG] };
const OFF = { flags: [] };
const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const NOTE = "areas/foo.md";
const NEW_FOLDER_NOTE = "newfolder/bar.md";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "newfolder", visibility: "team" }], notes: [] };

test("two workspaces never share a shard object name", () => {
  const names = new Set();
  for (const ws of ["ws_a", "ws_b", "ws_a_1", "a1", "ws-1"]) {
    names.add(workspaceObjectName(ws));
    for (let shard = 0; shard < 4; shard += 1) names.add(workspaceObjectName(ws, shard));
  }
  assert.equal(names.size, 5 * 5);
  assert.equal(workspaceObjectName("ws_a"), "workspace:ws_a");
  assert.equal(workspaceObjectName("ws_a", 2), "workspace:ws_a:2");
  assert.throws(() => workspaceObjectName("ws_a", 4), TypeError);
  assert.throws(() => workspaceObjectName("ws_a", -1), TypeError);
  assert.throws(() => workspaceObjectName("ws:a", 1), TypeError);
});

test("the shard key is the first path segment; a note at the root is `.`", () => {
  assert.equal(segmentOf("areas/foo.md"), "areas");
  assert.equal(segmentOf("bots/owner/some-bot/mail/x.md"), "bots");
  assert.equal(segmentOf("about.md"), ".");
  assert.equal(segmentOf(""), null);
  const { map } = shardMapOf(BINDING);
  assert.equal(map.size, 9);
  assert.equal(shardOfPath(map, "bots/x.md"), 2);
  assert.equal(shardOfPath(map, "areas/foo.md"), 1);
  assert.equal(shardOfPath(map, "about.md"), 0);
});

test("a new top-level folder routes to the default shard", () => {
  const { map } = shardMapOf(BINDING);
  assert.equal(map.has("newfolder"), false);
  assert.equal(shardOfPath(map, NEW_FOLDER_NOTE), 0);
  assert.equal(shardOfPath(map, "another-new/deep/x.md"), 0);
});

test("the map on the binding is taken whole or not at all", () => {
  assert.equal(shardMapOf({ ...BINDING, shardMapVersion: undefined }), null);
  assert.equal(shardMapOf({ ...BINDING, shardMap: MAP.slice(0, 8) }), null);
  assert.equal(shardMapOf({ ...BINDING, shardMap: [...MAP.slice(0, 8), { segment: "bots", shard: 1 }] }), null);
  assert.equal(shardMapOf({ ...BINDING, shardMap: [...MAP.slice(0, 8), { segment: "x", shard: 7 }] }), null);
  assert.equal(shardMapOf({ ...BINDING, shardMap: undefined }), null);
});

test("with the flag off, or no map, or notes not in the object, nothing routes to a shard", () => {
  assert.equal(workspaceShardsFor({ session: OFF, binding: BINDING }), null);
  assert.equal(workspaceShardsFor({ session: {}, binding: BINDING }), null);
  assert.equal(workspaceShardsFor({ session: ON, binding: { ...BINDING, shardMap: undefined } }), null);
  assert.equal(workspaceShardsFor({ session: ON, binding: { ...BINDING, notesHome: "dual" } }), null);
  assert.equal(workspaceShardsFor({ session: ON, binding: { ...BINDING, notesBackfilledAt: undefined } }), null);
  assert.equal(workspaceShardsFor({ session: ON, binding: BINDING }).version, 3);
});

/** The root and the shards of ws_a, with NOTE on its shard (1) and NEW_FOLDER_NOTE on the default shard (0). */
async function world() {
  const space = namespace();
  const env = { WORKSPACE_STORE: space };
  const notes = [
    { path: NOTE, id: ID(1) },
    { path: NEW_FOLDER_NOTE, id: ID(2) },
  ];
  const { map } = shardMapOf(BINDING);
  for (const note of notes) {
    const shard = workspaceClient(env, "ws_a", { shard: shardOfPath(map, note.path) });
    await shard.rows.put([{ id: `row-${note.id}`, noteId: note.id, path: note.path, kind: "file", at: 1, storageKey: `notes/${note.id}.md` }]);
    await shard.rules.put(RULES);
    await shard.setHome("object");
    await shard.markBackfilled(1);
    await shard.bodies.put(`notes/${note.id}.md`, `# ${note.path}`);
  }
  space.calls.length = 0;
  const shards = workspaceShardsFor({ session: ON, binding: BINDING });
  return { space, env, client: shardedWorkspaceClient(env, "ws_a", shards) };
}

const READER = { scope: "team", groups: [], audience: "member" };

test("a note read makes zero root calls and exactly one shard call", { skip }, async () => {
  const { space, client } = await world();
  const answer = await client.readNote({ path: NOTE, ...READER });
  assert.equal(answer.found, true);
  assert.equal(answer.body.text, `# ${NOTE}`);
  assert.equal(answer.shard, 1);
  assert.deepEqual(space.callsTo("workspace:ws_a"), [], "the root was called");
  assert.equal(space.callsTo("workspace:ws_a:1").length, 1, JSON.stringify(space.calls));
  assert.equal(space.calls.length, 1);
});

test("read_note's one-call read (collab.read by path) goes to the shard and never the root", { skip }, async () => {
  const { space, client } = await world();
  const answer = await client.collab.read({ path: NOTE, byPath: true });
  assert.equal(answer.served, true, JSON.stringify(answer));
  assert.equal(answer.markdown.text, `# ${NOTE}`);
  assert.deepEqual(space.callsTo("workspace:ws_a"), [], "the root was called");
  assert.equal(space.callsTo("workspace:ws_a:1").length, 1, JSON.stringify(space.calls));
});

test("a note in a new top-level folder is read from the default shard, with no root call", { skip }, async () => {
  const { space, client } = await world();
  const answer = await client.collab.read({ path: NEW_FOLDER_NOTE, byPath: true });
  assert.equal(answer.served, true, JSON.stringify(answer));
  assert.deepEqual(space.callsTo("workspace:ws_a"), [], "the root was called");
  assert.equal(space.callsTo("workspace:ws_a:0").length, 1, JSON.stringify(space.calls));
});

test("a lookup spanning shards, and a read that starts editing history, stay on the root", { skip }, async () => {
  const { space, client } = await world();
  await client.rows.lookup({ paths: [NOTE, NEW_FOLDER_NOTE], ...READER });
  await client.collab.read({ path: NOTE, byPath: true, start: true });
  assert.equal(space.callsTo("workspace:ws_a").length, 2, JSON.stringify(space.calls));
  assert.equal(space.calls.filter((call) => call.name !== "workspace:ws_a").length, 0);
});

test("a body by key read after its row's lookup comes from the same shard", { skip }, async () => {
  const { space, client } = await world();
  const lookup = await client.rows.lookup({ paths: [NOTE], ...READER });
  const key = lookup.rows[0].key;
  space.calls.length = 0;
  const body = await client.bodies.get(key);
  assert.equal(await body.text(), `# ${NOTE}`);
  assert.deepEqual(space.callsTo("workspace:ws_a"), [], "the root was called");
  assert.equal(space.callsTo("workspace:ws_a:1").length, 1);
});
