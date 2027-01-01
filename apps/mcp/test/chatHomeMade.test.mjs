// `ws.write.chatHome` (src/workspaceStore/chatHomeWrite.js): a group chat's home made and kept in the workspace object.
// Proves: a new home stands with its folders, private, naming exactly its people; its words name the chat's key, so a
// new note there is that chat's; asking again changes nothing; people who left come off without anything being made, and
// an older ask never puts them back; words another chat has, a home standing for no known chat, a workspace that seals
// no homes and a set that says nothing of them are refused with nothing written; a file in the way rolls it all back;
// and a control plane's set older than this object's own last access change does not take a home away.
//
// Sabotage, confirmed to fail here: `base: "team"` in chatHomeWrite.js (test 1), the `TAKEN` check removed (test 4),
// the throw over a file in the way made a plain refusal (test 5), the `OLDER` check removed (test 2), `standing` not
// asked (test 8).
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { texHomeOwner } from "../src/workspaceStore/lookupMiss.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { durableSqlite } from "./durableSqlite.mjs";

const WS = "ws_pin";
const KEY = "a".repeat(64);
const OTHER = "b".repeat(64);
const HOME = "tex/groups/kite-willow-rocket";
const ASK = { words: "kite-willow-rocket", chat: KEY, people: ["user-a", "user-b"], at: 10, folders: ["skills", "routines"], actor: { userId: "user-a" } };

const setOf = (version, extra = {}) => ({ version, rows: [], pending: [], accounts: true, sealsChats: true, chatHomes: {}, moving: 0, granters: true, dated: true, ...extra });

function object(set = setOf(5)) {
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, rows: workspaceRows(sql), access: workspaceAccess(sql), mirror: mirrorOutbox(sql), flushMirror: async () => ({ done: true }), mirrorSoon: () => {} };
  store.rows.put([{ id: "row-tex", path: "tex", kind: "folder", at: 1 }]);
  transact(() => store.access.put(set));
  // As an object in use stands: its last access version is its own.
  transact(() => store.access.mint(set.version));
  return store;
}

async function ask(store, body = {}, now = 100) {
  const response = await serveWrites(store, "ws.write.chatHome", { workspaceId: WS, ...ASK, ...body }, now);
  return { status: response.status, body: await response.json() };
}

const peopleOf = (store) => store.access.set().rows.map((row) => [row.path, row.base, row.grantees.map((grantee) => `${grantee.kind}:${grantee.id}:${grantee.role}`)]);

test("a new home stands with its folders, sealed to its people, and its words name its chat", async () => {
  const store = object();
  const { status, body } = await ask(store);
  assert.equal(status, 200);
  const home = store.rows.byPath(HOME);
  assert.deepEqual(body, { ok: true, noteId: home.noteId });
  assert.match(`#${body.noteId}`, /^#[a-z0-9_-]{8,64}$/);
  for (const name of ASK.folders) assert.equal(store.rows.byPath(`${HOME}/${name}`).kind, "folder");
  assert.deepEqual(peopleOf(store), [[HOME, "private", ["user:user-a:edit", "user:user-b:edit"]]]);
  assert.equal(
    texHomeOwner(store.rows, `${HOME}/skills/a.md`, { workspaceId: WS, workspaceKind: "shared", sealsChats: store.access.sealsChats(), chatHomes: store.access.chatHomes() }),
    `chat:${KEY}`,
  );
});

test("asking again changes nothing, and people who left come off", async () => {
  const store = object();
  const first = await ask(store);
  const version = store.access.version();
  const queued = store.mirror.pending(50).length;
  assert.deepEqual(await ask(store, {}, 200), first);
  assert.equal(store.access.version(), version);
  assert.equal(store.mirror.pending(50).length, queued);
  assert.deepEqual(await ask(store, { people: ["user-b"], at: 20, folders: undefined }, 300), first);
  assert.deepEqual(peopleOf(store), [[HOME, "private", ["user:user-b:edit"]]]);
  assert.deepEqual((await ask(store, {}, 350)).body, { ok: false, code: "OLDER" });
  assert.deepEqual(peopleOf(store), [[HOME, "private", ["user:user-b:edit"]]]);
  await ask(store, { people: [], at: 30, folders: undefined }, 400);
  assert.deepEqual(peopleOf(store), [[HOME, "private", []]]);
});

test("a chat with no home yet is made none by people leaving", async () => {
  const store = object();
  assert.deepEqual((await ask(store, { at: 20, people: ["user-b"], folders: undefined })).body, { ok: true, noteId: null });
  assert.equal(store.rows.byPath(HOME), null);
  // The ask that would have made it, sent before they left and arriving after.
  assert.deepEqual((await ask(store)).body, { ok: false, code: "OLDER" });
  assert.equal(store.rows.byPath(HOME), null);
});

test("words another chat has, no seal and no homes known are refused, with nothing written", async () => {
  for (const [set, code] of [
    [setOf(5, { chatHomes: { [ASK.words]: OTHER } }), "TAKEN"],
    [setOf(5, { sealsChats: false }), "NOT_FOUND"],
    [setOf(5, { chatHomes: undefined }), "NOT_READY"],
  ]) {
    const store = object(set);
    assert.deepEqual((await ask(store)).body, { ok: false, code });
    assert.equal(store.rows.byPath(HOME), null);
    assert.deepEqual(peopleOf(store), []);
  }
});

test("a file where one of its folders goes takes the whole home back", async () => {
  const store = object();
  store.rows.put([{ id: "row-file", noteId: "0190aaaa-0000-7000-8000-00000000000a", path: `${HOME}/routines`, kind: "file", at: 1 }]);
  assert.equal((await ask(store)).status, 422);
  assert.equal(store.rows.byPath(`${HOME}/skills`), null);
  assert.deepEqual(peopleOf(store), []);
  assert.deepEqual(store.access.chatHomes(), {});
});

test("what is not a home's is refused", async () => {
  const store = object();
  for (const bad of [{ words: "../other" }, { chat: "x" }, { people: "user-a" }, { folders: ["a/b"] }, { actor: {} }, { at: undefined }, { people: Array.from({ length: 101 }, (_, index) => `user-${index}`) }]) assert.equal((await ask(store, bad)).status, 422);
});

test("a set older than this object's own last access change takes no home away", async () => {
  const store = object();
  await ask(store);
  store.transact(() => store.access.put(setOf(6)));
  assert.equal(peopleOf(store).length, 1);
  assert.deepEqual(store.access.chatHomes(), { [ASK.words]: KEY });
});

test("a home standing here for no known chat is its own chat's to take up, never a new one's", async () => {
  const store = object();
  store.rows.put([{ id: "row-groups", path: "tex/groups", kind: "folder", at: 1 }, { id: "row-home", noteId: "0190aaaa-0000-7000-8000-00000000000b", path: HOME, kind: "folder", at: 1 }]);
  assert.deepEqual((await ask(store)).body, { ok: false, code: "TAKEN" });
  assert.deepEqual([peopleOf(store), store.access.chatHomes()], [[], {}]);
  assert.deepEqual((await ask(store, { standing: true })).body, { ok: true, noteId: "0190aaaa-0000-7000-8000-00000000000b" });
  assert.deepEqual((await ask(store, { chat: OTHER, standing: true })).body, { ok: false, code: "TAKEN" });
});
