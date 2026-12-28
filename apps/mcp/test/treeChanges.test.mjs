// What changed in the tree since an app last asked (`src/workspaceStore/treeChanges.js`, `manifest.js` `changesPage`),
// through the real workspace object, so every write takes the path it takes in production (SUPA-203). Fake values only.
//
// The rule every case holds: an app that keeps applying changes holds exactly what a fresh whole list would give it,
// and learns nothing a whole list would not tell it.
//
// Sabotage (each run alone, reverted): see the name of the case in brackets.
//   `rows.js` `originate` not reporting        → [an ordinary save reaches the app, though it sends no notice]
//   `noticed` after the other watchers          → [a watcher that throws loses nothing]
//   `changesPage` without `judge.sees`          → [nothing a reader may not see is named, counted or hinted at]
//   the same marker not kept                    → [nothing a reader may not see is named, counted or hinted at]
//   `sameRules` always true                     → [rules rewritten with no notice give a whole list, and a private note's old name never appears]
//   the reader's key not compared               → [a change of groups alone gives a whole list, and so does another reader's marker]
//   `droppedTo` not compared                    → [a list trimmed past the marker gives a whole list, however few paths are left]
//   a folder taken for a file in `noticed`      → [a trashed file is gone by name; a trashed folder is a whole list]
//   `put` not reporting a folder's rename       → [a pushed folder rename gives a whole list, even once the folder is empty]
//   folders named for a save beneath them       → [after any run of changes, each reader's copy is what a fresh whole list says]
//   a marker not moved on after hidden changes  → [a marker told of nothing moves on, so hidden changes never pile up into a whole list]
//   a push's notice recorded as paths           → [a late push never names what a private note was called]
//   `during` not starting the list again       → [a push that fails leaves no name behind]
//   `appeared` blind to what left              → [a hidden rename says nothing, its folder included]
//   changes missing `folderVisibleAtScope`      → [nothing a reader may not see is named, counted or hinted at]
import { test } from "node:test";
import assert from "node:assert/strict";

import { READS_AS_GUEST } from "../src/privacy/engine.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { MAX_ANSWER_PATHS, MAX_MARKERS, MAX_PATHS, MARKER, treeChanges } from "../src/workspaceStore/treeChanges.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { movesOfChange } from "../src/workspaceStore/serveWrites.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { withChatSeal } from "./helpers/chatSeal.mjs";

const WS = "ws_fake";
const FOLDERS = [
  { prefix: "projects", visibility: "team" },
  { prefix: "projects/secret", visibility: "private" },
  { prefix: "crew", visibility: "@crew" },
];
const NOTES = [{ path: "projects/held.md", visibility: "private" }];
const rulesAt = (accessVersion, { folders = FOLDERS, notes = NOTES } = {}) => ({ etag: `m.${accessVersion}`, accessVersion, folders, notes });

const OWNER = { scope: "private", audience: "member", groups: [] };
const TEAM = { scope: "team", audience: "member", groups: [] };
const CREW = { scope: "team", audience: "member", groups: ["@crew"] };
const GUEST = { scope: "team", audience: "guest", groups: [READS_AS_GUEST, "@crew"] };
const READERS = { OWNER, TEAM, CREW, GUEST };

const idOf = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;

