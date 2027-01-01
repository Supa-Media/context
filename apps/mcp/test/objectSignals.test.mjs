/**
 * Signals between apps in a workspace object (`src/apps/objectSignals.js`): one app says something happened to a note,
 * and every app that listens is told, later, by the object's own alarm. The sender never learns who listens. Two
 * made-up apps, `garden` and `kitchen`, and fake values only.
 *
 * An app registers `{id, emits, listens, start}`, the first two as its manifest declares them. Its `start(host)` is
 * handed `host.events.emit(type, {about, data, key})`, which answers true for a signal it kept and false for one it
 * didn't. A listener answers `heard({id, type, created, about, data})`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { defineApp } from "../../../packages/sdk/app.js";
import { objectBindings } from "../src/apps/bindings/object.js";
import { bundledApps } from "../src/apps/catalog.js";
import { objectApps } from "../src/apps/objectApps.js";
import { appsOff } from "../src/workspaceStore/appsOff.js";
import { dueTimes } from "../src/workspaceStore/dueTimes.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { objectOf } from "./texBotsWorld.mjs";

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const START = Date.parse("2026-11-25T12:00:00.000Z");
const manifest = (id, over) => defineApp({ id, name: "Fake", version: "1.0.0", schemaVersion: 1, permissions: ["notes.read"], indexes: [], actions: [], views: [], ...over });
const GARDEN = manifest("garden", { emits: [{ id: "garden.wilted", about: "note", data: { bed: "note" } }, { id: "garden.dug", about: "note", data: {}, was: ["garden.turned"] }] });
const listening = (id, ...types) => manifest(id, { listens: types.map((type) => ({ id: type })) });

/** An object's apps over a real database, its alarm, and a clock the test moves. */
function world(t, listeners, { sql, transact } = durableSqlite()) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const logged = [];
  let garden = null;
  let armed = 0;
  const open = () => {
    const apps = objectApps([{ id: GARDEN.id, emits: GARDEN.emits, start: (host) => void (garden = host) },
      ...listeners.map(({ app, heard }) => ({ id: app.id, listens: app.listens, start: (host) => ({ heard: (event) => heard(event, host) }) }))], (line) => logged.push(line));
    const due = dueTimes(sql, { kinds: apps.kinds({}) });
    const notes = { n1: "garden/rose.md", n2: "garden/fern.md", b1: "garden/beds/one.md" };
    apps.start({ sql, objects: { get: () => null }, rows: { byNoteId: (id) => (notes[id] ? { path: notes[id] } : null), byPath: () => null, filesUnder: () => [] } },
      { arm: (kind) => { armed += 1; due.touch(kind); }, together: transact });
    return { due, apps };
  };
  let now = open();
  return {
    sql, transact, logged,
    emit: (...said) => garden.events.emit(...said),
    armed: () => armed,
    next: () => now.due.next(),
    alarm: () => now.apps.run(async (kind, failed, work) => { if (!now.due.isDue(kind)) return; try { await work(); } catch (error) { logged.push({ event: failed, reason: error.name }); } now.due.ran(kind); }),
    later: (ms) => t.mock.timers.tick(ms),
    restart: () => { now = open(); },
    turn: (off, on) => appsOff(sql).told(off, on),
  };
}
const ear = (id, ...types) => {
  const got = [];
  return { got, app: listening(id, ...types), heard: (event) => { got.push(event); } };
};

test("a signal reaches every app that listens for it, from the alarm and never inside the save", async (t) => {
  const kitchen = ear("kitchen", "garden.wilted"), shed = ear("shed", "garden.wilted", "garden.dug"), porch = ear("porch", "garden.dug");
  const { emit, alarm, armed } = world(t, [kitchen, shed, porch]);
  assert.equal(emit("garden.wilted", { about: "n1", data: { bed: "b1" }, key: "n1 monday" }), true);
  assert.deepEqual([kitchen.got, shed.got], [[], []], "nobody is told before the alarm");
  assert.ok(armed() > 0, "the alarm is asked for");
  await alarm();
  const [{ id, ...event }] = kitchen.got;
  assert.deepEqual(event, { type: "garden.wilted", created: START, about: "n1", data: { bed: "b1" } });
  assert.ok(typeof id === "string" && id.length > 0);
  assert.ok(Object.isFrozen(kitchen.got[0]) && Object.isFrozen(kitchen.got[0].data), "one listener can't change what the next hears");
  assert.deepEqual(shed.got, kitchen.got, "the same signal, with the same ID");
  assert.deepEqual(porch.got, []);
  await alarm();
  assert.equal(kitchen.got.length, 1, "told once");
});

test("the same key is the same signal, for as long as it is kept", async (t) => {
  const kitchen = ear("kitchen", "garden.wilted", "garden.dug");
  const { emit, alarm, later, restart } = world(t, [kitchen]);
  const wilted = { about: "n1", data: { bed: "b1" }, key: "n1 monday" };
  assert.deepEqual([emit("garden.wilted", wilted), emit("garden.wilted", wilted)], [true, false]);
  assert.equal(emit("garden.dug", { about: "n1", data: {}, key: "n1 monday" }), true, "another signal has its own keys");
  await alarm();
  restart();
  later(29 * DAY);
  assert.equal(emit("garden.wilted", wilted), false, "still kept, and the object restarted");
  later(2 * DAY);
  await alarm();
  assert.equal(emit("garden.wilted", wilted), true, "kept 30 days and no longer");
  await alarm();
  assert.equal(kitchen.got.length, 3);
});

