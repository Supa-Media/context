/**
 * A warm box (`src/warm.js`): a bot with `warm_minutes` keeps its swept box running after a run, with no bot process
 * left and no secret reachable, and the next run reuses it only when it is the same box, in time, on the same network.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";

import { boxOf } from "../src/box.js";
import { IMAGE } from "../src/workspace.js";
import { KILL, aliveMsOf, openBox, park, shapeOf, warmMinutesOf } from "../src/warm.js";

function storage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { map, get: async (key) => map.get(key), put: async (key, value) => void map.set(key, value), delete: async (key) => map.delete(key) };
}

/** `ctx.container`, mocked: a shell-less box whose marker file and exec answers are in memory. */
function box({ running = true, killExit = 0 } = {}) {
  const calls = [];
  const routes = [];
  const self = {
    calls, routes, running, marker: null, timeout: null,
    images: { [IMAGE]: "registry.example.test/bot-runner@sha256:aaaa" },
    start(options) { calls.push(["start", options]); self.running = true; self.marker = null; },
    async destroy() { calls.push(["destroy"]); self.running = false; self.marker = null; },
    async setInactivityTimeout(ms) { self.timeout = ms; },
    interceptOutboundHttps(host, handler) { calls.push(["https", host, handler.kind]); routes.push({ host, handler }); },
    interceptOutboundHttp(host, handler) { calls.push(["http", host, handler.kind]); routes.push({ host, handler }); },
    async exec(command, options) {
      calls.push(["exec", command, options]);
      const script = command[2];
      let exitCode = 0;
      if (script.includes("kill -KILL")) exitCode = killExit;
      else if (script.includes("> /run/botrun-warm")) self.marker = command[4];
      else if (script.includes("cat /run/botrun-warm")) exitCode = self.marker === command[4] ? 0 : 1;
      return { exitCode: Promise.resolve(exitCode), output: async () => ({ stdout: new Uint8Array(), exitCode }) };
    },
  };
  return self;
}

const boxed = (container) => boxOf({ container, exports: exportsOf() });

const exportsOf = () => ({
  InjectSecrets: ({ props }) => ({ kind: "inject", props }),
  AllowHost: ({ props }) => ({ kind: "allow", props }),
});

const plan = {
  enableInternet: false,
  intercepts: [
    { kind: "inject", protocol: "https", host: "api.github.com", props: { host: "api.github.com", header: "Authorization", value: "Bearer secret" } },
    { kind: "allow", protocol: "https", host: "registry.npmjs.org", props: { host: "registry.npmjs.org", protocol: "https" } },
  ],
};
const INSTANCE = "standard-1";
const ended = (extra = {}) => ({ warmMinutes: 60, injectHosts: ["api.github.com"], shape: shapeOf(plan, INSTANCE), ...extra });

test("warm minutes are 1 to 60, anything else is off", () => {
  assert.equal(warmMinutesOf(60), 60);
  assert.equal(warmMinutesOf(0), 0);
  assert.equal(warmMinutesOf(61), 0);
  assert.equal(warmMinutesOf("60"), 0);
  assert.equal(warmMinutesOf(undefined), 0);
});

test("a parked box has no bot process, no secret on its hosts, a marker, and its minutes", async () => {
  const container = box();
  const store = storage();
  const now = 1_000_000;
  assert.deepEqual(await park(boxed(container), store, ended(), { kept: true }, now), { parked: true });
  const kill = container.calls.findIndex((call) => call[0] === "exec" && call[1][2].includes("kill -KILL"));
  const swap = container.calls.findIndex((call) => call[0] === "https" && call[1] === "api.github.com");
  assert.ok(kill >= 0 && kill < swap, "the bot's processes go before anything else");
  assert.equal(container.calls[kill][2].user, "0:0");
  assert.deepEqual(container.calls[swap], ["https", "api.github.com", "allow"], "the secret's host is registered again without it");
  assert.equal(container.timeout, 60 * 60 * 1000);
  const warm = store.map.get("warm");
  assert.equal(warm.until, now + 60 * 60 * 1000);
  assert.equal(warm.id, container.marker);
  assert.equal(container.running, true);
});

test("a parked box's github.com allow route keeps the runner routing props", async () => {
  const container = box();
  await park(boxed(container), storage(), ended(), { kept: true }, 1000, { runnerKey: "runner", runKey: "run", cacheEnabled: true, reserveMode: "off" });
  const route = container.routes.find((each) => each.host === "api.github.com");
  assert.equal(route.handler.props.runnerKey, "runner");
  assert.equal(route.handler.props.runKey, "run");
});

test("nothing is parked when it is off, the workspace wasn't kept clean, or a bot process survives", async () => {
  for (const [run, kept, options, why] of [
    [ended({ warmMinutes: 0 }), { kept: true }, {}, "off"],
    [ended(), { kept: false, why: "secret" }, {}, "not_kept"],
    [ended(), null, {}, "not_kept"],
    [ended(), { kept: true }, { killExit: 1 }, "processes_left"],
  ]) {
    const container = box(options);
    const store = storage();
    assert.deepEqual(await park(boxed(container), store, run, kept), { parked: false, why });
    assert.equal(store.map.has("warm"), false);
    assert.ok(!container.calls.some((call) => call[0] === "https" && call[2] === "allow" && call[1] === "api.github.com") || options.killExit, "no swap without a park");
  }
});

