// A folder question answered from the notes holding one value (`workspaceStore/noteValues.js`): the same rows a read of
// the whole folder finds, for what those rows cost.
//
// Sabotage, confirmed: each guard in noteValues.js, matchedQuery.js and the matched part of live/queryNotes.js taken
// out in turn fails a test here. One changes only a cost and doesn't: a note saved without its `values_at` is read twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite, savepoints } from "./durableSqlite.mjs";
import { compileIndexes } from "../src/apps/indexCatalog.js";
import { runNoteQuery } from "../src/live/queryNotes.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { isFolderRow } from "../src/workspaceStore/folderRow.js";
import { noteIndex } from "../src/workspaceStore/noteIndex.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { texObjects } from "../src/texStore/objects.js";

const id = (n) => "0199a000-0000-7000-8000-" + String(n).padStart(12, "0");
const key = (n) => "notes/" + id(n) + ".md";
const doc = (lines) => "---\n" + lines + "\n---\nBody";
const yes = () => true;
const catalogOf = (...values) => ({ filters: [], values, find: () => undefined });
const LONG = "x".repeat(250);

async function world(notes, { catalog = catalogOf("recipe") } = {}) {
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  const objects = texObjects(sql);
  const place = new Map();
  let at = 0;
  const w = {
    sql, objects, facts: workspaceFacts(sql, objects, { catalog }),
    start: (values, filters = [], declared) => (w.facts = workspaceFacts(sql, objects, { catalog: { filters, values, find: () => declared } })),
    async put(n, path, text) {
      if (text !== undefined) await objects.put(key(n), text);
      place.set(n, path);
      // Half of the rows name their key, half only their ID, as rows do.
      rows.put([{ id: String(n), noteId: id(n), path, kind: "file", at: ++at, ...(n % 2 ? { storageKey: key(n) } : {}) }]);
      w.facts.noteIndexNoted(key(n));
    },
    /** What a read of the whole folder answers. */
    whole: (folder, query, sees = yes) => {
      const candidates = [...place].filter(([, path]) => path && isFolderRow(path, folder + "/") && sees(path)).map(([n, path]) => ({ path, noteId: id(n) }));
      return w.facts.queryNotes({ folder, candidates, query }, sees, yes);
    },
    matched: (folder, query, sees = yes, folderSees = yes) => w.facts.queryMatched({ folder, query, stamp: "s" }, sees, folderSees),
    gone: (n) => place.delete(n),
    rows,
  };
  for (const [n, [path, text]] of notes.entries()) await w.put(n, path, text);
  return w;
}

const NOTES = [
  ["beds/north.md", doc("recipe: KIT-1\ntitle: North\ncount: 10")],
  ["beds/south/about.md", doc("recipe: KIT-1\ntitle: South\ncount: 2")],
  ["beds/south/plan.md", doc("recipe: KIT-1\ntitle: Deeper")],
  ["beds/about.md", doc("recipe: KIT-1\ntitle: The folder itself")],
  ["beds/east.md", doc("recipe: KIT-10\ntitle: East")],
  ["beds/list.md", doc("recipe: [KIT-1, KIT-2]\ntitle: A list")],
  ["beds/number.md", doc("recipe: 7\ntitle: A number")],
  ["beds/none.md", doc("title: None")],
  ["beds/sealed.md", doc("context_encryption: v1\nrecipe: KIT-1")],
  ["beds/private.md", doc("recipe: KIT-1\ntitle: Private")],
  ["beds/long.md", doc("recipe: " + LONG + "a\ntitle: Long A")],
  ["beds/longer.md", doc("recipe: " + LONG + "b\ntitle: Long B")],
  ["sheds/north.md", doc("recipe: KIT-1\ntitle: Elsewhere")],
];
const titles = ({ page }) => page.rows.map(({ properties }) => properties.title);
const team = (path) => path !== "beds/private.md";

