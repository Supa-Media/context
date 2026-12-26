import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { CLASS_NAME, GATE_BINDING, RECEIVER, bundledFiles, deployReceiver, emailJsonc, gatewayName, loadWrangler,TRANSFER_TAG, deployTag, gatewayToml, liveTag, storeConfig, storeName, withoutNewClasses } from "./workspace-store-worker.mjs";
import receiver, { heavyLine } from "../infra/workspace-store/heavy-calls/index.js";
import { boundElsewhere, listNamespaces } from "./wait-durable-object-home.mjs";
import { erasedBotStores, wipeBotStores } from "../apps/mcp/src/workspaceStore/botStores.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function fakeGateway(overrides = {}) {
  return {
    name: "context-mcp-staging",
    compatibility_date: "2026-08-01",
    compatibility_flags: [],
    placement: { region: "aws:us-east-1" },
    observability: { enabled: true },
    vars: { CONTEXT_BOT_RUNNER: "on" },
    durable_objects: {
      bindings: [
        { name: "TEX_STORE", class_name: "TexStore" },
        { name: "WORKSPACE_STORE", class_name: "WorkspaceStore" },
        { name: "TEX_CHAT", class_name: "TexChat", script_name: "context-agent-staging" },
      ],
    },
    services: [{ binding: "BOT_RUNNER", service: "context-bot-runner-staging" }],
    analytics_engine_datasets: [{ binding: "CALL_COUNTS", dataset: "context_calls_staging" }],
    ai: { binding: "AI" },
    images: { binding: "IMAGES" },
    version_metadata: { binding: "CF_VERSION_METADATA" },
    vectorize: [],
    queues: { producers: [], consumers: [] },
    triggers: { crons: ["23 9 * * *"] },
    routes: [{ pattern: "example.invalid/*" }],
    migrations: [{ tag: "v3-workspace-store", new_sqlite_classes: ["WorkspaceStore"] }],
    ...overrides,
  };
}

test("store Worker names follow the gateway's", () => {
  assert.equal(storeName("context-mcp"), "context-workspace-store");
  assert.equal(storeName("context-mcp-staging"), "context-workspace-store-staging");
  assert.throws(() => storeName("someone-else"));
});

test("the store config takes the class from the gateway with its data, and reaches the gateway's other objects there", () => {
  const config = storeConfig(fakeGateway());
  assert.equal(config.name, "context-workspace-store-staging");
  assert.deepEqual(config.migrations, [
    { tag: TRANSFER_TAG, transferred_classes: [{ from: CLASS_NAME, from_script: "context-mcp-staging", to: CLASS_NAME }] },
  ]);
  const byName = Object.fromEntries(config.durable_objects.bindings.map((binding) => [binding.name, binding]));
  assert.deepEqual(byName.WORKSPACE_STORE, { name: "WORKSPACE_STORE", class_name: "WorkspaceStore" });
  assert.equal(byName.TEX_STORE.script_name, "context-mcp-staging");
  assert.equal(byName.TEX_CHAT.script_name, "context-agent-staging");
});

test("the store config carries the gateway's flags and bindings, and none of what only the gateway serves", () => {
  const gateway = fakeGateway();
  const config = storeConfig(gateway);
  assert.deepEqual(config.vars, gateway.vars);
  assert.deepEqual(config.services.slice(0, -1), gateway.services);
  assert.deepEqual(config.analytics_engine_datasets, gateway.analytics_engine_datasets);
  assert.deepEqual(config.ai, gateway.ai);
  assert.deepEqual(config.images, gateway.images);
  assert.equal(config.workers_dev, false);
  assert.equal(config.triggers, undefined);
  assert.equal(config.routes, undefined);
  assert.equal(config.vectorize, undefined, "an empty list is left out");
});

