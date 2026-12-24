// A run whose main model went quiet (Bug Basher's runner-log read, 2026-12-23: three Dec 20 runs silent for 40 to 106
// minutes, then killed at the 2-hour limit as exit 137) has its model stopped after RUN_IDLE_STOP_SECONDS, and the run
// ends through its own last steps as a timeout that says why (`src/idleStop.js`).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, chmodSync, readFileSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { IDLE_STOP_FILE, RUN_IDLE_STOP_SECONDS, idleStopCommand, idleStopDue, idleStopMsOf } from "../src/idleStop.js";
import { harnesses } from "../src/harnesses.js";
import { IDLE_STOP_ERROR, errorOf } from "../src/ledger.js";
import { resultCommand } from "../src/scripts.js";
import { stoppedWorking } from "../src/continuation.js";

const run = promisify(execFile);
const MIN = 60_000;

function sandbox(t) {
  const base = mkdtempSync(join(tmpdir(), "run-idle-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, "botrun");
  mkdirSync(dir);
  return { base, dir, fix: (s) => s.replaceAll("/tmp/botrun", dir) };
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check, ms = 5000) => { const end = Date.now() + ms; while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 50)); return check(); };

test("the limit is 30 minutes by default, 0 turns it off, junk falls back to the default", () => {
  assert.equal(RUN_IDLE_STOP_SECONDS, 1800);
  assert.equal(idleStopMsOf(undefined), 30 * MIN);
  assert.equal(idleStopMsOf(""), 30 * MIN);
  assert.equal(idleStopMsOf("0"), 0);
  assert.equal(idleStopMsOf("600"), 10 * MIN);
  assert.equal(idleStopMsOf("-5"), 30 * MIN);
  assert.equal(idleStopMsOf("1e9"), 30 * MIN);
});

test("due only once a run's model output has been flat for the limit", () => {
  const now = Date.UTC(2026, 11, 20, 3, 24, 30);
  const r = { startedAt: now - 122 * MIN };
  const probe = (idleMin) => ({ outBytes: 185_590, outMtimeMs: now - idleMin * MIN, errBytes: 0 });
  const limitMs = 30 * MIN;
  assert.equal(idleStopDue({ run: r, probe: probe(29), now, limitMs }), null);
  assert.equal(idleStopDue({ run: r, probe: probe(30), now, limitMs }), 1800);
  // The Dec 20 01:22Z run: 6,358 s idle at its last heartbeat.
  assert.equal(idleStopDue({ run: r, probe: probe(106), now, limitMs }), 6360);
  // Once a run: the stop is recorded by the run's startedAt.
  assert.equal(idleStopDue({ run: r, probe: probe(106), now, limitMs, stopped: r.startedAt }), null);
  assert.equal(idleStopDue({ run: r, probe: probe(106), now, limitMs, stopped: r.startedAt - 1 }), 6360);
  // Off, a coordinator (quiet between turns by design), no output file yet, or no probe: never.
  assert.equal(idleStopDue({ run: r, probe: probe(106), now, limitMs: 0 }), null);
  assert.equal(idleStopDue({ run: { ...r, coordinator: true }, probe: probe(106), now, limitMs }), null);
  assert.equal(idleStopDue({ run: r, probe: { outBytes: 0, outMtimeMs: 0, errBytes: 0 }, now, limitMs }), null);
  assert.equal(idleStopDue({ run: r, probe: null, now, limitMs }), null);
  assert.equal(idleStopDue({ run: { startedAt: 0 }, probe: probe(106), now, limitMs }), null);
});

