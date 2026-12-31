/**
 * `src/workspaceStore/apartRows.js`: the record of rows held at two paths, and the narrowest reading of a path
 * (docs/decisions/storage-and-credentials/object-row-writes.md, "Keeping a push in step with the object"). Made-up ids.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { narrowerVisibility, SEALED } from "../src/privacy/engine.js";
import { judgedAccessRows, renderedRules, workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { settledRows, settledRules } from "../src/workspaceStore/apartRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { HELD, object, OPEN, WS } from "./pushedObject.mjs";

const NOW = 1_000_000;
const row = (id, kind, path, at = 1) => ({ id, kind, path, at, ...(kind === "file" ? { noteId: `note-${id}`, storageKey: `notes/${id}.md`, etag: "e" } : {}) });

function world(rows) {
  const { sql } = durableSqlite();
  const tree = workspaceRows(sql);
  tree.put(rows);
  const outbox = mirrorOutbox(sql);
  const { apart } = workspaceAccess(sql);
  /** One move, answered: taken, or not for `reason`. */
  const move = (id, kind, from, to, reason = null) => {
    const seq = outbox.enqueue("ws_one", { op: "tree", record: { moves: [{ id, kind, from, to, at: 1 }], folders: [], removed: [] } }, NOW);
    outbox.answered(outbox.pending(), reason === null ? [seq] : [], reason === null ? [] : [{ seq, reason }], NOW);
  };
  const list = () => apart.list().map(({ token, live, there, stopped }) => [token, live, there, stopped]);
  /** Every record, at one path or two: `[id, path]`. */
  const kept = () => sql.exec("SELECT id, path FROM ws_apart ORDER BY id").toArray().map(({ id, path }) => [id, path]);
  return { tree, outbox, apart, move, list, kept };
}

test("one record a row: the first path stands, and a move taken ends it", () => {
  const w = world([row("a", "file", "x/c.md")]);
  w.move("a", "file", "x/a.md", "x/b.md", "taken");
  w.move("a", "file", "x/b.md", "x/c.md", "changed");
  assert.deepEqual(w.list(), [["note-a", "x/c.md", "x/a.md", false]]);
  assert.equal(w.outbox.stats().skipped, 2);
  assert.equal(w.outbox.count(), 0);
  w.move("a", "file", "x/a.md", "x/c.md");
  assert.equal(w.apart.any(), false);
});

test("a folder taken along carries the paths under it, and one on record gives its own place", () => {
  const w = world([row("f", "folder", "y"), row("a", "file", "y/b.md"), row("g", "folder", "g2"), row("b", "file", "z.md")]);
  w.move("a", "file", "x/a.md", "x/b.md", "taken");
  w.move("f", "folder", "x", "y");
  w.move("g", "folder", "g1", "g2", "taken");
  w.move("b", "file", "g2/z.md", "z.md", "changed");
  assert.deepEqual(w.list().sort(), [["g", "g2", "g1", false], ["note-a", "y/b.md", "y/a.md", false], ["note-b", "z.md", "g1/z.md", false]]);
  // The same place by this object's name for it.
  assert.equal(w.apart.list().find((each) => each.token === "note-b").twin, "g2/z.md");
});

test("two folders at one name are told apart when that name is moved", () => {
  for (const [moved, taken, expected] of [
    ["f", false, { f: "x1", b: "x2/b.md", c: "x2/c.md" }],
    ["g", false, { f: "x1", a: "x1/a.md", g: "x2", b: "x2/b.md", c: "x2/c.md" }],
    ["g", true, { f: "x1", a: "x1/a.md" }],
  ]) {
    const w = world([row("f", "folder", "x2"), row("a", "file", "x2/a.md")]);
    w.move("f", "folder", "x1", "x2", "taken");
    const theirs = [row("g", "folder", "x2", 5), row("b", "file", "x2/b.md", 5)];
    w.tree.put(theirs);
    // Read before the record was made, a push says nothing of who has what.
    w.apart.pushed(theirs, NOW + 1999);
    assert.deepEqual(w.kept(), [["f", "x1"]]);
    w.apart.pushed(theirs, NOW + 2000);
    w.apart.pushed(theirs, NOW + 3000);
    assert.deepEqual(w.kept(), [["b", "x2/b.md"], ["f", "x1"]]);
    assert.equal(w.list().length, 1, "at one path, none is in two places");
    // One made here and taken is where the control plane was told.
    w.tree.put([row("c", "file", "x2/c.md", 5)]);
    const seq = w.outbox.enqueue("ws_one", { op: "adopt", record: { objectId: "c", path: "x2/c.md" } }, NOW);
    w.outbox.answered(w.outbox.pending(), [seq], [], NOW);
    w.tree.put([...["a", "b", "c"].map((id) => row(id, "file", `x3/${id}.md`, 9)), row(moved, "folder", "x3", 9)]);
    w.move(moved, "folder", "x2", "x3", taken ? null : "changed");
    const there = Object.fromEntries(w.apart.list().map((each) => [each.token.replace("note-", ""), each.there]));
    assert.deepEqual(there, expected, `${moved} ${taken}`);
  }
});