test("the same page as a read of the folder, for every kind of value, note and reader", async () => {
  const w = await world(NOTES);
  for (const recipe of ["KIT-1", "KIT-10", "KIT-2", "7", LONG + "a", LONG, "missing", ""]) {
    for (const rest of [{}, { sort: { title: "desc" } }, { sort: { count: "asc" }, limit: 2 }]) {
      for (const sees of [yes, team]) {
        const query = { where: { recipe }, select: ["title"], ...rest };
        const answer = await w.matched("beds", query, sees);
        assert.ok(answer.matched.every(sees));
        assert.deepEqual(answer.page, (await w.whole("beds", query, sees)).page, JSON.stringify([recipe, rest]));
      }
    }
  }
  assert.deepEqual(titles(await w.matched("beds", { where: { recipe: "KIT-1" } }, team)).sort(), ["North", "South"]);
  assert.deepEqual(titles(await w.matched("beds", { where: { recipe: "KIT-1", count: { gt: 5 } } })), ["North"]);
});

test("a note nobody may see never takes a place, a count or a cursor", async () => {
  const w = await world(NOTES);
  const query = { where: { recipe: "KIT-1" }, select: ["title"], limit: 2 };
  assert.equal((await w.matched("beds", query, team)).page.nextCursor, null);
  const first = (await w.matched("beds", query)).page;
  assert.ok(first.nextCursor);
  // The next page is the same one from either way of reading.
  assert.deepEqual((await w.matched("beds", { ...query, cursor: first.nextCursor })).page, (await w.whole("beds", { ...query, cursor: first.nextCursor })).page);
  assert.deepEqual((await w.matched("beds", query, yes, () => false)).page.rows, []);
});

test("a save, a move, a deletion and a return are all seen by the next question", async () => {
  const w = await world(NOTES);
  const found = async (folder = "beds") => titles(await w.matched(folder, { where: { recipe: "KIT-1" }, sort: { title: "asc" } }));
  assert.deepEqual(await found(), ["North", "Private", "South"]);
  await w.put(4, "beds/east.md", doc("recipe: KIT-1\ntitle: East"));
  await w.put(0, "beds/north.md", doc("recipe: KIT-3\ntitle: North"));
  assert.deepEqual(await found(), ["East", "Private", "South"]);
  await w.put(12, "beds/came.md");
  await w.put(9, "sheds/went.md");
  assert.deepEqual(await found(), ["East", "Elsewhere", "South"]);
  assert.deepEqual(await found("sheds"), ["Private"]);
  await w.objects.delete(key(4));
  w.rows.remove(["4"], 90);
  w.facts.noteIndexNoted(key(4));
  assert.deepEqual(await found(), ["Elsewhere", "South"]);
  assert.equal(w.sql.exec("SELECT 1 FROM ws_note_values WHERE key = ?", key(4)).toArray().length, 0);
  // In the trash with their text kept, one row naming its key and one only its ID.
  for (const [n, title] of [[1, "South"], [12, "Elsewhere"]]) {
    w.rows.remove([String(n)], 90);
    assert.ok(!(await found()).includes(title));
  }
});

test("a value is compared as every folder question reads it, and kept short", async () => {
  const w = await world([["met/a.md", doc('type: meeting\nduration: 2m\nduration-ms: 60000')], ["met/b.md", doc("type: " + LONG)]], { catalog: catalogOf("duration-ms", "type") });
  const query = { where: { "duration-ms": "120000" } };
  assert.equal((await w.matched("met", query)).page.rows.length, 1);
  assert.deepEqual((await w.matched("met", query)).page, (await w.whole("met", query)).page);
  assert.equal(w.sql.exec("SELECT max(length(value)) AS n FROM ws_note_values").toArray()[0].n, 200);
});

