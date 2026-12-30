import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gatewayBootstrap } from "./bootstrap.mjs";
import { parseJsonc, previewSection, renderConfig, renderedProblems, stripLegacySiteShots } from "./config.mjs";
import { emulatorPoolConfig, emulatorProvisionLocal, poolConfig, provisionLocal, sharedObjectsConfig } from "./pool/config.mjs";

const source = new URL("../../../apps/mcp/wrangler.toml", import.meta.url);
const pr = 801;
const gateway = renderConfig(stripLegacySiteShots(readFileSync(source, "utf8")), { pr, subdomain: "fake-sub" });
const poolBinding = '[[env.preview.services]]\nbinding = "PREVIEW_POOL"\nservice = "context-preview-pool"\nentrypoint = "PreviewPool"\nprops = { tenant = "pr801" }';
const presenceBinding = poolBinding.replace("PREVIEW_POOL", "PREVIEW_PRESENCE").replace("PreviewPool", "PreviewPresence").replace('tenant = "pr801"', 'tenant = "pr801", subdomain = "fake-sub"');
const routes = ["LIVE_TICKET", "GMAIL_PUSH_MAILBOX", "SEARCH_QUALITY_KEY", "SEARCH_TEST_SET", "CREDIT_REST", "PRESENCE_ROOM"];
const migrations = ["v4-live-ticket", "v13-gmail-push", "v6-search-quality-key", "v15-search-test-set", "v9-credit-rest", "v1-presence"];

test("fresh pooled gateways replace exactly the dedicated bindings and migration tags", () => {
  const config = poolConfig(gateway, pr, "fake-sub");
  const preview = previewSection(config, "toml");
  for (const binding of routes) {
    assert.ok(!preview.includes(`name = "${binding}"`));
    assert.ok(config.includes(`name = "${binding}"`), "the non-preview bindings remain");
  }
  for (const tag of migrations) assert.ok(!config.includes(`tag = "${tag}"`));
  assert.ok(preview.includes('binding = "TEXTING"'));
  assert.equal(preview.split(poolBinding).length, 2);

  assert.equal(preview.split(presenceBinding).length, 2);

  const bootstrap = gatewayBootstrap(config, { pr });
  assert.ok(bootstrap.includes(poolBinding));
  assert.ok(bootstrap.includes(presenceBinding));
  assert.ok(!previewSection(bootstrap, "toml").includes('name = "CREDIT_REST"'));
  assert.ok(!previewSection(bootstrap, "toml").includes('binding = "TEXTING"'));
});

test("the pool transform refuses a different PR and unexpected binding or migration shapes", () => {
  assert.throws(() => poolConfig(gateway, "801\n", "fake-sub"), /PR number/);
  assert.throws(() => poolConfig(gateway, 802, "fake-sub"), /sanitized preview gateway/);
  assert.throws(() => poolConfig(gateway, pr, "invalid.workers.dev"), /invalid preview subdomain/);
  for (const config of [
    gateway.replace('[[env.preview.durable_objects.bindings]]\nname = "LIVE_TICKET"', '[[env.preview.durable_objects.bindings]]\nname = "WRONG"'),
    gateway.replace('tag = "v4-live-ticket"\nnew_sqlite_classes = ["LiveTicket"]', 'tag = "v4-live-ticket"\nnew_sqlite_classes = ["LiveTicket", "Other"]'),
    gateway + '\n[[env.preview.migrations]]\ntag = "new"\nnew_sqlite_classes = ["Other"]\n',
    gateway + '\n[[env.preview.durable_objects.bindings]]\nname = "ALIAS"\nclass_name = "LiveTicket"\n',
    gateway + '\n[[migrations]]\ntag = "recreate"\nnew_sqlite_classes = ["LiveTicket"]\n',
    gateway + '\n[[env.preview.services]]\nbinding = "PREVIEW_POOL"\nservice = "context-agent-pr801"\n',
    poolConfig(gateway, pr, "fake-sub"),
  ]) assert.throws(() => poolConfig(config, pr, "fake-sub"));
});

