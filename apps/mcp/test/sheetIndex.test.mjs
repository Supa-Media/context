// The row index of the CSV files apps declare (`src/workspaceStore/sheetIndex.js`), over real SQLite and the object's own
// rows, with a made-up app. Fake values only.
//
// Sabotage, each taken out alone and a case here seen to fail: the etag check on a hand-over, the reader's check on rows, on
// flagged files, on what waits, on what is behind and on the limit, the check that a file still has a declared name and
// isn't in the trash, the wipe and the rewrite after a new version, `rebuilt`, the app's switch on a save and on an answer,
// the limit on rows looked at, the filter past the lookup, each half of the trigger on an erase and its check for another
// live row, the sweep of files erased unseen, the look under a folder that moved, and the pause before a file is named again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defineApp } from "../../../packages/sdk/app.js";
import { compileSheets } from "../src/apps/sheetCatalog.js";
import { isEncryptedNote } from "../src/encryption/format.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { LOOKED_AT, sheetIndex } from "../src/workspaceStore/sheetIndex.js";
import { pathsOfChange } from "../src/workspaceStore/serveWrites.js";
import { treeOps } from "../src/workspaceStore/treeOps.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

const garden = (version = 1, id = "garden", file = "beds.csv") => defineApp({
  id, name: "Garden", version: "0.1.0", schemaVersion: 1, permissions: ["notes.read"], indexes: [], actions: [], views: [],
  sheets: [{
    id: "beds", version, file, key: "id",
    columns: [
      { name: "id", type: "text", required: true }, { name: "plant", type: "text", required: true },
      { name: "state", type: "text", values: ["sown", "grown", "gone"], reasons: true, lookup: true }, { name: "count", type: "number" }, { name: "who", type: "person", lookup: true },
    ],
  }],
});
const HEAD = "id,plant,state,count,who,my notes\n";