async function world(paths = ["projects/a.md", "projects/held.md", "projects/deep/one.md", "projects/secret/plan.md", "crew/c.md", "mine/m.md"]) {
  const { sql, transact } = durableSqlite();
  const waits = [];
  const state = {
    id: { toString: () => "object-tree-changes" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => waits.push(Promise.resolve(promise).catch(() => {})),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
  const store = object.ready();
  store.rows.pinWorkspace(WS);
  // Writes that wait for the control plane's copy answer at once here: what is under test is the object's own list.
  store.flushMirror = async () => ({ done: true });
  let made = 0;
  let clock = Date.now();
  const tick = () => (clock += 1);
  const folders = new Map();
  const folderRows = (path) => {
    const parts = path.split("/").slice(0, -1);
    return parts.flatMap((_, at) => {
      const folder = parts.slice(0, at + 1).join("/");
      if (folders.has(folder)) return [];
      folders.set(folder, `d-${folders.size}`);
      return [{ id: folders.get(folder), path: folder, kind: "folder", at: 1 }];
    });
  };
  const ask = async (op, fields) => {
    const response = await object.fetch(
      new Request(`https://object.test/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: WS, ...fields }) }),
    );
    return await response.json();
  };
  /** A note pushed by the control plane, with its text here. */
  const push = async (path, extra = {}) => {
    made += 1;
    const noteId = idOf(made);
    const written = await store.objects.put(`notes/${noteId}.md`, `# ${made}\n`);
    const row = { id: `r-${made}`, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag: written.etag, size: 4, uploaded: 1000, at: tick(), ...extra };
    await ask("ws.rows.put", { rows: [...folderRows(path), row] });
    return row;
  };
  store.rows.putRules(rulesAt(1), "member");
  store.rows.putRules(rulesAt(1), "guest");
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  const rowOf = {};
  for (const path of paths) rowOf[path] = await push(path);

  const list = async (reader, { mark = false, ...rest } = {}) => await ask("ws.rows.tree", { ...reader, ...(mark ? { mark: true } : {}), ...rest });
  /** An app that has just taken a whole list. */
  const app = async (reader) => {
    const it = { reader, files: new Map(), folders: new Map(), marker: null, full: 0, changes: 0, last: null };
    const whole = async () => {
      const page = await list(it.reader, { mark: true });
      it.files = new Map(page.entries.map((entry) => [entry.path, entry]));
      it.folders = new Map(page.folders.map((folder) => [folder.path, folder.visibility]));
      it.marker = page.marker;
      it.full += 1;
    };
    it.ask = async () => {
      const answer = await ask("ws.rows.tree", { ...it.reader, since: it.marker });
      it.last = answer;
      assert.equal(answer.served, true);
      if (answer.changes !== true) {
        assert.equal(typeof answer.full, "string");
        await whole();
        return answer;
      }
      it.changes += 1;
      for (const entry of answer.entries) it.files.set(entry.path, entry);
      for (const path of answer.gone) it.files.delete(path);
      for (const path of answer.goneFolders) it.folders.delete(path);
      for (const folder of answer.folders) it.folders.set(folder.path, folder.visibility);
      it.marker = answer.marker;
      return answer;
    };
    /** What it holds is what a fresh whole list says. */
    it.matches = async (why) => {
      const fresh = await list(it.reader);
      const sorted = (entries) => [...entries].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      assert.deepEqual(sorted(it.files), sorted(fresh.entries.map((entry) => [entry.path, entry])), `files: ${why}`);
      assert.deepEqual(sorted(it.folders), sorted(fresh.folders.map((folder) => [folder.path, folder.visibility])), `folders: ${why}`);
    };
    await whole();
    return it;
  };
  /** Each note's document version, once saved here: what the next save must be made from. */
  const versions = new Map();
  const save = async (path, text) => {
    const row = store.rows.byPath(path);
    const held = await store.objects.get(row.storageKey);
    const answer = await ask("ws.collab.replace", { path, key: row.storageKey, noteId: row.noteId, rowEtag: row.etag, expectedEtag: versions.get(row.noteId) ?? held.etag, text, record: { at: tick() } });
    assert.equal(answer.recorded, true, JSON.stringify(answer).slice(0, 300));
    versions.set(row.noteId, answer.result.etag);
    return answer;
  };
  const create = async (path, tier = "team") => {
    made += 1;
    const id = idOf(made);
    const answer = await ask("ws.create", { path, noteId: id, key: `notes/${id}.md`, text: "# New\n", tier, at: tick() });
    assert.equal(answer.adopted, true, JSON.stringify(answer));
  };
  const trash = async (path, reader = OWNER) => {
    const answer = await ask("ws.write.trash", { path, scope: reader.scope });
    assert.equal(answer.ok, true, JSON.stringify(answer));
    return answer;
  };
  const settle = async () => {
    while (waits.length) await Promise.all(waits.splice(0));
  };
  return { object, store, ask, push, list, app, save, create, trash, rowOf, tick, settle, folderId: (path) => folders.get(path) };
}

const names = (answer) => answer.entries.map((entry) => entry.path).sort();

test("an ordinary save reaches the app, though it sends no notice", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  let told = 0;
  const notice = w.store.onTreeChange;
  w.store.onTreeChange = (change) => {
    told += 1;
    notice(change);
  };
  await w.save("projects/a.md", "# A\n\nNew words.\n");
  assert.equal(told, 0, "a save sends no notice; if it now does, say so here");
  const answer = await app.ask();
  assert.deepEqual(names(answer), ["projects/a.md"]);
  assert.deepEqual([answer.gone, answer.folders, answer.goneFolders], [[], [], []]);
  await app.matches("after a save");
  assert.equal(app.full, 1, "the save cost a second whole list");
});

test("a version a listing corrects reaches the app", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  const { storageKey } = w.rowOf["projects/a.md"];
  await w.store.objects.put(storageKey, "# changed under the row\n");
  // The control plane's own listing re-stamps the row (`rowVersions.js`).
  await w.ask("ws.rows.files", { after: null, limit: 100, root: null, audience: "member" });
  assert.deepEqual(names(await app.ask()), ["projects/a.md"]);
  await app.matches("after a re-stamp");
});

test("with nothing changed the answer is empty and the marker the same", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  assert.match(app.marker, MARKER);
  const before = app.marker;
  const answer = await app.ask();
  assert.deepEqual(answer, { served: true, changes: true, entries: [], gone: [], folders: [], goneFolders: [], marker: before, manifestUsable: true });
});

test("a new note in a new folder brings both; its last note leaving takes the folder too", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  await w.create("projects/fresh/note.md");
  const came = await app.ask();
  assert.deepEqual(names(came), ["projects/fresh/note.md"]);
  assert.deepEqual(came.folders.map((folder) => folder.path), ["projects/fresh"]);
  await app.matches("after a new folder");
  await w.trash("projects/fresh/note.md");
  const left = await app.ask();
  assert.deepEqual(left.gone, ["projects/fresh/note.md"]);
  assert.deepEqual(left.goneFolders, ["projects/fresh"]);
  await app.matches("after the last note left");
  assert.equal(app.full, 1);
});

