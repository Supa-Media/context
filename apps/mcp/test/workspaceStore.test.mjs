// One workspace's notes, rows and access rules in its Durable Object
// (src/workspaceStore/): the permission check and the text in one call,
// refusals that look like misses, rows that never roll back, and rules that
// fail closed.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { isWorkspaceObjectKey, workspaceClient, workspaceObjectName, HOMES } from "../src/workspaceStore/api.js";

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

/** A fake WORKSPACE_STORE namespace: one object per name, each with its own SQLite. */
function namespace({ sealsChats, chatHomes } = {}) {
  const objects = new Map();
  const hints = [];
  return {
    hints,
    names: () => [...objects.keys()],
    idFromName: (name) => ({ name }),
    get(id, options) {
      hints.push(options?.locationHint ?? null);
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const store = { objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql) };
        // What the held access set says about chat homes (`accessRows.js` `sealsChats`), where a test names it.
        if (sealsChats !== undefined) store.access = { sealsChats: () => sealsChats, chatHomes: () => chatHomes ?? null };
        objects.set(id.name, { fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(id.name);
    },
  };
}

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const RULES = (accessVersion = 1) => ({
  etag: `m.${accessVersion}`,
  accessVersion,
  folders: [{ prefix: "1-projects", visibility: "team" }, { prefix: "1-projects/secret", visibility: "private" }],
  notes: [{ path: "1-projects/held.md", visibility: "private" }, { path: "1-projects/group.md", visibility: "@team-a" }],
});

async function seeded(options = {}) {
  const env = { WORKSPACE_STORE: namespace(options) };
  const ws = workspaceClient(env, "ws_one");
  const rows = [
    { id: "n1", noteId: ID(1), path: "1-projects/open.md", kind: "file", at: 10 },
    { id: "n2", noteId: ID(2), path: "1-projects/held.md", kind: "file", at: 10 },
    { id: "n3", noteId: ID(3), path: "1-projects/secret/plan.md", kind: "file", at: 10 },
    { id: "n4", noteId: ID(4), path: "1-projects/group.md", kind: "file", at: 10 },
  ];
  await ws.rows.put(rows);
  await ws.rules.put(RULES());
  for (const n of [1, 2, 3, 4]) await ws.bodies.put(`notes/${ID(n)}.md`, `# note ${n}`);
  return { env, ws };
}

test("a team read gets the open note's text in one call; a held, a private-folder and a group note answer as missing", { skip }, async () => {
  const { ws } = await seeded();
  const { notes, accessVersion } = await ws.read({ ids: [ID(1), ID(2), ID(3), ID(4), ID(9)], scope: "team" });
  assert.equal(accessVersion, 1);
  assert.deepEqual(notes[0], { id: ID(1), found: true, path: "1-projects/open.md", etag: notes[0].etag, contentType: "text/markdown; charset=utf-8", text: "# note 1" });
  for (const refused of notes.slice(1)) assert.deepEqual(Object.keys(refused).sort(), ["found", "id"]);
  assert.deepEqual(notes.slice(1).map((note) => note.found), [false, false, false, false]);
});

test("a refused note and a missing note are the same answer, field for field", { skip }, async () => {
  const { ws } = await seeded();
  const { notes } = await ws.read({ ids: [ID(2), ID(9)], scope: "team" });
  assert.deepEqual({ ...notes[0], id: null }, { ...notes[1], id: null });
});

test("an owner reads everything; a group's token opens the group note and nothing private", { skip }, async () => {
  const { ws } = await seeded();
  const owner = await ws.read({ ids: [ID(1), ID(2), ID(3), ID(4)], scope: "private" });
  assert.deepEqual(owner.notes.map((note) => note.found), [true, true, true, true]);
  const member = await ws.read({ ids: [ID(2), ID(3), ID(4)], scope: "team", groups: ["@team-a"] });
  assert.deepEqual(member.notes.map((note) => note.found), [false, false, true]);
});

test("with no rules held, nothing is shown, even to an owner's team read", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const ws = workspaceClient(env, "ws_bare");
  await ws.rows.put([{ id: "n1", noteId: ID(1), path: "open.md", kind: "file", at: 1 }]);
  await ws.bodies.put(`notes/${ID(1)}.md`, "x");
  const { notes } = await ws.read({ ids: [ID(1)], scope: "team" });
  assert.equal(notes[0].found, false);
});

