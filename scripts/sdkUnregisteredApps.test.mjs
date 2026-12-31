// An app that says what it is before Context has it: a `packages/<name>/manifest.js` nothing registers, so none of the
// checks on bundled apps look at it. These hold it to what it will find on the day it is registered.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { bundledApps } from "../apps/mcp/src/apps/catalog.js";
import { CONTEXT_PLUGINS, CONTEXT_PLUGIN_PREFIX, TOOL_OWNERS } from "../apps/mcp/src/plugins/catalog.js";
import { installationRecord } from "../packages/sdk/installation.js";
import { settingsFor } from "../packages/sdk/ui.js";

const packages = new URL("../packages/", import.meta.url);
const registered = new Set(bundledApps.map(({ manifest }) => manifest.id));
const found = readdirSync(packages).filter(name => existsSync(new URL(name + "/manifest.js", packages)));
const manifests = await Promise.all(found.map(async name => Object.values(await import(new URL(name + "/manifest.js", packages)))));
const waiting = manifests.flat().filter(app => app?.schemaVersion && !registered.has(app.id));

test("its first install record is what a workspace would save", () => {
  const released = JSON.parse(readFileSync(new URL("./sdk-app-releases.json", import.meta.url), "utf8"));
  // Nobody has installed it, so there is one record and it may still change.
  for (const app of waiting) assert.deepEqual(released[app.id], [installationRecord(app)], app.id);
});

test("a tool assistants have today keeps its switch, so whoever turned it off keeps it off", () => {
  for (const app of waiting) {
    for (const { id, tools } of settingsFor(app)) {
      const today = CONTEXT_PLUGINS.find(plugin => plugin.id === CONTEXT_PLUGIN_PREFIX + id);
      if (today) assert.deepEqual([...tools].sort(), [...today.context.tools].sort(), `${app.id}: the ${id} switch holds the same tools`);
      for (const tool of tools) {
        if (Object.hasOwn(TOOL_OWNERS, tool)) assert.equal(TOOL_OWNERS[tool], CONTEXT_PLUGIN_PREFIX + id, `${app.id}: ${tool}`);
      }
    }
  }
});