test("a trashed file is gone by name; a trashed folder is a whole list", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  await w.trash("projects/a.md");
  assert.deepEqual((await app.ask()).gone, ["projects/a.md"]);
  await app.matches("after a trashed file");
  await w.trash("projects/deep");
  const answer = await app.ask();
  assert.equal(answer.changes, undefined);
  assert.equal(answer.full, "folder");
  await app.matches("after a trashed folder");
});

test("nothing a reader may not see is named, counted or hinted at", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  const before = app.marker;
  const quiet = JSON.stringify(await app.ask());
  await w.save("projects/held.md", "# hidden words\n");
  await w.save("projects/secret/plan.md", "# hidden words\n");
  assert.equal(JSON.stringify(await app.ask()), quiet, "a hidden save changed the answer");
  await w.create("projects/secret/second.md", "private");
  assert.equal(JSON.stringify(await app.ask()), quiet, "a hidden new note in a folder already drawn changed the answer");
  await w.trash("projects/secret/second.md");
  assert.equal(JSON.stringify(await app.ask()), quiet, "a hidden trash changed the answer");
  assert.equal(app.marker, before);
  // The same row pushed again by the control plane, the only file in its folder.
  await w.ask("ws.rows.put", { rows: [{ ...w.rowOf["projects/secret/plan.md"], at: w.tick(), objectAt: Date.now() * 2 }] });
  assert.equal(JSON.stringify(await app.ask()), quiet, "a pushed hidden row changed the answer");
  await app.matches("after hidden changes");
  assert.equal(app.full, 1);
});

