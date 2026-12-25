// A helper that stops producing output while still alive (Workhorse, 2026-12-23: one off-convex helper sat silent for
// 99 minutes after the orchestrator ended its turn) is killed on its own after HELPER_IDLE_TIMEOUT_SECONDS and recorded
// as killed-idle, so the pool, and the bot's container, finish instead of waiting for the run's deadline.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { harnesses } from "../src/harnesses.js";
import { resultCommand } from "../src/scripts.js";
import { helperCounts } from "../../../packages/shared/src/botRunErrors.cjs";
process.env.BOX_MEMORY_MIB ??= "12288";
process.env.WORK_HELPERS_HOLD_MS = "0";

const local = (base, dir) => (s) =>
  s.replaceAll("/tmp/botrun", dir)
    .replaceAll("/usr/local/lib/context-work.mjs", dir + "/context-work.mjs")
    .replaceAll("/usr/local/lib/helperPool.mjs", dir + "/helperPool.mjs")
    .replaceAll("/tmp/agy-private", base + "/private");

function sandbox(t) {
  const base = mkdtempSync(join(tmpdir(), "helper-idle-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, "run");
  mkdirSync(dir);
  const fix = local(base, dir);
  writeFileSync(join(dir, "context-work.mjs"), fix(readFileSync(new URL("../src/work.mjs", import.meta.url), "utf8")));
  writeFileSync(join(dir, "personFirst.mjs"), readFileSync(new URL("../src/personFirst.mjs", import.meta.url), "utf8"));
  for (const file of ["budget.mjs", "heavy-lock.sh", "steers.mjs", "coordinatorLedger.mjs", "workHints.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadSteps.mjs", "threadMessages.mjs", "peopleNote.mjs"]) writeFileSync(join(dir, file), readFileSync(new URL("../src/" + file, import.meta.url), "utf8"));
  writeFileSync(join(dir, "helperPool.mjs"), fix(readFileSync(new URL("../src/helperPool.mjs", import.meta.url), "utf8")));
  writeFileSync(join(dir, "managedHelperNote.mjs"), readFileSync(new URL("../src/managedHelperNote.mjs", import.meta.url), "utf8"));
  writeFileSync(join(dir, "helperMessages.mjs"), readFileSync(new URL("../src/helperMessages.mjs", import.meta.url), "utf8"));
  return { base, dir, fix };
}
const TOKEN = "fixture";

// A claude CLI stand-in: the orchestrator dispatches two groups and quits; each helper behaves as helper-mode says.
const fixture = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const {execFileSync} = require("node:child_process");
const {setTimeout: sleep} = require("node:timers/promises");
const dir = process.env.DIR;
const orchestrator = process.argv[3] === "quitter";
const input = orchestrator ? "" : fs.readFileSync(0, "utf8");
const emit = value => console.log(JSON.stringify(value));
(async () => {
  if (orchestrator) {
    execFileSync("flock", ["-w","5",dir+"/work.lock","node",dir+"/context-work.mjs","dispatch","small","0:v","+","1:v"]);
    for (let i=0;i<100 && fs.readdirSync(dir).filter(f => f.startsWith("started-")).length < 2;i++) await sleep(50);
    emit({type:"result",result:"parent quit"});
    return;
  }
  const group = Number(input.match(/assignments for group (\d+)/)[1]);
  fs.writeFileSync(dir+"/started-"+group, String(process.pid));
  const mode = fs.readFileSync(fs.existsSync(dir+"/helper-mode-"+group) ? dir+"/helper-mode-"+group : dir+"/helper-mode","utf8");
  emit({type:"assistant",message:{content:[{type:"text",text:"working on "+group}]}});
  process.stderr.write("Error: upstream refused, Authorization: Bearer @@TOKEN@@\n");
  if (mode === "hang") { await sleep(60000); return; }
  if (mode === "busy") { for (let i = 0; i < 12; i++) { await sleep(500); emit({type:"assistant",message:{content:[{type:"text",text:"still working "+i}]}}); } emit({type:"result",result:"busy done "+group}); return; }
  if (mode === "silent-tool") { await sleep(3000); emit({type:"result",result:"slow tool done "+group}); return; }
  process.exitCode = 3;
})();
`;

async function runPool(t, mode, seconds, extraEnv = {}, modes = {}) {
  const { base, dir, fix } = sandbox(t);
  writeFileSync(join(base, "claude"), fixture.replace("@@TOKEN@@", TOKEN), { mode: 0o755 });
  const config = JSON.stringify({ mcpServers: { context: { url: "https://test.invalid" } } });
  writeFileSync(dir + "/mcp.json", config);
  writeFileSync(dir + "/prompt.txt", "quitter");
  writeFileSync(dir + "/helper-mode", mode);
  for (const [group, m] of Object.entries(modes)) writeFileSync(dir + "/helper-mode-" + group, m);
  const tasks = ["0", "1"].map((id) => ({ id, version: "v", kind: "doc", note: id + ".md", disposition: "actionable" }));
  writeFileSync(dir + "/tasks.json", JSON.stringify({ view: { tasks }, jobs: {}, forms: {}, urgent: [], helperLimit: 2 }));
  const env = {
    PATH: base + ":" + process.env.PATH, HOME: base, DIR: dir, MODEL: "fixture",
    HELPER_MODELS: JSON.stringify({ small: "fixture-small", medium: "fixture-medium", large: "fixture-large" }),
    UNIFIED_INBOX: "1", INBOX_HELPER_LIMIT: "2", MCP_CONFIG: config, AGENTS: JSON.stringify({ helper: { prompt: "fixture helper" } }),
    ...extraEnv,
  };
  const shell = (script) => promisify(execFile)("bash", ["-c", fix(script)], { env, cwd: base, timeout: 25000 });
  try { await shell(harnesses["claude-code"].command(seconds)); } catch { throw Error("run failed: " + readFileSync(dir + "/err.log", "utf8").slice(-1500)); }
  const result = JSON.parse((await shell(resultCommand()[2])).stdout);
  const stats = JSON.parse(readFileSync(dir + "/helper-stats.json", "utf8"));
  const helper = (group) => JSON.parse(readFileSync(dir + "/helper-" + group + ".json", "utf8"));
  return { result, stats, helper };
}


test("the idle timeout: 900 s by default, set by HELPER_IDLE_TIMEOUT_SECONDS, 0 turns it off", async (t) => {
  const { dir } = sandbox(t);
  const { helperIdleTimeoutMs, HELPER_IDLE_TIMEOUT_SECONDS } = await import(pathToFileURL(join(dir, "helperPool.mjs")).href);
  assert.equal(HELPER_IDLE_TIMEOUT_SECONDS, 900);
  assert.equal(helperIdleTimeoutMs({}), 900000);
  assert.equal(helperIdleTimeoutMs({ HELPER_IDLE_TIMEOUT_SECONDS: "120" }), 120000);
  assert.equal(helperIdleTimeoutMs({ HELPER_IDLE_TIMEOUT_SECONDS: "0" }), 0);
  assert.equal(helperIdleTimeoutMs({ HELPER_IDLE_TIMEOUT_SECONDS: "soon" }), 900000);
});

test("a hung helper that goes silent is killed as idle, and the helper still working finishes",
  { skip: process.platform !== "linux", timeout: 60000 }, async (t) => {
    const began = Date.now();
    // Group 1 hangs silently; group 2 keeps writing output for 6 s, longer than the 2 s idle timeout.
    const { stats, helper } = await runPool(t, "hang", 40, { HELPER_IDLE_TIMEOUT_SECONDS: "2" }, { 2: "busy" });
    const hung = helper(1);
    assert.equal(hung.status, "failed");
    assert.equal(hung.reason, "killed-idle");
    assert.equal(hung.killed, "idle");
    assert.equal(hung.signal, "SIGKILL");
    assert.ok(hung.idleSeconds >= 2, "says how long it was silent: " + hung.idleSeconds);
    assert.equal(hung.report, "working on 1", "what it last said is kept");
    const busy = helper(2);
    assert.equal(busy.status, "done");
    assert.equal(busy.report, "busy done 2");
    assert.ok(Date.now() - began < 30000, "the pool ends well before the run's deadline");
    assert.equal(stats.running, 0);
    assert.equal(stats.failed, 1);
    const failure = stats.failures.find((f) => f.group === 1);
    assert.equal(failure.reason, "killed-idle");
    assert.equal(failure.killed, "idle");
    const counts = helperCounts({ ...stats, limit: 2 });
    assert.equal(counts.failures[0].reason, "killed-idle");
    assert.equal(counts.failures[0].reason, "killed-idle");
  });

test("HELPER_IDLE_TIMEOUT_SECONDS=0 leaves a silent helper to the run's deadline, as before",
  { skip: process.platform !== "linux", timeout: 60000 }, async (t) => {
    const { helper } = await runPool(t, "silent-tool", 30, { HELPER_IDLE_TIMEOUT_SECONDS: "0" });
    for (const group of [1, 2]) assert.equal(helper(group).status, "done");
  });