test("the stop ends every process writing the run's output, a TERM-proof one by KILL, and leaves the rest", { skip: process.platform !== "linux" }, async (t) => {
  const { dir, fix } = sandbox(t);
  const out = join(dir, "out.jsonl");
  // The model under its timeout wrapper, a stand-in that ignores SIGTERM, and a bystander helper writing elsewhere.
  const model = spawn("bash", ["-c", `exec timeout --kill-after=30 600 sleep 600 > ${out}`], { stdio: "ignore" });
  const stubborn = spawn("bash", ["-c", `trap '' TERM; exec >> ${out}; while :; do sleep 0.1; done`], { stdio: "ignore" });
  const helper = spawn("sleep", ["600"], { stdio: "ignore" });
  t.after(() => { for (const p of [model, stubborn, helper]) try { p.kill("SIGKILL"); } catch {} });
  await new Promise((r) => setTimeout(r, 300));
  const [cmd, flag, script] = idleStopCommand(3);
  const { stdout } = await run(cmd, [flag, fix(script)]);
  assert.match(stdout.trim(), /^stopped [0-9]+$/);
  assert.ok(Number(stdout.trim().split(" ")[1]) >= 2, stdout);
  assert.ok(existsSync(fix(IDLE_STOP_FILE)), "the stop is marked for the launcher and the result read");
  assert.ok(await until(() => !alive(model.pid)), "the model's timeout wrapper is gone");
  assert.ok(await until(() => !alive(stubborn.pid)), "a process that ignores SIGTERM is killed");
  assert.ok(alive(helper.pid), "a process not writing the run's output is left alone");
});

test("with the model already gone the stop does nothing and leaves no mark", { skip: process.platform !== "linux" }, async (t) => {
  const { dir, fix } = sandbox(t);
  writeFileSync(join(dir, "out.jsonl"), "{}\n");
  const [cmd, flag, script] = idleStopCommand(1);
  const { stdout } = await run(cmd, [flag, fix(script)]);
  assert.equal(stdout.trim(), "none");
  assert.equal(existsSync(fix(IDLE_STOP_FILE)), false);
});

test("a stopped model ends the launcher as a timeout (124), not the signal; an unstopped failure keeps its code", { skip: process.platform !== "linux" }, async (t) => {
  const { base, dir, fix } = sandbox(t);
  const bin = join(base, "bin");
  mkdirSync(bin);
  // A Claude Code stand-in that writes one event and then hangs, like the Dec 20 runs.
  writeFileSync(join(bin, "claude"), "#!/bin/bash\necho '{\"type\":\"system\"}'\nexec sleep 600\n");
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(dir, "prompt.txt"), "fixture");
  const session = fix(harnesses["claude-code"].session(600));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, UNIFIED_INBOX: "0", HUMAN_REPLY_SLOT: "0", MODEL: "fixture", AGENTS: "{}" };
  const launcher = spawn("bash", ["-c", session], { env, stdio: "ignore" });
  t.after(() => { try { launcher.kill("SIGKILL"); } catch {} });
  const exited = new Promise((resolve) => launcher.on("exit", (code) => resolve(code)));
  await until(() => existsSync(join(dir, "out.jsonl")) && readFileSync(join(dir, "out.jsonl"), "utf8").length > 0);
  const [cmd, flag, script] = idleStopCommand(3);
  const { stdout } = await run(cmd, [flag, fix(script)]);
  assert.match(stdout.trim(), /^stopped [0-9]+$/);
  assert.equal(await exited, 124);

  // Sabotage: the same TERM without the stop's mark keeps the signal's code, so only the runner's stop reads as 124.
  rmSync(fix(IDLE_STOP_FILE));
  const again = spawn("bash", ["-c", session], { env, stdio: "ignore" });
  t.after(() => { try { again.kill("SIGKILL"); } catch {} });
  const ended = new Promise((resolve) => again.on("exit", (code) => resolve(code)));
  await new Promise((r) => setTimeout(r, 500));
  await run("bash", ["-c", `for p in /proc/[0-9]*; do [ "$(readlink "$p/fd/1" 2>/dev/null)" = ${join(dir, "out.jsonl")} ] && kill -TERM "\${p#/proc/}"; done; true`]);
  assert.notEqual(await ended, 124);
});

