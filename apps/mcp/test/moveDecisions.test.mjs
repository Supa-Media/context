// What `ws.write.move` decides that the control plane used to (`moveDecisions.js`, `archiveTwinMoves.js`): the folders a
// job keeps by name stay, a name that twins a neighbour is refused in words, a folder doing a job moves and takes its
// job with it, and its twin in the Archive follows in the same transaction. Nothing answers "ask somebody else".
import { test } from "node:test";
import assert from "node:assert/strict";
import { callMove, OWNER, pathOf, push, queued, ready, SET_ROWS, setOf, TEAM } from "./moveWrites.helpers.mjs";

const moved = async (store, move, caller = OWNER) => (await callMove(store, { ...move, ...caller })).json();
const note = (n, path) => ({ id: `row-x${n}`, noteId: `0190aaaa-0000-7000-8000-${String(n).padStart(12, "0")}`, path, kind: "file", storageKey: `notes/x${n}.md`, etag: `e-x${n}`, at: 2 });
const rowAt = (store, path) => store.sql.exec("SELECT * FROM ws_rows WHERE gone = 0 AND path = ?", path).toArray()[0];

// Sabotage: drop `ownFolderRefusal` from `moveTo` and each of these moves.
test("one of the Inbox's, Tex's or the data folder's own folders stays, and the refusal says why", async () => {
  for (const [from, to, says, id] of [
    ["inbox/email", "projects/email", /^Email is one of the Inbox's own folders/, "row-inbox-email"],
    ["tex/routines", "notes/routines", /^routines is one of Tex's own folders/, "row-tex-routines"],
    ["data/metrics", "notes/metrics", /^metrics is one of the data folder's own folders/, "row-data-metrics"],
  ]) {
    const { store, mirror } = await ready();
    const answer = await moved(store, { from, to });
    assert.equal(answer.code, "OWN_FOLDER");
    assert.match(answer.said, says);
    assert.equal(pathOf(store, id), from);
    assert.equal(mirror.count(), 0);
  }
});

test("a folder moves to the top level, and one with a job takes the job with it", async () => {
  const { store } = await ready();
  assert.equal((await moved(store, { from: "notes/old", to: "old" })).ok, true);
  assert.equal(pathOf(store, "row-old"), "old");
  assert.equal((await moved(store, { from: "projects/launch", to: "projects/renamed" })).ok, true);
  assert.equal(rowAt(store, "projects/renamed").role, "clients");
  assert.equal((await moved(store, { from: "projects", to: "Work" })).ok, true);
  assert.equal(rowAt(store, "Work").role, "projects");
  assert.equal(pathOf(store, "row-plan"), "Work/plan.md");
});

// Sabotage: drop `twinRefusal` and each of these is made.
test("a name that differs only by case from a neighbour's is refused by name, on the way there and at the end", async () => {
  const { store, mirror } = await ready();
  store.rows.put([{ id: "row-notes", path: "notes", kind: "folder", at: 2 }]);
  for (const [from, to, instead] of [
    ["notes/me.md", "resources/brief.md", "resources/Brief.md"],
    ["notes/me.md", "Projects/me.md", "projects/me.md"],
    ["notes/old", "Notes", "notes"],
  ]) {
    const answer = await moved(store, { from, to });
    assert.equal(answer.code, "TWIN", to);
    assert.ok(answer.said.includes(`Use ${instead} instead`), answer.said);
  }
  assert.equal(mirror.count(), 0);
});

test("a rename of its own name by case is made, and is not its own twin", async () => {
  const { store } = await ready();
  assert.equal((await moved(store, { from: "resources/Brief.md", to: "resources/brief.md" })).ok, true);
  assert.equal(pathOf(store, "row-twin"), "resources/brief.md");
  assert.equal((await moved(store, { from: "projects", to: "Projects" })).ok, true);
  assert.equal(pathOf(store, "row-plan"), "Projects/plan.md");
});

test("a top-level name whose job a renamed folder does is refused, naming that folder", async () => {
  const { store } = await ready();
  await moved(store, { from: "projects", to: "Work" });
  const answer = await moved(store, { from: "notes/old", to: "projects" });
  assert.equal(answer.code, "TWIN");
  assert.match(answer.said, /^Work is already this workspace's Projects folder/);
});

// Sabotage: drop the `filter(... seen(row))` in `nameTwin` and the refusal names the hidden note.
test("a twin the caller cannot see is never named, and never the reason", async () => {
  const { store } = await ready();
  store.rows.put([note(1, "projects/Hush.md")]);
  await push(store, setOf(6, [...SET_ROWS, { token: note(1).noteId, kind: "file", path: "projects/Hush.md", base: "private", grantees: [] }]));
  const answer = await moved(store, { from: "projects/team-note.md", to: "projects/hush.md" }, TEAM);
  assert.deepEqual(answer, { ok: false, code: "NOT_FOUND" });
  // A folder no row of the caller's shows is no neighbour either.
  store.rows.put([{ id: "row-quiet", path: "projects/Quiet", kind: "folder", at: 2 }]);
  await push(store, setOf(7, [...SET_ROWS, { token: "row-quiet", kind: "folder", path: "projects/Quiet", base: "private", grantees: [] }]));
  assert.equal(JSON.stringify(await moved(store, { from: "projects/team-note.md", to: "projects/quiet" }, TEAM)).includes("Quiet"), false);
});

// Sabotage: return [] from `twinsToFollow` and Archive keeps the old name.
test("a renamed built-in folder's place in the Archive follows it, mark, notes and all, in one transaction", async () => {
  const { store, mirror } = await ready();
  store.rows.put([note(1, "archive/projects/done.md")]);
  const answer = await moved(store, { from: "projects", to: "Work" });
  assert.equal(answer.ok, true);
  assert.equal(pathOf(store, "row-archive-twin"), "archive/Work");
  assert.equal(rowAt(store, "archive/Work").archive_of, "projects");
  assert.equal(pathOf(store, "row-x1"), "archive/Work/done.md");
  assert.ok(answer.files.some((file) => file.from === "archive/projects/done.md" && file.to === "archive/Work/done.md"));
  assert.equal(queued(mirror).filter((change) => change.op === "tree").length, 2);
  assert.deepEqual(answer.twins, [{ from: "archive/projects", to: "archive/Work", kind: "folder" }]);
});

test("a twin merges into what the Archive already holds at the new name, a taken note numbered", async () => {
  const { store } = await ready();
  store.rows.put([note(1, "archive/projects/done.md"), note(2, "archive/Work/done.md"), { id: "row-aw", path: "archive/Work", kind: "folder", at: 2 }]);
  const answer = await moved(store, { from: "projects", to: "Work" });
  assert.deepEqual(answer.twins, [{ from: "archive/projects/done.md", to: "archive/Work/done (2).md", kind: "note" }]);
  assert.equal(pathOf(store, "row-x1"), "archive/Work/done (2).md");
  assert.equal(pathOf(store, "row-x2"), "archive/Work/done.md");
  assert.equal(rowAt(store, "archive/projects"), undefined);
});

// Sabotage: return `followed.files` unfiltered and the private note is named to the team caller.
test("a caller is told only of the notes in the twin that they may see, and a private one stays private", async () => {
  const { store } = await ready();
  store.rows.put([note(1, "archive/resources/hush.md"), { id: "row-ar", path: "archive/resources", kind: "folder", at: 2 }, { id: "row-res", path: "resources", kind: "folder", at: 2 }]);
  const set = [...SET_ROWS, { token: "row-res", kind: "folder", path: "resources", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: note(1).noteId, kind: "file", path: "archive/resources/hush.md", base: "private", grantees: [] }];
  await push(store, setOf(6, set));
  const answer = await moved(store, { from: "resources", to: "projects/Library" }, TEAM);
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-x1"), "archive/projects/Library/hush.md");
  assert.equal(JSON.stringify(answer).includes("hush"), false);
  assert.equal((await moved(store, { from: "archive/projects/Library/hush.md", to: "notes/x.md" }, TEAM)).code, "NOT_FOUND");
});

// Sabotage: drop `ops.markTwins` and the folder it stood up has no mark.
// Sabotage: drop `keepShut` and the person on the other folder's list reads it.
test("a private note in a twin that merges into a folder somebody is on the list of stays private", async () => {
  const { store } = await ready();
  store.rows.put([note(1, "archive/projects/hush.md"), { id: "row-aw", path: "archive/Work", kind: "folder", at: 2 }]);
  await push(store, setOf(6, [...SET_ROWS.filter((row) => row.path !== "archive" && row.path !== "archive/projects"),
    { token: "row-archive", kind: "folder", path: "archive", base: "private", grantees: [] },
    { token: "row-aw", kind: "folder", path: "archive/Work", base: null, grantees: [{ kind: "user", id: "ann", role: "view" }] }]));
  const ann = { ...TEAM, groups: ["@#row-aw"] };
  const reads = async (path) => (await callMove(store, { from: path, to: path, ...ann })).json();
  assert.equal((await moved(store, { from: "projects", to: "Work" })).ok, true);
  assert.equal(pathOf(store, "row-x1"), "archive/Work/hush.md");
  assert.equal(store.access.set().rows.find((row) => row.token === note(1).noteId)?.base, "private");
  assert.equal((await reads("archive/Work/hush.md")).code, "NOT_FOUND");
});

test("what is archived marks the built-in folder's twin it lands under", async () => {
  const { store } = await ready();
  store.rows.put([{ id: "row-res", path: "resources", kind: "folder", at: 2 }]);
  const answer = await moved(store, { from: "resources/Brief.md", archive: { root: null, roots: [] } });
  assert.equal(answer.to, "archive/resources/Brief.md");
  assert.equal(rowAt(store, "archive/resources").archive_of, "resources");
});

test("an archive uses the folder the Archive already has under another case, and numbers a note that differs only by case", async () => {
  const { store } = await ready();
  store.rows.put([{ id: "row-an", path: "archive/Notes", kind: "folder", at: 2 }, note(1, "archive/Notes/Me.md")]);
  const answer = await moved(store, { from: "notes/me.md", archive: { root: null, roots: [] } });
  assert.equal(answer.to, "archive/Notes/me (2).md");
});