test("two workspaces never share an object, and each object is placed in eastern North America", { skip }, async () => {
  const space = namespace();
  const env = { WORKSPACE_STORE: space };
  await workspaceClient(env, "ws_a").bodies.put(`notes/${ID(1)}.md`, "a's");
  assert.equal(await workspaceClient(env, "ws_b").bodies.get(`notes/${ID(1)}.md`), null);
  assert.deepEqual(space.names().sort(), ["workspace:ws_a", "workspace:ws_b"]);
  assert.ok(space.hints.every((hint) => hint === "enam"));
  assert.throws(() => workspaceObjectName("../ws_a"), TypeError);
  assert.throws(() => workspaceObjectName(""), TypeError);
});

test("a row write older than the row held is ignored, and a removal is not undone by a late upsert", { skip }, async () => {
  const { ws } = await seeded();
  await ws.rows.put([{ id: "n1", noteId: ID(1), path: "1-projects/moved.md", kind: "file", at: 20 }]);
  await ws.rows.put([{ id: "n1", noteId: ID(1), path: "1-projects/open.md", kind: "file", at: 15 }]);
  assert.equal((await ws.rows.get(["n1"])).rows[0].path, "1-projects/moved.md");
  await ws.rows.remove(["n1"], 30);
  await ws.rows.put([{ id: "n1", noteId: ID(1), path: "1-projects/moved.md", kind: "file", at: 25 }]);
  assert.deepEqual((await ws.rows.get(["n1"])).rows, []);
  assert.equal((await ws.read({ ids: [ID(1)], scope: "private" })).notes[0].found, false);
});

test("older rules never replace newer ones", { skip }, async () => {
  const { ws } = await seeded();
  assert.equal((await ws.rules.put({ ...RULES(0), folders: [] })).kept, false);
  assert.equal((await ws.rules.get()).rules.folders.length, 2);
  assert.equal((await ws.rules.put({ ...RULES(2), notes: [] })).kept, true);
  assert.equal((await ws.read({ ids: [ID(2)], scope: "team" })).notes[0].found, true);
});

test("a Tex note's row points elsewhere, and only a caller who may see it is told so", { skip }, async () => {
  const { ws } = await seeded();
  await ws.rows.put([{ id: "n5", noteId: ID(5), path: "tex/about.md", kind: "file", storageKey: `tex/person:ws_one/notes/${ID(5)}.md`, at: 10 }]);
  const owner = await ws.read({ ids: [ID(5)], scope: "private" });
  assert.equal(owner.notes[0].elsewhere, `tex/person:ws_one/notes/${ID(5)}.md`);
  await ws.rules.put({ ...RULES(3), notes: [{ path: "tex/about.md", visibility: "private" }] });
  assert.deepEqual((await ws.read({ ids: [ID(5)], scope: "team" })).notes[0], { id: ID(5), found: false });
});

test("home starts at the bucket and moves only to a known home; backfill is stamped", { skip }, async () => {
  const { ws } = await seeded();
  assert.equal((await ws.state()).home, HOMES.BUCKET);
  await ws.setHome(HOMES.OBJECT, HOMES.BUCKET);
  await assert.rejects(() => ws.setHome(HOMES.DUAL, HOMES.BUCKET));
  assert.equal((await ws.state()).home, HOMES.OBJECT);
  await ws.markBackfilled(123);
  assert.deepEqual(await ws.state(), { home: "object", backfilledAt: 123, encryption: null, rows: 4, accessVersion: 1, members: { home: "convex", members: 0, invites: 0, reachPending: 0 } });
  await assert.rejects(() => ws.setHome("elsewhere"));
});