test("an index started over keeps nothing of notes that are gone", () => {
  const { sql } = durableSqlite();
  workspaceRows(sql);
  const objects = texObjects(sql);
  workspaceFacts(sql, objects, { catalog: catalogOf() });
  const index = noteIndex({ sql, objects, read() {}, values: ["recipe"] });
  assert.deepEqual(index.valued("beds", "recipe", "KIT-1"), []);
  sql.exec("INSERT INTO ws_note_values (field, value, key) VALUES ('recipe', 'KIT-1', ?)", key(1));
  index.forget();
  assert.deepEqual(sql.exec("SELECT key FROM ws_note_values").toArray(), []);
});

test("a note whose properties didn't fit is never left out quietly", async () => {
  const w = await world([...NOTES, ["beds/huge.md", doc("recipe: KIT-1\ntitle: Huge\nextra: " + "e".repeat(33000))]]);
  const query = { where: { recipe: "KIT-1" }, select: ["title"], sort: { title: "asc" } };
  assert.deepEqual(titles(await w.matched("beds", query)), ["Huge", "North", "Private", "South"]);
  assert.equal((await w.matched("beds", { where: query.where })).error, "incomplete_properties");
  // One that outgrew it since, too.
  await w.put(4, "beds/east.md", doc("recipe: KIT-1\ntitle: East\nextra: " + "e".repeat(33000)));
  assert.deepEqual(titles(await w.matched("beds", query)), ["East", "Huge", "North", "Private", "South"]);
});

test("encrypted notes hold no value, and many of them don't stand in the way", async () => {
  const w = await world([["beds/one.md", doc("recipe: K0")], ...Array.from({ length: 510 }, (_, n) => ["safe/" + n + ".md", doc("context_encryption: v1\nrecipe: K0")])]);
  let answer;
  for (let ask = 0; ask < 4 && !answer?.served; ask++) answer = await w.matched("beds", { where: { recipe: "K0" } });
  assert.deepEqual(answer.matched, ["beds/one.md"]);
  assert.equal(w.sql.exec("SELECT 1 FROM ws_note_values WHERE field = ''").toArray().length, 0);
  // Put in the trash before their facts were kept, too.
  w.rows.remove(["3"], 9000);
  w.sql.exec("DELETE FROM ws_facts WHERE key = ?", key(3));
  w.facts.noteIndexNoted(key(3));
  await w.matched("beds", { where: { recipe: "K0" } });
  assert.equal(w.sql.exec("SELECT 1 FROM ws_note_values WHERE field = ''").toArray().length, 0);
});

test("where a note's text is kept elsewhere, only a read of the folder says so", async () => {
  const w = await world(NOTES);
  const query = { where: { recipe: "KIT-1" } };
  w.rows.put([{ id: "t", noteId: id(50), path: "beds/tex.md", kind: "file", at: 90, storageKey: "tex/person:p/notes/" + id(50) + ".md" }]);
  assert.deepEqual(await w.matched("beds", query), { served: false });
  assert.deepEqual(titles(await w.matched("sheds", query)), ["Elsewhere"]);
});

test("a reader the object can't judge is told so, never that there is nothing", async () => {
  const w = await world(NOTES);
  const store = { rows: w.rows, facts: w.facts, members: null };
  w.rows.setHome("object");
  const ask = (fields) => serveWorkspaceStore(store, new Request("https://ws.test/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.facts" })) }, body: JSON.stringify({ workspaceId: "w1", ask: "queryNotes", matched: true, folder: "beds", query: { where: { recipe: "KIT-1" } }, scope: "private", names: [], audience: "member", ...fields }) })).then((res) => res.json());
  assert.deepEqual(await ask({}), { served: false });
  w.rows.putRules({ accessVersion: 1, folders: [{ prefix: "beds", visibility: "team" }], notes: [{ path: "beds/private.md", visibility: "private" }] });
  assert.equal((await ask({})).page.rows.length, 3);
  assert.equal((await ask({ scope: "team" })).page.rows.length, 2);
});