test("the gate's names are the ones the gateway exports and the object reads", () => {
  const source = (path) => readFileSync(join(ROOT, "apps/mcp/src", path), "utf8");
  assert.match(source("index.js"), /^export const TexBotGate = \{/m);
  assert.ok(source("workspaceStore.js").includes(`this.env?.${GATE_BINDING} ??`));
});

test("a gateway with no WorkspaceStore of its own is refused, never guessed", () => {
  const gateway = fakeGateway({ durable_objects: { bindings: [{ name: "WORKSPACE_STORE", class_name: "WorkspaceStore", script_name: "context-workspace-store-staging" }] } });
  assert.throws(() => storeConfig(gateway), /no WORKSPACE_STORE binding/);
});

test("the real gateway config yields a store config for production and staging", async () => {
  const { unstable_readConfig } = await loadWrangler();
  for (const [env, gatewayName] of [[undefined, "context-mcp"], ["staging", "context-mcp-staging"]]) {
    const gateway = unstable_readConfig({ config: join(ROOT, "apps/mcp/wrangler.toml"), env }, { hideWarnings: true });
    const config = storeConfig(gateway);
    assert.equal(config.migrations[0].transferred_classes[0].from_script, gatewayName);
    // Every flag the object reads inside the gateway, it reads here too.
    assert.deepEqual(config.vars, gateway.vars);
    // The gate a message for a bot on Tex goes through is the same environment's gateway's, by the name it exports and
    // the name the object reads (`apps/mcp/src/workspaceStore.js`).
    assert.deepEqual(config.services.filter((entry) => entry.binding === GATE_BINDING), [{ binding: GATE_BINDING, service: gatewayName, entrypoint: "TexBotGate" }]);
    assert.equal(gateway.services.some((entry) => entry.binding === GATE_BINDING), false, "the gateway itself has none");
    for (const binding of gateway.durable_objects.bindings) {
      const copy = config.durable_objects.bindings.find((entry) => entry.name === binding.name);
      assert.ok(copy, `${binding.name} is carried`);
      assert.equal(copy.class_name, binding.class_name);
    }
  }
});

const TOML = `name = "context-mcp"

[[durable_objects.bindings]]
name = "WORKSPACE_STORE"
class_name = "WorkspaceStore"

[[migrations]]
tag = "v3-workspace-store"

[env.staging]
name = "context-mcp-staging"

[[env.staging.durable_objects.bindings]]
name = "WORKSPACE_STORE"
class_name = "WorkspaceStore"
`;

test("the gateway binding names the store Worker in the asked environment only", () => {
  const production = gatewayToml(TOML, "production", "context-workspace-store");
  assert.deepEqual(boundElsewhere(production, "production"), [{ className: "WorkspaceStore", scriptName: "context-workspace-store" }]);
  assert.deepEqual(boundElsewhere(production, "staging"), []);
  const staging = gatewayToml(TOML, "staging", "context-workspace-store-staging");
  assert.deepEqual(boundElsewhere(staging, "staging"), [{ className: "WorkspaceStore", scriptName: "context-workspace-store-staging" }]);
  assert.deepEqual(boundElsewhere(staging, "production"), []);
  assert.equal(gatewayToml(staging, "staging", "context-workspace-store-staging"), staging, "running it twice changes nothing");
  assert.throws(() => gatewayToml(staging, "staging", "another-worker"), /already names/);
  assert.throws(() => gatewayToml(TOML, "preview", "x"), /expected one WORKSPACE_STORE/);
});

test("the real gateway toml rewrites to a binding the deploy's wait reads", () => {
  const toml = readFileSync(join(ROOT, "apps/mcp/wrangler.toml"), "utf8");
  for (const [env, name] of [["production", "context-workspace-store"], ["staging", "context-workspace-store-staging"]]) {
    const wanted = boundElsewhere(gatewayToml(toml, env, name), env);
    assert.ok(wanted.some((entry) => entry.className === "WorkspaceStore" && entry.scriptName === name), env);
  }
});

test("the deploy tag moves with the bundle, the config and the secrets, and shows no value", () => {
  const base = { files: [["index.js", Buffer.from("a")]], config: { vars: { A: "1" } }, secrets: { GATEWAY_SECRET: "s3cret-value" } };
  const tag = deployTag(base);
  assert.match(tag, /^ws-[0-9a-f]{20}$/);
  assert.ok(!tag.includes("s3cret"));
  assert.equal(deployTag({ ...base, config: { vars: { A: "1" } } }), tag, "same inputs, same tag");
  assert.equal(deployTag({ ...base, files: [["index.js", Buffer.from("a")]] }), tag);
  assert.notEqual(deployTag({ ...base, files: [["index.js", Buffer.from("b")]] }), tag);
  assert.notEqual(deployTag({ ...base, config: { vars: { A: "2" } } }), tag);
  assert.notEqual(deployTag({ ...base, secrets: { GATEWAY_SECRET: "rotated" } }), tag);
});

function respond(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

test("the live tag is the serving version's, and absent when the Worker is new or split", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.endsWith("/deployments")) return respond(200, { success: true, result: { deployments: [{ versions: [{ version_id: "v1", percentage: 100 }] }] } });
    return respond(200, { success: true, result: { annotations: { "workers/tag": "ws-abc" } } });
  };
  assert.equal(await liveTag({ token: "t", account: "a", script: "s", fetchImpl }), "ws-abc");
  assert.ok(calls[1].endsWith("/versions/v1"));
  assert.equal(await liveTag({ token: "t", account: "a", script: "s", fetchImpl: async () => respond(404, {}) }), null);
  const split = async () => respond(200, { success: true, result: { deployments: [{ versions: [{ version_id: "v1" }, { version_id: "v2" }] }] } });
  assert.equal(await liveTag({ token: "t", account: "a", script: "s", fetchImpl: split }), null);
  await assert.rejects(liveTag({ token: "t", account: "a", script: "s", fetchImpl: async () => respond(403, { success: false }) }), /403/);
});