test("a listener that fails is told again later, and nobody else is told twice", async (t) => {
  let broken = true;
  const tried = [], shed = ear("shed", "garden.wilted");
  const kitchen = { app: listening("kitchen", "garden.wilted"), heard: (event) => { tried.push(event.id); if (broken) throw new RangeError("secret words"); } };
  const { emit, alarm, later, logged } = world(t, [kitchen, shed]);
  emit("garden.wilted", { about: "n1", data: { bed: "b1" }, key: "k" });
  await alarm();
  await alarm();
  assert.equal(tried.length, 1, "not again at once");
  broken = false;
  later(10 * MINUTE);
  await alarm();
  assert.equal(tried.length, 2);
  assert.equal(new Set(tried).size, 1, "with the same ID, so it can tell");
  later(DAY);
  await alarm();
  assert.deepEqual([tried.length, shed.got.length], [2, 1]);
  assert.ok(logged.length > 0 && logged.every((line) => line.app === "kitchen" && line.reason === "RangeError"));
  assert.doesNotMatch(JSON.stringify(logged), /secret|n1|b1/, "a code, and nothing about the note");
});

test("a listener that always fails is given up on, and says so once", async (t) => {
  let tried = 0;
  const { emit, alarm, later, logged, next } = world(t, [{ app: listening("kitchen", "garden.wilted"), heard: () => { tried += 1; throw new Error("no"); } }]);
  emit("garden.wilted", { about: "n1", data: { bed: "b1" }, key: "k" });
  for (let day = 0; day < 20; day += 1) { await alarm(); later(DAY); }
  assert.ok(tried >= 3 && tried <= 10, `${tried} tries`);
  assert.equal(logged.filter((line) => line.event === "app_signal_dropped").length, 1);
  assert.ok(next() === null || next() > START + 20 * DAY, "and the alarm isn't kept running for it");
});

test("a signal waiting to be told outlives a restart", async (t) => {
  const kitchen = ear("kitchen", "garden.wilted");
  const { emit, alarm, restart } = world(t, [kitchen]);
  emit("garden.wilted", { about: "n1", data: { bed: "b1" }, key: "k" });
  restart();
  await alarm();
  assert.equal(kitchen.got.length, 1);
});

test("a signal sent in a change that is undone is undone with it", async (t) => {
  const kitchen = ear("kitchen", "garden.wilted");
  const { emit, alarm, transact } = world(t, [kitchen]);
  const signal = { about: "n1", data: { bed: "b1" }, key: "k" };
  assert.throws(() => transact(() => { emit("garden.wilted", signal); throw new Error("undone"); }), /undone/);
  await alarm();
  assert.deepEqual(kitchen.got, []);
  assert.equal(emit("garden.wilted", signal), true, "and can be sent for real");
});

test("only what the app declared can be sent, about a note that is here, with note IDs and no words", (t) => {
  const { emit } = world(t, [ear("kitchen", "garden.wilted")]);
  const good = { about: "n1", data: { bed: "b1" }, key: "k" };
  for (const [type, said] of [
    ["garden.flooded", good], ["kitchen.cooked", good], ["garden.turned", { about: "n1", data: {}, key: "k" }], [undefined, good],
    ["garden.wilted", undefined], ["garden.wilted", { ...good, data: {} }], ["garden.wilted", { ...good, data: { bed: "b1", plot: "b1" } }],
    ["garden.wilted", { ...good, data: { bed: "The roses look sad" } }], ["garden.wilted", { ...good, data: { bed: 7 } }],
    ["garden.wilted", { ...good, about: "a path/rose.md" }], ["garden.wilted", { ...good, key: "" }], ["garden.wilted", { ...good, key: "x".repeat(201) }], ["garden.wilted", { ...good, key: undefined }],
    ["garden.wilted", { ...good, words: "sad" }],
  ]) assert.throws(() => emit(type, said), TypeError, JSON.stringify([type, said]));
  assert.equal(emit("garden.wilted", { ...good, about: "gone" }), false, "a note that isn't here any more is nothing to tell of");
  assert.equal(emit("garden.wilted", good), true, "and none of those used the key");
});

