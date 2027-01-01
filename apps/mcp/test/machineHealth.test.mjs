/**
 * Server health reporting (SUPA-316): validator rules for `status.healthV1`, the runner-version allowlist,
 * capability negotiation and revocation on the machine socket, and the `tex_bot runners` health view.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { CLOSE_PROTOCOL, CLOSE_REAUTH } from "../src/workspaceStore/machineSockets.js";
import {
  HEALTH_CLOCK_SKEW_MS,
  HEALTH_RUNNER_VERSIONS,
  HEALTH_STALE_MS,
  HEALTH_UNITS,
  healthRunnerAllowed,
  healthView,
  negotiateHealth,
} from "../src/workspaceStore/machineHealth.js";
import { machineRunners } from "../src/workspaceStore/machineRunners.js";
import { machineWorld, protocol } from "./machineWorld.mjs";

const STATUS_BASE = { type: "status", ready: true, busy: 0, freeMemoryMb: 100 };
const SAMPLE = {
  sampledAtMs: 1_793_770_000_000,
  sampleIntervalMs: 30_000,
  cpuPercent: 12.5,
  memory: { totalMiB: 8192, availableMiB: 4200, usedPercent: 48.73 },
  rootDisk: { totalMiB: 51200, availableMiB: 18200, usedPercent: 64.45 },
  processes: [
    { pid: 4242, name: "node", cpuPercent: 8.25, rssMiB: 512 },
    { pid: 4243, name: "python3", cpuPercent: null, rssMiB: null },
  ],
};
const statusWith = (healthV1) => ({ ...STATUS_BASE, healthV1 });
const parse = (frame) => protocol.parseRunnerFrame(JSON.stringify(frame));

test("the runner allowlist names the exact crate version, the one before it that is still out, and rejects anything else", () => {
  const cargo = readFileSync(new URL("../../machine-runner/Cargo.toml", import.meta.url), "utf8");
  const version = /^version = "([^"]+)"/m.exec(cargo)?.[1];
  assert.equal(version, "0.4.3");
  assert.deepEqual(HEALTH_RUNNER_VERSIONS, ["0.3.4", "0.4.0", "0.4.1", "0.4.2", version]);
  assert.equal(healthRunnerAllowed(version), true);
  for (const bad of ["0.3.3", "0.3.40", "0.3.4 ", "0.4.4", "", null, 0.34, undefined]) assert.equal(healthRunnerAllowed(bad), false);
  assert.equal(negotiateHealth({ flagOn: true, runnerVersion: version }), true);
  assert.equal(negotiateHealth({ flagOn: false, runnerVersion: version }), false);
  assert.equal(negotiateHealth({ flagOn: true, runnerVersion: "0.3.3" }), false);
});

test("healthV1 validates the strict schema and keeps absent, null and zero distinct", () => {
  assert.equal(parse(statusWith(SAMPLE)).ok, true);
  assert.equal(parse(STATUS_BASE).ok, true, "legacy status without healthV1 still parses");
  assert.equal(
    parse(statusWith({ ...SAMPLE, cpuPercent: null, memory: { totalMiB: null, availableMiB: null, usedPercent: null }, rootDisk: { totalMiB: null, availableMiB: null, usedPercent: null }, processes: null })).ok,
    true,
    "null readings are valid and distinct from zero"
  );
  assert.equal(parse(statusWith({ ...SAMPLE, cpuPercent: 0, processes: [] })).ok, true, "zero and an empty list are valid");
  assert.equal(
    parse(statusWith({ ...SAMPLE, processes: [{ pid: 1, name: "_", cpuPercent: 0, rssMiB: 0 }] })).ok,
    true,
    "an empty process comm sanitizes to an allowed underscore"
  );
  const bad = [
    [statusWith({ ...SAMPLE, cpuPercent: 101 }), /above 100/],
    [statusWith({ ...SAMPLE, cpuPercent: -1 }), /below 0|required/],
    [statusWith({ ...SAMPLE, sampleIntervalMs: 999 }), /below 1000/],
    [statusWith({ ...SAMPLE, sampleIntervalMs: 300_001 }), /above 300000/],
    [statusWith({ ...SAMPLE, memory: { totalMiB: -1, availableMiB: null, usedPercent: null } }), /below 0/],
    [statusWith({ ...SAMPLE, memory: { totalMiB: 1, availableMiB: 1, usedPercent: 100.1 } }), /above 100/],
    [statusWith({ ...SAMPLE, memory: { totalMiB: 1, availableMiB: 1 } }), /usedPercent: required/],
    [statusWith({ ...SAMPLE, processes: Array.from({ length: 11 }, (_, n) => ({ pid: n + 1, name: "node", cpuPercent: 0, rssMiB: 0 })) }), /too many items/],
    [statusWith({ ...SAMPLE, processes: [{ pid: 0, name: "node", cpuPercent: 0, rssMiB: 0 }] }), /below 1/],
    [statusWith({ ...SAMPLE, processes: [{ pid: 4194305, name: "node", cpuPercent: 0, rssMiB: 0 }] }), /above 4194304/],
    [statusWith({ ...SAMPLE, processes: [{ pid: 1, name: "bad name", cpuPercent: 0, rssMiB: 0 }] }), /bad format/],
    [statusWith({ ...SAMPLE, processes: [{ pid: 1, name: "x".repeat(33), cpuPercent: 0, rssMiB: 0 }] }), /too long/],
    [statusWith({ ...SAMPLE, extra: true }), /extra: not allowed/],
    [statusWith({ ...SAMPLE, processes: [{ pid: 1, name: "x", cpuPercent: 0, rssMiB: 0, cmd: "secret" }] }), /cmd: not allowed/],
    [{ ...STATUS_BASE, healthV1: null }, /must be object|matches|healthV1/],
  ];
  for (const [frame, why] of bad) {
    const result = parse(frame);
    assert.equal(result.ok, false, JSON.stringify(frame));
    assert.match(result.error, why);
  }
});

test("healthView reports units, timestamps, availability and freshness", () => {
  const now = 1_793_770_060_000;
  const fresh = healthView({ ...SAMPLE, receivedAtMs: now - 1000 }, { online: true, now });
  assert.equal(fresh.state, "fresh");
  assert.equal(fresh.stale, false);
  assert.equal(fresh.available, true);
  assert.equal(fresh.units.memory, "MiB");
  assert.deepEqual(fresh.units, HEALTH_UNITS);
  assert.equal(fresh.sampledAtMs, SAMPLE.sampledAtMs);
  assert.equal(fresh.receivedAtMs, now - 1000);
  assert.equal(fresh.sampleIntervalMs, 30_000);
  assert.deepEqual(fresh.cpu, { available: true, percent: 12.5 });
  assert.deepEqual(fresh.memory, { totalMiB: 8192, availableMiB: 4200, usedPercent: 48.73, available: true });
  assert.deepEqual(fresh.rootDisk, { totalMiB: 51200, availableMiB: 18200, usedPercent: 64.45, available: true });
  assert.equal(fresh.processes.available, true);
  assert.deepEqual(fresh.processes.items, [
    { pid: 4242, name: "node", cpuPercent: 8.25, rssMiB: 512 },
    { pid: 4243, name: "python3", cpuPercent: null, rssMiB: null },
  ]);

  // Unavailable readings stay null and unavailable, never zero or healthy.
  const unavailable = healthView(
    { ...SAMPLE, cpuPercent: null, memory: { totalMiB: null, availableMiB: null, usedPercent: null }, rootDisk: { totalMiB: null, availableMiB: null, usedPercent: null }, processes: null, receivedAtMs: now },
    { online: true, now }
  );
  assert.equal(unavailable.state, "fresh");
  assert.equal(unavailable.available, false, "a fresh sample with no readings is not healthy data");
  assert.equal(unavailable.cpu.available, false);
  assert.equal(unavailable.cpu.percent, null);
  assert.equal(unavailable.memory.available, false);
  assert.equal(unavailable.memory.totalMiB, null);
  assert.equal(unavailable.rootDisk.available, false);
  assert.equal(unavailable.processes.available, false);
  assert.deepEqual(unavailable.processes.items, []);

  // Exactly 90 seconds is fresh; one millisecond more is stale, and stale hides readings.
  assert.equal(healthView({ ...SAMPLE, receivedAtMs: now - HEALTH_STALE_MS }, { online: true, now }).state, "fresh");
  const stale = healthView({ ...SAMPLE, receivedAtMs: now - HEALTH_STALE_MS - 1 }, { online: true, now });
  assert.equal(stale.state, "stale");
  assert.equal(stale.stale, true);
  assert.equal(stale.reason, "stale");
  assert.equal(stale.available, false);
  assert.equal(stale.cpu.percent, null);
  assert.equal(stale.memory.totalMiB, null);
  assert.equal(stale.processes.available, false);

  // Offline is stale immediately even for a just-received sample.
  const offline = healthView({ ...SAMPLE, receivedAtMs: now }, { online: false, now });
  assert.equal(offline.state, "offline");
  assert.equal(offline.stale, true);
  assert.equal(offline.reason, "offline");
  assert.equal(offline.cpu.percent, null);

  // Missing health is its own state.
  const missing = healthView(null, { online: true, now });
  assert.equal(missing.state, "missing");
  assert.equal(missing.stale, true);
  assert.equal(missing.reason, "missing");
  assert.equal(missing.receivedAtMs, null);

  // Invalid or future timestamps beyond the skew allowance are stale, never fresh.
  for (const sample of [
    { ...SAMPLE, receivedAtMs: now, sampledAtMs: null },
    { ...SAMPLE, receivedAtMs: now, sampleIntervalMs: 0 },
    { ...SAMPLE, receivedAtMs: now + HEALTH_CLOCK_SKEW_MS + 1 },
    { ...SAMPLE, receivedAtMs: now, sampledAtMs: now + HEALTH_CLOCK_SKEW_MS + 1 },
  ]) {
    assert.equal(healthView(sample, { online: true, now }).reason, "invalid_timestamp");
    assert.equal(healthView(sample, { online: true, now }).available, false);
  }
});

test("a negotiated socket advertises healthStatusV1 and stores healthV1 with receivedAtMs", async () => {
  const flag = { on: true };
  const world = machineWorld({ healthOn: () => flag.on });
  const machine = await world.add();
  const server = await world.connect(machine, { hello: { runner: "0.3.4" } });
  const welcome = server.sent.find((frame) => frame.type === "welcome");
  assert.equal(welcome.healthStatusV1, true);
  await world.frame(server, statusWith(SAMPLE));
  const stored = world.machines.get(machine.id).status.health;
  assert.equal(stored.receivedAtMs, world.clock.at);
  assert.equal(stored.cpuPercent, 12.5);
  assert.equal(stored.processes.length, 2);
  // A legacy status frame clears old readings (runner flag off or legacy connection).
  await world.frame(server, STATUS_BASE);
  assert.equal(world.machines.get(machine.id).status.health, null);
});

test("flag off or a non-allowlisted runner gets the legacy welcome and healthV1 is refused", async () => {
  for (const [flagOn, runner] of [
    [false, "0.3.4"],
    [true, "0.3.3"],
    [true, "9.9.9"],
    [true, ""],
  ]) {
    const world = machineWorld({ healthOn: () => flagOn });
    const machine = await world.add();
    const server = await world.connect(machine, { hello: { runner } });
    const welcome = server.sent.find((frame) => frame.type === "welcome");
    assert.equal("healthStatusV1" in welcome, false, `${flagOn}/${runner}`);
    await world.frame(server, statusWith(SAMPLE));
    assert.equal(server.closed?.code, CLOSE_PROTOCOL);
    assert.equal(server.closed?.reason, "health not negotiated");
    assert.equal(world.machines.get(machine.id).status?.health ?? null, null);
  }
});

test("turning the server flag off revokes an already negotiated socket and reconnect is legacy", async () => {
  const flag = { on: true };
  const world = machineWorld({ healthOn: () => flag.on });
  const machine = await world.add();
  const server = await world.connect(machine, { hello: { runner: "0.3.4" } });
  assert.equal(server.sent.find((frame) => frame.type === "welcome").healthStatusV1, true);
  await world.frame(server, statusWith(SAMPLE));
  assert.notEqual(world.machines.get(machine.id).status.health, null);
  flag.on = false;
  await world.frame(server, STATUS_BASE);
  assert.deepEqual(server.closed, { code: CLOSE_REAUTH, reason: "health off" });
  const again = await world.connect(machine, { hello: { runner: "0.3.4" } });
  const welcome = again.sent.find((frame) => frame.type === "welcome");
  assert.equal("healthStatusV1" in welcome, false);
  await world.frame(again, statusWith(SAMPLE));
  assert.equal(again.closed?.code, CLOSE_PROTOCOL);
  // A legacy status clears any earlier readings.
  await world.frame(again, STATUS_BASE);
  assert.equal(world.machines.get(machine.id).status.health, null);
  // revokeHealth closes every negotiated socket at once while the flag is off.
  flag.on = true;
  const third = await world.connect(machine, { hello: { runner: "0.3.4" } });
  assert.equal(third.sent.find((frame) => frame.type === "welcome").healthStatusV1, true);
  flag.on = false;
  world.sockets.revokeHealth();
  assert.deepEqual(third.closed, { code: CLOSE_REAUTH, reason: "health off" });
});

test("the runners consumer shows the fresh health view only to the machine's allowed bot", async () => {
  const world = machineWorld({ healthOn: () => true });
  const machine = await world.add("mch_1", { ownerId: "user_owner" });
  world.machines.set(machine.id, { bots: "mine" });
  const server = await world.connect(machine, { hello: { runner: "0.3.4" } });
  await world.frame(server, statusWith({ ...SAMPLE, sampledAtMs: world.clock.at }));
  const bot = { ownerId: "user_owner", name: "ledger" };
  const listed = machineRunners(world.machines, (id) => world.sockets.online(id), bot, { now: world.clock.at });
  const runner = listed.find((each) => each.id === "computer:mch_1");
  assert.ok(runner);
  assert.equal(runner.health.state, "fresh");
  assert.equal(runner.health.cpu.percent, 12.5);
  assert.equal(runner.health.memory.usedPercent, 48.73);
  assert.equal(runner.health.receivedAtMs, world.clock.at);
  // Offline is immediately stale, and another person's bot never sees the machine at all.
  const offline = machineRunners(world.machines, () => false, bot, { now: world.clock.at }).find((each) => each.id === "computer:mch_1");
  assert.equal(offline.health.state, "offline");
  assert.equal(offline.health.cpu.percent, null);
  assert.deepEqual(machineRunners(world.machines, (id) => world.sockets.online(id), { ownerId: "user_other", name: "other" }, { now: world.clock.at }), []);
  // Later than 90 seconds the same stored sample is stale and hides its readings.
  const stale = machineRunners(world.machines, (id) => world.sockets.online(id), bot, { now: world.clock.at + HEALTH_STALE_MS + 1 }).find((each) => each.id === "computer:mch_1");
  assert.equal(stale.health.state, "stale");
  assert.equal(stale.health.memory.totalMiB, null);
});
