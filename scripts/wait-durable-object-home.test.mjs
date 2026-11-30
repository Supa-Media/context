/**
 * The gateway's wait for the objects it binds in another Worker (`wait-durable-object-home.mjs`): which bindings it
 * waits for, read from the config, and when they are home.
 *
 * Sabotage: drop the `scriptName` filter in `boundElsewhere` and "a binding to the gateway's own class is never waited
 * for" fails; compare class names alone in `missingFrom` and "a class still in the gateway is missing" fails.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { boundElsewhere, missingFrom } from "./wait-durable-object-home.mjs";

const TOML = `
[[durable_objects.bindings]]
name = "TEX_STORE"
class_name = "TexStore"

[[env.staging.durable_objects.bindings]]
name = "TEX_STORE"
class_name = "TexStore"

[[env.staging.durable_objects.bindings]]
name = "TEX_CHAT"
class_name = "TexChat"
script_name = "context-agent-staging"

[env.staging.vars]
X = "1"
`;

test("a binding to the gateway's own class is never waited for", () => {
  assert.deepEqual(boundElsewhere(TOML, "production"), []);
  assert.deepEqual(boundElsewhere(TOML, "staging"), [{ className: "TexChat", scriptName: "context-agent-staging" }]);
  assert.deepEqual(boundElsewhere(TOML, "preview"), []);
});

test("a class still in the gateway is missing; one in its Worker is home", () => {
  const wanted = [{ className: "TexChat", scriptName: "context-agent-staging" }];
  assert.deepEqual(missingFrom([{ script: "context-mcp-staging", class: "TexChat" }], wanted), wanted);
  assert.deepEqual(missingFrom([{ script: "context-agent-staging", class: "TexChat" }], wanted), []);
});

test("the real config: staging and production wait for Tex's three live objects in Tex's Worker", () => {
  const toml = readFileSync(new URL("../apps/mcp/wrangler.toml", import.meta.url), "utf8");
  assert.deepEqual(
    boundElsewhere(toml, "staging").map((entry) => `${entry.scriptName}#${entry.className}`).sort(),
    ["CreditRest", "TexChat", "TexJob"].map((name) => `context-agent-staging#${name}`),
  );
  assert.deepEqual(
    boundElsewhere(toml, "production").map((entry) => `${entry.scriptName}#${entry.className}`).sort(),
    ["CreditRest", "TexChat", "TexJob"].map((name) => `context-agent#${name}`),
  );
});
