/**
 * An app's work inside a workspace object, registered and never named there (`src/apps/objectApps.js`,
 * `src/apps/bindings/object.js`, SUPA-542). Fake values only.
 */

import { appsOnHere } from "./helpers/areasOn.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { objectBindings } from "../src/apps/bindings/object.js";
import { objectApps } from "../src/apps/objectApps.js";
import { compileSheets } from "../src/apps/sheetCatalog.js";
import { defineApp } from "../../../packages/sdk/app.js";
import { areaRoutinesWatch } from "../src/workspaceStore/routinesWatch.js";
import { dueTimes } from "../src/workspaceStore/dueTimes.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { objectOf } from "./texBotsWorld.mjs";

const NOTE = { noteId: "n1", path: "a/one.md" };
const CHANGED = { changed: true };

/** An object with nothing in it. */
const BARE = { sql: { exec: () => ({ toArray: () => [] }) } };

test("every app hears each hook, and one that throws is a code in the log and stops nobody", () => {
  const heard = [];
  const logged = [];
  const breaks = () => { throw new RangeError("a note's words"); };
  const apps = objectApps(
    [
      { id: "broken", start: () => ({ noted: breaks, saved: breaks, treeChanged: breaks }) },
      { id: "quiet", start: () => undefined },
      { id: "works", start: () => ({ noted: (...said) => heard.push(["noted", ...said]), saved: (...said) => heard.push(["saved", ...said]), treeChanged: (...said) => heard.push(["treeChanged", ...said]) }) },
    ],
    (line) => logged.push(line),
  );
  apps.noted("notes/early.md", CHANGED);
  assert.deepEqual(heard, [], "nothing is heard before the object has started its apps");
  apps.start(BARE, {});
  apps.noted("notes/n1.md", CHANGED);
  apps.saved(NOTE, CHANGED);
  apps.treeChanged({ paths: ["a"] });
  assert.deepEqual(heard, [["noted", "notes/n1.md", CHANGED], ["saved", NOTE, CHANGED], ["treeChanged", { paths: ["a"] }]]);
  assert.deepEqual(logged, ["noted", "saved", "treeChanged"].map((hook) => ({ event: "object_app_failed", app: "broken", hook, reason: "RangeError" })));
});

test("a job keeps its own time and event name, and two of one name are refused", async () => {
  const hooks = { name: "what start returned" };
  const ran = [];
  const job = (name, gap) => ({ failed: `${name}_failed`, gap, wake: (given) => (given === hooks ? 5 : null), run: (given) => ran.push([name, given]) });
  const apps = objectApps([{ id: "one", jobs: { first: job("first"), second: job("second", 60) }, start: () => hooks }, { id: "two", jobs: { third: job("third") }, start: () => hooks }]);
  const own = { index: { wake: () => null } };
  const kinds = apps.kinds(own);
  assert.equal(kinds.third.wake(), null, "nothing is due before the apps start");
  apps.start(BARE, {});
  assert.deepEqual(Object.keys(kinds), ["index", "first", "second", "third"]);
  assert.deepEqual([kinds.first.gap, kinds.second.gap, kinds.third.wake()], [undefined, 60, 5]);
  assert.deepEqual(Object.keys(own), ["index"], "the object's own list is left as it was");
  const asked = [];
  await apps.run(async (kind, failed, work) => { asked.push([kind, failed]); if (kind !== "second") await work(); });
  assert.deepEqual(asked, [["first", "first_failed"], ["second", "second_failed"], ["third", "third_failed"]]);
  assert.deepEqual(ran, [["first", hooks], ["third", hooks]], "a job that isn't due isn't run");
  assert.throws(() => apps.kinds({ first: {} }), /Two jobs named first/);
});