/** One workspace: `file` saves a file's row as the object does, `save` hands its text over too. */
function world({ on = () => true } = {}) {
  const db = new DatabaseSync(":memory:");
  const ran = [];
  const sql = {
    exec(query, ...binds) {
      ran.push(query);
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  const rows = workspaceRows(sql);
  const told = [];
  let at = Date.UTC(2026, 10, 3);
  let clock = 1_000;
  const start = (manifests = [garden()]) => sheetIndex(sql, { catalog: compileSheets(manifests), isOn: on, tell: (app, change) => told.push({ app, ...change }), now: () => clock });
  let index = start();
  const noteOf = (path) => rows.byPath(path)?.noteId;
  function file(path, { noteId = noteOf(path) ?? `n-${path}`, gone = false } = {}) {
    const etag = `e${(at += 1)}`;
    rows.put([{ id: `r-${noteId}`, noteId, path, kind: "file", storageKey: `files/${noteId}.csv`, etag, at, ...(gone ? { gone: true } : {}) }]);
    index.treeChanged({ paths: [path] });
    return etag;
  }
  const ops = treeOps(sql, { mintId: () => `o${(at += 1)}` });
  return {
    /** One of the tree's own operations, told to the index as the object tells it: by the paths the change names. */
    tree(op, asked) {
      const done = ops[op]({ now: (at += 1), ...asked });
      assert.equal(done.ok, true, JSON.stringify(done));
      const { from, to } = done.moved ?? {};
      const paths = pathsOfChange({ record: { moves: done.moved ? [done.moved] : [], folders: done.folders, removed: done.removed } });
      index.treeChanged({ paths });
      return { from, to, paths };
    },
    plan: (query) => db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...Array(query.split("?").length - 1).fill("x")).map((step) => step.detail).join("; "),
    folder: (path) => rows.put([{ id: `d-${path}`, path, kind: "folder", at: 1 }]),
    held: () => sql.exec("SELECT note_id FROM ws_sheet_rows UNION SELECT note_id FROM ws_sheet_files").toArray().map((row) => row.note_id),
    sql, rows, told, ran, file, noteOf,
    get index() { return index; },
    restart(...manifests) { index = start(manifests.length ? manifests : undefined); },
    wait: (ms) => (clock += ms),
    save(path, text) {
      const etag = file(path);
      return index.saved({ path, text, etag });
    },
    ask: (asked, sees = () => true) => index.rows("garden", "beds", asked, sees),
  };
}
const ids = (answer) => answer.rows.map((row) => `${row.path.split("/")[0]}:${row.id}`);

test("rows are found across every folder, filtered, sorted and in the file's own order", { skip }, () => {
  const w = world();
  w.index.stale();
  w.save("a/beds.csv", `${HEAD}1,Leek,Sown,4,Ann,\n2,Kale,grown,10,Bo,mine\n`);
  w.save("b/plot.beds.csv", `${HEAD}1,Pea,gone (slugs),,Ann,\n9,Bean,sown,2,,\n`);
  w.save("b/plan.csv", `${HEAD}1,Pea,sown,,Ann,\n`);
  assert.deepEqual(ids(w.ask()), ["a:1", "a:2", "b:1", "b:9"]);
  assert.deepEqual(ids(w.ask({ where: { state: "sown" } })), ["a:1", "b:9"]);
  assert.deepEqual(ids(w.ask({ where: { state: { contains: "gone" }, who: "Ann" } })), ["b:1"]);
  assert.deepEqual(ids(w.ask({ where: { count: { gte: 4 } }, sort: { count: "desc" } })), ["a:2", "a:1"]);
  assert.deepEqual(ids(w.ask({ sort: { count: "asc" } })), ["b:9", "a:1", "a:2", "b:1"], "by number, a missing value last");
  assert.deepEqual(ids(w.ask({ where: { who: { exists: false } } })), ["b:9"]);
  assert.deepEqual(ids(w.ask({ files: [w.noteOf("a/beds.csv")], where: { who: "Ann" } })), ["a:1"]);
  const [first] = w.ask({ limit: 1 }).rows;
  assert.deepEqual({ ...first, values: { ...first.values } }, { id: "1", noteId: "n-a/beds.csv", path: "a/beds.csv", line: 1, values: { id: "1", plant: "Leek", state: "sown", count: "4", who: "Ann" } });
  assert.deepEqual([w.ask({ limit: 1 }).more, w.ask().more, w.ask().behind], [true, false, false]);
  for (const wrong of [{ where: { "my notes": "mine" } }, { sort: { nothing: "asc" } }, { limit: 0 }, { limit: 2_001 }]) assert.throws(() => w.ask(wrong), TypeError);
  assert.throws(() => w.index.rows("park", "beds", {}, () => true), TypeError);
});

test("a filter on a lookup column reads that column's own index, and only the rows that match", { skip }, () => {
  const w = world();
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,Ann,\n`);
  w.ran.length = 0;
  w.ask({ where: { who: "Ann" } });
  const queries = w.ran.filter((each) => /FROM ws_sheet_rows/.test(each));
  assert.equal(queries.length, 2);
  for (const query of queries) {
    assert.match(query, /INDEXED BY ws_sheet_rows_k2 WHERE sheet = \? AND k2 = \?/);
    const plan = w.plan(query);
    assert.match(plan, query.includes("note_id = ?") ? /\(sheet=\? AND k2=\? AND note_id=\?\)/ : /COVERING INDEX ws_sheet_rows_k2 \(sheet=\? AND k2=\?\)/);
  }
});

test("a row is only its file's readers', judged when they ask, and says nothing of itself to anyone else", { skip }, () => {
  const w = world();
  w.index.stale();
  w.save("open/beds.csv", `${HEAD}1,Leek,sown,,,\n`);
  w.save("shut/beds.csv", `${HEAD}1,Kale,sown,,,\n2,Pea,wrong,,,\n`);
  const sees = (path) => path.startsWith("open/");
  assert.deepEqual(w.ask({}, sees), { ...w.ask({}, sees), more: false, behind: false });
  assert.deepEqual(ids(w.ask({}, sees)), ["open:1"]);
  assert.deepEqual([ids(w.ask({ files: ["n-shut/beds.csv"] }, sees)), w.index.flagged("garden", "beds", sees)], [[], []]);
  w.file("shut/beds.csv");
  assert.deepEqual([w.ask({}, sees).behind, w.ask().behind], [false, true], "a hidden file that waits is not hinted at");
  assert.deepEqual(w.index.stale(sees), []);
});

test("a move, a rename and the trash change what is answered at once, with nothing read again", { skip }, () => {
  const w = world();
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,,\n`);
  const etag = w.rows.byPath("a/beds.csv").etag;
  const place = (path, more = {}) => w.rows.put([{ id: "r-n-a/beds.csv", noteId: "n-a/beds.csv", path, kind: "file", etag, at: Date.UTC(2026, 10, 4) + (place.n = (place.n ?? 0) + 1), ...more }]);
  place("c/beds.csv");
  assert.deepEqual(ids(w.ask()), ["c:1"]);
  place("c/plan.csv");
  assert.deepEqual(ids(w.ask()), [], "no longer a name the app declared");
  place("c/beds.csv");
  assert.deepEqual(ids(w.ask()), ["c:1"]);
  w.rows.remove(["r-n-a/beds.csv"], Date.UTC(2026, 10, 5));
  assert.deepEqual(ids(w.ask()), []);
});