test("a folder made by a hidden note is drawn as a whole list draws it, and the note never named", async () => {
  const w = await world();
  w.store.rows.putRules(rulesAt(2, { notes: [...NOTES, { path: "projects/quiet/x.md", visibility: "private" }] }), "member");
  const app = await w.app(TEAM);
  const row = await w.push("projects/quiet/x.md");
  const came = await app.ask();
  assert.deepEqual(came.folders.map((folder) => folder.path), ["projects/quiet"]);
  assert.ok(!JSON.stringify(came).includes("x.md"));
  await app.matches("after a hidden note made a folder");
  await w.ask("ws.rows.remove", { ids: [row.id], at: w.tick() });
  const left = await app.ask();
  assert.deepEqual(left.goneFolders, ["projects/quiet"]);
  assert.ok(!JSON.stringify(left).includes("x.md"));
  await app.matches("after the hidden note left");
  // Made and emptied between two asks: nothing to tell.
  const marker = app.marker;
  const again = await w.push("projects/quiet/x.md");
  await w.ask("ws.rows.remove", { ids: [again.id], at: w.tick() });
  const answer = await app.ask();
  assert.deepEqual([answer.folders, answer.goneFolders, answer.marker], [[], [], marker]);
});

test("rules rewritten with no notice give a whole list, and a private note's old name never appears", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  // The note leaves the name its private rule covers, and the rule leaves with it, with no notice at all.
  await w.ask("ws.rows.remove", { ids: [w.rowOf["projects/held.md"].id], at: w.tick() });
  w.store.rows.putRules(rulesAt(2, { notes: [] }), "member");
  const old = app.marker;
  const answer = await app.ask();
  assert.equal(answer.full, "rules");
  // The old marker asked with again: what was recorded under the old rules is gone, not judged by the new ones.
  const again = await w.ask("ws.rows.tree", { ...TEAM, since: old });
  assert.equal(again.changes, undefined);
  assert.ok(!JSON.stringify([answer, again]).includes("held"));
  await app.matches("after a silent rewrite");
  // And with the notice a move or an access change sends.
  await w.save("projects/a.md", "# more\n");
  await w.ask("ws.rules.put", { rules: rulesAt(3, { notes: [{ path: "projects/a.md", visibility: "private" }] }), audience: "member" });
  assert.equal((await app.ask()).full, "rules");
  assert.ok(!app.files.has("projects/a.md"), "a note made private stayed in the app");
  await app.matches("after a rule change");
});

test("a moved note gives a whole list or its new name, and the old name is gone", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  const row = w.rowOf["projects/a.md"];
  await w.ask("ws.rows.put", { rows: [{ ...row, path: "projects/renamed.md", at: w.tick() }] });
  const answer = await app.ask();
  assert.deepEqual([names(answer), answer.gone], [["projects/renamed.md"], ["projects/a.md"]]);
  await app.matches("after a rename");
});

test("a pushed folder rename gives a whole list, even once the folder is empty", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  await w.ask("ws.rows.put", { rows: [{ id: w.folderId("projects/deep"), path: "projects/moved", kind: "folder", at: w.tick() }] });
  await w.ask("ws.rows.remove", { ids: [w.rowOf["projects/deep/one.md"].id], at: w.tick() });
  assert.equal((await app.ask()).changes, undefined);
  assert.ok(!app.files.has("projects/deep/one.md"));
  await app.matches("after a folder rename and a removal");
});

test("a change of groups alone gives a whole list, and so does another reader's marker", async () => {
  const w = await world();
  const app = await w.app(CREW);
  assert.ok(app.files.has("crew/c.md"));
  app.reader = TEAM;
  assert.equal((await app.ask()).full, "reader");
  assert.ok(!app.files.has("crew/c.md"), "a note of a group they left stayed in the app");
  await app.matches("after leaving a group");
  const owner = await w.app(OWNER);
  for (const reader of [TEAM, CREW, GUEST]) assert.equal((await w.ask("ws.rows.tree", { ...reader, since: owner.marker })).changes, undefined);
});