test("the hash leaves out what changes on every build", () => {
  assert.deepEqual(bundledFiles(["README.md", "abc-grep.wasm", "index.js", "index.js.map"]), ["abc-grep.wasm", "index.js"]);
});

// The email Worker files mail into workspace objects through the same class. Once the class has moved, a binding
// still naming the gateway is refused by Cloudflare (code 10061), so its deploy fails: production deploy run
// 50428901107 on 2026-12-19, the first email deploy after the move.
test("the email Worker's binding names the store Worker in the asked environment only", () => {
  const jsonc = readFileSync(join(ROOT, "infra/email-worker/wrangler.jsonc"), "utf8");
  const binding = (text, script) =>
    new RegExp(`"class_name"\\s*:\\s*"WorkspaceStore"\\s*,\\s*"script_name"\\s*:\\s*"${script}"`).test(text);
  assert.ok(binding(jsonc, "context-mcp") && binding(jsonc, "context-mcp-staging"), "the committed config binds both gateways");

  const production = emailJsonc(jsonc, "production", gatewayName("production"), storeName("context-mcp"));
  assert.ok(binding(production, "context-workspace-store"));
  assert.ok(!binding(production, "context-mcp"), "production no longer names the gateway");
  assert.ok(binding(production, "context-mcp-staging"), "staging is left as it was");
  assert.equal(production.length - jsonc.length, "context-workspace-store".length - "context-mcp".length, "only the one name changed, comments kept");

  const staging = emailJsonc(jsonc, "staging", gatewayName("staging"), storeName("context-mcp-staging"));
  assert.ok(binding(staging, "context-workspace-store-staging"));
  assert.ok(binding(staging, "context-mcp"), "production is left as it was");

  assert.equal(emailJsonc(production, "production", "context-mcp", "context-workspace-store"), production, "running it twice changes nothing");
  assert.throws(() => emailJsonc(jsonc, "preview", gatewayName("preview"), "x"), /expected one WORKSPACE_STORE/);
});

test("a gateway class that is not live yet is left out before the gateway deploys, and back in after", () => {
  const gateway = fakeGateway();
  gateway.durable_objects.bindings.push({ name: "BOT_STORE", class_name: "BotStore" });
  const config = storeConfig(gateway);
  const live = [{ script: "context-mcp-staging", class: "TexStore" }, { script: "context-agent-staging", class: "TexChat" }];
  const names = (made) => made.config.durable_objects.bindings.map((binding) => binding.name);

  const before = withoutNewClasses(config, live, "context-mcp-staging");
  assert.deepEqual(before.leftOut, ["BotStore"]);
  assert.deepEqual(names(before), ["TEX_STORE", "WORKSPACE_STORE", "TEX_CHAT"]);
  // A different tag, so the deploy after the gateway puts the binding in.
  assert.notEqual(deployTag({ files: [], config: before.config, secrets: {} }), deployTag({ files: [], config, secrets: {} }));

  const after = withoutNewClasses(config, [...live, { script: "context-mcp-staging", class: "BotStore" }], "context-mcp-staging");
  assert.deepEqual(after, { config, leftOut: [] });

  // A class another Worker should hold is never dropped quietly; production's class does not count for staging.
  assert.deepEqual(withoutNewClasses(config, [live[0], { script: "context-mcp", class: "BotStore" }], "context-mcp-staging").leftOut, ["BotStore"]);
  assert.ok(names(withoutNewClasses(config, [live[0]], "context-mcp-staging")).includes("TEX_CHAT"));
});