test("the result read reports the stop, and the run's error says why without counting it as a failure", { skip: process.platform !== "linux" }, async (t) => {
  const { dir, fix } = sandbox(t);
  writeFileSync(join(dir, "out.jsonl"), '{"type":"system"}\n{"type":"assistant"}\n');
  writeFileSync(join(dir, "model-exit"), "124");
  const read = async () => JSON.parse((await run("bash", ["-c", fix(resultCommand(join(dir, "cgroup")).at(-1))])).stdout);
  assert.equal((await read()).idleStopped, undefined);
  writeFileSync(fix(IDLE_STOP_FILE), "");
  const result = await read();
  assert.equal(result.idleStopped, true);
  assert.equal(errorOf(124, result), IDLE_STOP_ERROR);
  assert.equal(errorOf(124, {}), "The run took over 2 hours and was stopped.");
  // A stopped run that made progress is not a failing streak, like any other timeout that worked.
  assert.equal(stoppedWorking({ exit: 124, result: { ...result, num_turns: 4, outRows: 2 } }), stoppedWorking({ exit: 124, result: { num_turns: 4, outRows: 2 } }));
});

// The runner's poll, driven with a fake storage and container (`cloudflare:workers` stubbed). Fake values throughout.
const { register } = await import("node:module");
const STUB = "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
register(`data:text/javascript,${encodeURIComponent(`export async function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(specifier, context);
}`)}`);
const { BotRunner } = await import("../src/runner.js");

function pollRig({ idleMin, env = {}, coordinator = false }) {
  const data = new Map();
  const now = Date.now();
  const startedAt = now - 70 * MIN;
  data.set("state", "running");
  data.set("run", { startedAt, model: "fixture", harness: "claude-code", prepareMs: 0, secretsAt: now, ...(coordinator ? { coordinator: true } : {}) });
  data.set("who", { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" });
  const stops = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => { if (typeof key === "object") for (const [k, v] of Object.entries(key)) data.set(k, structuredClone(v)); else data.set(key, structuredClone(value)); },
    delete: async (key) => data.delete(key),
    getAlarm: async () => null,
    setAlarm: async () => undefined,
  };
  const enc = (s) => new TextEncoder().encode(s);
  const container = {
    running: true,
    setInactivityTimeout: async () => undefined,
    exec: async (command, options) => {
      const script = command.at(-1);
      if (script.includes("idle-stop")) { stops.push(options.user); return { output: async () => ({ stdout: enc("stopped 2\n"), exitCode: 0 }) }; }
      if (script.includes("probe %s")) return { output: async () => ({ stdout: enc(`executing\nprobe 1000 ${Math.floor((now - idleMin * MIN) / 1000)} 0`), exitCode: 0 }) };
      return { output: async () => ({ stdout: enc(""), exitCode: 0 }), exitCode: Promise.resolve(0) };
    },
  };
  const runner = new BotRunner({ storage, container, waitUntil: () => undefined, blockConcurrencyWhile: (w) => w() }, { GATEWAY: { fetch: async () => new Response("{}") }, ...env });
  return { runner, stops, data, startedAt };
}

test("a poll stops a run's quiet model once, as root, and only past the limit", async (t) => {
  const logged = [];
  const original = console.log;
  console.log = (line) => logged.push(String(line));
  t.after(() => { console.log = original; });

  const quiet = pollRig({ idleMin: 31 });
  await quiet.runner.poll();
  await quiet.runner.poll();
  assert.deepEqual(quiet.stops, ["0:0"], "stopped once, as root");
  assert.equal(quiet.data.get("idleStop"), quiet.startedAt);
  const line = logged.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((l) => l?.event === "run_idle_stop");
  assert.equal(line?.outcome, "stopped 2");
  assert.ok(line.idleSec >= 1860 && line.idleSec < 1870, String(line.idleSec));

  const busy = pollRig({ idleMin: 5 });
  await busy.runner.poll();
  assert.deepEqual(busy.stops, []);
  const off = pollRig({ idleMin: 90, env: { RUN_IDLE_STOP_SECONDS: "0" } });
  await off.runner.poll();
  assert.deepEqual(off.stops, []);
  const coordinator = pollRig({ idleMin: 90, coordinator: true });
  await coordinator.runner.poll();
  assert.deepEqual(coordinator.stops, []);
});