test("a note that can't be read stops nothing and is looked at by every question", async () => {
  const w = await world(NOTES);
  await w.matched("beds", { where: { recipe: "KIT-1" } });
  w.rows.remove(["4"], 90);
  w.sql.exec("DELETE FROM ws_facts WHERE key = ?", key(4));
  w.start(["recipe", "title"]);
  const get = w.objects.get;
  w.objects.get = (at, ...rest) => (at === key(4) ? null : get.call(w.objects, at, ...rest));
  assert.equal((await w.matched("beds", { where: { recipe: "KIT-1" } })).page.rows.length, 3);
  assert.deepEqual(w.sql.exec("SELECT key FROM ws_note_values WHERE field = ''").toArray().map((row) => row.key), [key(4)]);
});

test("a list taken back with the save that began it is begun again", async () => {
  const w = await world(NOTES);
  await w.matched("beds", { where: { recipe: "KIT-1" } });
  w.start(["recipe", "title"]);
  assert.throws(() => savepoints(w.sql)(() => {
    w.facts.noteIndexNoted(key(0));
    throw new Error("refused");
  }), /refused/);
  assert.equal((await w.matched("beds", { where: { title: "North" } })).page.rows.length, 1);
});

test("the first save of a workspace, taken back, takes no list with it", async () => {
  const where = { field: "title", op: "present" };
  const w = await world([]);
  const declared = { version: 1, selector: "s", where, fields: ["title"], orderBy: { field: "path", direction: "asc" }, include: [] };
  w.start([], [["s", where]], declared);
  await w.put(1, "beds/one.md", doc("recipe: KIT-1\ntitle: One"));
  const other = () => w.facts.workspaceIndex({ app: "a", indexId: "i", version: 1 }, yes);
  assert.equal(other().notes.length, 1);
  w.start(["recipe"], [["s", where]], declared);
  assert.throws(() => savepoints(w.sql)(() => {
    w.facts.noteIndexNoted(key(1));
    throw new Error("refused");
  }), /refused/);
  await w.put(1, "beds/one.md", doc("recipe: KIT-2\ntitle: One"));
  assert.equal(other().notes.length, 1);
  assert.equal((await w.matched("beds", { where: { recipe: "KIT-2" } })).page.rows.length, 1);
});

test("a column taken back and offered again finds what changed meanwhile", async () => {
  const where = { field: "title", op: "present" };
  const w = await world(NOTES);
  w.start(["recipe", "crop"]);
  const crop = async () => (await w.matched("beds", { where: { crop: "leeks" } })).page.rows.map((row) => row.path);
  assert.deepEqual(await crop(), []);
  w.start(["recipe"], [["s", where]], { version: 1, selector: "s", where, fields: ["title"], orderBy: { field: "path", direction: "asc" }, include: [] });
  await w.put(0, "beds/north.md", doc("recipe: KIT-1\ntitle: North\ncrop: leeks"));
  // Another list takes the change up, and no question about a value is asked.
  for (let ask = 0; ask < 3; ask++) try { w.facts.workspaceIndex({ app: "a", indexId: "i", version: 1 }, yes); } catch { /* still being built */ }
  assert.equal(w.sql.exec("SELECT 1 FROM ws_project_dirty").toArray().length, 0);
  w.start(["recipe", "crop"]);
  assert.deepEqual(await crop(), ["beds/north.md"]);
});

test("only an exact text of an offered column, and only rows, come from here", async () => {
  const w = await world(NOTES);
  const recipe = "KIT-1";
  for (const query of [
    {}, { where: { title: "North" } }, { where: { recipe: { ne: recipe } } }, { where: { recipe: 7 } }, { where: { recipe: { contains: recipe } } },
    { where: { recipe }, aggregate: { op: "count" } }, { where: { recipe }, linksTo: "a.md" }, { where: { recipe }, diagnose: true },
  ]) assert.deepEqual(await w.matched("beds", query), { served: false }, JSON.stringify(query));
  assert.deepEqual(await (await world(NOTES, { catalog: catalogOf() })).matched("beds", { where: { recipe } }), { served: false });
});