test("an app hears what a save changed, once, and a first read says it is one", { skip }, () => {
  const w = world();
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,,\n2,Kale,sown,,,\n`);
  w.save("a/beds.csv", `${HEAD}2,Kale,grown,,,\n1,Leek,sown,,,still\n3,Pea,sown,,,\n`);
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,,\n2,Kale,grown,,,\n3,Pea,sown,,,\n`);
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,,\n2,Kale,grown,,,\n`);
  const short = w.told.map(({ app, sheet, rebuilt, added, changed, removed }) => [app, sheet, rebuilt, added.map((row) => row.id), changed.map(({ before, after }) => `${after.id}:${before.values.state}>${after.values.state}`), removed.map((row) => row.id)]);
  assert.deepEqual(short, [
    ["garden", "beds", true, ["1", "2"], [], []],
    ["garden", "beds", false, ["3"], ["2:sown>grown"], []],
    ["garden", "beds", false, [], [], ["3"]],
  ]);
  const { etag } = w.rows.byPath("a/beds.csv");
  w.index.saved({ path: "a/beds.csv", text: `${HEAD}1,Leek,gone,,,\n`, etag });
  assert.equal(w.told.length, 3, "one version is read once");
});

test("an older hand-over arriving last is not kept", { skip }, () => {
  const w = world();
  const old = w.file("a/beds.csv");
  const next = w.file("a/beds.csv");
  assert.deepEqual(w.index.saved({ path: "a/beds.csv", text: `${HEAD}2,New,,,,\n`, etag: next }), { kept: true });
  assert.deepEqual(w.index.saved({ path: "a/beds.csv", text: `${HEAD}1,Old,,,,\n`, etag: old }), { kept: false, why: "behind" });
  assert.deepEqual(w.index.saved({ path: "a/beds.csv", text: `${HEAD}1,Old,,,,\n` }), { kept: false, why: "behind" });
  assert.deepEqual(ids(w.ask()), ["a:2"]);
});

test("a file that can't be read as the app's has no rows, says why, and comes back whole", { skip }, () => {
  const w = world();
  const flagged = () => w.index.flagged("garden", "beds", () => true).map(({ state, bad }) => [state, bad.map((row) => row.why)]);
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,,\n2,Kale,eaten,,,\n`);
  assert.deepEqual([ids(w.ask()), flagged()], [["a:1"], [["ok", ['row 2, state: "eaten" isn\'t one of sown, grown, gone']]]]);
  w.save("a/beds.csv", "id,state\n1,sown\n");
  assert.deepEqual([ids(w.ask()), flagged()], [[], [["columns", ["no plant column"]]]]);
  w.save("a/beds.csv", HEAD + Array.from({ length: 2_001 }, (_, i) => `${i},Leek,,,,\n`).join(""));
  assert.deepEqual([ids(w.ask()), flagged()], [[], [["large", []]]]);
  w.save("a/beds.csv", `---\ncontext_encryption: v1\n---\n`);
  const etag = w.file("a/beds.csv");
  w.index.saved({ path: "a/beds.csv", text: "", etag, sealed: true });
  assert.deepEqual([ids(w.ask()), flagged()], [[], [["locked", []]]]);
  w.told.length = 0;
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,,\n`);
  assert.deepEqual([ids(w.ask()), flagged(), w.told.map((each) => each.rebuilt)], [["a:1"], [], [true]]);
});

test("a save nobody handed over is named for the sweep, and the answer says it is behind until it is read", { skip }, () => {
  const w = world();
  assert.deepEqual([w.index.stale(), w.ask().behind], [[], false]);
  const etag = w.file("a/beds.csv");
  assert.deepEqual([w.ask().behind, w.index.stale()], [true, ["a/beds.csv"]]);
  w.restart();
  assert.deepEqual([w.ask().behind, w.index.stale()], [true, ["a/beds.csv"]], "a restart finds it from the rows, asked or swept first");
  w.index.saved({ path: "a/beds.csv", text: `${HEAD}1,Leek,,,,\n`, etag });
  assert.deepEqual([w.index.stale(), w.ask().behind, ids(w.ask())], [[], false, ["a:1"]]);
  w.ran.length = 0;
  w.index.stale();
  assert.deepEqual(w.ran, [], "with nothing waiting a sweep reads nothing");
  w.restart();
  assert.equal(w.ask().behind, false, "asked first after a restart, it looks for itself");
});

test("a sweep works through many files, and past one the reader can't see", { skip }, () => {
  const w = world();
  for (let i = 0; i < 25; i += 1) w.file(`p${String(i).padStart(2, "0")}/beds.csv`);
  w.restart();
  const sees = (path) => path !== "p03/beds.csv";
  const named = new Set();
  for (let pass = 0; pass < 4; pass += 1) {
    for (const path of w.index.stale(sees)) {
      named.add(path);
      w.index.saved({ path, text: HEAD, etag: w.rows.byPath(path).etag });
    }
  }
  assert.equal(named.size, 24);
  assert.deepEqual([w.index.stale(sees), w.ask({}, sees).behind], [[], false]);
  assert.deepEqual(w.index.stale(), ["p03/beds.csv"], "another reader's sweep names it at once");
  w.file("q/beds.csv");
  assert.deepEqual(w.index.stale(), ["q/beds.csv"], "one named and never read holds up nothing");
  assert.equal(w.ask().behind, true);
  w.wait(61_000);
  assert.deepEqual(w.index.stale(), ["p03/beds.csv", "q/beds.csv"]);
  const unread = world();
  for (let i = 0; i < 12; i += 1) unread.file(`p${i}/beds.csv`);
  const seen = new Set();
  for (let pass = 0; pass < 2; pass += 1, unread.wait(61_000)) for (const path of unread.index.stale()) seen.add(path);
  assert.equal(seen.size, 12, "files that can't be read take turns with the rest");
  for (let i = 0; i < 150; i += 1) w.file(`shut${i}/beds.csv`);
  w.file("z/beds.csv");
  assert.deepEqual(w.index.stale((path) => path.startsWith("z/")), ["z/beds.csv"], "however many hidden ones wait before it");
});

test("a new version of the declaration reads every file again, lookups included", { skip }, () => {
  const w = world();
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,Ann,\n`);
  w.save("b/beds.csv", `${HEAD}1,Pea,,,,\n2,Kale,,,,\n`);
  w.restart(garden(2));
  w.save("b/beds.csv", `${HEAD}1,Pea,,,,\n`);
  assert.deepEqual(ids(w.ask()), ["a:1", "b:1"], "a row gone since the last version goes too");
  assert.deepEqual(w.index.stale(), ["a/beds.csv"]);
  w.sql.exec("UPDATE ws_sheet_rows SET k2 = 'wrong'");
  w.told.length = 0;
  w.index.saved({ path: "a/beds.csv", text: `${HEAD}1,Leek,sown,,Ann,\n`, etag: w.rows.byPath("a/beds.csv").etag });
  assert.deepEqual([ids(w.ask({ where: { who: "Ann" } })), w.told.map((each) => each.rebuilt)], [["a:1"], [true]]);
});