test("encryption starts unknown; keyed sticks, so a later none answers keyed and never undoes it", { skip }, async () => {
  const { ws } = await seeded();
  assert.equal((await ws.state()).encryption, null);
  assert.equal((await ws.setEncryption("none")).encryption, "none");
  assert.equal((await ws.state()).encryption, "none");
  assert.equal((await ws.setEncryption("keyed")).encryption, "keyed");
  assert.equal((await ws.setEncryption("none")).encryption, "keyed");
  assert.equal((await ws.state()).encryption, "keyed");
  await assert.rejects(() => ws.setEncryption("maybe"));
  assert.equal((await ws.state()).encryption, "keyed");
});

test("a read is bounded, and needs its scope", { skip }, async () => {
  const { ws } = await seeded();
  await assert.rejects(() => ws.read({ ids: [], scope: "team" }));
  await assert.rejects(() => ws.read({ ids: Array.from({ length: 501 }, (_, n) => ID(n)), scope: "team" }));
  await assert.rejects(() => ws.read({ ids: [ID(1)], scope: "public" }));
});

test("only note texts and shared-editing history are kept in the object", () => {
  assert.equal(isWorkspaceObjectKey(`notes/${ID(1)}.md`), true);
  assert.equal(isWorkspaceObjectKey(".context/collaboration/notes/x/updates/1.bin"), true);
  for (const key of ["files/x.png", "notes/plain-name.md", "privacy.md", ".context/agent/events/x", ".context/collaboration/../x", "tex/person:a/notes/x.md"]) {
    assert.equal(isWorkspaceObjectKey(key), false, key);
  }
});

test("a whole copy in pages replaces the rows on its last page, and the digest matches across two objects holding the same rows", { skip }, async () => {
  const { ws } = await seeded();
  const other = workspaceClient({ WORKSPACE_STORE: namespace() }, "ws_one");
  const copy = (await ws.rows.list()).rows;
  await other.rows.snapshot({ epoch: "e1", rows: [{ id: "stale", path: "gone.md", kind: "file", at: 1 }], last: true });
  await other.rows.snapshot({ epoch: "e2", rows: copy.slice(0, 2) });
  assert.equal((await other.rows.get(["stale"])).rows.length, 1, "nothing changes before the last page");
  await other.rows.snapshot({ epoch: "e2", rows: copy.slice(2), last: true });
  assert.deepEqual((await other.rows.get(["stale"])).rows, []);
  assert.deepEqual(await other.rows.digest(), await ws.rows.digest());
  await other.rows.put([{ ...copy[0], path: "elsewhere.md", at: 99 }]);
  assert.notEqual((await other.rows.digest()).sha256, (await ws.rows.digest()).sha256);
});

test("visible answers the read's own check, as booleans", { skip }, async () => {
  const { ws } = await seeded();
  assert.deepEqual(await ws.visible({ ids: [ID(1), ID(2), ID(4)], scope: "team", groups: ["@team-a"] }), [true, false, true]);
});

test("an object pins the first workspace that calls it and refuses any other", { skip }, async () => {
  const space = namespace();
  const id = space.idFromName("workspace:ws_a");
  const stub = space.get(id);
  const own = workspaceClient({ WORKSPACE_STORE: { idFromName: () => id, get: () => stub } }, "ws_a");
  await own.rows.put([{ id: "n1", path: "a.md", kind: "file", at: 1 }]);
  const intruder = workspaceClient({ WORKSPACE_STORE: { idFromName: () => id, get: () => stub } }, "ws_b");
  await assert.rejects(() => intruder.rows.list());
  await assert.rejects(() => intruder.rows.put([{ id: "n2", path: "b.md", kind: "file", at: 1 }]));
});