test("a watcher that throws loses nothing", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  w.object.tree.changed = () => {
    throw new Error("watcher down");
  };
  await w.create("projects/kept.md");
  await w.trash("projects/a.md");
  const answer = await app.ask();
  assert.deepEqual([names(answer), answer.gone], [["projects/kept.md"], ["projects/a.md"]]);
  await app.matches("after a watcher threw");
});

test("recording that fails starts the list again, and never fails the write", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  const under = w.store.rows.filesUnder;
  w.store.rows.filesUnder = () => {
    throw new Error("no read");
  };
  await w.ask("ws.rows.remove", { ids: [w.rowOf["projects/deep/one.md"].id], at: w.tick() });
  w.store.rows.filesUnder = under;
  assert.equal((await app.ask()).full, "failed");
  await app.matches("after a failed record");
});

test("a note saved between two pages of a whole list is told again", async () => {
  const w = await world();
  const first = await w.list(TEAM, { mark: true, limit: 1 });
  assert.match(first.marker, MARKER);
  const [done] = first.entries;
  await w.save(done.path, "# between pages\n");
  const second = await w.list(TEAM, { mark: true, cursor: first.cursor });
  assert.equal(second.marker, undefined, "only the first page carries a marker");
  assert.deepEqual(names(await w.ask("ws.rows.tree", { ...TEAM, since: first.marker })), [done.path]);
});

test("a whole copy, a restart and a marker nobody holds each give a whole list", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  await w.ask("ws.rows.snapshot", { epoch: "e1", rows: [], last: true, mode: "merge" });
  assert.equal((await app.ask()).full, "whole");
  w.store.rows.treeLog = treeChanges(w.store.rows);
  assert.equal((await app.ask()).full, "restart");
  assert.equal((await w.ask("ws.rows.tree", { ...TEAM, since: "object:0123456789abcdef0123" })).changes, undefined);
});

test("no marker for a list not asked for one, nor for a chat; a chat's ask is a whole list", async () => {
  const w = await world();
  assert.equal((await w.list(TEAM)).marker, undefined);
  const chat = { scope: "team", audience: "chat", groups: [], chatNames: ["@crew"] };
  assert.equal((await w.list(chat, { mark: true })).marker, undefined);
  const app = await w.app(TEAM);
  assert.equal((await w.ask("ws.rows.tree", { ...chat, since: app.marker })).changes, undefined);
});

/** The list alone over a bare table, for what would take thousands of calls through the door. */
function bare() {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  rows.pinWorkspace(WS);
  rows.putRules(rulesAt(1), "member");
  const log = treeChanges(rows);
  rows.treeLog = log;
  const judge = { clearance: { scope: "team", names: new Set() } };
  return { rows, log, judge, transact };
}
const file = (path, at = 1) => ({ id: `f-${path}`, path, kind: "file", at });

test("a list trimmed past the marker gives a whole list, however few paths are left", () => {
  const { rows, log, judge, transact } = bare();
  const old = log.mark(judge, "member");
  transact(() => {
    for (let n = 0; n <= MAX_PATHS; n += 500) rows.put(Array.from({ length: 500 }, (_, k) => file(`projects/n${n + k}.md`)));
  });
  assert.equal(log.sizes().paths, MAX_PATHS);
  assert.deepEqual(log.since(old, judge, "member"), { full: "trimmed" });
  const now = log.mark(judge, "member");
  assert.deepEqual(log.since(now, judge, "member").paths, []);
});

test("a marker told of nothing moves on, so hidden changes never pile up into a whole list", () => {
  const { rows, log, judge } = bare();
  const marker = log.mark(judge, "member");
  for (let round = 0; round < 3; round += 1) {
    rows.put([file(`mine/n${round}.md`)]);
    const found = log.since(marker, judge, "member");
    assert.deepEqual(found.paths, [`mine/n${round}.md`], "what an earlier ask passed over was looked at again");
    assert.equal(found.settle(false), marker);
  }
});

