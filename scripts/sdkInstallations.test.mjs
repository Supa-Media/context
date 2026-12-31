import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { defineApp } from "../packages/sdk/app.js";
import { installationRecord } from "../packages/sdk/installation.js";
import { registerUI, settingsFor } from "../packages/sdk/ui.js";

const input = () => ({
  id: "work", name: "Work", version: "1.1.0", schemaVersion: 3,
  indexes: [{ id: "titles", version: 1, fields: ["title"] }],
  views: [{ id: "rows", index: "titles" }, { id: "info" }],
  permissions: ["notes.read"], actions: [],
  ui: {
    description: "Show work.", offMeans: "Files stay.",
    surfaces: [{ id: "folder", view: "rows", role: "work" }, { id: "detail", view: "info" }],
  },
  migrations: [{ from: 1, to: 2, bind: ["folder"] }, { from: 2, to: 3, bind: ["detail"] }],
});
const previous = { version: "0.9.9", schemaVersion: 1, indexes: { titles: 1 } };

test("a missed release follows each explicit metadata step, once, without touching its input", () => {
  const app = defineApp(input());
  const saved = structuredClone(previous);
  const result = installationRecord(app, saved);
  assert.deepEqual(result, { ...previous, version: "1.1.0", schemaVersion: 3, bindings: { folder: "rows", detail: "info" } });
  assert.deepEqual(installationRecord(app, { ...previous, schemaVersion: 2, bindings: { folder: "rows" } }), result);
  assert.deepEqual(installationRecord(app, result), result);
  assert.deepEqual(installationRecord(app), result);
  assert.deepEqual(saved, previous);
});

test("missing steps, malformed records, future versions and changed indexes never migrate", () => {
  const app = defineApp(input());
  for (const change of [
    { version: "1.10.0" }, { version: "0.1" }, { schemaVersion: 4 }, { schemaVersion: -1 }, { extra: true },
    { indexes: { titles: 2 } }, { indexes: { unknown: 1 } }, { bindings: { folder: "other" } },
    { schemaVersion: 3, bindings: {} }, { schemaVersion: 2, bindings: { future: "rows" } },
  ]) assert.throws(() => installationRecord(app, { ...previous, ...change }), /compatible|migrate/);
  const gap = defineApp({ ...input(), migrations: [input().migrations[1]] });
  assert.throws(() => installationRecord(gap, previous), /migrate/);
});

test("the manifest bounds declarative upgrades and checks surface references", () => {
  const { migrations, ui } = input();
  for (const value of [
    [...migrations, migrations[0]], [{ from: 1, to: 3, bind: ["detail"] }],
    [{ from: 1, to: 2, bind: ["unknown"] }], [{ ...migrations[0], run: () => {} }],
    [{ ...migrations[0], bind: [] }], [{ from: 1, to: 2 }], Array(17).fill(migrations[0]),
  ]) assert.throws(() => defineApp({ ...input(), migrations: value }), TypeError);
  for (const surface of [{ id: "folder", view: "missing" }, { id: "folder", view: "info", role: "../" }]) {
    assert.throws(() => defineApp({ ...input(), ui: { ...ui, surfaces: [surface] } }), TypeError);
  }
  const app = defineApp(input());
  assert.ok(Object.isFrozen(app.ui.surfaces[0]) && Object.isFrozen(app.migrations[0].bind));
});

test("an app starts on unless it says it starts off, and only `true` says so", () => {
  const { ui } = input();
  const quiet = defineApp({ ...input(), ui: { ...ui, startsOff: true } });
  assert.equal(quiet.ui.startsOff, true);
  assert.deepEqual(settingsFor(quiet).map(row => row.defaultEnabled), [false]);
  assert.deepEqual(settingsFor(defineApp(input())).map(row => row.defaultEnabled), [true]);
  // Its tools have no start of their own: they are off with the app and come on with it.
  const tools = { ...quiet, actions: [{ id: "count", mcp: { tool: "count" } }], ui: { ...quiet.ui, tools: { description: "Count.", offMeans: "None." } } };
  assert.deepEqual(settingsFor(tools).map(row => row.defaultEnabled), [false, true]);
  for (const startsOff of [false, null, "yes", undefined]) assert.throws(() => defineApp({ ...input(), ui: { ...ui, startsOff } }), /startsOff/);
});

test("one declaration registers folder, detail and settings with no tool row for a read-only UI", () => {
  const app = defineApp(input());
  const registry = registerUI([app]);
  assert.deepEqual(registry.folder("work"), { app: "work", view: "rows" });
  assert.deepEqual(registry.surface("work", "detail"), { app: "work", view: "info" });
  assert.equal(registry.folder("other"), undefined);
  assert.equal(registry.surface("other", "detail"), undefined);
  assert.deepEqual(registry.settings, settingsFor(app));
  assert.equal(registry.settings.length, 1);
  assert.equal(registry.settings[0].id, "app-work");
  assert.throws(() => registerUI([app, app]), /Duplicate/);
  assert.throws(() => registerUI([app, { ...app, id: "other" }]), /Duplicate/);
});

test("registration and migration reject ambiguous or non-data records", () => {
  const app = defineApp(input());
  const getter = { ...previous };
  Object.defineProperty(getter, "indexes", { get() { assert.fail("getter ran"); } });
  for (const value of [getter, Object.create(previous), { ...previous, bindings: {} }]) {
    assert.throws(() => installationRecord(app, value), /incompatible/);
  }
  const duplicate = input();
  duplicate.ui.surfaces[1].role = "work";
  assert.throws(() => defineApp(duplicate), /role/);
  assert.throws(() => registerUI([{ ...app, ui: undefined }]), /Missing/);
});