test("what is named in a folder while its move waits is told apart once that is not taken, and forgotten once it is", () => {
  for (const taken of [false, true]) {
    const w = world([row("f", "folder", "x2"), row("a", "file", "x2/a.md")]);
    const seq = w.outbox.enqueue("ws_one", { op: "tree", record: { moves: [{ id: "f", kind: "folder", from: "x1", to: "x2", at: 1 }], folders: [], removed: [] } }, NOW);
    const theirs = [row("b", "file", "x2/b.md", 5)];
    w.tree.put(theirs);
    assert.notEqual(w.apart.before(["b"]), null);
    w.apart.pushed(theirs, NOW);
    assert.deepEqual(w.kept(), [["b", "x2/b.md"]]);
    w.outbox.answered(w.outbox.pending(), taken ? [seq] : [], taken ? [] : [{ seq, reason: "taken" }], NOW);
    assert.deepEqual(w.kept(), taken ? [] : [["b", "x2/b.md"], ["f", "x1"]]);
  }
});

test("a move or folder taken into a folder on record is on record there, until the folder is not", () => {
  const w = world([row("f", "folder", "x2"), row("a", "file", "x2/a.md"), row("s", "folder", "x2/s")]);
  w.move("f", "folder", "x1", "x2", "taken");
  w.move("a", "file", "y/a.md", "x2/a.md");
  const seq = w.outbox.enqueue("ws_one", { op: "tree", record: { moves: [], folders: [{ id: "s", path: "x2/s" }], removed: [] } }, NOW);
  w.outbox.answered(w.outbox.pending(), [seq], [], NOW);
  assert.deepEqual(w.kept(), [["a", "x2/a.md"], ["f", "x1"], ["s", "x2/s"]]);
  // A push read before its move here was refused does not end or change its record.
  w.tree.put([row("a", "file", "z/a.md", 9)]);
  const later = NOW + 10_000;
  const move = w.outbox.enqueue("ws_one", { op: "tree", record: { moves: [{ id: "a", kind: "file", from: "x2/a.md", to: "z/a.md", at: 9 }], folders: [], removed: [] } }, later);
  w.outbox.answered(w.outbox.pending(), [], [{ seq: move, reason: "changed" }], later);
  w.apart.pushed([{ id: "a", kind: "file", path: "z/a.md" }], NOW + 5000);
  assert.deepEqual(w.kept()[0], ["a", "x2/a.md"]);
  w.apart.pushed([{ id: "f", kind: "folder", path: "x2" }], later + 2000);
  assert.deepEqual(w.kept(), [["a", "x2/a.md"]]);
});

test("a record left to this object is marked so only while every answer says it", () => {
  for (const [reasons, stopped] of [[["stopped"], true], [["stopped", "stopped"], true], [["stopped", "changed"], false], [["changed", "stopped"], false]]) {
    const w = world([row("a", "file", "x/z.md")]);
    reasons.forEach((reason, index) => w.move("a", "file", `x/${index}.md`, `x/${index + 1}.md`, reason));
    assert.deepEqual(w.list(), [["note-a", "x/z.md", "x/0.md", stopped]], reasons.join());
  }
  const w = world([row("a", "file", "x/1.md"), row("b", "file", "x/b.md")]);
  w.move("a", "file", "x/0.md", "x/1.md", "stopped");
  w.move("b", "file", "x/c.md", "x/b.md");
  assert.equal(w.list()[0][3], false);
});

test("a push read since says where the row is; one read before says nothing", () => {
  const w = world([row("a", "file", "x/b.md")]);
  w.move("a", "file", "x/a.md", "x/b.md", "taken");
  w.apart.pushed([{ id: "a", kind: "file", path: "x/b.md" }], NOW + 1999);
  assert.equal(w.apart.any(), true);
  w.apart.pushed([{ id: "a", kind: "file", path: "x/d.md" }], NOW + 2000);
  assert.deepEqual(w.list(), [["note-a", "x/b.md", "x/d.md", false]]);
  w.apart.pushedSet([{ token: "note-a", kind: "file", path: "x/b.md" }], NOW + 2000);
  assert.equal(w.apart.any(), false);
  // One the control plane removed has no record.
  w.move("a", "file", "x/a.md", "x/b.md", "taken");
  w.apart.removed(["a"]);
  assert.equal(w.apart.any(), true);
  w.tree.remove(["a"], 5);
  w.apart.removed(["a"]);
  assert.equal(w.apart.any(), false);
});

test("a folder gone here alone keeps its record for when its name is used again", () => {
  const w = world([row("g", "folder", "g2"), row("a", "file", "g2/a.md"), row("b", "file", "g2/b.md")]);
  w.move("g", "folder", "g1", "g2", "taken");
  w.tree.remove(["g"], 5);
  assert.deepEqual(w.list(), []);
  // What stood in it was the control plane's to have there.
  w.move("a", "file", "g2/a.md", "g3/a.md", "changed");
  assert.equal(w.apart.any(), true);
  w.tree.put([row("g", "folder", "g2", 6)]);
  assert.deepEqual(w.list().sort(), [["g", "g2", "g1", false], ["note-a", "g2/a.md", "g1/a.md", false]]);
  // Another folder there since is not the one gone.
  w.tree.remove(["g"], 7);
  const theirs = [row("h", "folder", "g2", 8), row("b", "file", "g2/b.md", 8)];
  w.tree.put(theirs);
  w.apart.pushed(theirs, NOW + 2000);
  w.move("b", "file", "g2/b.md", "g3/b.md", "changed");
  assert.deepEqual(w.list().map(([token]) => token), ["note-a"]);
  // Its removal taken ends it.
  const seq = w.outbox.enqueue("ws_one", { op: "tree", record: { moves: [], folders: [], removed: [{ id: "g", at: 9 }] } }, NOW);
  w.outbox.answered(w.outbox.pending(), [seq], [], NOW);
  w.tree.remove(["h"], 9);
  w.tree.put([row("g", "folder", "g2", 10)]);
  assert.deepEqual(w.list().map(([token]) => token), ["note-a"]);
});