test("with its app off nothing is kept or answered, and turning it on catches up", { skip }, () => {
  let on = true;
  const w = world({ on: () => on });
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,,\n`);
  w.file("a/beds.csv");
  on = false;
  assert.deepEqual(w.save("a/beds.csv", `${HEAD}1,Leek,grown,,,\n`), { kept: false, why: "off" });
  assert.deepEqual(w.ask(), { rows: [], more: false, behind: false });
  assert.deepEqual(w.index.stale(), [], "one that waited as it went off takes no turn");
  on = true;
  w.index.switched(["garden"]);
  assert.deepEqual(w.index.stale(), ["a/beds.csv"]);
  w.told.length = 0;
  w.index.saved({ path: "a/beds.csv", text: `${HEAD}1,Leek,grown,,,\n`, etag: w.rows.byPath("a/beds.csv").etag });
  w.save("a/beds.csv", `${HEAD}1,Leek,gone,,,\n`);
  assert.deepEqual(w.told.map((each) => each.rebuilt), [true, false], "what changed while it was off is announced to nobody");
  const etag = w.file("a/beds.csv");
  w.index.switched(["park"]);
  w.index.saved({ path: "a/beds.csv", text: `${HEAD}1,Leek,sown,,,\n`, etag });
  assert.equal(w.told.at(-1).rebuilt, false, "another app's switch costs this one nothing");
});

test("a file saved locked keeps no row, with its app off or under a name of its own", { skip }, () => {
  let on = true;
  const w = world({ on: () => on });
  const lock = (path) => w.index.saved({ path, etag: w.file(path, { noteId: "n-a/beds.csv" }), sealed: true });
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,,\n`);
  on = false;
  assert.deepEqual([lock("a/beds.csv"), w.held()], [{ kept: false, why: "off" }, []]);
  on = true;
  w.save("a/beds.csv", `${HEAD}1,Leek,sown,,,\n`);
  assert.deepEqual([w.held().length, lock("a/mine.csv"), w.held()], [1, { kept: false, why: "not_declared" }, []]);
});