test("the next run reuses the parked box, with its own intercepts registered on it", async () => {
  const container = box();
  const store = storage({ boxImage: container.images[IMAGE] });
  await park(boxed(container), store, ended(), { kept: true }, 1000);
  container.calls.length = 0;
  const opened = await openBox(boxed(container), store, plan, INSTANCE, 2000);
  assert.deepEqual(opened, { restored: true, warm: true, note: null });
  assert.ok(!container.calls.some((call) => call[0] === "destroy" || call[0] === "start"));
  assert.ok(container.calls.some((call) => call[0] === "https" && call[1] === "api.github.com" && call[2] === "inject"));
  assert.equal(store.map.has("warm"), false, "a warm box takes one run");
});

test("a box parked before a deploy is not reused after it", async () => {
  const container = box();
  const store = storage({ boxImage: container.images[IMAGE] });
  await park(boxed(container), store, ended(), { kept: true }, 1000);
  container.images = { [IMAGE]: "registry.example.test/bot-runner@sha256:bbbb" };
  container.calls.length = 0;
  assert.equal((await openBox(boxed(container), store, plan, INSTANCE, 2000)).warm, false);
  assert.ok(container.calls.some((call) => call[0] === "destroy"));
});

test("a box past its minutes, on another network or size, or without the marker starts cold", async () => {
  const wider = { ...plan, intercepts: [...plan.intercepts, { kind: "allow", protocol: "https", host: "example.test", props: {} }] };
  for (const [openPlan, instance, at, wipe] of [
    [plan, INSTANCE, 1000 + 61 * 60 * 1000, false],
    [wider, INSTANCE, 2000, false],
    [{ ...plan, enableInternet: true }, INSTANCE, 2000, false],
    [plan, "standard-2", 2000, false],
    [plan, INSTANCE, 2000, true],
  ]) {
    const container = box();
    const store = storage({ boxImage: container.images[IMAGE] });
    await park(boxed(container), store, ended(), { kept: true }, 1000);
    if (wipe) container.marker = "another box";
    container.calls.length = 0;
    const opened = await openBox(boxed(container), store, openPlan, instance, at);
    assert.equal(opened.warm, false);
    const destroyed = container.calls.findIndex((call) => call[0] === "destroy");
    const started = container.calls.findIndex((call) => call[0] === "start");
    assert.ok(destroyed >= 0 && destroyed < started, "the parked box goes before a fresh one starts");
  }
});

test("a restarted object keeps a parked box only its remaining minutes", () => {
  assert.equal(aliveMsOf({ until: 5000 }, 99, 2000), 3000);
  assert.equal(aliveMsOf({ until: 1000 }, 99, 2000), 99);
  assert.equal(aliveMsOf(null, 99, 2000), 99);
});

test("the kill command finds processes by owner through /proc", { skip: process.platform !== "linux" }, () => {
  // Read-only: list this process's own uid's processes with the same finder the box uses, and expect to be in it.
  const uid = String(process.getuid());
  const finder = `mine() { for p in /proc/[0-9]*; do [ "$(stat -c %u "$p" 2>/dev/null)" = ${uid} ] && echo "\${p#/proc/}"; done; }; mine`;
  const listed = spawnSync("bash", ["-c", finder]).stdout.toString().split("\n");
  assert.ok(listed.includes(String(process.pid)));
});

test("the kill finder skips a zombie, which is already dead and only its parent can clear", { skip: process.platform !== "linux" }, async () => {
  // Torvalds, 2026-12-21: no run ever parked; a helper's unreaped child stays in /proc owned by the bot's user.
  const uid = String(process.getuid());
  const parent = spawn("bash", ["-c", "sleep 0 & exec sleep 3"]);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const zombies = spawnSync("bash", ["-c", `grep -ls "^State:[[:space:]]*Z" /proc/[0-9]*/status`]).stdout.toString().split("\n").filter(Boolean).map((p) => p.split("/")[2]);
  assert.ok(zombies.length > 0, "a zombie exists to test with");
  const listed = spawnSync("bash", ["-c", `${KILL.replaceAll("= 1000", `= ${uid}`)}; mine`]).stdout.toString().split("\n");
  for (const pid of zombies) assert.ok(!listed.includes(pid), `zombie ${pid} is not counted`);
  assert.ok(listed.includes(String(parent.pid)), "a live process still is");
  parent.kill();
});

test("the kill finder never counts PID 1, the box's own init, which no signal stops", { skip: process.platform !== "linux" }, () => {
  // 2026-12-22: the image's `sleep infinity` runs as the bot's user, so every park was refused with processes_left.
  const owner = spawnSync("stat", ["-c", "%u", "/proc/1"]).stdout.toString().trim();
  const listed = spawnSync("bash", ["-c", `${KILL.replaceAll("= 1000", `= ${owner}`)}; mine`]).stdout.toString().split("\n");
  assert.ok(!listed.includes("1"));
});
