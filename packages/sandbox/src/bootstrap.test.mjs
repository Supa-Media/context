/**
 * A preview's first-deploy configs (`bootstrap.mjs`), made from the real committed configs: the gateway without its
 * TEXTING binding and its bindings in the Tex Worker, and nothing else removed. The Tex Worker's own first deploy is
 * Supa-Media/tex's (deploy-agent-preview.yml).
 *
 * Sabotage record (run 2026-11-29, each break reverted before the next):
 *   1. `gatewayBootstrap` keeping the Durable Object blocks (`objects += 1; return true`): "the gateway's first deploy
 *      binds nothing in the Tex Worker" failed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gatewayBootstrap } from "./bootstrap.mjs";
import { previewSection, renderConfig } from "./config.mjs";

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const opts = { pr: 42, subdomain: "example-sub" };
const gateway = renderConfig(read("apps/mcp/wrangler.toml"), opts);

test("the gateway's first deploy binds nothing in the Tex Worker, and keeps every other binding", () => {
  const out = gatewayBootstrap(gateway, { pr: 42 });
  const section = previewSection(out, "toml");
  assert.doesNotMatch(section, /context-agent-pr42/);
  assert.doesNotMatch(section, /binding = "TEXTING"/);
  for (const kept of ["WORKSPACE_STORE", "SEARCH_TEST_SET", "CREDIT_REST"]) {
    assert.match(section, new RegExp(`name = "${kept}"`), kept);
  }
  // Outside the preview nothing changes: the top level still binds Tex's objects in production's Tex Worker.
  assert.equal(out.slice(0, out.indexOf("[env.preview]")), gateway.slice(0, gateway.indexOf("[env.preview]")));
});

test("the gateway's bootstrap fails when what it removes is not there", () => {
  const noTexting = gateway.replace(/\[\[env\.preview\.services\]\]\nbinding = "TEXTING"/, '[[env.preview.services]]\nbinding = "RENAMED"');
  assert.throws(() => gatewayBootstrap(noTexting, { pr: 42 }), /TEXTING/);
  assert.throws(() => gatewayBootstrap(gateway, { pr: 7 }), /Durable Objects/);
  assert.throws(() => gatewayBootstrap(gateway, { pr: "0" }), /--pr/);
});