test("the trash hides a file's rows and brings them back unread, and an erase takes them at once", { skip }, () => {
  const w = world();
  for (const path of ["areas", "areas/a"]) w.folder(path);
  w.save("areas/a/beds.csv", `${HEAD}1,Leek,,,,\n`);
  w.save("b/beds.csv", `${HEAD}1,Kale,,,,\n`);
  const { to } = w.tree("trash", { path: "areas/a/beds.csv" });
  assert.deepEqual([ids(w.ask()), w.ask({ files: ["n-areas/a/beds.csv"] }).rows, w.index.stale(), w.held().length], [["b:1"], [], [], 2]);
  w.restart();
  assert.deepEqual([w.index.stale(), w.held().length], [[], 2], "nothing in the trash waits, and it keeps its rows");
  w.tree("restore", { from: to, to: "areas/a/beds.csv" });
  assert.deepEqual([ids(w.ask()), w.ask().behind], [["areas:1", "b:1"], false]);
  w.file("areas/a/beds.csv");
  const again = w.tree("trash", { path: "areas/a/beds.csv" }).to;
  assert.deepEqual([w.index.stale(), w.ask().behind], [[], false], "one that waits is not asked for while it is in the trash");
  w.tree("restore", { from: again, to: "areas/a/beds.csv" });
  assert.deepEqual(w.index.stale(), ["areas/a/beds.csv"]);
  w.rows.put([{ ...w.rows.byPath("b/beds.csv"), id: "r-older", path: "b2/beds.csv" }]);
  w.rows.remove(["r-older"], Date.UTC(2027, 0, 1));
  assert.deepEqual(ids(w.ask({ files: ["n-b/beds.csv"] })), ["b:1"], "a file with another live row is not erased");
  w.tree("move", { from: "areas/a/beds.csv", to: "areas/a/beds.txt" });
  w.tree("remove", { path: w.tree("trash", { path: "areas/a/beds.txt" }).to });
  assert.deepEqual(w.held(), ["n-b/beds.csv"]);
});

test("a folder that moves is read again only where a file in it was waiting", { skip }, () => {
  const w = world();
  for (const path of ["areas", "projects", "projects/a"]) w.folder(path);
  w.save("projects/a/beds.csv", `${HEAD}1,Leek,,,,\n`);
  assert.deepEqual(w.tree("move", { from: "projects/a", to: "areas/a" }).paths, ["projects/a", "areas/a"], "only the folder is named");
  assert.deepEqual([w.index.stale(), w.ask().behind, ids(w.ask())], [[], false, ["areas:1"]]);
  // Changed while it was in the trash, and it comes back with its folder.
  const { to } = w.tree("trash", { path: "areas/a" });
  const later = Date.UTC(2026, 11, 1);
  w.rows.put([{ ...w.rows.byPath(`${to}/beds.csv`), etag: "e-later", at: later }]);
  w.tree("restore", { from: to, to: "areas/a", now: later + 1 });
  assert.deepEqual([w.ask().behind, w.ask({ files: ["n-projects/a/beds.csv"] }).behind], [true, true]);
  w.tree("move", { from: "areas/a", to: "projects/a", now: later + 2 });
  assert.deepEqual(w.index.stale(), ["projects/a/beds.csv"], "it still waits after a move");
  w.index.saved({ path: "projects/a/beds.csv", text: `${HEAD}2,Pea,,,,\n`, etag: "e-later" });
  assert.deepEqual([ids(w.ask()), w.ask().behind], [["projects:2"], false]);
});