test("a value too many notes hold is read from the folder", async () => {
  const many = Array.from({ length: 501 }, (_, n) => ["other/" + n + ".md", doc("recipe: KIT-1")]);
  const w = await world([...many, ["beds/one.md", doc("recipe: KIT-2\ntitle: One")]]);
  let answer;
  for (let ask = 0; ask < 4 && !answer?.served; ask++) answer = await w.matched("beds", { where: { recipe: "KIT-2" } });
  assert.deepEqual(titles(answer), ["One"]);
  assert.deepEqual(await w.matched("beds", { where: { recipe: "KIT-1" } }), { served: false });
});

test("a list offered later fills in steps, answers nothing until then, and hears what changed while it was gone", async () => {
  const notes = Array.from({ length: 700 }, (_, n) => ["beds/" + n + ".md", doc("recipe: KIT-" + n + "\ncrop: C-" + n)]);
  const w = await world(notes);
  const settle = async (query) => {
    for (let asks = 1; asks < 9; asks++) {
      const answer = await w.matched("beds", query);
      if (answer.served) return { asks, paths: answer.page.rows.map((row) => row.path) };
    }
    return assert.fail("never settled");
  };
  await settle({ where: { recipe: "KIT-5" } });
  w.rows.remove(["600"], 9000);
  w.gone(600);
  // As a note put in the trash before its facts were kept: its text is read, so bringing it back needs no save.
  w.sql.exec("DELETE FROM ws_facts WHERE key = ?", key(600));
  w.start(["recipe", "crop"]);
  const filled = await settle({ where: { crop: "C-699" } });
  // 600 rows written at most in each, three for a note: its value, the value's place, and that it was read.
  assert.ok(filled.asks > 2, String(filled.asks));
  assert.equal(w.sql.exec("SELECT 1 FROM ws_note_values WHERE field = ''").toArray().length, 0);
  assert.deepEqual(filled.paths, ["beds/699.md"]);
  // No app offers a filter for a while. A change then is still found once one does again.
  const where = { field: "recipe", op: "present" };
  w.start([], [["s", where]], { version: 1, selector: "s", where, fields: ["recipe"], orderBy: { field: "path", direction: "asc" }, include: [] });
  assert.deepEqual(await w.matched("beds", { where: { crop: "C-1" } }), { served: false });
  await w.put(1, "beds/1.md", doc("recipe: NEW"));
  // Another reader of the note index takes the change up meanwhile.
  const other = () => w.facts.workspaceIndex({ app: "a", indexId: "i", version: 1 }, yes);
  for (let ask = 0; ask < 9; ask++) try { other(); } catch { /* still being built */ }
  assert.equal(w.sql.exec("SELECT 1 FROM ws_project_dirty").toArray().length, 0);
  w.start(["recipe", "crop"]);
  assert.deepEqual((await settle({ where: { recipe: "NEW" } })).paths, ["beds/1.md"]);
  assert.deepEqual((await settle({ where: { crop: "C-1" } })).paths, []);
});