test("5,000 markers share one copy of each reader, and all go when the list starts again", () => {
  const { log } = bare();
  const reader = (k) => ({ clearance: { scope: "team", names: new Set([`@g${k}`]) } });
  const first = log.mark(reader(0), "member");
  for (let n = 0; n < MAX_MARKERS; n += 1) log.mark(reader(n % 4), "member");
  assert.deepEqual([log.sizes().markers, log.sizes().readers], [MAX_MARKERS, 4]);
  assert.equal(log.since(first, reader(0), "member").full, "restart", "the oldest marker was kept past the limit");
  log.noticed({ paths: null, rules: true });
  assert.deepEqual(log.sizes(), { paths: 0, folders: 0, markers: 0, readers: 0 });
});

test("more changes than one answer holds is a whole list, counted over what the reader may see alone", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  const rows = (folder, count) => Array.from({ length: count }, (_, n) => ({ id: `${folder}-${n}`, path: `${folder}/n${n}.md`, kind: "file", etag: "e", at: w.tick() }));
  await w.ask("ws.rows.put", { rows: rows("projects/secret", 500) });
  await w.ask("ws.rows.put", { rows: rows("projects/secret/more", 500) });
  await w.ask("ws.rows.put", { rows: rows("mine", 500) });
  assert.equal((await app.ask()).changes, true, "hidden files alone made a whole list");
  for (let n = 0; n <= MAX_ANSWER_PATHS / 500; n += 1) await w.ask("ws.rows.put", { rows: rows(`projects/b${n}`, 500) });
  assert.equal((await app.ask()).full, "many");
  await app.matches("after a big push");
});

test("what a write moved is said by kind, and a change nobody can describe is said to be one", () => {
  const tree = (moves) => ({ op: "tree", record: { moves, folders: [], removed: [] } });
  assert.deepEqual(movesOfChange([{ op: "wrote", record: { path: "a.md" } }]), []);
  assert.deepEqual(movesOfChange([{ op: "adopt", record: { path: "a.md" } }]), [{ kind: "file", to: "a.md" }]);
  assert.deepEqual(movesOfChange([tree([{ id: "x", kind: "folder", from: "a", to: "b", at: 1 }])]), [{ kind: "folder", from: "a", to: "b" }]);
  assert.equal(movesOfChange([{ op: "narrowBases", record: {} }]), null);
  assert.equal(movesOfChange([{ op: "something-new", record: { path: "a" } }]), null);
});