test("an existing shared gateway can move to its own DO classes without deleting any worker", () => {
  const local = provisionLocal(gateway, pr);
  assert.ok(local.includes('POOL_CONVERTED = "v1"'));
  assert.ok(!local.includes("PREVIEW_POOL"));
  for (const binding of routes) assert.ok(previewSection(local, "toml").includes('name = "' + binding + '"'));
  assert.equal(local.match(/tag = "pool-to-local-v1"/g)?.length, 1);
  assert.ok(local.indexOf('tag = "pool-to-local-v1"') < local.indexOf("[env.preview]"));
  const bootstrap = gatewayBootstrap(local, { pr });
  assert.ok(bootstrap.includes('tag = "pool-to-local-v1"'));
  assert.ok(!previewSection(bootstrap, "toml").includes('binding = "TEXTING"'));
  assert.throws(() => provisionLocal(local, pr));
  const duplicate = gateway.replace("[env.preview]", '[[migrations]]\ntag = "pool-to-local-v1"\nnew_sqlite_classes = ["Other"]\n\n[env.preview]');
  assert.throws(() => provisionLocal(duplicate, pr));
  assert.throws(() => provisionLocal(gateway + '\n[[migrations]]\ntag = "unexpected-late-tag"\nnew_sqlite_classes = ["Other"]\n', pr));
  assert.ok(local.includes('new_sqlite_classes = ["LiveTicket","GmailPushMailbox","SearchQualityKey","SearchTestSet","CreditRest","PresenceRoom"]'));
});

test("the pool transform requires the supported presence delegate setting", () => {
  const enabled = 'CONTEXT_DELEGATE_SEAT = "on"';
  for (const altered of ['', 'CONTEXT_DELEGATE_SEAT = "@nora"', `${enabled}\n${enabled}`]) {
    assert.throws(() => poolConfig(gateway.replace(enabled, altered), pr, "fake-sub"), /pooled presence requires CONTEXT_DELEGATE_SEAT/);
  }
});

const emulator = readFileSync(new URL("../../../packages/emulators/wrangler.jsonc", import.meta.url), "utf8");

test("fresh shared emulator uses one scoped pool entrypoint and preserves locally provisionable config", () => {
  const local = parseJsonc(emulator);
  const shared = parseJsonc(emulatorPoolConfig(emulator, pr, "fake-sub"));
  assert.equal(emulatorProvisionLocal(emulator), emulator);
  assert.ok(!("migrations" in shared));
  assert.ok(!("durable_objects" in shared));
  assert.ok(!("durable_objects" in shared.env.preview));
  assert.deepEqual(shared.env.preview.define, local.env.preview.define);
  assert.deepEqual(shared.env.preview.services, [{
    binding: "PREVIEW_EMULATOR",
    service: "context-preview-pool",
    entrypoint: "PreviewEmulator",
    props: { tenant: "pr801", origin: "https://context-emulators-pr801.fake-sub.workers.dev" },
  }]);
});

test("the emulator transform rejects altered classes, migration history, and service selectors", () => {
  assert.throws(() => emulatorPoolConfig(emulator, "0801", "fake-sub"), /PR number/);
  assert.throws(() => emulatorPoolConfig(emulator, pr, "fake-sub.workers.dev"), /subdomain/);
  for (const modify of [
    (config) => { config.durable_objects.bindings[0].class_name = "Different"; },
    (config) => { config.env.preview.durable_objects.bindings[0].class_name = "Different"; },
    (config) => { config.migrations[0].new_sqlite_classes.push("Different"); },
    (config) => { config.env.preview.migrations = []; },
    (config) => { config.env.preview.services = [{ binding: "PREVIEW_EMULATOR", service: "context-mcp-pr801" }]; },
  ]) {
    const config = parseJsonc(emulator);
    modify(config);
    assert.throws(() => emulatorPoolConfig(JSON.stringify(config), pr, "fake-sub"), /binding or migration/);
    assert.throws(() => emulatorProvisionLocal(JSON.stringify(config)));
  }
});

test("only trusted routing may mark pooled and converted gateway authentication", () => {
  for (const render of [poolConfig, provisionLocal]) {
    const config = render(gateway, pr, "fake-sub");
    assert.equal(previewSection(config, "toml").split('POOL_AUTH = "v1"').length, 2);
    for (const line of ['POOL_AUTH = "v1"', 'binding = "POOL_AUTH"', 'name = "POOL_CONVERTED"']) {
      assert.throws(() => render(gateway + "\n" + line + "\n", pr, "fake-sub"));
    }
  }
});

