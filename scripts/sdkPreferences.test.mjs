import assert from "node:assert/strict";
import { test } from "node:test";
import { definePreference } from "../packages/sdk/preferences.js";
import { projectPreferences } from "../packages/projects/preferences.js";

function device() {
  const data = new Map();
  let writes = 0;
  return {
    data,
    get writes() { return writes; },
    getItem: key => data.get(key) ?? null,
    setItem(key, value) { writes++; data.set(key, value); },
  };
}

const key = ["context.projectsLook", "one", "projects"].join("\u001f");

test("old Projects grouping is decoded without writes and upgraded on the next change", () => {
  const storage = device();
  const { look } = projectPreferences(() => storage);
  storage.data.set(key, JSON.stringify({ by: "owner", filter: { owner: ["Pat", 42], status: "bad" } }));
  const before = look.read("one", "projects");
  assert.deepEqual(before, { by: "owner", filter: { owner: ["Pat"], status: [], area: [] } });
  look.write("one", "projects", before);
  assert.equal(storage.writes, 0);
  const next = { ...before, by: "area" };
  look.write("one", "projects", next);
  look.write("one", "projects", next);
  assert.equal(storage.writes, 1);
  assert.deepEqual(JSON.parse(storage.data.get(key)), { version: 1, value: next });
  look.clearMemory();
  assert.deepEqual(look.read("one", "projects"), next);
  assert.equal(look.read("two", "projects").by, "priority");
  assert.equal(look.read("one", "different").by, "priority");
});

test("a newer client can write between reading and editing without losing its schema", () => {
  const storage = device();
  const { look } = projectPreferences(() => storage);
  const before = look.read("one", "projects");
  for (const marker of [{ version: 2 }, { schemaVersion: 99 }, { version: "unknown" }]) {
    const future = JSON.stringify({ ...marker, value: "later" });
    storage.data.set(key, future);
    look.write("one", "projects", { ...before, by: "area" });
    assert.equal(look.read("one", "projects").by, "area");
    look.clearMemory();
    assert.equal(look.read("one", "projects").by, "priority");
    assert.equal(storage.data.get(key), future);
  }
  assert.equal(storage.writes, 0);
});

test("blocked storage uses session state and never writes when it cannot check the previous version", () => {
  let attempts = 0;
  const fail = () => { throw new Error("blocked"); };
  for (const getStore of [fail, () => null, () => ({ getItem: fail, setItem: () => attempts++ }), () => ({ getItem: () => null, setItem: fail })]) {
    const { focus } = projectPreferences(getStore);
    focus.write("one", "projects", ["lead"]);
    assert.deepEqual(focus.read("one", "projects"), ["lead"]);
    assert.deepEqual(focus.read("two", "projects"), []);
    focus.clearMemory();
    assert.deepEqual(focus.read("one", "projects"), []);
  }
  assert.equal(attempts, 0);
});

test("the SDK supplies the stored version to the decoder, with zero reserved for unversioned records", () => {
  const storage = device();
  const settings = { key: "demo", storage: () => storage, fallback: "", version: 2,
    decode: (value, version) => version < 2 ? "old:" + value : value };
  const p = definePreference(settings);
  const scope = ["demo", "one", ""].join("\u001f");
  storage.data.set(scope, "compact");
  assert.equal(p.read("one", ""), "old:compact");
  storage.data.set(scope, JSON.stringify({ version: 1, value: "list" }));
  assert.equal(p.read("one", ""), "old:list");
  assert.equal(storage.writes, 0);
  p.write("one", "", "wide");
  assert.deepEqual(JSON.parse(storage.data.get(scope)), { version: 2, value: "wide" });
  for (const version of [0, -1, 1.5]) assert.throws(() => definePreference({ ...settings, version }), TypeError);
});
