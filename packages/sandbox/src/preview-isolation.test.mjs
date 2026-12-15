import assert from "node:assert/strict";
import { test } from "node:test";
import { configProblems, deployOnlyConfigProblems, deployKeyProblems } from "./config.mjs";

test("the emulators deploy refuses external Durable Objects in its effective preview environment", () => {
  const local = { name: "EMULATORS", class_name: "Emulators" };
  const config = (binding) => JSON.stringify({ env: { preview: { durable_objects: { bindings: [binding] } } } });
  assert.deepEqual(deployOnlyConfigProblems(config(local), { pr: 801 }), []);
  assert.match(deployOnlyConfigProblems(config({ ...local, script_name: "context-mcp-staging" }), { pr: 801 }).join("\n"), /Durable Object/);
  assert.match(deployOnlyConfigProblems(config({ ...local, script_name: "context-mcp-pr802" }), { pr: 801 }).join("\n"), /Durable Object/);
});

test("preview deployment configs reject cross-script object transfers", () => {
  for (const [kind, text] of [
    ["jsonc", '{"migrations":[{"tag":"take","transferred_classes":[{"from_script":"context-mcp-staging"}]}]}'],
    ["toml", '[[migrations]]\ntag = "take"\ntransferred_classes = [{ from_script = "context-mcp-staging" }]'],
  ]) {
    assert.match(deployKeyProblems(text, kind).join("\n"), /transferred_classes/);
  }
});

test("alternate TOML keys cannot evade the external namespace restriction", () => {
  for (const binding of [
    "'script_name' = 'context-mcp-staging'",
    '"script_name" = "context-mcp-staging"',
    'bindings = [{ class_name = "WorkspaceStore", script_name = "context-mcp-staging" }]',
  ]) {
    assert.match(configProblems(`[env.preview.durable_objects]\n${binding}`, { pr: 801 }).join("\n"), /Durable Object/);
  }
});