test("a bot's work list is asked of every app: rows are joined, and a failure is the caller's", () => {
  const left = [];
  const one = { work: (bot, sees, at) => [{ path: `${bot}/${at}`, seen: sees("a") }], describe: (_bot, items) => items.map((item) => ({ ...item, one: true })), mark: (bot, items, sees) => items.forEach((item) => Object.assign(item, { [bot]: sees(item.id) })), waiting: (bot) => (bot === null ? ["ann", "bo"] : []), named: (words) => ({ ids: [words, "A-1"], notes: [] }), places: (ids) => ({ found: ids.map((id) => ({ id, path: "one" })), whole: false }), pinned: () => ["x"], atRest: (...said) => left.push(["one", ...said]) };
  const two = { work: () => [{ path: "two" }], describe: (_bot, items) => items.map((item) => ({ ...item, two: true })), waiting: () => ["bo"], named: () => ({ ids: ["A-1"], notes: ["n.md"] }), places: () => ({ found: [{ id: "B-1", path: "two" }], whole: true }), refused: () => "ann", pinned: () => ["y"], atRest: (...said) => left.push(["two", ...said]) };
  const apps = objectApps([{ id: "one", start: () => one }, { id: "none", start() {} }, { id: "two", start: () => two }]);
  assert.deepEqual([apps.work("b", () => true, 1), apps.describe("b", [{}]), apps.refused("b", "ann"), apps.pinned("b", "n"), apps.waiting(), apps.named("w")], [[], [{}], null, [], [], { ids: [], notes: [] }], "nothing before the apps start");
  apps.start(BARE, {});
  assert.deepEqual(apps.work("b", () => false, 7), [{ path: "b/7", seen: false }, { path: "two" }]);
  assert.deepEqual(apps.describe("b", [{ id: 1 }]), [{ id: 1, one: true, two: true }]);
  assert.deepEqual([apps.refused("b", "ann"), apps.pinned("b", "n")], ["ann", ["x", "y"]]);
  const items = [{ id: "seen" }, { id: "hidden" }];
  apps.mark("b", items, (id) => id === "seen");
  assert.deepEqual(items, [{ id: "seen", b: true }, { id: "hidden", b: false }]);
  assert.deepEqual([apps.waiting(), apps.waiting("bo")], [["ann", "bo"], ["bo"]]);
  assert.deepEqual(apps.named("w"), { ids: ["w", "A-1"], notes: ["n.md"] });
  assert.deepEqual(apps.places(["A-1"], () => true), { found: [{ id: "A-1", path: "one" }, { id: "B-1", path: "two" }], whole: false }, "whole only when every app gave all it has");
  apps.atRest("b", ["p"]);
  assert.deepEqual(left, [["one", "b", ["p"]], ["two", "b", ["p"]]]);
  const broken = objectApps([{ id: "broken", start: () => ({ work: () => { throw new RangeError("late"); } }) }]);
  broken.start(BARE, {});
  assert.throws(() => broken.work("b", () => true, 1), /late/);
});

test("a move asks again only the jobs that say so, and every app hears a switch", async () => {
  const heard = [];
  let dueAt = null;
  const job = (name, onMove) => ({ failed: `${name}_failed`, onMove, wake: () => dueAt, run: () => { heard.push(name); } });
  const app = { id: "fake", jobs: { moved: job("moved", true), still: job("still") }, start: () => ({ switched: () => heard.push("switched") }) };
  const { store, call } = await objectOf("ws_fake", { apps: [app] });
  assert.deepEqual([store.due.isDue("moved"), store.due.isDue("still")], [false, false]);
  dueAt = 1;
  store.onTreeChange({ paths: ["a"] });
  assert.deepEqual([store.due.isDue("moved"), store.due.isDue("still")], [true, false]);
  await call("ws.facts", { ask: "appsOff", off: [], on: ["projects"], scope: "private" });
  await call("ws.facts", { ask: "appsOff", off: [], on: ["projects"], scope: "private" });
  assert.deepEqual(heard, ["switched"], "told once, when it changed");
});