const ownClasses = [["TEX_STORE", "TexStore", "v2-tex-store"], ["WORKSPACE_STORE", "WorkspaceStore", "v3-workspace-store"], ["DATA_SYNC", "DataSync", "v12-data-sync"], ["SEARCH_BENCH", "SearchBench", "v16-search-bench"]];
const tagsOf = (config) => [...config.matchAll(/^tag = "([^"]+)"$/gm)].map(([, tag]) => tag);
const classesMade = (config) => [...config.matchAll(/^new_sqlite_classes = (\[.*\])$/gm)].flatMap(([, list]) => JSON.parse(list));

test("a fresh preview binds its own four classes to one class, in one migration", () => {
  for (const [label, base] of [["dedicated", gateway], ["pooled", poolConfig(gateway, pr, "fake-sub")], ["converted", provisionLocal(gateway, pr)]]) {
    const config = sharedObjectsConfig(base, pr, "v1");
    const preview = previewSection(config, "toml");
    for (const [binding, className, tag] of ownClasses) {
      assert.equal(preview.split(`[[env.preview.durable_objects.bindings]]\nname = "${binding}"\nclass_name = "PreviewObjects"\n`).length, 2, `${label}: ${binding}`);
      assert.ok(!preview.includes(`class_name = "${className}"`));
      assert.ok(!config.includes(`tag = "${tag}"`));
      assert.ok(config.includes(`[[durable_objects.bindings]]\nname = "${binding}"\nclass_name = "${className}"\n`), "production's binding in the file is untouched");
      assert.ok(config.includes(`[[env.staging.durable_objects.bindings]]\nname = "${binding}"\nclass_name = "${className}"\n`), "staging's binding in the file is untouched");
      assert.ok(!classesMade(config).includes(className), `${label}: no namespace is made for ${className}`);
    }
    assert.equal(classesMade(config).filter((name) => name === "PreviewObjects").length, 1);
    assert.equal(preview.split('PREVIEW_OBJECTS = "v1"').length, 2);
    assert.equal(config.split('PREVIEW_OBJECTS = "v1"').length, 2, "only the preview is marked");
    assert.ok(config.indexOf('tag = "preview-objects-v1"') < config.indexOf("[env.preview]"));
    // The tag stands where the first of the four stood: every later tag, the pool's conversion included, follows it.
    const tags = tagsOf(config);
    const before = tagsOf(base);
    assert.deepEqual(tags, before.filter((tag) => !ownClasses.slice(1).some(([, , own]) => own === tag)).map((tag) => (tag === "v2-tex-store" ? "preview-objects-v1" : tag)));
    assert.equal(tags.at(-1), before.at(-1));
    // Everything else in the file is as it was.
    assert.equal(config.split("\n").length, base.split("\n").length - 3 * 3 + 1, `${label}: three migrations fewer and one marker more`);
    const bootstrap = gatewayBootstrap(config, { pr });
    assert.ok(bootstrap.includes('tag = "preview-objects-v1"'));
    assert.ok(previewSection(bootstrap, "toml").includes('name = "WORKSPACE_STORE"\nclass_name = "PreviewObjects"'));
  }
  const pooled = sharedObjectsConfig(poolConfig(gateway, pr, "fake-sub"), pr, "v1");
  assert.deepEqual(classesMade(pooled).filter((name) => !["LabSandbox", "BenchStore"].includes(name)), ["PreviewObjects", "BotStore", "SearchStore", "UsageBatch"], "a pooled preview makes one namespace, and one for each class added since this layout");
});

test("the second layout binds every class the gateway makes to one class, so a new gateway makes one namespace", () => {
  const all = [...routes.map((binding, i) => [binding, migrations[i]]), ...ownClasses.map(([binding, , tag]) => [binding, tag]), ["BOT_STORE", "v18-bot-store"], ["SEARCH_STORE", "v19-search-store"], ["USAGE_BATCH", "v20-usage-batch"]];
  const config = sharedObjectsConfig(gateway, pr, "v2");
  const preview = previewSection(config, "toml");
  for (const [binding, tag] of all) {
    assert.equal(preview.split(`[[env.preview.durable_objects.bindings]]\nname = "${binding}"\nclass_name = "PreviewAllObjects"\n`).length, 2, binding);
    assert.ok(!config.includes(`tag = "${tag}"`));
  }
  // A class main adds to the gateway fails here until it is in both lists, or its previews spend a namespace on it.
  const retired = [...config.matchAll(/^deleted_classes = (\[.*\])$/gm)].flatMap(([, list]) => JSON.parse(list));
  assert.deepEqual(classesMade(config).filter((name) => !retired.includes(name)), ["PreviewAllObjects"]);
  assert.equal(tagsOf(config)[0], "preview-objects-v2", "the first migration, where the first class stood");
  assert.equal(preview.split('PREVIEW_OBJECTS = "v2"').length, 2);
  assert.equal(config.split("PreviewAllObjects").length, 15, "thirteen preview bindings and one migration, and nothing of staging or production");
  assert.ok(previewSection(gatewayBootstrap(config, { pr }), "toml").includes('name = "CREDIT_REST"\nclass_name = "PreviewAllObjects"'), "Tex's Worker binds it after the first deploy");
  for (const pooled of [poolConfig(gateway, pr, "fake-sub"), provisionLocal(gateway, pr)]) {
    assert.throws(() => sharedObjectsConfig(pooled, pr, "v2"), /keeps its layout/, "never a preview the shared host served");
  }
  for (const version of [undefined, "v3", "constructor", true]) assert.throws(() => sharedObjectsConfig(gateway, pr, version), /unknown shared object layout/);
});