test("the control plane's door opens only the ticket's workspace, whatever the body names", { skip }, async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const space = namespace();
  const env = { WORKSPACE_STORE: space, GATEWAY_SECRET: "test-secret" };
  await workspaceClient(env, "ws_a").rows.put([{ id: "n1", path: "a.md", kind: "file", at: 1 }]);
  const controlPlane = { openTexStoreTicket: async (ticket) => (ticket === "good" ? { workspaceId: "ws_b", owners: [] } : null) };
  const call = (ticket, fields, secret = "test-secret") =>
    handleWorkspaceStoreDoor(
      new Request("https://gw/internal/workspace-store", {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "x-workspace-ticket": ticket, "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.rows.list" })) },
        body: JSON.stringify(fields),
      }),
      env,
      { controlPlane },
    );
  assert.equal((await call("good", {}, "wrong")).status, 401);
  assert.equal((await call("bad", {})).status, 403);
  const answer = await call("good", { workspaceId: "ws_a" });
  assert.equal(answer.status, 200);
  assert.deepEqual((await answer.json()).rows, [], "ws_b's object, empty, not ws_a's");
  assert.deepEqual(space.names().sort(), ["workspace:ws_a", "workspace:ws_b"]);
});

test("a guest is judged by the guest rules, never the members': no guest rules held means nothing is shown", { skip }, async () => {
  const { ws } = await seeded();
  assert.equal((await ws.read({ ids: [ID(1)], scope: "team", audience: "guest" })).notes[0].found, false);
  await ws.rules.put({ ...RULES(1), folders: [{ prefix: "1-projects", visibility: "private" }] }, "guest");
  assert.equal((await ws.read({ ids: [ID(1)], scope: "team", audience: "guest" })).notes[0].found, false);
  assert.equal((await ws.read({ ids: [ID(1)], scope: "team" })).notes[0].found, true);
  await assert.rejects(() => ws.read({ ids: [ID(1)], scope: "team", audience: "chat:x" }));
});

test("a folder moved under a private folder takes its notes with it, so they are judged there", { skip }, async () => {
  const { ws } = await seeded();
  await ws.rows.put([{ id: "f1", path: "1-projects", kind: "folder", at: 10 }]);
  await ws.rows.put([{ id: "f1", path: "1-projects/secret/old", kind: "folder", at: 20 }]);
  assert.equal((await ws.rows.get(["n1"])).rows[0].path, "1-projects/secret/old/open.md");
  assert.equal((await ws.read({ ids: [ID(1)], scope: "team" })).notes[0].found, false);
  // A sibling whose name only starts the same is not under the folder.
  await ws.rows.put([{ id: "f2", path: "a", kind: "folder", at: 10 }, { id: "x1", path: "ab/c.md", kind: "file", at: 10 }]);
  await ws.rows.put([{ id: "f2", path: "z", kind: "folder", at: 30 }]);
  assert.equal((await ws.rows.get(["x1"])).rows[0].path, "ab/c.md");
});

test("lookup by path and resolve by note id answer like a read: one the caller may not see is absent", { skip }, async () => {
  const { ws } = await seeded();
  const looked = await ws.rows.lookup({ paths: ["1-projects/open.md", "1-projects/held.md", "nope.md"], scope: "team" });
  assert.equal(looked.rows[0].noteId, ID(1));
  assert.equal(looked.rows[0].key, `notes/${ID(1)}.md`);
  // "nope.md" has no row and nothing reroutes it, so the object says it is absent (`lookupMiss.js`); the held note has a row
  // the reader may not see, so it is a plain miss the control plane judges.
  assert.deepEqual(looked.rows.slice(1), [{ path: "1-projects/held.md", found: false }, { path: "nope.md", found: false, absent: true }]);
  const resolved = await ws.rows.resolve({ noteIds: [ID(1), ID(2)], scope: "private" });
  assert.deepEqual(resolved.rows.map((row) => row.path), ["1-projects/open.md", "1-projects/held.md"]);
});