test("an app's own CSV file reaches it as rows, through the object's own calls, and no other app hears of it", async () => {
  const declares = (id, file) => defineApp({ id, name: "Fake", version: "0.1.0", schemaVersion: 1, permissions: ["notes.read"], indexes: [], actions: [], views: [], sheets: [{ id: "beds", version: 1, file, key: "id", columns: [{ name: "id", type: "text", required: true }, { name: "state", type: "text", values: ["sown", "grown"], lookup: true }] }] });
  const heard = [];
  let host = null;
  const garden = { id: "garden", start: (given) => ((host = given), { rowsChanged: (change) => heard.push(["garden", change.rebuilt, change.added.length, change.changed.length, host.sheetRows("beds", { where: { state: "grown" } }, () => true).rows.length]) }) };
  const park = { id: "park", start: () => ({ rowsChanged: () => heard.push(["park"]) }) };
  const { store, call } = await objectOf("ws_fake", { apps: [park, garden], sheetCatalog: compileSheets([declares("garden", "beds.csv"), declares("park", "trees.csv")]) });
  const save = async (etag, text) => {
    store.rows.put([{ id: "row-beds", noteId: "n-beds", path: "areas/beds.csv", kind: "file", etag, at: Number(etag.slice(1)) }]);
    store.onTreeChange({ paths: ["areas/beds.csv"] });
    await call("ws.form.saved", { path: "areas/beds.csv", etag, text });
  };
  await save("e10", "id,state\na,sown\n");
  await save("e11", "id,state\na,grown\nb,eaten\n");
  assert.deepEqual(heard, [["garden", true, 1, 0, 0], ["garden", false, 0, 1, 1]], "its rows are already the new ones when it is told");
  assert.deepEqual(host.sheetFlags("beds", () => true).map((file) => file.bad[0].why), ['row 2, state: "eaten" isn\'t one of sown, grown']);
  assert.throws(() => host.sheetRows("trees", {}, () => true), /No such sheet/);
  // Saved locked: the object is told so alone, and keeps nothing of its text.
  store.rows.put([{ id: "row-beds", noteId: "n-beds", path: "areas/beds.csv", kind: "file", etag: "e12", at: 12 }]);
  await call("ws.sheet.locked", { path: "areas/beds.csv", etag: "e12" });
  assert.deepEqual([host.sheetRows("beds", {}, () => true).rows, host.sheetFlags("beds", () => true).map((file) => file.state)], [[], ["locked"]]);
  assert.equal(store.sql.exec("SELECT COUNT(*) AS n FROM ws_sheet_rows").toArray()[0].n, 0);
  await save("e13", "id,state\na,grown\n");
  await call("ws.facts", { ask: "appsOff", off: ["garden"], scope: "private" });
  assert.deepEqual([host.sheetRows("beds", {}, () => true).rows, store.sheets.stale()], [[], []]);
  await call("ws.facts", { ask: "appsOff", off: [], on: ["garden"], scope: "private" });
  assert.equal(host.sheetRows("beds", {}, () => true).rows.length, 1);
});

/** Areas' real routines, registered the way Projects is, so the contract is not shaped to one app. */
function areasOnTheContract() {
  let clock = Date.parse("2026-11-25T12:00:00.000Z");
  const note = { path: "areas/sales/routines/daily/look.md", text: "---\nat: 9:00 am\n---\n\nLook.\n" };
  const told = [];
  const props = { "areas/sales/about.md": { owner: "Fake Bot" }, "bots/nora/fake/about.md": { bot: "fake", holder: "Fake Bot", belongs_to: "@nora" } };
  const store = {
    sql: durableSqlite().sql,
    rows: { filesUnder: (prefix) => (note.path.startsWith(prefix) ? [{ path: note.path, noteId: "r1" }] : []), byNoteId: (id) => (id === "r1" ? { path: note.path } : null) },
    objects: { get: (key) => (key === "notes/r1.md" ? { body: new TextEncoder().encode(note.text) } : null) },
    facts: { props: ({ paths }) => ({ served: true, props: paths.filter((path) => props[path]).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: props[path] }) })) }) },
  };
  appsOnHere(store.sql);
  const apps = objectApps([{
    id: "areas",
    jobs: { routines: { failed: "area_routines_failed", wake: ({ routines }) => routines.wake(), run: ({ routines }) => routines.run() } },
    start({ db, rows, noteText, facts, tell }) {
      // Its own helpers still ask for the bodies by key.
      const objects = { get: (key) => { const text = noteText(key.slice("notes/".length, -".md".length)); return text === null ? null : { body: new TextEncoder().encode(text) }; } };
      const routines = areaRoutinesWatch(db, { rows, objects, facts, findAreasRoot: () => "areas", tell, defer: (work) => work(), now: () => clock });
      return { routines, noted: (key, change) => routines.noted(key, change), treeChanged: (change) => routines.treeChanged(change) };
    },
  }]);
  const due = dueTimes(store.sql, { now: () => clock, kinds: apps.kinds({}) });
  apps.start(store, { tell: (message) => void told.push(message) });
  const alarm = () => apps.run(async (kind, failed, work) => { if (due.isDue(kind)) { await work(); due.ran(kind); } });
  return { apps, store, due, told, alarm, later: (ms) => { clock += ms; } };
}