test("after any run of changes, each reader's copy is what a fresh whole list says", async () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    let state = seed * 7919;
    const random = (n) => {
      state = (state * 48271) % 2147483647;
      return state % n;
    };
    const w = await world();
    const apps = {};
    for (const [name, reader] of Object.entries(READERS)) apps[name] = await w.app(reader);
    const dirs = ["projects", "projects/deep", "projects/new", "projects/new/er", "projects/secret", "crew", "crew/sub", "mine", "mine/x"];
    let version = 1;
    let serial = 0;
    const files = () => w.store.rows.filesUnder("").filter((row) => !row.path.startsWith(".context/"));
    const pick = (list) => list[random(list.length)];
    const steps = {
      save: async () => await w.save(pick(files()).path, `# Saved ${(serial += 1)}\n`),
      push: async () => void (await w.push(`${pick(dirs)}/p${(serial += 1)}.md`)),
      create: async () => {
        const path = `${pick(dirs)}/c${(serial += 1)}.md`;
        await w.ask("ws.create", { path, noteId: idOf(900000 + serial), key: `notes/${idOf(900000 + serial)}.md`, text: "# n\n", tier: "team", at: w.tick() });
      },
      trash: async () => files().length > 3 && (await w.trash(pick(files()).path)),
      restore: async () => {
        const trashed = w.store.rows.filesUnder(".context/trash/");
        if (trashed.length > 0) {
          const from = pick(trashed).path;
          await w.ask("ws.write.restore", { from, to: from.split("/").slice(3).join("/"), scope: "private" });
        }
      },
      remove: async () => files().length > 3 && (await w.ask("ws.rows.remove", { ids: [w.store.rows.byPath(pick(files()).path).id], at: w.tick() })),
      rename: async () => {
        const row = w.store.rows.byPath(pick(files()).path);
        await w.ask("ws.rows.put", { rows: [{ ...row, path: `${pick(dirs)}/r${(serial += 1)}.md`, at: w.tick(), objectAt: Date.now() * 2 }] });
      },
      folder: async () => files().some((row) => row.path.startsWith("projects/new/")) && w.store.rows.byPath("projects/new") !== null && (await w.trash("projects/new")),
      rules: async () => {
        version += 1;
        const rules = rulesAt(version, { notes: [...NOTES, { path: pick(files()).path, visibility: "private" }] });
        for (const audience of ["member", "guest"]) await w.ask("ws.rules.put", { rules, audience });
      },
    };
    // Rules and folders whole lists follow are rarer than files changing, as they are in a real workspace.
    const kinds = ["save", "save", "push", "push", "create", "trash", "trash", "restore", "remove", "remove", "rename"];
    for (let step = 0; step < 60; step += 1) {
      const kind = step % 20 === 19 ? pick(["folder", "rules"]) : pick(kinds);
      await steps[kind]();
      for (const [name, app] of Object.entries(apps)) {
        if (random(3) !== 0) continue;
        await app.ask();
        await app.matches(`${name}, seed ${seed}, step ${step} (${kind})`);
      }
    }
    for (const [name, app] of Object.entries(apps)) {
      await app.ask();
      await app.matches(`${name}, seed ${seed}, at the end`);
      assert.ok(app.changes > app.full, `${name}: ${app.changes} answers of changes, ${app.full} whole lists`);
    }
    await w.settle();
  }
});

/** Pushed as the control plane pushes: rows, removals and rules in one `ws.apply`. */
const apply = (w, fields) => w.ask("ws.apply", { rows: [], removed: [], at: w.tick(), ...fields });

test("a late push never names what a private note was called", async () => {
  // The object moved the note itself, its rule with it, so no rule names the old path any more.
  for (const [why, late] of [["older, so the row is skipped", -1000], ["newer, so the object's own path is kept", 1000]]) {
    const w = await world();
    const row = w.rowOf["projects/held.md"];
    const moved = w.store.rows.originate({ id: row.id, fields: { path: "projects/offer.md" } }, w.tick());
    assert.notEqual(moved, null);
    const rules = rulesAt(2, { notes: [{ path: "projects/offer.md", visibility: "private" }] });
    for (const audience of ["member", "guest"]) await w.ask("ws.rules.put", { rules, audience });
    const app = await w.app(TEAM);
    const quiet = JSON.stringify(await app.ask());
    await w.ask("ws.rows.put", { rows: [{ ...row, at: Number(w.store.rows.byPath("projects/offer.md").at) + late }] });
    assert.notEqual(w.store.rows.byPath("projects/offer.md"), null, why);
    assert.equal(JSON.stringify(await app.ask()), quiet, why);
    await apply(w, { rows: [{ ...row, at: Number(w.store.rows.byPath("projects/offer.md").at) + late }] });
    assert.equal(JSON.stringify(await app.ask()), quiet, `${why}, in one transaction`);
    await app.matches(why);
  }
});

test("a push that fails leaves no name behind", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  const notes = [...NOTES, { path: "projects/hush.md", visibility: "private" }];
  const row = { id: "r-hush", noteId: idOf(77), path: "projects/hush.md", kind: "file", storageKey: "notes/x.md", etag: "e", size: 4, uploaded: 1000, at: w.tick() };
  const answer = await apply(w, { rows: [row], rules: { member: rulesAt(2, { notes }), guest: { folders: "malformed" } } });
  assert.equal(answer.kept, undefined, JSON.stringify(answer));
  assert.equal(w.store.rows.byPath("projects/hush.md"), null, "the push was not rolled back");
  const asked = await app.ask();
  assert.equal(asked.full, "undone");
  assert.ok(!JSON.stringify(asked).includes("hush"));
  await app.matches("after a push that failed");
  // One that rolls back before it recorded anything costs nobody a whole list.
  assert.throws(() => w.store.transact(() => { throw new Error("refused"); }), /refused/);
  assert.equal((await app.ask()).changes, true);
});

