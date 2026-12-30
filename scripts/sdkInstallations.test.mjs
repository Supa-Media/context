import test from "node:test";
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
    [{ ...migrations[0], bind: [] }], Array(17).fill(migrations[0]),
  ]) assert.throws(() => defineApp({ ...input(), migrations: value }), TypeError);
  for (const surface of [{ id: "folder", view: "missing" }, { id: "folder", view: "info", role: "../" }]) {
    assert.throws(() => defineApp({ ...input(), ui: { ...ui, surfaces: [surface] } }), TypeError);
  }
  const app = defineApp(input());
  assert.ok(Object.isFrozen(app.ui.surfaces[0]) && Object.isFrozen(app.migrations[0].bind));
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