test("a second app fits: an area's routine is seen on the save and sent by its job when due", async () => {
  const { apps, due, told, alarm, later } = areasOnTheContract();
  apps.noted("notes/r1.md", CHANGED);
  await alarm();
  assert.deepEqual(told, [], "not due yet");
  later(24 * 60 * 60 * 1000);
  await alarm();
  assert.deepEqual(told.map((message) => [message.type, message.note ?? message.path]), [["routine", "areas/sales/routines/daily/look.md"]]);
  assert.equal(typeof due.next(), "number", "and its next time is on the one list");
});

test("the object works with no app registered: it saves, moves, runs its alarm and answers a bot's check-in", async (t) => {
  assert.deepEqual(objectBindings.map((app) => app.id), ["projects"]);
  const events = [];
  t.mock.method(console, "log", (line) => { try { events.push(JSON.parse(line).event); } catch { /* not an event */ } });
  const { object, store, put, call, settle } = await objectOf("ws_fake", { apps: [] });
  assert.equal(store.apps.of("projects"), null);
  store.rows.put(["projects", "projects/a", "projects/b"].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  const text = "---\nstatus: in progress\nowner: Nora\nassignee: Ledger\n---\n\n# Fake\n";
  const noteId = await put(20, "projects/a/about.md", text);
  store.rows.put([{ id: "row-20", noteId, path: "projects/b/about.md", kind: "file", storageKey: `notes/${noteId}.md`, etag: "e", at: 3 }]);
  assert.equal(store.rows.byNoteId(noteId).path, "projects/b/about.md");
  for (const kind of ["index", "routines"]) store.due.touch(kind);
  await object.runAlarm();
  await settle();
  const check = await call("ws.bots.check", { bot: "ledger", scope: "private", work: true });
  assert.equal(check.served, true, JSON.stringify(check));
  assert.deepEqual(events.filter((event) => /failed/.test(event ?? "")), [], "nothing broke quietly");
  for (const kind of ["projectlimits", "sharework", "stalls"]) assert.ok(!Object.hasOwn(store.due.held(), kind), "no app's job is on the list");
  assert.deepEqual([check.projects, check.items], [undefined, []], "and nobody is handed a project");
  assert.equal((await call("ws.facts", { ask: "appsOff", off: ["projects"], scope: "private" })).served, true);
});

test("the real object tells a registered app of a save and a move, and its alarm runs a job only when due", async () => {
  const heard = [];
  let dueAt = null;
  const app = {
    id: "fake",
    jobs: { fakejob: { failed: "fake_failed", wake: () => dueAt, run: () => { heard.push("ran"); dueAt = null; } } },
    start: () => ({ noted: (key) => heard.push(["noted", key]), saved: (note) => heard.push(["saved", note]), treeChanged: (change) => heard.push(["moved", change]) }),
  };
  const { object, store, put, settle } = await objectOf("ws_fake", { apps: [app] });
  store.rows.put([{ id: "g-0", path: "a", kind: "folder", at: 1 }]);
  const noteId = await put(20, "a/one.md", "One.\n");
  heard.length = 0;
  store.onTreeChange({ paths: ["a/one.md"] });
  assert.deepEqual(heard, [["moved", { paths: ["a/one.md"] }]]);
  heard.length = 0;
  await store.objects.put(`notes/${noteId}.md`, "Two.\n");
  assert.deepEqual(heard, [["noted", `notes/${noteId}.md`], ["saved", { noteId, path: "a/one.md" }]]);
  heard.length = 0;
  await object.runAlarm();
  assert.deepEqual(heard, [], "not due, not run");
  dueAt = 1;
  store.due.touch("fakejob");
  await object.runAlarm();
  await settle();
  assert.deepEqual(heard, ["ran"]);
});