/** `f` had at `x2` here and at `x1` there. */
const away = (rows = []) => {
  const w = world([row("f", "folder", "x2"), ...rows]);
  w.move("f", "folder", "x1", "x2", "taken");
  return w;
};
/** Where the control plane has the note `id`, once its move out of `from` is not taken. */
const outOf = (w, from, id) => {
  w.tree.put([row(id, "file", `w/${id}.md`, 50)]);
  w.move(id, "file", `${from}/${id}.md`, `w/${id}.md`, "changed");
  return w.apart.list().find((each) => each.token === `note-${id}`).there;
};

test("a folder emptied here has what left it, and nothing another folder has at its name", () => {
  for (const taken of [false, true]) {
    const w = away([row("a", "file", "x2/a.md")]);
    w.tree.remove(["f"], 4);
    const theirs = [row("g", "folder", "x2", 5), row("b", "file", "x2/b.md", 5), row("c", "file", "x2/c.md", 5)];
    w.tree.put(theirs);
    w.apart.pushed(theirs, NOW + 2000);
    // Its move out is answered once the other folder is there.
    assert.equal(outOf(w, "x2", "a"), "x1/a.md");
    // One a push read too soon to tell of.
    w.tree.put([row("d", "file", "x3/d.md", 9), row("g", "folder", "x3", 9), row("b", "file", "x3/b.md", 9), row("c", "file", "x3/c.md", 9)]);
    w.move("g", "folder", "x2", "x3", taken ? null : "changed");
    const there = taken ? "x3" : "x2";
    for (const id of ["b", "d"]) assert.equal(outOf(w, "x3", id), `${there}/${id}.md`, `${id} ${taken}`);
    // Its own name used again is where it was.
    w.tree.put([row("f", "folder", "x2", 60)]);
    assert.equal(outOf(w, "x2", "e"), "x1/e.md");
  }
});

test("a folder moved along with another at its name and emptied since is where the two went", () => {
  const w = away();
  w.tree.put([row("f", "folder", "x3", 8)]);
  w.tree.remove(["f"], 9);
  w.move("g", "folder", "x2", "x3", null);
  w.tree.put([row("f", "folder", "x3", 10)]);
  assert.equal(outOf(w, "x3", "a"), "x1/a.md");
});

test("what is in a folder on record is that folder's, whichever has the name above it", () => {
  const w = away([row("g", "folder", "x2"), row("s", "folder", "x2/s"), row("a", "file", "x2/s/a.md")]);
  w.move("s", "folder", "y/s", "x2/s", null);
  w.tree.put([row("g", "folder", "x3", 9), row("s", "folder", "x3/s", 9), row("a", "file", "x3/s/a.md", 9)]);
  w.move("g", "folder", "x2", "x3", "changed");
  assert.equal(outOf(w, "x3/s", "a"), "x2/s/a.md");
  // One the control plane has in neither.
  const v = away([row("g", "folder", "x2"), row("s", "folder", "x2/s"), row("a", "file", "x2/s/a.md")]);
  v.move("s", "folder", "y/s", "x2/s", "changed");
  v.tree.put([row("g", "folder", "x3", 9), row("s", "folder", "x3/s", 9), row("a", "file", "x3/s/a.md", 9)]);
  v.move("g", "folder", "x2", "x3", "changed");
  assert.equal(outOf(v, "x3/s", "a"), "y/s/a.md");
});

test("a folder moved to a name one emptied here had brings its own", () => {
  for (const taken of [false, true]) {
    const w = away();
    w.tree.remove(["f"], 4);
    w.tree.put([row("h", "folder", "x2", 5), row("a", "file", "x2/a.md", 5)]);
    w.move("h", "folder", "y", "x2", taken ? null : "changed");
    assert.equal(outOf(w, "x2", "a"), taken ? "x2/a.md" : "y/a.md");
  }
});