test("a class list that could not be read, or shows the gateway holding nothing, stops the deploy", async () => {
  const config = storeConfig(fakeGateway());
  const answer = (status, body) => ({ token: "t", account: "a", fetchImpl: async () => new Response(JSON.stringify(body), { status }) });
  await assert.rejects(listNamespaces(answer(500, {})), /answered 500/);
  await assert.rejects(listNamespaces(answer(200, { success: false })), /namespace list/);
  assert.throws(() => withoutNewClasses(config, [], "context-mcp-staging"), /not known; nothing deployed/);
  assert.throws(() => withoutNewClasses(config, [{ script: "context-agent-staging", class: "TexChat" }], "context-mcp-staging"), /not known/);
});

test("while the binding is left out, the objects lose no bot's store: emptying one is owed, not dropped", async () => {
  const stores = [{ bot: "note-1", name: "sample", erased: 1 }];
  const deleted = [];
  const sql = { exec: (query, ...args) => (query.startsWith("DELETE") && deleted.push(args), { toArray: () => (query.startsWith("SELECT") ? stores : []) }) };
  const erased = erasedBotStores(sql, {}, { byNoteId: () => null, workspaceId: () => "ws_sample" });
  await erased.run();
  assert.ok(erased.wake() > Date.now(), "tried again later");
  assert.equal(await wipeBotStores(sql, {}, "ws_sample"), 1, "a workspace's deletion waits");
  assert.deepEqual(deleted, []);
  assert.equal(await wipeBotStores({ exec: () => ({ toArray: () => [] }) }, {}, "ws_sample"), 0, "with no bot store, nothing waits");
});

test("both deploys leave new classes out before the gateway and add them after it", () => {
  for (const [file, env, gatewayStep] of [["deploy-mcp.yml", "production", "- name: Deploy gateway\n"], ["deploy-staging.yml", "staging", "- name: Deploy staging Worker\n"]]) {
    const workflow = readFileSync(join(ROOT, ".github/workflows", file), "utf8");
    const before = workflow.indexOf(`workspace-store-worker.mjs deploy ${env} --before-gateway GATEWAY_SECRET`);
    const gateway = workflow.indexOf(gatewayStep);
    const after = workflow.indexOf(`workspace-store-worker.mjs deploy ${env} GATEWAY_SECRET`);
    assert.ok(before !== -1 && before < gateway && gateway < after, file);
    // Required: a binding still refused after the gateway is live fails the run.
    const step = workflow.slice(workflow.lastIndexOf("- name:", after), workflow.indexOf("- name:", after));
    assert.doesNotMatch(step, /continue-on-error|\|\| true/, file);
  }
});

test("production tells the objects that the bots' GitHub App is there, both times, and never gives them its key", () => {
  const workflow = readFileSync(join(ROOT, ".github/workflows/deploy-mcp.yml"), "utf8");
  const steps = workflow.split(/^      - name: /m).filter((step) => step.includes("workspace-store-worker.mjs deploy production"));
  assert.equal(steps.length, 2);
  for (const step of steps) {
    assert.match(step, /deploy production .*'\?BOT_GITHUB_ON' '\?BOT_GITHUB_APP_SLUG' '\?BOT_GITHUB_BOT_USER_ID'/);
    assert.match(step, /^ +BOT_GITHUB_ON: \$\{\{ secrets\.BOT_GITHUB_APP_ID != '' && secrets\.BOT_GITHUB_INSTALLATION_ID != '' && secrets\.BOT_GITHUB_APP_KEY != '' && 'yes' \|\| '' \}\}$/m);
    assert.doesNotMatch(step, /^ +BOT_GITHUB_(APP_KEY|APP_ID|INSTALLATION_ID):/m);
  }
});

test("production's objects hand their call records to the receiver, and no other environment's do", () => {
  assert.deepEqual(storeConfig(fakeGateway({ name: "context-mcp" })).tail_consumers, [{ service: RECEIVER }]);
  assert.equal(storeConfig(fakeGateway()).tail_consumers, undefined);
  const toml = readFileSync(join(ROOT, "infra/workspace-store/heavy-calls/wrangler.toml"), "utf8");
  assert.ok(toml.includes(`name = "${RECEIVER}"`));
  // It runs for every call to an object: a log line for each run would cost more than the Worker.
  assert.match(toml, /^\[observability\.logs\]\ninvocation_logs = false$/m);
  assert.match(toml, /^workers_dev = false$/m);
});