test("a file whose row was deleted outright loses its rows as the next whole look ends", { skip }, () => {
  const w = world();
  w.save("a/beds.csv", `${HEAD}1,Leek,,,,\n`);
  w.save("b/beds.csv", `${HEAD}1,Kale,,,,\n`);
  w.sql.exec("DELETE FROM ws_rows WHERE note_id = 'n-b/beds.csv'");
  w.restart();
  w.index.stale();
  assert.deepEqual(w.held(), ["n-a/beds.csv"]);
});

test("a question that would look at too many rows is refused, not cut short", { skip }, () => {
  const w = world();
  w.save("a/beds.csv", HEAD);
  w.sql.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i <= ${LOOKED_AT}) INSERT INTO ws_sheet_rows (note_id, row_id, sheet, line, vals) SELECT 'n-a/beds.csv', i, 'garden/beds', i, '{}' FROM n`);
  assert.throws(() => w.ask(), /too_many_rows/);
  assert.throws(() => w.ask({ files: ["n-a/beds.csv"] }), /too_many_rows/);
  w.save("b/beds.csv", `${HEAD}1,Leek,sown,,,\n`);
  assert.deepEqual(ids(w.ask({}, (path) => path === "b/beds.csv")), ["b:1"], "rows they can't see are not hinted at by the limit");
});

test("another's large files cost a reader nothing, and an answer of many megabytes is refused", { skip }, () => {
  const w = world();
  const big = "x".repeat(500_000);
  for (let i = 0; i < 20; i += 1) w.save(`shut${i}/beds.csv`, `${HEAD}1,${big},sown,,,\n`);
  w.save("open/beds.csv", `${HEAD}1,Leek,sown,,,\n`);
  const mine = (path) => path.startsWith("open/");
  for (const asked of [{}, { where: { state: "sown" } }]) {
    w.ran.length = 0;
    assert.deepEqual(ids(w.ask(asked, mine)), ["open:1"]);
    assert.equal(w.ran.filter((query) => /SELECT row_id/.test(query)).length, 1, "one file's rows are read");
    assert.throws(() => w.ask(asked), /too_many_rows/);
  }
  assert.deepEqual(ids(w.ask({ where: { plant: "Leek" } })), ["open:1"]);
  // Text SQLite would refuse once written as JSON.
  w.save("a/beds.csv", `${HEAD}1,"${"\u0001".repeat(400_000)}",sown,,,\n`);
  assert.deepEqual(w.index.flagged("garden", "beds", () => true).map(({ path, state }) => [path, state]), [["a/beds.csv", "large"]]);
});

test("a whole look asked for while one is paused starts again from the first file", { skip }, () => {
  const w = world();
  const put = (folder, count) => w.rows.put(Array.from({ length: count }, (_, i) => ({ id: `${folder}-${i}`, noteId: `n-${folder}-${i}`, path: `${folder}/p${i}/beds.csv`, kind: "file", etag: "e1", at: 5 })));
  // More than may wait at once, so the look stops part way.
  for (let i = 0; i < 21; i += 1) put(`m${String(i).padStart(2, "0")}`, 500);
  w.index.stale();
  put("a", 600);
  w.index.treeChanged({ paths: ["a"] });
  w.wait(61_000);
  const named = new Set();
  for (let pass = 0; pass < 20; pass += 1) {
    for (const path of w.index.stale(undefined, 1_000)) {
      named.add(path);
      w.index.saved({ path, text: "id,plant\n", etag: "e1" });
    }
  }
  assert.deepEqual([named.size, w.ask().behind], [10_500 + 600, false]);
});

test("a workspace whose apps declare no sheet keeps none of this", { skip }, () => {
  const w = world();
  w.restart(defineApp({ id: "bare", name: "Bare", version: "0.1.0", schemaVersion: 1, permissions: [], indexes: [], actions: [], views: [] }));
  w.ran.length = 0;
  w.save("a/beds.csv", HEAD);
  w.index.treeChanged({ paths: null });
  w.index.switched(["bare"]);
  w.index.stale();
  assert.equal(w.ran.some((query) => /ws_sheet|ws_rows_csv/.test(query)), false);
});

test("the lock marker is looked for once a line, over however many empty ones", () => {
  // 100 KB of them took five seconds, in the object that serves the workspace.
  const started = performance.now();
  assert.equal(isEncryptedNote(`---${"\n".repeat(400_000)}x\n---\n`), false);
  assert.ok(performance.now() - started < 1_000);
  assert.equal(isEncryptedNote("---\n\n \tcontext_encryption : v1 \n---\n"), true);
});