test("what moved again before the first answer is where it stood when the first was made", () => {
  // `m` moves twice alike, so its second move is not its first.
  const moves = (list) => list.map(([id, kind, from, to]) => ({ op: "tree", record: { moves: [{ id, kind, from, to, at: 1 }], folders: [], removed: [] } }));
  const all = (w, list) => {
    for (const change of moves(list)) w.outbox.enqueue("ws_one", change, NOW);
    const pending = w.outbox.pending();
    w.outbox.answered(pending, [], pending.map(({ seq }) => ({ seq, reason: "changed" })), NOW);
    return Object.fromEntries(w.apart.list().map(({ token, there }) => [token.replace("note-", ""), there]));
  };
  // Onto the name of one emptied here: its own note, and a folder in it with another, both out again.
  const w = away();
  w.tree.remove(["f"], 4);
  w.tree.put([row("h", "folder", "x2", 5), row("a", "file", "w/a.md", 5), row("s", "folder", "w/s", 5), row("b", "file", "w/s/b.md", 5), row("c", "file", "x2/d.md", 5), row("m", "file", "x2/m.md", 5)]);
  assert.deepEqual(
    all(w, [["h", "folder", "y", "x2"], ["a", "file", "x2/a.md", "w/a.md"], ["s", "folder", "x2/s", "w/s"], ["c", "file", "x2/c.md", "x2/d.md"], ["m", "file", "x2/m.md", "x2/n.md"], ["m", "file", "x2/n.md", "x2/m.md"]]),
    { h: "y", a: "y/a.md", s: "y/s", c: "y/c.md", m: "y/m.md" },
  );
  assert.equal(outOf(w, "w/s", "b"), "y/s/b.md");
  // The same move made twice, another folder come to the name between: the second is not taken for the first.
  const v = world([row("g", "folder", "x3"), row("f", "folder", "x3"), row("a", "file", "x3/a.md")]);
  assert.equal(all(v, [["g", "folder", "x2", "x3"], ["g", "folder", "x3", "x2"], ["f", "folder", "x1", "x2"], ["g", "folder", "x2", "x3"]]).a, "x1/a.md");
});

test("of two folders at one name, the one a move leaves keeps its record there", () => {
  // `f` is still at the name: only `g` was moved, with what was in both.
  const w = away([row("a", "file", "x3/a.md")]);
  w.tree.put([row("g", "folder", "x3", 5)]);
  w.move("g", "folder", "x2", "x3", "changed");
  assert.equal(outOf(w, "x3", "a"), "x1/a.md");
  const seq = w.outbox.enqueue("ws_one", { op: "adopt", record: { objectId: "b", path: "x2/b.md" } }, NOW);
  w.tree.put([row("b", "file", "x2/b.md", 6)]);
  w.outbox.answered(w.outbox.pending(), [seq], [], NOW);
  // So what was made there since is told apart when `f` is moved in its turn.
  w.tree.put([row("f", "folder", "x4", 8), row("b", "file", "x4/b.md", 8)]);
  w.move("f", "folder", "x2", "x4", "changed");
  assert.equal(outOf(w, "x4", "b"), "x2/b.md");
});

test("two folders at one name in two at one name are told apart too", () => {
  for (const renamed of [false, true]) {
    // `s` is in `f`; `t`, with `b`, is where the control plane has it.
    const w = away([row("s", "folder", "x2/s"), row("a", "file", "x2/s/a.md")]);
    const theirs = [row("g", "folder", "x2", 5), row("t", "folder", "x2/s", 5), row("b", "file", "x2/s/b.md", 5)];
    w.tree.put(theirs);
    w.apart.pushed(theirs, NOW + 2000);
    if (renamed) {
      w.tree.put([row("t", "folder", "x3", 9), row("a", "file", "x3/a.md", 9), row("b", "file", "x3/b.md", 9)]);
      w.move("t", "folder", "x2/s", "x3", "changed");
    }
    const at = renamed ? "x3" : "x2/s";
    assert.equal(outOf(w, at, "a"), "x1/s/a.md");
    assert.equal(outOf(w, at, "b"), "x2/s/b.md");
  }
  // Renamed at the outer name: a folder in it at one path on both sides does not speak for what is in it.
  const w = away([row("a", "file", "x2/s/a.md")]);
  const theirs = [row("g", "folder", "x2", 5), row("t", "folder", "x2/s", 5)];
  w.tree.put(theirs);
  w.apart.pushed(theirs, NOW + 2000);
  w.tree.put([row("g", "folder", "x3", 9), row("t", "folder", "x3/s", 9), row("a", "file", "x3/s/a.md", 9)]);
  w.move("g", "folder", "x2", "x3", "changed");
  assert.equal(outOf(w, "x3/s", "a"), "x1/s/a.md");
});

test("a folder on record elsewhere that is stood up again is moved there, with what is in it", () => {
  const w = away([row("a", "file", "x2/a.md")]);
  w.tree.remove(["f"], 4);
  assert.equal(outOf(w, "x2", "a"), "x1/a.md");
  w.tree.put([row("f", "folder", "x2", 5)]);
  const seq = w.outbox.enqueue("ws_one", { op: "tree", record: { moves: [], folders: [{ id: "f", path: "x2" }], removed: [] } }, NOW);
  w.outbox.answered(w.outbox.pending(), [seq], [], NOW);
  assert.deepEqual(w.kept(), [["a", "x2/a.md"]]);
  // What is at its old place here went too, but not where another folder has that name.
  for (const other of [false, true]) {
    const v = away([row("b", "file", "x1/b.md")]);
    if (other) {
      v.tree.put([row("h", "folder", "x1", 5)]);
      v.move("h", "folder", "y", "x1", "changed");
      v.apart.pushed([{ id: "b", kind: "file", path: "y/b.md" }], NOW + 2000);
    }
    const again = v.outbox.enqueue("ws_one", { op: "tree", record: { moves: [], folders: [{ id: "f", path: "x2" }], removed: [] } }, NOW);
    v.outbox.answered(v.outbox.pending(), [again], [], NOW);
    assert.equal(v.list().find(([token]) => token === "note-b")?.[2], other ? undefined : "x2/b.md");
  }
});

