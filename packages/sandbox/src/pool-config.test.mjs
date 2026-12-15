import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gatewayBootstrap } from "./bootstrap.mjs";
import { previewSection, renderConfig, stripLegacySiteShots } from "./config.mjs";
import { poolConfig, provisionLocal } from "./pool/config.mjs";

const source = new URL("../../../apps/mcp/wrangler.toml", import.meta.url);
const pr = 801;
const gateway = renderConfig(stripLegacySiteShots(readFileSync(source, "utf8")), { pr, subdomain: "test-only" });
const poolBinding = '[[env.preview.services]]\nbinding = "PREVIEW_POOL"\nservice = "context-preview-pool"\nentrypoint = "PreviewPool"\nprops = { tenant = "pr801" }';
const routes = ["LIVE_TICKET", "GMAIL_PUSH_MAILBOX", "SEARCH_QUALITY_KEY", "SEARCH_TEST_SET"];
const migrations = ["v4-live-ticket", "v13-gmail-push", "v6-search-quality-key", "v15-search-test-set"];

test("fresh pooled gateways replace exactly the dedicated bindings and migration tags", () => {
  const config = poolConfig(gateway, pr);
  const preview = previewSection(config, "toml");
  for (const binding of routes) {
    assert.ok(!preview.includes(`name = "${binding}"`));
    assert.ok(config.includes(`name = "${binding}"`), "the non-preview bindings remain");
  }
  for (const tag of migrations) assert.ok(!config.includes(`tag = "${tag}"`));
  assert.ok(preview.includes('name = "CREDIT_REST"'));
  assert.ok(config.includes('tag = "v9-credit-rest"'));
  assert.ok(preview.includes('binding = "TEXTING"'));
  assert.equal(preview.split(poolBinding).length, 2);

  const bootstrap = gatewayBootstrap(config, { pr });
  assert.ok(bootstrap.includes(poolBinding));
  assert.ok(bootstrap.includes('name = "CREDIT_REST"'));
  assert.ok(!previewSection(bootstrap, "toml").includes('binding = "TEXTING"'));
});

test("the pool transform refuses a different PR and unexpected binding or migration shapes", () => {
  assert.throws(() => poolConfig(gateway, "801\n"), /PR number/);
  assert.throws(() => poolConfig(gateway, 802), /sanitized preview gateway/);
  for (const config of [
    gateway.replace('[[env.preview.durable_objects.bindings]]\nname = "LIVE_TICKET"', '[[env.preview.durable_objects.bindings]]\nname = "WRONG"'),
    gateway.replace('tag = "v4-live-ticket"\nnew_sqlite_classes = ["LiveTicket"]', 'tag = "v4-live-ticket"\nnew_sqlite_classes = ["LiveTicket", "Other"]'),
    gateway + '\n[[env.preview.migrations]]\ntag = "new"\nnew_sqlite_classes = ["Other"]\n',
    gateway + '\n[[env.preview.durable_objects.bindings]]\nname = "ALIAS"\nclass_name = "LiveTicket"\n',
    gateway + '\n[[migrations]]\ntag = "recreate"\nnew_sqlite_classes = ["LiveTicket"]\n',
    gateway + '\n[[env.preview.services]]\nbinding = "PREVIEW_POOL"\nservice = "context-agent-pr801"\n',
    poolConfig(gateway, pr),
  ]) assert.throws(() => poolConfig(config, pr));
});

test("an existing shared gateway can move to its own DO classes without deleting any worker", () => {
  const local = provisionLocal(gateway, pr);
  assert.ok(local.includes('POOL_CONVERTED = "v1"'));
  assert.ok(!local.includes("PREVIEW_POOL"));
  for (const binding of routes) assert.ok(previewSection(local, "toml").includes('name = "' + binding + '"'));
  assert.equal(local.match(/tag = "pool-to-local-v1"/g)?.length, 1);
  assert.ok(local.includes('new_sqlite_classes = ["LiveTicket","GmailPushMailbox","SearchQualityKey","SearchTestSet"]'));
});