test("a branch cut before main added a class still renders, and half of one is refused", () => {
  const binding = '[[env.preview.durable_objects.bindings]]\nname = "SEARCH_BENCH"\nclass_name = "SearchBench"\n';
  const migration = '[[migrations]]\ntag = "v16-search-bench"\nnew_sqlite_classes = ["SearchBench"]\n';
  assert.ok(gateway.includes(binding) && gateway.includes(migration));
  const older = sharedObjectsConfig(gateway.replace(binding, "").replace(migration, ""), pr, "v2");
  assert.equal(older.split("PreviewAllObjects").length, 14);
  for (const half of [gateway.replace(binding, ""), gateway.replace(migration, "")]) {
    assert.throws(() => sharedObjectsConfig(half, pr, "v2"), /expected one binding and one migration/);
  }
});

test("the shared object transform refuses another PR, a second run and any unexpected shape", () => {
  assert.throws(() => sharedObjectsConfig(gateway, 802, "v1"), /must match the preview PR/);
  assert.throws(() => sharedObjectsConfig(gateway, "801\n", "v1"), /PR number/);
  assert.throws(() => sharedObjectsConfig(sharedObjectsConfig(gateway, pr, "v1"), pr, "v1"), /already names/);
  for (const config of [
    gateway.replace('[[env.preview.durable_objects.bindings]]\nname = "DATA_SYNC"', '[[env.preview.durable_objects.bindings]]\nname = "WRONG"'),
    gateway.replace('[[env.preview.durable_objects.bindings]]\nname = "DATA_SYNC"\nclass_name = "DataSync"', '[[env.preview.durable_objects.bindings]]\nname = "DATA_SYNC"\nclass_name = "DataSync"\nscript_name = "context-agent-pr801"'),
    gateway.replace('tag = "v12-data-sync"\nnew_sqlite_classes = ["DataSync"]', 'tag = "v12-data-sync"\nnew_sqlite_classes = ["DataSync", "Other"]'),
    gateway.replace('tag = "v12-data-sync"\nnew_sqlite_classes = ["DataSync"]', 'tag = "v12-data-sync"\nnew_classes = ["DataSync"]'),
    gateway + '\n[[env.preview.durable_objects.bindings]]\nname = "ALIAS"\nclass_name = "WorkspaceStore"\n',
    gateway + '\n[[migrations]]\ntag = "again"\nnew_sqlite_classes = ["TexStore"]\n',
    gateway + '\n[[migrations]]\ntag = "gone"\ndeleted_classes = ["SearchBench"]\n',
    gateway + '\n[[env.preview.migrations]]\ntag = "v3-workspace-store"\nnew_sqlite_classes = ["WorkspaceStore"]\n',
    gateway.replace('[env.preview.vars]\n', '[env.preview.vars]\n\n[env.preview.vars]\n'),
  ]) assert.throws(() => sharedObjectsConfig(config, pr, "v1"));
});

test("a branch's own config cannot name the shared class or its marker", () => {
  for (const line of ['PREVIEW_OBJECTS = "v1"', 'class_name = "PreviewObjects"', 'class_name = "PreviewAllObjects"', 'new_sqlite_classes = ["PreviewObjects"]']) {
    assert.ok(renderedProblems(gateway + "\n" + line + "\n", "toml", { pr: String(pr) }).some((problem) => /reserved for the trusted deploy/.test(problem)), line);
  }
  assert.deepEqual(renderedProblems(gateway, "toml", { pr: String(pr) }), []);
});