test("a folder a move left empty is on record until the control plane answers for it", () => {
  const emptied = (reason, moves = [{ id: "a", kind: "file", from: "x/a.md", to: "y/a.md", at: 1 }]) => {
    const w = world([row("f", "folder", "x"), row("a", "file", "y/a.md")]);
    w.tree.remove(["f"], 4);
    const seq = w.outbox.enqueue("ws_one", { op: "tree", record: { moves, folders: [], removed: [{ id: "f", at: 4 }] } }, NOW);
    w.outbox.answered(w.outbox.pending(), reason === null ? [seq] : [], reason === null ? [] : [{ seq, reason }], NOW);
    return w;
  };
  assert.deepEqual(emptied(null).kept(), []);
  // Only a move leaves one empty; one trashed here is not kept on record.
  assert.deepEqual(emptied("changed", []).kept(), []);
  const w = emptied("changed");
  assert.deepEqual(w.kept(), [["a", "x/a.md"], ["f", "x"]]);
  assert.deepEqual(w.apart.gone().map(({ token, there }) => [token, there]), [["f", "x"]]);
  // Where it goes there, what the control plane has in it goes too.
  w.apart.pushed([{ id: "f", kind: "folder", path: "z/x" }], NOW + 2000);
  assert.deepEqual(w.list(), [["note-a", "y/a.md", "z/x/a.md", false]]);
  w.apart.removed(["f"]);
  assert.deepEqual(w.kept(), [["a", "z/x/a.md"]]);
  // One on record already keeps that, and one in such a folder is where that has it.
  for (const [rows, from, id, there] of [[[], "x2", "f", "x1"], [[row("s", "folder", "x2/s")], "x2/s", "s", "x1/s"]]) {
    const v = away([...rows, row("a", "file", "y/a.md")]);
    v.tree.remove([id], 5);
    const seq = v.outbox.enqueue("ws_one", { op: "tree", record: { moves: [{ id: "a", kind: "file", from: `${from}/a.md`, to: "y/a.md", at: 5 }], folders: [], removed: [{ id, at: 5 }] } }, NOW);
    v.outbox.answered(v.outbox.pending(), [], [{ seq, reason: "changed" }], NOW);
    assert.equal(new Map(v.kept()).get(id), there);
  }
  // One left to this object is marked so, as its note is.
  const left = emptied("stopped");
  assert.deepEqual(left.apart.gone(), []);
  left.tree.put([row("f", "folder", "w", 6)]);
  assert.deepEqual(left.list().map(([token, , , stopped]) => [token, stopped]).sort(), [["f", true], ["note-a", true]]);
});

test("one at a single path is listed with the rest where it is read by its folders", () => {
  const w = away();
  const theirs = [row("b", "file", "x2/b.md", 5)];
  w.tree.put(theirs);
  w.apart.pushed(theirs, NOW + 2000);
  assert.deepEqual(w.apart.held().map(({ token }) => token).sort(), ["f", "note-b"]);
  assert.deepEqual(w.apart.list().map(({ token }) => token), ["f"]);
});

