/**
 * The runner's Durable Object, driven with a fake storage, container and gateway (`cloudflare:workers` stubbed below):
 * a queue never sits without an alarm, failures and sign-in skips are counted into its health, and its person is
 * mailed once a day per problem as health turns bad. Fake values throughout.
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
const STUB = "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
const HOOKS = `export async function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(HOOKS)}`);
const { BotRunner } = await import("../src/runner.js");
const { BATCH_MS } = await import("../src/ledger.js");
const { STUCK_GRACE_MS } = await import("../src/health.js");
const WHO = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };
function fake({ start = () => ({ skip: "no key" }), containerStarts = true } = {}) {
  const data = new Map();
  let alarm = null;
  const waits = [];
  const calls = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => {
      if (typeof key === "object") for (const [k, v] of Object.entries(key)) data.set(k, structuredClone(v));
      else data.set(key, structuredClone(value));
    },
    delete: async (key) => data.delete(key),
    getAlarm: async () => alarm,
    setAlarm: async (at) => {
      alarm = at;
    },
  };
  const container = {
    running: false,
    start(options) {
      this.startOptions = options;
      if (!containerStarts) throw new Error("no capacity");
      this.running = true;
    },
    setInactivityTimeout: async () => undefined,
    exec: async () => {
      throw new Error("no exec in a test");
    },
    destroy: async function () {
      this.running = false;
    },
  };
  const ctx = { storage, container, waitUntil: (promise) => waits.push(promise), blockConcurrencyWhile: (work) => work() };
  const env = {
    GATEWAY: {
      fetch: async (request) => {
        const path = new URL(request.url).pathname;
        const body = await request.json();
        calls.push({ path, body });
        const answer = path === "/runner/start" ? start(body) : { ok: true };
        return new Response(JSON.stringify(answer));
      },
    },
  };
  const runner = new BotRunner(ctx, env);
  return {
    runner,
    container,
    data,
    calls,
    alerts: () => calls.filter((each) => each.path === "/runner/alert"),
    alarm: () => alarm,
    setAlarm: (at) => (alarm = at),
    settle: async () => {
      while (waits.length > 0) await waits.shift();
    },
  };
}
const deliver = (runner, extra = {}) => runner.deliver({ ...WHO, item: { type: "routine", note: "areas/finance/routines/weekly.md" }, urgent: false, ...extra });
test("a run with no key: the bot reads as needing a sign-in, and its person is mailed once today", async () => {
  const bot = fake();
  await deliver(bot.runner);
  await bot.runner.alarm();
  await bot.settle();
  const status = await bot.runner.status();
  assert.equal(status.health.ok, false);
  assert.equal(status.health.why, "no sign-in");
  assert.equal(bot.alerts().length, 1);
  assert.deepEqual(Object.keys(bot.alerts()[0].body).sort(), ["bot", "botName", "owner", "why", "words", "workspaceId"]);
  assert.equal(bot.alerts()[0].body.why, "no sign-in");
  // The same problem again, the same day: no second mail.
  await deliver(bot.runner);
  await bot.runner.alarm();
  await bot.runner.status();
  await bot.settle();
  assert.equal(bot.alerts().length, 1);
});
test("live timeout returns a same-run snapshot as stale and names the bounded step", async () => {
  const bot = fake();
  const startedAt = Date.now() - 5000;
  bot.container.running = true;
  bot.data.set("state", "running");
  bot.data.set("run", { startedAt, harness: "claude-code", model: "test" });
  bot.data.set("liveSnapshot", { startedAt, snapshot: { running: true, phase: "executing", elapsedMs: 5000, helpers: { running: 2 } } });
  const live = await bot.runner.live();
  assert.equal(live.phase, "executing");
  assert.deepEqual(live.helpers, { running: 2 });
  assert.equal(live.stale, true);
  assert.equal(live.error, "live_probe_timeout");
  assert.match(live.timedOutStep, /container\.exec live probe/);
  // Never attach a previous run's snapshot to the timed-out run.
  bot.data.set("liveSnapshot", { startedAt: startedAt - 1000, snapshot: { running: true, phase: "old run" } });
  const noSameRunSnapshot = await bot.runner.live();
  assert.equal(noSameRunSnapshot.phase, undefined);
  assert.equal(noSameRunSnapshot.stale, undefined);
  assert.equal(noSameRunSnapshot.error, "live_probe_timeout");
});
test("three containers that won't start: retried, not dropped, then failing and mailed once", async () => {
  const bot = fake({ start: () => ({ run: { model: "claude-sonnet-5-5", env: {} } }), containerStarts: false });
  await deliver(bot.runner);
  for (let i = 0; i < 3; i += 1) {
    await bot.runner.alarm();
    assert.equal((await bot.data.get("queue")).length, 1, "the routine is kept for the retry");
    assert.ok(bot.alarm() > Date.now(), "and a retry is armed");
  }
  await bot.settle();
  const status = await bot.runner.status();
  assert.equal(status.health.why, "failing");
  assert.equal(bot.alerts().length, 1);
  assert.equal(bot.alerts()[0].body.why, "failing");
  await bot.runner.alarm();
  await bot.settle();
  assert.equal(bot.alerts().length, 1, "a fourth failure the same day mails nothing new");
});
test("the gateway unreachable: the queue is kept and retried, never dropped", async () => {
  const bot = fake({ start: () => null });
  await deliver(bot.runner);
  await bot.runner.alarm();
  assert.equal((await bot.data.get("queue")).length, 1);
  assert.equal(await bot.data.get("state"), "waiting");
  assert.ok(bot.alarm() > Date.now());
});
test("watchdog: status and deliver re-arm a queue left without an alarm", async () => {
  const bot = fake();
  await deliver(bot.runner);
  bot.setAlarm(null);
  await bot.runner.status();
  assert.ok(bot.alarm() !== null && bot.alarm() <= Date.now(), "status armed it now");
  // A run whose poll alarm was lost is polled again when mail comes.
  const running = fake();
  await running.data.set("state", "running");
  await running.data.set("run", { startedAt: Date.now(), model: "m" });
  running.runner.ctx.container.running = true;
  running.runner.ctx.container.exec = async () => ({ exitCode: Promise.resolve(1) });
  await deliver(running.runner);
  assert.ok(running.alarm() !== null, "the run is polled again");
  // An alarm long past never ran: armed again.
  const stale = fake();
  await deliver(stale.runner);
  stale.setAlarm(Date.now() - 60 * 60 * 1000);
  await stale.runner.status();
  assert.ok(stale.alarm() > Date.now() - 1000);
});
test("stuck: mail waiting long past its window with no run is named, and mailed once", async () => {
  const bot = fake();
  await deliver(bot.runner);
  bot.data.set("queuedAt", Date.now() - 2 * BATCH_MS - STUCK_GRACE_MS - 60_000);
  const status = await bot.runner.status();
  await bot.settle();
  assert.equal(status.health.why, "stuck");
  assert.equal(bot.alerts().length, 1);
  await bot.runner.status();
  await bot.settle();
  assert.equal(bot.alerts().length, 1);
});
test("an alert the gateway never answered is tried again on the next check", async () => {
  const bot = fake();
  const fetch = bot.runner.env.GATEWAY.fetch;
  let down = true;
  bot.runner.env.GATEWAY.fetch = async (request) => (down && new URL(request.url).pathname === "/runner/alert" ? Promise.reject(new Error("down")) : fetch(request));
  await deliver(bot.runner);
  await bot.runner.alarm();
  await bot.settle();
  down = false;
  await bot.runner.status();
  await bot.settle();
  assert.equal(bot.alerts().length, 1);
});

const task = (version, urgent = false) => ({ item: { type: "doc", unified: "1", thread: "lifecycle:build", version }, urgent });

function pilot() {
  const bot = fake({ start: () => ({ run: { model: "test", env: { INBOX_BOT: "other", UNIFIED_INBOX: "0" } } }) });
  const live = [];
  const starts = [];
  const container = bot.runner.ctx.container;
  container.exec = async (_command, { env } = {}) => {
    if (env?.ITEMS) starts.push(env);
    if (env?.ITEM) live.push(JSON.parse(env.ITEM));
    return { exitCode: Promise.resolve(0) };
  };
  return { ...bot, live, starts, container };
}
test("a fixed batch survives concurrent deliveries and a promotion advances the same alarm", async () => {
  const bot = pilot();
  await deliver(bot.runner, task("1"));
  const first = bot.alarm();
  await Promise.all(Array.from({ length: 19 }, (_, i) => deliver(bot.runner, task(String(i + 2)))));
  assert.equal(bot.alarm(), first);
  assert.equal(bot.data.get("queue").length, 20);
  await deliver(bot.runner, task("1", true));
  assert.ok(bot.alarm() <= Date.now());
  await bot.runner.alarm();
  assert.equal(bot.starts.length, 1);
  assert.equal(bot.starts[0].UNIFIED_INBOX, "1");
  assert.equal(bot.starts[0].INBOX_BOT, WHO.bot);
  const items = bot.starts[0].ITEMS.split("\n").map(JSON.parse);
  assert.equal(items.length, 20);
  assert.equal(items[0].urgency, "urgent");
  await bot.settle();
});
test("startup arrivals join the run once; live retries coalesce but new revisions signal", async () => {
  const bot = pilot();
  const original = bot.runner.gateway.bind(bot.runner);
  bot.runner.gateway = async (path, body) => {
    if (path === "/runner/start") await deliver(bot.runner, task("2", true));
    return original(path, body);
  };
  await deliver(bot.runner, task("1"));
  await bot.runner.alarm();
  await Promise.all(Array.from({ length: 10 }, () => deliver(bot.runner, task("2", true))));
  await deliver(bot.runner, task("3"));
  assert.deepEqual(bot.live.map((item) => item.version), ["2", "3"]);
  assert.equal(bot.live[0].urgency, "urgent");
  assert.equal(bot.starts.length, 1);
  assert.deepEqual(bot.data.get("queue"), []);
  await bot.settle();
});
test("an urgent signal during shutdown survives and bypasses the next batch", async () => {
  const bot = pilot();
  await deliver(bot.runner, task("1"));
  await bot.runner.alarm();
  bot.container.running = false;
  bot.runner.endRun = async () => {
    assert.equal(bot.data.get("state"), "finishing");
    await deliver(bot.runner, task("2", true));
  };
  await bot.runner.alarm();
  assert.ok(bot.data.get("queue").some((item) => item.version === "2"));
  assert.ok(bot.alarm() <= Date.now());
  await bot.settle();
});
test("a crashed pilot retries reconciliation with backoff and alerts after three retries", async () => {
  const bot = pilot();
  await deliver(bot.runner, task("1", true));
  for (let i = 0; i < 4; i++) {
    await bot.runner.alarm();
    bot.container.running = false;
    await bot.runner.alarm();
    await bot.settle();
    if (i === 3) break;
    const [retry] = bot.data.get("queue");
    assert.equal(retry.type, "continuation");
    assert.equal(retry.urgency, "urgent");
    assert.equal(bot.alarm() <= Date.now(), i === 0);
  }
  assert.equal(bot.data.get("state"), "idle");
  assert.equal(bot.alerts().length, 1);
  assert.match(bot.data.get("lastError"), /reconciliation/);
});

test("a verified version stays deduplicated after sleep, while a newer revision wakes", async () => {
  const bot = pilot();
  await deliver(bot.runner, task("1"));
  await bot.runner.alarm();
  bot.container.exec = async () => ({ output: async () => ({ stdout: new TextEncoder().encode("0"), exitCode: 0 }) });
  await bot.runner.alarm();
  await deliver(bot.runner, task("1"));
  assert.equal(bot.data.get("state"), "idle");
  await deliver(bot.runner, task("2"));
  assert.equal(bot.data.get("state"), "waiting");
  await bot.settle();
});

test("a queue of wide Unicode signals fits the storage and container limits", async () => {
  const bot = pilot();
  for (let i = 0; i < 50; i++) {
    const signal = task(String(i));
    for (const key of ["note", "thread", "topic", "from"]) signal.item[key] = "中".repeat(300);
    await deliver(bot.runner, signal);
  }
  await bot.runner.alarm();
  assert.ok(Buffer.byteLength(bot.starts[0].ITEMS) < 128 * 1024);
  assert.equal(JSON.parse(bot.starts[0].ITEMS.split("\n").at(-1)).version, "49");
  await bot.settle();
});

test("explicit unresolved marker schedules another check in the configured window without a false receipt", async () => {
  const { leftoverCommand, pollCommand } = await import("../src/scripts.js");
  const bot = pilot();
  await deliver(bot.runner, { ...task("1"), batchMinutes: 5 });
  await bot.runner.alarm();
  bot.container.exec = async (command) => {
    const output = command[2] === pollCommand(true)[2] ? "0" : command[2] === leftoverCommand()[2] ? '{"type":"continuation","unified":"1"}' : "";
    return { output: async () => ({ stdout: new TextEncoder().encode(output), exitCode: 0 }) };
  };
  const before = Date.now();
  await bot.runner.alarm();
  assert.deepEqual(bot.data.get("queue"), [{ type: "continuation", unified: "1" }]);
  assert.equal(bot.data.has("receipts"), false);
  assert.ok(bot.alarm() >= before + 300000 && bot.alarm() <= Date.now() + 300000);
  await bot.settle();
});

test("switch keeps a running box intact but parks subsequent mail for the next launch", async () => {
  const bot = fake();
  bot.data.set("state","running");
  bot.data.set("run",{harness:"claude-code",model:"claude-sonnet-5-5",asks:[],startedAt:Date.now()});
  bot.runner.ctx.container.running = true;
  let forwarded = 0;
  bot.runner.ctx.container.exec = async () => { forwarded++; return {exitCode:0}; };
  await bot.runner.nextRun();
  await deliver(bot.runner);
  assert.equal(forwarded,0);
  assert.equal(bot.data.get("queue").length,1);
  assert.equal(bot.data.get("state"),"running");
  assert.equal((await bot.runner.status()).active.harness,"claude-code");
});

test("missing ChatGPT credentials keep queued work for reconnect", async ()=>{
  const bot = fake({start:()=>({skip:"codex unavailable"})});
  await deliver(bot.runner);
  await bot.runner.alarm();
  assert.equal(bot.data.get("queue").length,1);
  assert.equal(bot.data.get("state"),"waiting");
  assert.match(bot.data.get("lastError"),/Reconnect ChatGPT/);
});

test("the clean Codex probe executes the CLI and propagates its failure", async (t) => {
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { spawnSync } = await import("node:child_process");
  const dir = mkdtempSync(tmpdir() + "/probe-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(dir + "/codex", '#!/bin/sh\ntest -s "$CODEX_HOME/auth.json" || exit 2\ntest -d "$TMPDIR" && test "$TMPDIR" != "$CODEX_HOME" || exit 3\necho "$1"\nexit 9\n', { mode: 0o700 });
  const { runner } = fake();
  runner.ctx.exports = { InjectSecrets: () => ({}) };
  const box = runner.ctx.container;
  box.interceptOutboundHttps = () => {};
  let ran;
  box.exec = async (argv, options) => {
    if (!options.env) return { exitCode: 0 };
    ran = spawnSync("bash", ["-c", argv[2].replaceAll("/tmp/botrun", dir + "/run")], {
      env: { PATH: dir + ":" + process.env.PATH, HOME: dir, MODEL: options.env.MODEL }, encoding: "utf8",
    });
    return { exitCode: ran.status };
  };
  const result = await runner.probe({ harness: "codex", model: "gpt-5.4",
    secret: { host: "chatgpt.com", header: "Authorization", value: "Bearer test", codexAccount: "demo" } });
  assert.equal(ran.stdout.trim(), "exec", ran.stderr);
  assert.equal(ran.status, 9);
  assert.equal(result.ok, false);
  assert.equal(box.running, false);
});

async function harnessStart({ override = {}, containerStarts = true, throwing = false, failProfile = false, failModels = false, launchExit = 0 } = {}) {
  const run = {
    harness: "antigravity", unified: true, profile: { key: "fixture-key", data: "fixture-data" },
    model: "fixture-model", env: {}, mcpUrl: "https://fixture.invalid/mcp",
    environment: { network: "full", repos: ["org/site"], setup: "echo fixture" },
    secrets: ["github.com", "api.github.com"].map(host => ({ host, header: "Authorization", value: "fixture-inject" })),
    ...override,
  };
  const bot = fake({ start: () => ({ run }), containerStarts });
  const { runner, data, calls } = bot;
  const box = runner.ctx.container;
  const events = [];
  const stages = [];
  let launch;
  runner.ctx.exports = { InjectSecrets: () => ({}), AllowHost: () => ({}) };
  box.httpsHosts = [];
  box.interceptOutboundHttps = host => box.httpsHosts.push(host);
  box.httpHosts = [];
  box.interceptOutboundHttp = host => box.httpHosts.push(host);
  box.exec = async (argv, options) => {
    if (!options.env) return { exitCode: 0 };
    if (options.env.PROMPT) {
      launch = { script: argv[2], env: options.env };
      return { exitCode: launchExit };
    }
    const text = argv[2].includes("agy models") ? (failModels ? "" : "fixture-model\tExample") :
      argv[2].includes("agy usage") ? JSON.stringify({ command: { data: { groups: [{ buckets: [
        { window: "day", remaining_fraction: 1, reset_time: "2030-01-01T00:00:00Z" },
      ] }] } } }) : failProfile ? "fixture-failure" : "ready";
    return { output: async () => ({ stdout: new TextEncoder().encode(text), exitCode: 0 }) };
  };
  const queue = [{ type: "routine", note: "fixture.md" }];
  data.set("queue", queue);
  data.set("who", WHO);
  const old = console.log;
  try {
    console.log = line => {
      if (throwing) throw Error("fixture sink");
      const event = JSON.parse(line);
      if (event.event === "antigravity_setup") events.push(event);
      if (event.event === "run_stage") stages.push(event);
    };
    await runner.startRun(WHO, queue);
  } finally {
    console.log = old;
  }
  assert.doesNotMatch(JSON.stringify(events), /fixture|org\/site|https|echo/);
  return { runner, box, data, calls, launch, events, stages };
}

test("Google uses shared preparation and inbox with scoped repos even if logging fails", async () => {
  for (const throwing of [false, true]) {
    const { launch, box, runner, calls, data, events } = await harnessStart({ throwing });
    assert.equal(data.get("state"), "running");
    assert.equal(launch.env.REPOS, "org/site");
    assert.equal(launch.env.SETUP, "echo fixture");
    assert.equal(launch.env.SLOW_INBOX_READ, "1");
    assert.match(launch.script, /git clone[\s\S]+sudo -n -u agy \/usr\/local\/bin\/agy-run/);
    assert.doesNotMatch(JSON.stringify(launch), /fixture-key|fixture-data|fixture-inject/);
    if (!throwing) assert.deepEqual(events.filter(e => e.outcome === "ok").map(e => e.stage),
      ["eligibility", "container", "profile", "models", "quota"]);
    await runner.endRun(WHO);
    assert.equal(box.running, false);
    assert.equal(calls.at(-1).path, "/runner/end");
  }
});

test("Google runs without a selected environment still launch the normal harness", async () => {
  const { launch, events, runner } = await harnessStart({ override: { environment: null, secrets: [] } });
  assert.ok(!events.some(e => e.stage === "dev_bypass"));
  assert.match(launch.env.PROMPT, /native file and command/);
  assert.match(launch.script, /sudo -n -u agy \/usr\/local\/bin\/agy-run >/);
  assert.equal(launch.env.REPOS, "");
  await runner.endRun(WHO);
});

test("Google rejects missing scope and preserves queued work on startup failure", async () => {
  for (const options of [{ override: { secrets: [] } }, { override: { unified: false } },
    { override: { profile: null } }, { containerStarts: false }, { failProfile: true }, { failProfile: true, throwing: true }]) {
    const { box, launch, calls, data, events } = await harnessStart(options);
    assert.equal(launch, undefined);
    assert.equal(box.running, false);
    assert.equal(data.get("state"), "waiting");
    assert.equal(calls.at(-1).path, "/runner/end");
    if (!options.throwing) assert.ok(events.some(e => e.outcome === "failed" &&
      e.stage === (options.override ? "eligibility" : options.failProfile ? "profile" : "container")));
  }
});

test("Antigravity and Claude Code start with identical environment network controls", async () => {
  for (const policy of [{ network: "none" }, { network: "allowlist", hosts: [] },
    { network: "allowlist", hosts: ["provider.invalid"] }, { network: "full" }]) {
    const environment = { repos: ["org/site"], ...policy };
    const claude = await harnessStart({ override: { harness: "claude-code", profile: undefined, environment } });
    const google = await harnessStart({ override: { environment } });
    for (const bot of [claude, google]) {
      assert.equal(bot.data.get("state"), "running");
      assert.ok(bot.launch);
      assert.equal(bot.box.startOptions.enableInternet, policy.network === "full");
      await bot.runner.endRun(WHO);
    }
    assert.deepEqual(google.box.httpsHosts, claude.box.httpsHosts);
    assert.deepEqual(google.box.httpHosts, claude.box.httpHosts);
    assert.equal(google.launch.env.GRPC_DEFAULT_SSL_ROOTS_FILE_PATH, google.launch.env.SSL_CERT_FILE);
  }
});

test("Google keeps work queued when model discovery fails", async () => {
  const failed = await harnessStart({ failModels: true });
  assert.equal(failed.launch, undefined);
  assert.equal(failed.box.running, false);
  assert.equal(failed.data.get("state"), "waiting");
  assert.equal(failed.calls.at(-1).path, "/runner/end");
});

test("setup-only environments reach both harnesses unchanged", async () => {
  const environment = { network: "full", repos: [], setup: "echo fixture",
    variables: { CUSTOM: "fixture", GOOGLE_CLOUD_PROJECT: "synthetic" } };
  for (const harness of ["claude-code", "antigravity"]) {
    const bot = await harnessStart({ override: { harness, secrets: [], environment } });
    assert.equal(bot.launch.env.SETUP, environment.setup);
    assert.equal(bot.launch.env.REPOS, "");
    for (const [key, value] of Object.entries(environment.variables)) assert.equal(bot.launch.env[key], value);
    await bot.runner.endRun(WHO);
  }
});

test("Google keeps a swept workspace, restores it and restores the profile again on the next run", async () => {
  for (const sweep of [0, 4]) {
    const { runner, box, data, calls } = await harnessStart();
    box.images = { base: "fixture-image" };
    const steps = [];
    const exec = box.exec;
    box.exec = async (argv, options) => {
      if (argv[2]?.includes("agy-profile.mjs clean")) { assert.equal(options?.user, "1001:1001"); steps.push("clean"); return { exitCode: sweep }; }
      if (argv[2]?.includes("[ -e /tmp/botrun/clean ]")) { steps.push("sweep"); return { exitCode: 0 }; }
      if (argv[0] === "true") steps.push("workspace ready");
      if (options.env?.PROFILE_DATA) steps.push("profile restore");
      if (options.env?.PROMPT) steps.push("launch");
      if (options.env || argv[0] === "true") return exec(argv, options);
      const text = argv[2]?.startsWith("cat /tmp/botrun/exit") ? "0" : "";
      return { output: () => ({ stdout: new TextEncoder().encode(text), exitCode: 0 }) };
    };
    box.snapshotContainer = async () => { steps.push("snapshot"); return { id: "fixture-snapshot" }; };
    await runner.poll();
    assert.equal(box.running, false);
    assert.equal(calls.at(-1).path, "/runner/end");
    if (sweep) {
      assert.deepEqual(steps, ["clean"]);
      assert.equal(data.has("workspace"), false);
      continue;
    }
    assert.deepEqual(steps, ["clean", "sweep", "snapshot"]);
    assert.doesNotMatch(JSON.stringify(data.get("workspace")), /fixture-key|fixture-data/);
    await runner.startRun(WHO, [{ type: "routine", note: "next.md" }]);
    assert.deepEqual(box.startOptions.containerSnapshot, { id: "fixture-snapshot" });
    assert.deepEqual(steps.slice(3), ["workspace ready", "profile restore", "launch"]);
    await runner.endRun(WHO);
  }
});

for (const harness of ["claude-code", "codex", "antigravity"]) test(harness + " skips snapshots without a confirmed exit", async () => {
  const { runner, box, data, calls } = await harnessStart({ override: { harness } });
  box.images = { base: "fixture-image" };
  data.set("run", { ...data.get("run"), startedAt: 1 });
  const previous = { snapshot: { id: "previous" }, image: "fixture-image", at: 1 };
  data.set("workspace", previous);
  let swept = false;
  let snapped = false;
  box.exec = async argv => {
    if (argv[2]?.includes("agy-profile.mjs clean")) swept = true;
    return { exitCode: 0, output: () => ({ stdout: new Uint8Array(), exitCode: 0 }) };
  };
  box.snapshotContainer = async () => { snapped = true; return { id: "unexpected" }; };
  await runner.poll();
  assert.equal(swept, false);
  assert.equal(snapped, false);
  assert.deepEqual(data.get("workspace"), previous);
  assert.equal(box.running, false);
  assert.equal(calls.at(-1).path, "/runner/end");
});

test("the three supported harnesses use their own launcher and the shared kept-workspace lifecycle", async () => {
  for (const harness of ["claude-code", "codex", "antigravity"]) {
    const { runner, box, data, calls, launch } = await harnessStart({ override: {
      harness, environment: { network: "full", repos: ["org/site"], setup: "echo fixture" },
      ...(harness === "antigravity" ? {} : { profile: undefined }),
    } });
    assert.equal(data.get("state"), "running", harness);
    assert.ok(launch.script.includes(harness === "antigravity" ? "sudo -n -u agy /usr/local/bin/agy-run" : harness === "codex" ? "codex" : "claude -p"), harness);
    assert.equal(launch.env.REPOS, "org/site", harness);

    box.images = { base: "fixture-image" };
    const steps = [];
    box.exec = async argv => {
      if (argv[2]?.includes("[ -e /tmp/botrun/clean ]")) {
        const isClean = argv[2].includes("agy-profile.mjs clean");
        if (isClean) assert.equal(harness, "antigravity");
        steps.push(isClean ? "clean" : "sweep");
        return { exitCode: 0 };
      }
      const text = argv[2]?.startsWith("cat /tmp/botrun/exit") ? "0" : "";
      return { output: () => ({ stdout: new TextEncoder().encode(text), exitCode: 0 }) };
    };
    box.snapshotContainer = async () => { steps.push("snapshot"); return { id: `snapshot-${harness}` }; };
    await runner.poll();
    assert.equal(box.running, false, harness);
    assert.deepEqual(data.get("workspace")?.snapshot, { id: `snapshot-${harness}` }, harness);
    assert.deepEqual(steps, harness === "antigravity" ? ["clean", "sweep", "snapshot"] : ["sweep", "snapshot"], harness);
    assert.equal(calls.at(-1).path, "/runner/end", harness);
  }
});

test("an unknown explicit harness fails closed and ends its grant without launching", async () => {
  const { box, calls, data, launch } = await harnessStart({ override: { harness: "unknown-fixture", profile: undefined } });
  assert.equal(launch, undefined);
  assert.equal(box.running, false);
  assert.equal(data.get("state"), "waiting");
  assert.equal(calls.at(-1).path, "/runner/end");
});

test("run_stage traces six real runner stages across polls without raw inputs or repeated progress", async t => {
  for (const harness of ["claude-code", "codex", "antigravity"]) {
    const { stages, runner, box } = await harnessStart({ override: { harness } });
    box.images = { base: "fixture-image" };
    const statuses = ["preparing", "preparing", "executing", "0"];
    box.exec = async argv => {
      const text = argv[2]?.startsWith("cat /tmp/botrun/exit") ? statuses.shift() :
        argv[2]?.startsWith("cat /tmp/botrun/prepare") ? "ok" :
        argv[2]?.includes("/tmp/botrun/model-exit") ? '{"modelExit":0,"raw":"private-output"}' : "";
      return { exitCode: 0, output: () => ({ stdout: new TextEncoder().encode(text), exitCode: 0 }) };
    };
    box.snapshotContainer = async () => ({ id: "private-snapshot" });
    const sink = t.mock.method(console, "log", line => {
      const event = JSON.parse(line);
      if (event.event === "run_stage") stages.push(event);
    });
    try {
      for (let i = 0; i < 4; i++) await runner.poll();
    } finally {
      sink.mock.restore();
    }
    assert.deepEqual(stages.filter(e => e.outcome === "ok").map(e => e.stage),
      ["openWorkspace", "authenticate", "prepareEnvironment", "execute", "cleanCredentials", "keepWorkspace"]);
    assert.equal(stages.filter(e => e.reason === "preparing").length, 1);
    assert.equal(stages.filter(e => e.reason === "running").length, 1);
    for (const event of stages) {
      assert.equal(event.harness, harness);
      assert.deepEqual(Object.keys(event).sort(), ["event", "harness", "outcome", "reason", "stage", "worker"]);
    }
    assert.doesNotMatch(JSON.stringify(stages), /private|fixture|https|echo|org\/site|ledger/);
  }
});

test("runner reports the failing startup stage and keeps credential and container errors out of logs", async () => {
  for (const [options, stage, reason] of [
    [{ containerStarts: false }, "openWorkspace", "open_failed"],
    [{ failProfile: true }, "authenticate", "auth_failed"],
    [{ override: { secrets: [] } }, "authenticate", "denied"],
  ]) {
    const { stages } = await harnessStart(options);
    assert.deepEqual(stages.filter(e => e.outcome === "failed").map(e => [e.stage, e.reason]), [[stage, reason]]);
    assert.doesNotMatch(JSON.stringify(stages), /fixture|no capacity|https|org\/site/);
  }
});

test("a failed launcher keeps work queued and releases the container and grant", async () => {
  for (const harness of ["codex", "antigravity"]) {
    const { data, calls, box, stages } = await harnessStart({ override: { harness }, launchExit: 1 });
    assert.equal(data.get("state"), "waiting");
    assert.equal(data.get("queue").length, 1);
    assert.equal(data.has("run"), false);
    assert.equal(box.running, false);
    assert.equal(calls.filter(c => c.path === "/runner/end").length, 1);
    assert.equal(stages.filter(s => s.reason === "launch_failed").length, 1);
  }
});

test("a missing repository grant keeps the queue on every harness", async () => {
  const bot = fake({ start: () => ({ skip: "repository unavailable" }) });
  await deliver(bot.runner);
  await bot.runner.alarm();
  assert.equal(bot.data.get("queue").length, 1);
  assert.equal(bot.data.get("state"), "waiting");
  for (const harness of ["claude-code", "codex", "antigravity"]) {
    const { launch, data } = await harnessStart({ override: { harness, secrets: [] } });
    assert.equal(Boolean(launch), false, harness);
    assert.equal(data.get("state"), "waiting");
  }
});

test("running status exposes observed helper overlap and no task data", async () => {
  const bot = fake();
  bot.data.set("state","running");
  const startedAt=Date.now();
  bot.data.set("lastRunAt",startedAt);
  bot.data.set("run",{startedAt, unified:true, harness:"claude-code",helperLimit:10});
  bot.container.running=true;
  bot.container.exec=async()=>({output:async()=>({stdout:new TextEncoder().encode(
    'executing\nhelpers {"running":3,"started":14,"peak":8,"failed":1,"models":{"claude-haiku-5-5":9,"claude-opus-5-5":5,"bad id":1},"private":"secret"}'
  )})});
  await bot.runner.poll();
  const status=await bot.runner.status();
  assert.deepEqual(status.helpers,{running:3,started:14,peak:8,failed:1,limit:10,models:{"claude-haiku-5-5":9,"claude-opus-5-5":5},startedAt,observedAt:status.helpers.observedAt});
  assert.equal(JSON.stringify(status).includes("secret"),false);
  await bot.settle();
});

test("a failed run on a card's own harness asks for its fallback on the next start; a fallback run never does", async () => {
  for (const [run, wanted] of [[{ backup: true }, true], [{ fallback: true }, false], [{}, false]]) {
    const bot = fake({ start: () => ({ run: { model: "test", env: { INBOX_BOT: "other", UNIFIED_INBOX: "0" }, ...run } }) });
    bot.runner.ctx.container.exec = async () => ({ exitCode: Promise.resolve(0) });
    await deliver(bot.runner, task("1", true));
    await bot.runner.alarm();
    assert.equal(bot.calls.find((c) => c.path === "/runner/start").body.fallback, undefined);
    // The container stops before the run finished: a failure.
    bot.container.running = false;
    await bot.runner.alarm();
    await bot.settle();
    assert.equal(bot.data.get("fallbackUntil") > Date.now(), wanted);
    bot.setAlarm(Date.now());
    await bot.runner.alarm();
    const starts = bot.calls.filter((c) => c.path === "/runner/start");
    assert.equal(starts.length, 2);
    assert.equal(starts[1].body.fallback, wanted ? true : undefined);
    await bot.settle();
  }
});

test("an own harness that can't launch rests, so the retry asks for the fallback", async () => {
  const { data } = await harnessStart({ override: { backup: true }, launchExit: 1 });
  assert.ok(data.get("fallbackUntil") > Date.now());
  const plain = await harnessStart({ launchExit: 1 });
  assert.equal(plain.data.has("fallbackUntil"), false);
});

test("stop destroys the container of the run going now, keeps the queue and workspace, and polls at once", async () => {
  const bot = fake();
  bot.data.set("state", "running");
  bot.data.set("run", { startedAt: Date.now(), model: "m" });
  bot.data.set("queue", [{ type: "mail", note: "a/mail/ada.md" }]);
  bot.data.set("workspace", { snapshot: { id: "snap" }, image: "img", at: 1 });
  bot.container.running = true;
  let destroyed = 0;
  const destroy = bot.container.destroy;
  bot.container.destroy = async function () { destroyed++; return destroy.call(this); };
  const before = Date.now();
  assert.deepEqual(await bot.runner.stop(), { ok: true, stopped: true, state: "running" });
  assert.equal(destroyed, 1);
  assert.equal(bot.container.running, false);
  assert.ok(bot.alarm() >= before && bot.alarm() <= Date.now(), "the next poll runs now");
  assert.equal(bot.data.get("queue").length, 1, "queued mail is kept for the next run");
  assert.deepEqual(bot.data.get("workspace"), { snapshot: { id: "snap" }, image: "img", at: 1 }, "unlike reset, the kept workspace stays");
});

test("stop with no run going changes nothing", async () => {
  const bot = fake();
  bot.data.set("state", "waiting");
  bot.data.set("queue", [{ type: "mail", note: "a/mail/ada.md" }]);
  bot.setAlarm(123);
  assert.deepEqual(await bot.runner.stop(), { ok: true, stopped: false, state: "waiting" });
  assert.equal(bot.alarm(), 123);
  assert.equal(bot.data.get("queue").length, 1);
});
