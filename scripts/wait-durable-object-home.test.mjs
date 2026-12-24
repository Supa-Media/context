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
import { boundElsewhere, boundElsewhereJsonc, missingFrom, stripJsonc } from "./wait-durable-object-home.mjs";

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

const JSONC = `{
  // a comment with "quotes" and a url https://x.example/a
  "durable_objects": {
    "bindings": [{ "name": "WORKSPACE_STORE", "class_name": "WorkspaceStore", "script_name": "context-mcp" },],
  },
  /* block */
  "env": { "staging": { "durable_objects": { "bindings": [{ "class_name": "WorkspaceStore", "script_name": "context-mcp-staging" }] } } }
}`;

test("the email Worker's jsonc names the script holding its objects, per env", () => {
  assert.deepEqual(boundElsewhereJsonc(JSONC, "production"), [{ className: "WorkspaceStore", scriptName: "context-mcp" }]);
  assert.deepEqual(boundElsewhereJsonc(JSONC, "staging"), [{ className: "WorkspaceStore", scriptName: "context-mcp-staging" }]);
  assert.deepEqual(boundElsewhereJsonc(JSONC, "other"), []);
});

test("comment stripping leaves a // inside a string alone", () => {
  assert.equal(JSON.parse(stripJsonc('{"u": "https://a//b" // x\n}')).u, "https://a//b");
});

test("the real email Worker config parses and binds WorkspaceStore elsewhere", () => {
  const text = readFileSync(new URL("../infra/email-worker/wrangler.jsonc", import.meta.url), "utf8");
  assert.ok(boundElsewhereJsonc(text, "production").some((entry) => entry.className === "WorkspaceStore"));
});