test("a listener can't send while it is being told, so two apps can't keep each other busy", async (t) => {
  let kitchenHost = null, threw = null;
  const COOK = manifest("cook", { emits: [{ id: "cook.burnt", about: "note", data: {} }], listens: [{ id: "garden.wilted" }] });
  const { sql, transact } = durableSqlite();
  t.mock.timers.enable({ apis: ["Date"], now: START });
  let garden = null;
  const apps = objectApps([{ id: "garden", emits: GARDEN.emits, start: (host) => void (garden = host) },
    { id: "cook", emits: COOK.emits, listens: COOK.listens, start: (host) => { kitchenHost = host; return { heard: () => { try { host.events.emit("cook.burnt", { about: "n1", data: {}, key: "k" }); } catch (error) { threw = error; } } }; } }], () => {});
  apps.kinds({});
  apps.start({ sql, objects: { get: () => null }, rows: { byNoteId: () => ({ path: "a.md" }), byPath: () => null, filesUnder: () => [] } }, { arm() {}, together: transact });
  garden.events.emit("garden.wilted", { about: "n1", data: { bed: "b1" }, key: "k" });
  await apps.run(async (_kind, _failed, work) => work());
  assert.ok(threw instanceof TypeError);
  assert.equal(kitchenHost.events.emit("cook.burnt", { about: "n1", data: {}, key: "k" }), true, "afterwards it can");
});

test("an app that is off sends nothing and hears nothing, then or once it is back on", async (t) => {
  const kitchen = ear("kitchen", "garden.wilted");
  const { emit, alarm, turn, later } = world(t, [kitchen]);
  const signal = (key) => ({ about: "n1", data: { bed: "b1" }, key });
  turn(["garden"], ["kitchen"]);
  assert.equal(emit("garden.wilted", signal("sender off")), false);
  turn([], ["garden", "kitchen"]);
  assert.equal(emit("garden.wilted", signal("waiting")), true);
  turn(["kitchen"], ["garden"]);
  await alarm();
  assert.equal(emit("garden.wilted", signal("listener off")), true, "the sender isn't told that nobody listens");
  await alarm();
  later(MINUTE);
  turn([], ["garden", "kitchen"]);
  later(MINUTE);
  await alarm();
  assert.deepEqual(kitchen.got, [], "what was sent before or while it was off is not caught up on");
  emit("garden.wilted", signal("back on"));
  await alarm();
  assert.equal(kitchen.got.length, 1);
});

test("a renamed signal still reaches an app that listens by the old name, and it hears the name it knows", async (t) => {
  const old = ear("kitchen", "garden.turned"), fresh = ear("shed", "garden.dug");
  const { emit, alarm } = world(t, [old, fresh]);
  emit("garden.dug", { about: "n2", data: {}, key: "k" });
  await alarm();
  assert.deepEqual([old.got.map(({ type }) => type), fresh.got.map(({ type }) => type)], [["garden.turned"], ["garden.dug"]]);
});

test("many signals at once are told over several alarms, each once", async (t) => {
  const kitchen = ear("kitchen", "garden.wilted");
  const { emit, alarm } = world(t, [kitchen]);
  for (let i = 0; i < 120; i += 1) emit("garden.wilted", { about: "n1", data: { bed: "b1" }, key: `k${i}` });
  await alarm();
  assert.ok(kitchen.got.length > 0 && kitchen.got.length <= 50, `${kitchen.got.length} in one alarm`);
  for (let i = 0; i < 5; i += 1) await alarm();
  assert.equal(kitchen.got.length, 120);
  assert.equal(new Set(kitchen.got.map(({ id }) => id)).size, 120);
});

test("with no app sending or listening there is no job, no table and nothing to send with", () => {
  const { sql } = durableSqlite();
  let host = null;
  const apps = objectApps([{ id: "quiet", start: (given) => void (host = given) }]);
  assert.deepEqual(Object.keys(apps.kinds({ index: {} })), ["index"]);
  apps.start({ sql, objects: { get: () => null }, rows: {} }, {});
  assert.deepEqual(sql.exec("SELECT name FROM sqlite_master WHERE name LIKE '%signal%'").toArray(), []);
  assert.equal(host.events, undefined);
});

test("the real object tells a signal sent from a save, and its other work goes on", async () => {
  const kitchen = ear("kitchen", "garden.wilted");
  let garden = null;
  const { object, store, put, settle } = await objectOf("ws_fake", { apps: [
    { id: "garden", emits: GARDEN.emits, start: (host) => ((garden = host), { saved: ({ noteId }) => garden.events.emit("garden.wilted", { about: noteId, data: { bed: noteId }, key: noteId }) }) },
    { id: "kitchen", listens: kitchen.app.listens, start: () => ({ heard: kitchen.heard }) },
  ] });
  store.rows.put([{ id: "g-0", path: "a", kind: "folder", at: 1 }]);
  const noteId = await put(20, "a/one.md", "One.\n");
  await store.objects.put(`notes/${noteId}.md`, "Two.\n");
  await settle();
  kitchen.got.length = 0;
  await store.objects.put(`notes/${noteId}.md`, "Three.\n");
  assert.deepEqual(kitchen.got, [], "not inside the save");
  await object.runAlarm();
  await settle();
  await object.runAlarm();
  assert.deepEqual(kitchen.got.map(({ about }) => about), [noteId]);
});

test("each app works here with the signals its manifest declares", () => {
  for (const registered of objectBindings) {
    const declared = bundledApps.map(({ manifest: app }) => app).find((app) => app.id === registered.id);
    assert.deepEqual([registered.emits ?? [], registered.listens ?? []], [declared.emits ?? [], declared.listens ?? []], registered.id);
  }
});