// A path lookup with no live row answers absent:true only when nothing reroutes it; a row the reader may not see never
// does, and a reader who may see a missing path's neighbours still gets absent for it. Sabotage: drop the `absentHere`
// branch in serve.js lookUp and the first assertion has no `absent`; answer absent for a row that exists (drop the
// `row === null` guard) and the second fails.
test("a path lookup says absent only for a path with no row and no reroute; a row the reader cannot see is not absent", { skip }, async () => {
  const { ws } = await seeded();
  // `1-projects` plays the projects job, so a miss under it is rerouted and not absent (`lookupMiss.js`).
  const looked = await ws.rows.lookup({ paths: ["ideas/nothing-here.md", "1-projects/secret/plan.md", "tex/groups/abc/x.md", "1-projects/nothing-here.md"], scope: "team" });
  assert.deepEqual(looked.rows[0], { path: "ideas/nothing-here.md", found: false, absent: true });
  assert.deepEqual(looked.rows[3], { path: "1-projects/nothing-here.md", found: false }, "a job-named folder reroutes the miss, so it is not absent");
  assert.deepEqual(looked.rows[1], { path: "1-projects/secret/plan.md", found: false }, "a private-folder row exists, so it is not absent");
  assert.deepEqual(looked.rows[2], { path: "tex/groups/abc/x.md", found: false }, "a group chat's home is the control plane's to name");
});

// 2026-11-20: a computer job's new note under `tex/groups/` in a shared workspace that is not the pin asked the control
// plane for its place, which refused the job's grant, and the save failed. Where the object's access set says it holds
// no chat homes and the gateway says the workspace is shared, the path is absent and the note is made in the object.
// Sabotage: drop `where` from serve.js lookUp's `absentHere` call and the first assertion loses `absent`.
test("a path under tex/ is absent in a shared workspace that holds no chat homes, and stays the control plane's elsewhere", { skip }, async () => {
  const folders = [{ id: "f-tex", path: "tex", kind: "folder", at: 5 }, { id: "f-groups", path: "tex/groups", kind: "folder", at: 5 }];
  const shared = (await seeded({ sealsChats: false })).ws;
  await shared.rows.put(folders);
  const paths = ["tex/groups/kite-willow-rocket/x.md", "tex/notes/y.md"];
  const looked = await shared.rows.lookup({ paths, scope: "team", workspaceKind: "shared" });
  assert.deepEqual(looked.rows, paths.map((path) => ({ path, found: false, absent: true })));
  // Not said to be shared (a personal workspace keeps its Tex folder in Tex's store): neither, as before.
  const unsaid = await shared.rows.lookup({ paths, scope: "team" });
  assert.deepEqual(unsaid.rows, paths.map((path) => ({ path, found: false })));
  // The pin (its set seals the chat homes), or a set not held yet: the chat home is the control plane's to name.
  for (const options of [{ sealsChats: true }, {}]) {
    const { ws } = await seeded(options);
    await ws.rows.put(folders);
    assert.deepEqual((await ws.rows.lookup({ paths, scope: "team", workspaceKind: "shared" })).rows[0], { path: paths[0], found: false });
  }
});

// Two live rows for one note id: the object names neither, not even the newer one, and says nothing else about them.
// Once one is gone the id resolves to the other again. Sabotage: drop the liveNoteIdCount check in serve.js and the first
// assertion fails (the newer row's path comes back).
test("a note id held by two live rows resolves as ambiguous, with no path, for every reader", { skip }, async () => {
  const { ws } = await seeded();
  await ws.rows.put([{ id: "dup-a", noteId: ID(7), path: "1-projects/a7.md", kind: "file", at: 40 }]);
  await ws.rows.put([{ id: "dup-b", noteId: ID(7), path: "1-projects/b7.md", kind: "file", at: 50 }]);
  for (const scope of ["private", "team"]) {
    assert.deepEqual((await ws.rows.resolve({ noteIds: [ID(7)], scope })).rows, [{ noteId: ID(7), found: false, ambiguous: true }]);
  }
  await ws.rows.remove(["dup-b"], 60);
  assert.equal((await ws.rows.resolve({ noteIds: [ID(7)], scope: "private" })).rows[0].path, "1-projects/a7.md");
});

