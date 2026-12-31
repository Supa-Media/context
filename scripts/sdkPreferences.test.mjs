import assert from "node:assert/strict";
import { test } from "node:test";
import { definePreference } from "../packages/sdk/preferences.js";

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
