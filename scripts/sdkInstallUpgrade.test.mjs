// The host's side of an upgrade: the real settings code over a made-up bundled
// app, a workspace two releases behind, and a settings file that stops
// halfway. The store refuses every key but the settings.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { defineApp } from "../packages/sdk/app.js";
import { installationRecord } from "../packages/sdk/installation.js";

const index = (id, version) => ({ id, version, fields: ["title"] });
const base = {
  id: "gardens", name: "Gardens", permissions: ["notes.read"], views: [{ id: "beds" }],
  actions: [{ id: "count", permission: "notes.read", mcp: { tool: "count_gardens", family: "manage" } }],
  ui: { description: "Gardens.", offMeans: "Files stay.", tools: { description: "Count.", offMeans: "No counting." },
    surfaces: [{ id: "folder", view: "beds", role: "gardens" }] },
};
const first = defineApp({ ...base, version: "1.0.0", schemaVersion: 1, indexes: [index("list", 1)] });
const third = defineApp({ ...base, version: "1.2.0", schemaVersion: 3, indexes: [index("list", 2), index("stalled", 2)],
  migrations: [
    { from: 1, to: 2, indexes: [{ id: "stalled", from: null, to: 1 }] },
    { from: 2, to: 3, indexes: [{ id: "stalled", from: 1, to: 2 }, { id: "list", from: 1, to: 2 }] },
  ] });

const catalog = new URL("../apps/mcp/src/apps/bindings/catalog.js", import.meta.url).href;
globalThis.upgradeTestApps = Object.freeze([{ manifest: third,
  bindings: { count: { schema: () => ({ name: "count_gardens", annotations: { readOnlyHint: true } }) } } }]);
registerHooks({
  load(url, context, next) {
    return url === catalog
      ? { format: "module", source: "export const bundledApps = globalThis.upgradeTestApps;", shortCircuit: true }
      : next(url, context);
  },
});
const { ENABLEMENT_KEY, readEnablement, resolveContextPlugins, setPluginEnabled } = await import("../apps/mcp/src/plugins/enablement.js");
const APP = "context-app-gardens";
const TOOLS = "context-gardens";

function workspace(saved) {
  let text = JSON.stringify(saved);
  let version = 1;
  const seen = { writes: 0, stop: null };
  const store = {
    capabilities: { conditionalWrite: true },
    async get(key) {
      assert.equal(key, ENABLEMENT_KEY, "an upgrade reads no note");
      return { etag: String(version), text: async () => text };
    },
    async put(key, body, options) {
      assert.equal(key, ENABLEMENT_KEY, "an upgrade writes no note");
      assert.deepEqual(options, { onlyIf: { etagMatches: String(version) } });
      if (seen.stop === "before") throw new Error("connection lost");
      text = body;
      version += 1;
      seen.writes += 1;
      if (seen.stop === "after") throw new Error("connection lost");
      return { etag: String(version) };
    },
  };
  return { store, seen, text: () => text };
}

const enabled = async (store, id) => (await resolveContextPlugins(store)).plugins.find(plugin => plugin.manifest.id === id).enabled;
const other = { version: "3.0.0", kept: ["as", "it", "was"] };

test("reinstalling after two skipped releases stops, starts again and keeps every other choice", async () => {
  for (const stop of ["before", "after"]) {
    const { store, seen, text } = workspace({ version: 1, apps: { other, gardens: installationRecord(first) },
      enabled: ["context-forms"], disabled: [APP, TOOLS, "context-from-later"] });
    const before = text();
    assert.equal(await enabled(store, APP), false);
    seen.stop = stop;
    await assert.rejects(setPluginEnabled(store, APP, true), /connection lost/);
    // All of it or none of it: never a version between the two releases.
    if (stop === "before") assert.equal(text(), before);
    seen.stop = null;
    await setPluginEnabled(store, APP, true);
    assert.equal(seen.writes, 1, "a retry after a lost answer changes nothing");
    const { decisions } = await readEnablement(store);
    assert.deepEqual(decisions.apps, { other, gardens: installationRecord(third) });
    assert.deepEqual(decisions.enabled, [APP, "context-forms"]);
    assert.deepEqual(decisions.disabled, ["context-from-later", TOOLS]);
    assert.equal(await enabled(store, APP), true);
    assert.equal(await enabled(store, TOOLS), false, "the separate choice about tools survives");
  }
});

test("an app that stayed on works at once on the new release and writes nothing", async () => {
  const { store, seen } = workspace({ version: 1, apps: { gardens: installationRecord(first) }, enabled: [APP], disabled: [] });
  assert.equal(await enabled(store, APP), true);
  assert.equal(await enabled(store, TOOLS), true);
  assert.equal(seen.writes, 0);
});

test("an install no step can upgrade stays as it was, off, and says why", async () => {
  const saved = installationRecord(first);
  for (const [record, reason] of [
    [{ ...saved, indexes: { list: 7 } }, /index list is not at the version/],
    [{ ...saved, version: "10.0.0", schemaVersion: 40 }, /newer release/],
  ]) {
    const { store, seen, text } = workspace({ version: 1, apps: { gardens: record }, enabled: [APP], disabled: [] });
    const before = text();
    assert.equal(await enabled(store, APP), false);
    await assert.rejects(setPluginEnabled(store, APP, true), reason);
    assert.equal(text(), before);
    // Turning it off is always possible and keeps the record for a repair.
    await setPluginEnabled(store, APP, false);
    assert.deepEqual((await readEnablement(store)).decisions.apps.gardens, record);
    assert.equal(seen.writes, 1);
  }
});