test("a row on record is read by the control plane's folder over it, by the name sent and by its place since", () => {
  const shut = { ...judged("s", "folder", "x/new", "private"), sentAt: "x/s" };
  const top = judged("top", "folder", "x", "team");
  const n = (there) => [{ token: "n", kind: "file", live: "x/n.md", there, twin: "x/none/n.md" }];
  const at = (there, more = []) => bases(settledRows([top, shut], { apart: [...n(there), ...more] }))["x/n.md"];
  assert.equal(at("x/s/n.md"), "private");
  assert.equal(at("x/new/n.md"), "private");
  assert.equal(at("x/other/n.md"), undefined);
  // On record itself, it is where its record says.
  assert.equal(at("x/then/n.md", [{ token: "s", kind: "folder", live: "x/new", there: "x/then", twin: "x/else" }]), "private");
  // At one path on both sides, in another folder there.
  const same = [{ token: "n", kind: "file", live: "x/f/n.md", there: "x/f/n.md", twin: "x/f/n.md" }];
  assert.equal(bases(settledRows([top, judged("f", "folder", "x/f", "team"), { ...shut, sentAt: "x/f" }], { apart: same }))["x/f/n.md"], "private");
  for (const rows of [[shut, judged("f", "folder", "x/s", "team")], [judged("f", "folder", "x/s", "team"), shut]]) assert.equal(bases(settledRows([top, ...rows], { apart: n("x/s/n.md") }))["x/n.md"], "private");
  // Its folder there, by this object's name for the place, comes to be no wider than another at that path.
  const near = [top, judged("f", "folder", "x/s", "private"), judged("s", "folder", "x/s/t", "team"), judged("y", "folder", "y", "team"), judged("o", "file", "x/s/t/n.md", "team")];
  const far = [{ token: "n", kind: "file", live: "y/n.md", there: "x/n.md", twin: "x/s/t/n.md" }];
  assert.equal(bases(settledRows(near, { apart: far, shared: [{ kind: "folder", path: "x/s/t" }] }))["y/n.md"], "private");
  // A folder on record has what the control plane has in it, by the name sent, by a row here or by none.
  const o = [{ token: "o", kind: "folder", live: "x/new", there: "x/o", twin: "x/o" }];
  const inner = (path) => ({ ...judged("i", "folder", path, "private"), sentAt: "x/o/in" });
  for (const path of ["x/o/in", "y/in"]) assert.equal(bases(settledRows([top, judged("y", "folder", "y", "team"), inner(path)], { apart: o }))["x/new/in"], "private");
  // At one place on both sides there is nothing to carry.
  assert.equal(bases(settledRows([top, judged("y", "folder", "y", "team"), inner("y/in")], { apart: [{ ...o[0], live: "x/o" }] }))["x/o/in"], undefined);
  // And by where a record says it is since: the row is in one folder, on record at the same place as the other.
  const two = [{ token: "p", kind: "folder", live: "x/y", there: "x/z/o", twin: "x/z/o" }, { token: "o", kind: "folder", live: "x/z/new", there: "x/z/o", twin: "x/y" }];
  assert.equal(bases(settledRows([top, judged("z", "folder", "x/z", "team"), inner("x/y/in")], { apart: two }))["x/z/new/in"], "private");
  // One emptied here is where its record has it since, whatever name was sent.
  const gone = [{ token: "i", there: "x/o/in" }];
  assert.equal(bases(settledRows([top, { ...inner("x/w/in"), sentAt: "x/w/in" }], { apart: o, gone }))["x/new/in"], "private");
  assert.equal(bases(settledRows([top, { ...inner("x/w/in"), sentAt: "x/w/in" }], { apart: n("x/o/in/n.md"), gone }))["x/n.md"], "private");
  // The name sent comes with the row.
  const set = { rows: [{ token: "top", kind: "folder", path: "x", base: "team", grantees: [] }, { token: "s", kind: "folder", path: "x/s", base: "private", grantees: [] }], pending: [], accounts: false };
  assert.equal(bases(judgedAccessRows(set, (row) => (row.token === "s" ? "x/new" : row.path), NOW, { apart: n("x/s/n.md"), shared: [] }))["x/n.md"], "private");
});

const judged = (noteId, kind, path, base, grantees = []) => ({ noteId, kind, path, base, grantees });
const bases = (rows) => Object.fromEntries(rows.map((entry) => [entry.path, entry.base]));

test("a path is read by the narrowest of what stands there", () => {
  const top = judged("t", "folder", "x", "team");
  const list = [{ kind: "user", id: "u1", role: "view" }];
  for (const [a, b, base] of [["team", "team", "team"], ["team", "private", "private"], ["private", "team", "private"]]) {
    const [, one, more] = settledRows([top, judged("a", "file", "x/a.md", a), judged("b", "file", "x/a.md", b, list)]);
    assert.deepEqual([one.base, one.grantees, more], [base, [], undefined]);
  }
  const shut = judged("s", "folder", "x/s", "private");
  assert.deepEqual(bases(settledRows([top, shut, judged("a", "file", "x/s/a.md", "team")], { shared: [{ kind: "file", path: "x/s/a.md" }] })), { x: "team", "x/s": "private", "x/s/a.md": "private" });
  const apart = [{ token: "n", kind: "file", live: "x/n.md", there: "x/s/n.md", twin: "x/s/n.md" }];
  assert.deepEqual(bases(settledRows([top, shut], { apart })), { x: "team", "x/n.md": "private", "x/s": "private" });
  // Its own setting is the same in both places.
  assert.equal(bases(settledRows([top, shut, judged("n", "file", "x/n.md", "team")], { apart }))["x/n.md"], "team");
  // A folder's settings, its own and those under it, stand at its other place too.
  const moved = [{ token: "s", kind: "folder", live: "x/s", there: "x/o", twin: "y/o" }];
  const under = settledRows([top, judged("y", "folder", "y", "team"), judged("s", "folder", "x/s", "team"), judged("i", "folder", "x/s/in", "private")], { apart: moved });
  assert.deepEqual(bases(under), { x: "team", "x/s": "team", "x/s/in": "private", "x/o/in": "private", y: "team", "y/o/in": "private" });
  // A path read as the team's here is closed with its folder all the same.
  const listed = [top, judged("p", "folder", "x/p", "team", list), judged("g", "folder", "x/g", "private"), judged("o", "folder", "x/o", "team")];
  const inIt = [
    { token: "m", kind: "file", live: "x/p/m.md", there: "x/m.md", twin: "x/m.md" },
    { token: "o", kind: "folder", live: "x/o", there: "x/p/o", twin: "x/p/o" },
    { token: "g", kind: "folder", live: "x/g", there: "x/p", twin: "x/p" },
  ];
  assert.deepEqual(bases(settledRows(listed, { apart: inIt })), { x: "team", "x/g": "private", "x/o": "team", "x/p": "private", "x/p/m.md": "private", "x/p/o": "private" });
  // Another row's setting at the control plane's place is not its folder's.
  const other = [judged("y", "file", "x/s/n.md", "team"), top, shut];
  assert.equal(bases(settledRows(other, { apart }))["x/n.md"], "private");
  const plain = [top, shut];
  assert.equal(settledRows(plain), plain);
});

