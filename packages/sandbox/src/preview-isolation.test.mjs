import assert from "node:assert/strict";
import { test } from "node:test";
import { configProblems, deployOnlyConfigProblems, deployKeyProblems, renderedProblems, stripLegacySiteShots } from "./config.mjs";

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

test("trusted config validation rejects external service bindings in the effective preview", () => {
  for (const target of ["context-site-shots-staging", "context-transcribe-staging", "context-agent-pr802"]) {
    for (const config of [
      `[[env.preview.services]]\nbinding = "X"\nservice = "${target}"`,
      `[env.preview]\nservices = [{ binding = "X", 'service' = '${target}' }]`,
      `[env.preview]\nenabled = true\n[[ 'env' . "preview" . services ]]\n"serv\\u0069ce" = "${target}"`,
    ]) {
      assert.match(renderedProblems(config, "toml", { pr: 801 }).join("\n"), /service/);
    }
    const jsonc = JSON.stringify({ env: { preview: { services: [{ binding: "X", service: target }] } } });
    assert.match(renderedProblems(jsonc, "jsonc", { pr: 801 }).join("\n"), /service/);
  }
});

test("trusted config validation rejects deployment environments on preview service bindings", () => {
  const entry = { binding: "X", service: "context-agent-pr801", environment: "staging" };
  const toml = `[[env.preview.services]]\n${Object.entries(entry).map(([key, value]) => `${key} = "${value}"`).join("\n")}`;
  const jsonc = JSON.stringify({ env: { preview: { services: [entry] } } });
  assert.match(renderedProblems(toml, "toml", { pr: 801 }).join("\n"), /service/);
  assert.match(renderedProblems(jsonc, "jsonc", { pr: 801 }).join("\n"), /service/);
});

test("the legacy screenshot exception strips just the exact binding and rejects everything else", () => {
  const legacy = '[[env.preview.services]]\nbinding = "SITE_SHOTS"\nservice = "context-site-shots-staging"\n';
  const texting = '[[env.preview.services]]\nbinding = "TEXTING"\nservice = "context-agent-pr801"\n';
  assert.equal(stripLegacySiteShots(legacy + texting), texting);
  for (const config of [
    legacy + legacy,
    legacy + 'entrypoint = "Browser"\n' + texting,
    legacy.replace('binding = "SITE_SHOTS"', 'binding = "BROWSER"') + texting,
  ]) {
    assert.match(renderedProblems(stripLegacySiteShots(config), "toml", { pr: 801 }).join("\n"), /service/);
  }
});