test("a pushed folder's own row is never a file that is gone", async () => {
  const w = await world();
  const app = await w.app(TEAM);
  await w.ask("ws.rows.put", { rows: [{ id: "d-empty", path: "projects/empty", kind: "folder", at: w.tick() }, { id: w.folderId("projects"), path: "projects", kind: "folder", at: w.tick() }] });
  const answer = await app.ask();
  assert.deepEqual([answer.entries, answer.gone, answer.folders, answer.goneFolders], [[], [], [], []]);
  await app.matches("after an empty folder");
});

test("a hidden rename says nothing, its folder included", async () => {
  const w = await world();
  // The only file of a folder the reader is shown, private under each of its names.
  const hidden = ["projects/q/x.md", "projects/q/y.md", "projects/q/in/y.md"].map((path) => ({ path, visibility: "private" }));
  w.store.rows.putRules(rulesAt(2, { notes: [...NOTES, ...hidden] }), "member");
  const row = await w.push("projects/q/x.md");
  const app = await w.app(TEAM);
  assert.ok(app.folders.has("projects/q"));
  const quiet = JSON.stringify(await app.ask());
  const pushed = (path) => w.ask("ws.rows.put", { rows: [{ ...row, path, at: w.tick() }] });
  await pushed("projects/q/y.md");
  assert.equal(JSON.stringify(await app.ask()), quiet, "renamed in its folder");
  // Into a new folder beneath: that one appeared, as a whole list shows, and the one above it did not.
  await pushed("projects/q/in/y.md");
  const answer = await app.ask();
  assert.deepEqual([answer.folders.map((folder) => folder.path), answer.goneFolders, answer.entries, answer.gone], [["projects/q/in"], [], [], []]);
  await app.matches("after hidden renames");
});

test("a move made in the object is followed by every reader", async () => {
  const w = await world();
  const set = [
    { token: "t-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "t-secret", kind: "folder", path: "projects/secret", base: "private", grantees: [] },
    { token: w.rowOf["projects/held.md"].noteId, kind: "file", path: "projects/held.md", base: "private", grantees: [] },
  ];
  const by = (key) => (a, b) => (a[key] < b[key] ? -1 : 1);
  const rendered = (audience) => {
    const { rules, overrides } = renderAccess(withChatSeal(set.map(({ token, ...row }) => ({ ...row, noteId: token }))), audience);
    return {
      etag: "m.2", accessVersion: 2,
      folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort(by("prefix")),
      notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort(by("path")),
    };
  };
  const pushed = await apply(w, { rules: { member: rendered("member"), guest: rendered("guest") }, access: { version: 2, rows: set, pending: [], accounts: false, sealsChats: false, moving: 0 } });
  assert.equal(pushed.access?.kept, true, JSON.stringify(pushed));
  const apps = {};
  for (const [name, reader] of Object.entries(READERS)) apps[name] = await w.app(reader);
  const moves = [
    ["projects/a.md", "projects/renamed.md"],
    ["projects/held.md", "projects/deep/held.md"],
    ["projects/renamed.md", "projects/secret/renamed.md"],
    ["projects/deep", "projects/shallow"],
    ["projects/secret/plan.md", "projects/shallow/plan.md"],
  ];
  for (const [from, to] of moves) {
    const answer = await w.ask("ws.write.move", { from, to, scope: "private" });
    assert.equal(answer.ok, true, `${from}: ${JSON.stringify(answer)}`);
    for (const [name, app] of Object.entries(apps)) {
      const told = await app.ask();
      await app.matches(`${name}, after ${from} moved`);
      if (name === "TEAM") assert.ok(!JSON.stringify(told).includes("held.md"), "a private note was named");
    }
  }
  await w.settle();
});