test("a receiver that fails to deploy is a warning, and the objects' deploy goes on", (t) => {
  const logged = t.mock.method(console, "log", () => {});
  const ran = [];
  assert.equal(deployReceiver((command, args) => ran.push([command, ...args].join(" "))), true);
  assert.deepEqual(ran, ["pnpm exec wrangler deploy --config heavy-calls/wrangler.toml"]);
  assert.equal(logged.mock.calls.length, 0);
  assert.equal(deployReceiver(() => { throw Object.assign(new Error("private words"), { status: 1 }); }), false);
  assert.match(logged.mock.calls[0].arguments[0], /^::warning::context-heavy-calls was not deployed \(exit 1\)/);
  assert.doesNotMatch(logged.mock.calls[0].arguments[0], /private words/);
  // The one place it is called from, before the objects' own deploy.
  const source = readFileSync(join(ROOT, "scripts/workspace-store-worker.mjs"), "utf8");
  const called = source.indexOf("if (config.tail_consumers) deployReceiver();");
  assert.ok(called !== -1 && called < source.indexOf('"--secrets-file", secretsFile'));
});

const OBJECT = "0a".repeat(32);
/** A record as Cloudflare hands it over; reading anything the receiver must not touch throws. */
function record(event, overrides = {}) {
  const made = { event, outcome: "ok", cpuTime: 1400.6, eventTimestamp: Date.parse("2026-12-25T09:10:00Z"), durableObjectId: OBJECT, ...overrides };
  for (const key of ["logs", "exceptions", "diagnosticsChannelEvents", "scriptName", "wallTime"]) {
    Object.defineProperty(made, key, { get: () => { throw new Error(`read ${key}`); } });
  }
  return made;
}
function call(url) {
  const request = { url };
  for (const key of ["headers", "getUnredacted", "cf", "method"]) Object.defineProperty(request, key, { get: () => { throw new Error(`read ${key}`); } });
  return { request };
}

test("a call that computed for a second or more is one line: its operation, time, start and object", () => {
  const same = { event: "workspace_call_heavy", outcome: "ok", cpuMs: 1401, startedAt: "2026-12-25T09:10:00.000Z", object: OBJECT };
  assert.deepEqual(heavyLine(record(call("https://tex-store.internal/ws.rows.lookup"))), { ...same, type: "fetch", op: "ws.rows.lookup" });
  assert.deepEqual(heavyLine(record(call("https://workspace-store.internal/door?op=ws.open"))), { ...same, type: "fetch", op: "ws.open" });
  assert.deepEqual(heavyLine(record({ scheduledTime: new Date() })), { ...same, type: "alarm" });
  assert.deepEqual(heavyLine(record({ getWebSocketEvent: { webSocketEventType: "message" } })), { ...same, type: "socket" });
  assert.deepEqual(heavyLine(record(null)), { ...same, type: "other" });
  assert.equal(heavyLine(record(call("https://x.internal/get"), { cpuTime: 1000 })).cpuMs, 1000);
  assert.equal(heavyLine(record(call("https://x.internal/get"), { cpuTime: 999.9 })), null);
  assert.equal(heavyLine(record(call("https://x.internal/get"), { cpuTime: undefined })), null);
});

test("nothing but a plain operation name is taken from a URL, and nothing odd from the rest", () => {
  for (const url of ["https://x.internal/projects/plan.md", "https://x.internal/a%20plan", "https://x.internal/door", "https://x.internal/door?op=a/b", "https://x.internal/", `https://x.internal/${"a".repeat(65)}`, "not a url"]) {
    assert.equal(heavyLine(record(call(url))).op, "other", url);
  }
  const line = heavyLine(record(call("https://x.internal/get?q=private+words#frag"), { outcome: "some words", durableObjectId: "nora", eventTimestamp: null }));
  assert.deepEqual(line, { event: "workspace_call_heavy", type: "fetch", op: "get", outcome: "other", cpuMs: 1401, startedAt: null, object: null });
});

test("the receiver logs the heavy records of a batch and nothing for the rest", (t) => {
  const logged = t.mock.method(console, "log", () => {});
  receiver.tail([record(call("https://x.internal/get"), { cpuTime: 3 }), record(call("https://x.internal/put")), record(null, { cpuTime: 0 })]);
  assert.deepEqual(logged.mock.calls.map((entry) => JSON.parse(entry.arguments[0]).op), ["put"]);
});