test("rules sent speak for a row where it is held here too", () => {
  const sent = { etag: "e", folders: [{ prefix: "x", visibility: "team" }, { prefix: "x/s", visibility: "private" }, { prefix: "x/f1/in", visibility: "private" }], notes: [{ path: "x/a.md", visibility: "private" }, { path: "x/b.md", visibility: "team" }] };
  const says = (options) => {
    const { folders, notes, etag } = settledRules(sent, { apart: [], shared: [], narrower: narrowerVisibility, ...options });
    assert.equal(etag, "e");
    return Object.fromEntries([...folders.map((entry) => [entry.prefix, entry.visibility]), ...notes.map((entry) => [entry.path, entry.visibility])]);
  };
  const as = { x: "team", "x/s": "private", "x/f1/in": "private", "x/a.md": "private", "x/b.md": "team" };
  assert.deepEqual(says({}), as);
  assert.deepEqual(says({ apart: [{ kind: "file", live: "x/b.md", theres: ["x/a.md"] }] }), { ...as, "x/b.md": "private" });
  assert.deepEqual(says({ apart: [{ kind: "file", live: "x/c.md", theres: ["x/s/c.md"] }] }), { ...as, "x/c.md": "private" });
  assert.deepEqual(says({ apart: [{ kind: "folder", live: "x/f2", twin: "x/f1", theres: ["x/f1"] }] }), { ...as, "x/f1": "team", "x/f2": "team", "x/f2/in": "private" });
  // Also at that place as this object names it.
  assert.deepEqual(says({ apart: [{ kind: "folder", live: "x/f2", twin: "x/f3", theres: ["x/f1"] }] }), { ...as, "x/f2": "team", "x/f2/in": "private", "x/f3": "team", "x/f3/in": "private" });
  assert.deepEqual(says({ shared: [{ kind: "file", path: "x/s/b.md" }] }), { ...as, "x/s/b.md": "private" });
  // A path with no setting of its own is no wider than the folder above it comes to be; one with its own keeps it.
  const held = { kind: "folder", live: "x/h", twin: "x/s", theres: ["x/s"] };
  const inIt = (there) => ({ kind: "file", live: "x/h/n.md", theres: [there] });
  for (const order of [(a, b) => [a, b], (a, b) => [b, a]]) {
    assert.equal(says({ apart: order(held, inIt("x/n.md")) })["x/h/n.md"], "private");
    assert.equal(says({ apart: order(held, inIt("x/b.md")) })["x/h/n.md"], "team");
  }
  assert.equal(says({ apart: [held], shared: [{ kind: "file", path: "x/h/m.md" }] })["x/h/m.md"], "private");
});

test("what a record alone closes is left out of what a change is decided by", async () => {
  const o = await object();
  const plain = o.store.access.memberRules(NOW);
  assert.equal(plain.lasting, plain.rules);
  o.store.rows.put([{ id: "row-s", path: "areas/s2", kind: "folder", at: 1 }]);
  await o.push(110, { rows: [OPEN, HELD, { token: "row-s", kind: "folder", path: "areas/s2", base: "private", grantees: [] }] });
  o.store.access.apart.answered([{ change: { op: "tree", record: { moves: [{ id: "row-s", kind: "folder", from: "areas/s1", to: "areas/s2" }] } }, taken: false, reason: "taken" }], NOW);
  const { rules, lasting } = o.store.access.memberRules(NOW);
  const names = (each) => each.folders.filter((entry) => entry.visibility !== SEALED).map((entry) => `${entry.prefix}:${entry.visibility}`);
  assert.deepEqual(names(rules), ["areas:team", "areas/s1:private", "areas/s2:private"]);
  assert.deepEqual(names(lasting), ["areas:team", "areas/s2:private"]);

  // So a row that goes there, or is given that tier there, has it as a setting of its own; a new note is left to the control plane.
  const ids = [1, 2, 3, 4, 5].map((n) => `0190aaaa-0000-7000-8000-00000000010${n}`);
  const note = (noteId, path) => ({ id: `row-${noteId.slice(-1)}`, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag: "e", at: 1 });
  // The last keeps the folder there once the first has left it.
  o.store.rows.put([note(ids[4], "areas/s2/e.md"), note(ids[0], "areas/s2/a.md"), note(ids[1], "areas/s1/b.md"), note(ids[2], "areas/s1/c.md")]);
  await o.rename("areas/s2/a.md", "areas/s1/a.md", NOW + 1);
  const actor = { role: "owner", userId: "u1" };
  await o.write("ws.write.access", { path: "areas/s1/b.md", kind: "file", base: "private", tier: "private", actor }, NOW + 2);
  await o.write("ws.write.sharing", { path: "areas/s1/c.md", kind: "file", visibility: "private", actor }, NOW + 3);
  const own = new Map(o.store.access.set().rows.map((each) => [each.token, each.base]));
  assert.deepEqual(ids.slice(0, 3).map((id) => own.get(id)), ["private", "private", "private"]);
  const adopt = { workspaceId: WS, path: "areas/s1/d.md", noteId: ids[3], key: `notes/${ids[3]}.md`, etag: "e", size: 1, at: NOW + 4, tier: "private" };
  assert.equal((await (await serveWrites(o.store, "ws.write.adopt", adopt, NOW + 4)).json()).reason, "wider_here");
});