test("it costs the rows it finds, whatever the folder holds", async () => {
  const statements = async (size) => {
    const w = await world(Array.from({ length: size }, (_, n) => ["beds/" + n + ".md", doc("recipe: KIT-" + n)]));
    const query = { where: { recipe: "KIT-1" }, limit: 5 };
    for (let ask = 0; ask < 9 && !(await w.matched("beds", query)).served; ask++);
    // A save elsewhere, which makes a read of the folder start over.
    await w.put(0, "beds/0.md", doc("recipe: KIT-0\ntitle: changed"));
    const exec = w.sql.exec.bind(w.sql);
    let rows = 0;
    const plans = [];
    w.sql.exec = (statement, ...binds) => {
      const answer = exec(statement, ...binds);
      if (/^\s*SELECT/.test(statement)) {
        rows += answer.toArray().length;
        plans.push(...exec("EXPLAIN QUERY PLAN " + statement, ...binds).toArray().map((row) => row.detail));
      }
      return answer;
    };
    assert.equal((await w.matched("beds", query)).page.rows.length, 1);
    // A walk of a whole table, but for the few rows of a list handed in, of the marks, and of the notes left behind.
    return { rows, scans: plans.filter((plan) => /^SCAN (?!CONSTANT|\(subquery|json_each|[ki]$|k VIRTUAL|ws_project_dirty|.* ws_values_behind$)/.test(plan)) };
  };
  const small = await statements(20);
  assert.deepEqual(await statements(400), small);
  assert.deepEqual(small.scans, []);
  assert.ok(small.rows < 60, String(small.rows));
});

test("the gateway takes only a page both sides agree on, and reads the folder for the rest", async () => {
  const w = await world(NOTES);
  const asked = [];
  const privacy = { rules: [], overrides: new Map(NOTES.map(([path]) => [path, team(path) ? "team" : "private"])) };
  const entries = NOTES.map(([path], n) => ({ path, noteId: id(n) }));
  let answer = (input) => w.facts.queryMatched(input, team, yes);
  const client = {
    rows: { manifest: async () => (asked.push("folder"), { served: true, entries, stamp: "s" }) },
    facts: async (input) => (input.matched ? (asked.push("value"), answer({ ...input, stamp: "s" })) : w.facts.queryNotes(input, yes, yes)),
  };
  const store = { objectReading: { scope: "team", names: [], home: "object", client } };
  const query = { where: { recipe: "KIT-1" }, select: ["title"] };
  const ask = (columns = ["recipe"], input = query) => runNoteQuery(store, "team", "beds", input, privacy, undefined, columns);
  const right = (await ask([])).rows.map((row) => row.path);
  assert.deepEqual([asked.splice(0), right.length], [["folder"], 2]);
  assert.deepEqual((await ask()).rows.map((row) => row.path), right);
  assert.deepEqual(asked.splice(0), ["value"]);
  await ask(["recipe"], { where: { title: "North" } });
  assert.deepEqual(asked.splice(0), ["folder"]);
  const row = (path) => ({ noteId: id(1), path, properties: {} });
  const page = (...paths) => ({ served: true, matched: paths, page: { kind: "noteQuery", rows: paths.map(row), nextCursor: null } });
  const hidden = { ...page("beds/north.md"), matched: ["beds/north.md", "beds/private.md"] };
  for (const wrong of [
    page("beds/private.md"), page("sheds/north.md"), page("beds/south/plan.md"), { ...page("beds/north.md"), matched: undefined }, { ...page("beds/north.md"), matched: [] },
    // The page is right, and its cursor would tell of a note the gateway holds back.
    hidden,
    { served: false }, { served: true, matched: [], error: "retry_query" }, null,
  ]) {
    answer = () => wrong;
    assert.deepEqual((await ask()).rows.map((found) => found.path), right, JSON.stringify(wrong));
    assert.deepEqual(asked.splice(0), ["value", "folder"]);
  }
  answer = () => ({ ...page("beds/north.md"), behind: true });
  assert.deepEqual(await ask(), { error: "note_query_unavailable" });
});

test("the columns come from what the apps offer, and are few", () => {
  const app = (...filters) => ({ id: "garden", permissions: [], indexes: [], offers: [{ id: "garden.plant" }, ...filters.map((filter) => ({ folder: "f", filter }))] });
  assert.deepEqual(compileIndexes([app(["recipe"], ["recipe", "crop"]), { id: "other", permissions: [], indexes: [] }]).values, ["recipe", "crop"]);
  assert.throws(() => compileIndexes([app(Array.from({ length: 9 }, (_, n) => "c" + n))]), /Too many offered filters/);
});