// Three releases of one app: the first has a single index, the second adds one
// and re-versions the first, the third retires that and re-versions the new one.
const folderIndex = (id, version, fields = ["title"]) => ({ id, version, fields });
const releases = app => [
  defineApp({ ...app, version: "1.0.0", schemaVersion: 1, indexes: [folderIndex("titles", 1)] }),
  defineApp({ ...app, version: "1.1.0", schemaVersion: 2, indexes: [folderIndex("titles", 2), folderIndex("dates", 1)],
    migrations: [{ from: 1, to: 2, indexes: [{ id: "titles", from: 1, to: 2 }, { id: "dates", from: null, to: 1 }] }] }),
  defineApp({ ...app, version: "1.2.0", schemaVersion: 3, indexes: [folderIndex("dates", 2)],
    migrations: [
      { from: 1, to: 2, indexes: [{ id: "titles", from: 1, to: 2 }, { id: "dates", from: null, to: 1 }] },
      { from: 2, to: 3, indexes: [{ id: "titles", from: 2, to: null }, { id: "dates", from: 1, to: 2 }] },
    ] }),
];
// The shapes the next two apps have: Meetings reads notes, with no folder of
// its own, and Areas has a folder role and saves.
const shapes = {
  meetings: { id: "meetings", name: "Meetings", permissions: ["notes.read"], actions: [], views: [] },
  areas: { id: "areas", name: "Areas", permissions: ["notes.read", "notes.write"], actions: [], hooks: ["checkSave"],
    views: [{ id: "board" }],
    ui: { description: "Areas.", offMeans: "Files stay.", surfaces: [{ id: "folder", view: "board", role: "areas" }] } },
};

for (const [name, shape] of Object.entries(shapes)) {
  test("an install follows added, re-versioned and retired indexes across skipped releases: " + name, () => {
    const [first, second, third] = releases(shape);
    const saved = installationRecord(first);
    const before = structuredClone(saved);
    assert.deepEqual(installationRecord(second, saved).indexes, { titles: 2, dates: 1 });
    const direct = installationRecord(third, saved);
    assert.deepEqual(direct.indexes, { dates: 2 });
    assert.deepEqual(installationRecord(third, installationRecord(second, saved)), direct);
    assert.deepEqual(installationRecord(third, direct), direct);
    assert.deepEqual(saved, before);
    // Going back to an older release refuses and keeps the newer record.
    assert.throws(() => installationRecord(second, direct), /newer release/);
  });
}

test("an index change the migrations do not account for is still refused, with the reason", () => {
  const [first, second, third] = releases(shapes.meetings);
  const saved = installationRecord(first);
  for (const [app, record, reason] of [
    [{ ...second, schemaVersion: 1, migrations: [] }, saved, /indexes changed without a migration/],
    [third, { ...saved, indexes: { titles: 2 } }, /index titles is not at the version/],
    [third, { ...saved, indexes: { titles: 1, dates: 1 } }, /index dates is not at the version/],
    [third, { ...saved, indexes: { titles: 1, other: 1 } }, /indexes changed without a migration/],
    [third, { ...saved, indexes: { titles: "1" } }, /damaged/],
    [third, { ...saved, version: "junk" }, /damaged/],
    [third, { ...saved, version: 1 }, /damaged/],
    [third, { ...saved, schemaVersion: 4 }, /newer release/],
    [{ ...third, migrations: third.migrations.slice(1) }, saved, /no upgrade from schema 1/],
    [{ ...third, migrations: third.migrations.slice(0, 1) }, saved, /no upgrade from schema 2/],
  ]) {
    const before = structuredClone(record);
    assert.throws(() => installationRecord(app, record), reason);
    assert.deepEqual(record, before);
  }
});

test("a manifest's index changes must chain and end at the versions it declares", () => {
  const good = releases(shapes.meetings)[2];
  const app = { ...shapes.meetings, version: "1.2.0", schemaVersion: 3, indexes: good.indexes };
  const steps = (one, two) => [{ from: 1, to: 2, indexes: one }, { from: 2, to: 3, indexes: two }];
  const add = { id: "dates", from: null, to: 1 };
  const raise = { id: "dates", from: 1, to: 2 };
  assert.ok(defineApp({ ...app, migrations: steps([add], [raise]).reverse() }));
  for (const migrations of [
    steps([add], [{ ...raise, from: null }]), steps([add], [{ ...raise, to: 3 }]), steps([add], [{ ...raise, to: 1 }]),
    steps([add], [{ id: "dates", from: 1, to: null }]), steps([add], [raise, { id: "gone", from: null, to: 1 }]),
    steps([{ id: "dates", from: null, to: null }], [raise]), steps([add, add], [raise]), steps([], [raise]),
    steps([{ id: "dates", from: 2, to: null }], [{ ...raise, from: null }]),
    steps([{ ...add, run: () => {} }], [raise]),
  ]) assert.throws(() => defineApp({ ...app, migrations }), TypeError);
});

// A release that changes an app's schema or indexes and forgets the step would
// switch the app off for everyone who had it. This list is what they saved.
test("every released install of a bundled app still upgrades to this version", async () => {
  const released = JSON.parse(readFileSync(new URL("./sdk-app-releases.json", import.meta.url), "utf8"));
  const { bundledApps } = await import("../apps/mcp/src/apps/catalog.js");
  for (const { manifest } of bundledApps) {
    const current = installationRecord(manifest);
    for (const saved of released[manifest.id] ?? []) assert.deepEqual(installationRecord(manifest, saved), current);
    assert.deepEqual({ ...released[manifest.id]?.at(-1), version: current.version }, current,
      "add this version's record to the end of scripts/sdk-app-releases.json, and never edit an older one");
  }
});