test("one at a single path is read by its folder on each side, by every kind of push", async () => {
  const id = "0190aaaa-0000-7000-8000-000000000110";
  const twice = (access) => ({ ...access, rows: [...access.rows, access.rows[0]] });
  for (const sent of [{}, { alone: true }, { set: twice }]) {
    const o = await object();
    // `s`, with a setting, is here at a name in `g`; there it is elsewhere.
    o.store.rows.put([{ id: "row-g", path: "areas/g", kind: "folder", at: 1 }, { id: "row-s", path: "areas/g/s", kind: "folder", at: 1 }]);
    o.store.access.apart.answered([{ change: { op: "tree", record: { moves: [{ id: "row-s", kind: "folder", from: "areas/s", to: "areas/g/s" }] } }, taken: false, reason: "taken" }], NOW);
    const set = (token, path, base) => ({ token, kind: "folder", path, base, grantees: [] });
    const rows = (base) => [OPEN, HELD, set("row-g", "areas/g", base), set("row-s", "areas/s", "team")];
    const note = { id: "row-n", noteId: id, path: "areas/g/s/n.md", kind: "file", storageKey: `notes/${id}.md`, etag: "e", at: 1 };
    await o.push(110, { rows: rows("team"), live: [note], at: NOW + 2000 });
    assert.equal(o.seen("areas/g/s/n.md"), "team");
    await o.push(120, { rows: rows("private"), at: NOW + 3000, ...sent });
    assert.equal(o.seen("areas/g/s/n.md"), "private");
  }
});

test("this object's own rules are read by where a folder emptied here is since", async () => {
  const o = await object();
  o.store.rows.put([{ id: "row-s", path: "areas/s", kind: "folder", at: 1 }]);
  o.store.rows.remove(["row-s"], 5);
  o.store.access.apart.answered([{ change: { op: "tree", record: { moves: [{ id: "row-n", kind: "file", from: "areas/s/n.md", to: "areas/n.md" }], removed: [{ id: "row-s", at: 5 }] } }, taken: false, reason: "changed" }], NOW);
  assert.deepEqual(o.store.access.standing([]).gone.map(({ token, there }) => [token, there]), [["row-s", "areas/s"]]);
});

test("a push that removes the row ends its record", async () => {
  const o = await object();
  o.store.rows.put([{ id: "row-s", path: "areas/s2", kind: "folder", at: 1 }]);
  o.store.access.apart.answered([{ change: { op: "tree", record: { moves: [{ id: "row-s", kind: "folder", from: "areas/s1", to: "areas/s2" }] } }, taken: false, reason: "taken" }], NOW);
  await o.push(110, { at: 5, removed: ["row-s"] });
  assert.equal(o.store.access.apart.any(), false);
});

test("a chat's folder stays sealed however many rows stand there", () => {
  const path = "tex/groups/one-two-three";
  const home = (token, id) => ({ token, kind: "folder", path, base: null, grantees: [{ kind: "user", id, role: "edit" }] });
  const set = { rows: [home("g1", "u1"), home("g2", "u2")], pending: [], accounts: false };
  for (const audience of ["member", "guest"]) {
    const { folders } = renderedRules(judgedAccessRows(set, () => null, 0, { apart: [], shared: [{ kind: "folder", path }] }), audience);
    assert.deepEqual(folders, [{ prefix: "tex/groups", visibility: SEALED }], audience);
  }
});

test("a folder this object made is one with what the control plane names there, unless it is on record elsewhere", async () => {
  const made = `o_${"a".repeat(32)}`;
  const theirs = { token: "row-theirs", kind: "folder", path: "areas/made", base: "team", grantees: [] };
  const shut = { ...OPEN, base: "private" };
  for (const live of [[], [{ id: "row-theirs", path: "areas/made", kind: "folder", at: 2 }]]) {
    const o = await object();
    o.store.rows.put([{ id: made, path: "areas/made", kind: "folder", at: 1 }]);
    await o.push(110, { rows: [shut, HELD, theirs], live });
    assert.equal(o.seen("areas/made/a.md"), "team");
    assert.equal(o.seen("areas/a.md"), "private");
  }
  const o = await object();
  o.store.rows.put([{ id: made, path: "areas/made", kind: "folder", at: 1 }]);
  o.store.access.apart.answered([{ change: { op: "tree", record: { moves: [{ id: made, kind: "folder", from: "open/first", to: "areas/made" }] } }, taken: false, reason: "taken" }], NOW);
  o.store.rows.put([{ id: "row-open", path: "open", kind: "folder", at: 1 }]);
  await o.push(110, { rows: [shut, { ...OPEN, token: "row-open", path: "open" }, HELD, theirs] });
  assert.equal(o.seen("areas/made/a.md"), "private");
});