test("a push of a note read before its folder moved lands after the move and is ignored, so the note stays under the new folder", { skip }, async () => {
  const { ws } = await seeded();
  await ws.rows.put([{ id: "f1", path: "1-projects", kind: "folder", at: 10 }]);
  // B: the folder, read after the move, lands first.
  await ws.rows.put([{ id: "f1", path: "1-projects/secret/old", kind: "folder", at: 40 }]);
  // A: the note, read before the move with its old path, lands late.
  await ws.rows.put([{ id: "n1", noteId: ID(1), path: "1-projects/open.md", kind: "file", at: 30 }]);
  assert.equal((await ws.rows.get(["n1"])).rows[0].path, "1-projects/secret/old/open.md");
  assert.equal((await ws.read({ ids: [ID(1)], scope: "team" })).notes[0].found, false);
});

test("apply lands a move's rows and its rules together, and a bad rule leaves none of it applied", { skip }, async () => {
  const { ws } = await seeded();
  const answer = await ws.apply({ rows: [{ id: "n2", noteId: ID(2), path: "1-projects/kept/held.md", kind: "file", at: 50 }], rules: { member: { ...RULES(5), notes: [{ path: "1-projects/kept/held.md", visibility: "private" }] } } });
  assert.deepEqual(answer, { kept: 1, removed: 0, rules: { member: { kept: true, accessVersion: 5 } } });
  assert.equal((await ws.read({ ids: [ID(2)], scope: "team" })).notes[0].found, false);
  await assert.rejects(() => ws.apply({ removed: ["n1"], at: 60, rules: { nobody: RULES(6) } }));
  assert.equal((await ws.rows.get(["n1"])).rows.length, 1);
});

// 2026-11-20 (Dev2: no note save needs Convex): in the pin, with the set's map of each home's chat, a new note in a home
// is placed in that chat's Tex object and one in no keyed home is plain; a personal Tex folder's note is its person's.
// Sabotage: drop the `plainUnderHomes` branch in serve.js lookUp and the second row loses `absent`.
test("the pin places a home's note with its chat and a note in no keyed home as plain; a personal Tex note with its person", { skip }, async () => {
  const KEY = "a".repeat(64);
  const { ws } = await seeded({ sealsChats: true, chatHomes: { "kite-willow-rocket": KEY } });
  await ws.rows.put([{ id: "f-tex", path: "tex", kind: "folder", at: 5 }, { id: "f-groups", path: "tex/groups", kind: "folder", at: 5 }]);
  const paths = ["tex/groups/kite-willow-rocket/x.md", "tex/groups/amber-fox-lake/y.md"];
  const looked = await ws.rows.lookup({ paths, scope: "team", workspaceKind: "shared" });
  assert.deepEqual(looked.rows, [
    { path: paths[0], found: false, absent: true, texHome: `chat:${KEY}` },
    { path: paths[1], found: false, absent: true },
  ]);
  const personal = (await seeded({ sealsChats: false })).ws;
  await personal.rows.put([{ id: "f-tex", path: "tex", kind: "folder", at: 5 }]);
  const mine = await personal.rows.lookup({ paths: ["tex/notes/z.md"], scope: "private", workspaceKind: "personal" });
  assert.deepEqual(mine.rows, [{ path: "tex/notes/z.md", found: false, absent: true, texHome: "person:ws_one" }]);
});
