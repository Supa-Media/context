// Why helpers fail (SUPA-208): the supervisor keeps each failed helper's exit code or signal, whether it was killed
// at the deadline or on shutdown, whether it reported, and a short scrubbed stderr tail; a run whose every helper
// failed is not reported as healthy. No credentials or model requests.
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
import { errorOf } from "../src/ledger.js";
import { helperCounts, runDiagnostics, errorLines } from "../../../packages/shared/src/botRunErrors.cjs";
import { transcriptMarkdown } from "../../../packages/shared/src/botTranscript.cjs";
// SUPA-317: a fixed box size (Standard-4), so the light-helper count never depends on the machine running the tests.
process.env.BOX_MEMORY_MIB ??= "12288";

process.env.WORK_HELPERS_HOLD_MS = "0";

const local = (base, dir) => (s) =>
  s.replaceAll("/tmp/botrun", dir)
    .replaceAll("/usr/local/lib/context-work.mjs", dir + "/context-work.mjs")
    .replaceAll("/usr/local/lib/helperPool.mjs", dir + "/helperPool.mjs")
    .replaceAll("/tmp/agy-private", base + "/private");

function sandbox(t) {
  const base = mkdtempSync(join(tmpdir(), "helper-diag-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, "run");
  mkdirSync(dir);
  const fix = local(base, dir);
  writeFileSync(join(dir, "context-work.mjs"), fix(readFileSync(new URL("../src/work.mjs", import.meta.url), "utf8")));
  writeFileSync(join(dir, "personFirst.mjs"), readFileSync(new URL("../src/personFirst.mjs", import.meta.url), "utf8"));
  // SUPA-317: work.mjs counts light helpers through budget.mjs and the box's lock script, installed beside it.
  for (const file of ["budget.mjs", "worktrees.mjs", "helperWorktrees.cjs", "heavy-lock.sh", "steers.mjs", "coordinatorLedger.mjs", "keepBusy.mjs", "blockers.mjs", "workHints.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadMore.mjs", "codexUsage.mjs", "threadSteps.mjs", "waits.mjs", "threadWaits.mjs", "threadMessages.mjs", "peopleNote.mjs"]) writeFileSync(join(dir, file), readFileSync(new URL("../src/" + file, import.meta.url), "utf8"));
  writeFileSync(join(dir, "helperPool.mjs"), fix(readFileSync(new URL("../src/helperPool.mjs", import.meta.url), "utf8")));
  writeFileSync(join(dir, "managedHelperNote.mjs"), readFileSync(new URL("../src/managedHelperNote.mjs", import.meta.url), "utf8"));
  writeFileSync(join(dir, "helperMessages.mjs"), readFileSync(new URL("../src/helperMessages.mjs", import.meta.url), "utf8"));
  return { base, dir, fix };
}

// The pool's pure parts, loaded from a copy beside its work script exactly as the container lays them out.
async function pool(t) {
  const { dir } = sandbox(t);
  return import(pathToFileURL(join(dir, "helperPool.mjs")).href);
}

test("the box writes helper notes only when the runner says so", async (t) => {
  const { dir } = sandbox(t);
  writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { context: { url: "https://test.invalid" } } }));
  const { notesOf } = await import(pathToFileURL(join(dir, "helperPool.mjs")).href);
  const env = { HELPER_NOTES_CARD: "bots/example/forge/about.md", INBOX_BOT: "forge" };
  assert.equal(notesOf(dir, env), null);
  assert.equal(notesOf(dir, { ...env, HELPER_NOTES: "0" }), null);
  assert.ok(notesOf(dir, { ...env, HELPER_NOTES: "1" }));
});

const TOKEN = "sk-ant-api03-" + "Zx9".repeat(12);
const GITHUB = "ghp_" + "a1B2".repeat(8);

test("stderr tail is scrubbed of secrets, flattened and bounded to its last characters", async (t) => {
  const { stderrTail, STDERR_TAIL } = await pool(t);
  const text = "x".repeat(2000) + "\nAuthorization: Bearer " + TOKEN + "\npassword=hunter22 token: " + GITHUB + "\n\x1b[31mError: boom\x1b[0m\n";
  const tail = stderrTail(text);
  assert.ok(tail.length <= STDERR_TAIL);
  assert.ok(tail.endsWith("Error: boom"), tail);
  assert.ok(!tail.includes(TOKEN) && !tail.includes("Zx9Zx9") && !tail.includes(GITHUB) && !tail.includes("hunter22"), tail);
  assert.ok(!/[\n\x1b]/.test(tail));
  assert.match(tail, /\[redacted\]/);
  assert.equal(stderrTail(""), "");
});

test("each way a helper ends is recorded with its exit code, signal and kill reason", async (t) => {
  const { helperOutcome } = await pool(t);
  assert.deepEqual(helperOutcome({ code: 0, sawResult: true, report: "done it" }), { status: "done", report: "done it" });
  const exit = helperOutcome({ code: 3, stderr: "fatal " + TOKEN });
  assert.equal(exit.status, "failed");
  assert.equal(exit.reason, "exit");
  assert.equal(exit.exit, 3);
  assert.equal(exit.signal, null);
  assert.equal(exit.killed, null);
  assert.equal(exit.reported, false);
  assert.ok(exit.stderr.startsWith("fatal") && !exit.stderr.includes(TOKEN));
  const signal = helperOutcome({ code: null, signal: "SIGSEGV" });
  assert.equal(signal.reason, "signal");
  assert.equal(signal.signal, "SIGSEGV");
  assert.equal(signal.exit, null);
  // A helper the supervisor itself killed says so, even though it also died of a signal.
  const deadline = helperOutcome({ code: null, signal: "SIGKILL", killed: "deadline", report: "half way" });
  assert.equal(deadline.reason, "killed-deadline");
  assert.equal(deadline.killed, "deadline");
  assert.equal(deadline.report, "half way");
  assert.equal(helperOutcome({ code: null, signal: "SIGKILL", killed: "shutdown" }).reason, "killed-shutdown");
  assert.equal(helperOutcome({ code: 0, sawResult: true, isError: true, subtype: "error_max_turns" }).reason, "max-turns");
  assert.equal(helperOutcome({ code: 0, sawResult: true, isError: true }).reason, "error");
  const empty = helperOutcome({ code: 0, sawResult: true, report: "  " });
  assert.equal(empty.reason, "empty-report");
  assert.equal(empty.reported, true);
  assert.equal(empty.reportChars, 0);
  assert.equal(helperOutcome({ code: 0 }).reason, "no-result");
  assert.equal(helperOutcome({ code: 127, spawnError: true }).reason, "spawn");
});

test("a run whose every helper failed is flagged, never counted as healthy", async (t) => {
  const { allHelpersFailed } = await pool(t);
  assert.equal(allHelpersFailed({ started: 6, failed: 6 }), true);
  assert.equal(allHelpersFailed({ started: 6, failed: 5 }), false);
  assert.equal(allHelpersFailed({ started: 0, failed: 0 }), false);
  const helpers = helperCounts({ limit: 6, started: 6, running: 0, peak: 6, failed: 6,
    failures: [{ group: 1, model: "claude-opus-5-5", reason: "exit", exit: 1, reported: false, reportChars: 0, stderr: "boom" },
      { reason: "not-a-reason", stderr: "dropped" }] });
  assert.equal(helpers.allFailed, true);
  assert.deepEqual(helpers.failures, [{ reason: "exit", group: 1, model: "claude-opus-5-5", exit: 1, reported: false, reportChars: 0, stderr: "boom" }]);
  const diagnostics = runDiagnostics({ helpers: { limit: 6, started: 6, running: 0, peak: 6, failed: 6 }, modelExit: 0 });
  assert.equal(diagnostics.helpersAllFailed, true);
  assert.match(errorLines({ exit: 0, diagnostics }).join("\n"), /Every helper failed \(6 of 6\)/);
  assert.equal(runDiagnostics({ helpers: { limit: 6, started: 6, running: 0, peak: 6, failed: 2 } }).helpersAllFailed, undefined);
  // The bot's status: a clean exit with all helpers failed is an error, so it counts toward the health alert.
  assert.match(errorOf(0, { modelExit: 0, helpers: [6, 6, 6] }), /Every helper failed/);
  assert.match(errorOf(0, { helpersAllFailed: true }), /Every helper failed/);
  assert.equal(errorOf(0, { modelExit: 0, helpers: [6, 6, 2] }), null);
  assert.equal(errorOf(0, { modelExit: 0, helpers: [0, 0, 0] }), null);
});

test("the session note lists why each helper failed, scrubbed again", () => {
  const note = transcriptMarkdown({ botName: "Workhorse", harness: "claude-code", model: "m", startedAt: 0, endedAt: 60000, exit: 0, asks: [], events: [],
    diagnostics: { modelExit: 0, helpers: { limit: 6, started: 1, running: 0, peak: 1, failed: 1,
      failures: [{ group: 2, model: "claude-opus-5-5", reason: "killed-deadline", killed: "deadline", signal: "SIGKILL", reported: false, reportChars: 0, stderr: "lost " + TOKEN }] } } });
  assert.match(note, /## Helper failures/);
  assert.match(note, /Helper 2 \(claude-opus-5-5\): stopped at the run's deadline, SIGKILL, no result line, 0 report chars\. stderr: lost/);
  assert.match(note, /Every helper failed \(1 of 1\)/);
  assert.ok(!note.includes(TOKEN));
});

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
  const mode = fs.readFileSync(dir+"/helper-mode","utf8");
  emit({type:"assistant",message:{content:[{type:"text",text:"working on "+group}]}});
  process.stderr.write("Error: upstream refused, Authorization: Bearer @@TOKEN@@\n");
  if (mode === "hang") { await sleep(60000); return; }
  process.exitCode = 3;
})();
`;

async function runPool(t, mode, seconds) {
  const { base, dir, fix } = sandbox(t);
  writeFileSync(join(base, "claude"), fixture.replace("@@TOKEN@@", TOKEN), { mode: 0o755 });
  const config = JSON.stringify({ mcpServers: { context: { url: "https://test.invalid" } } });
  writeFileSync(dir + "/mcp.json", config);
  writeFileSync(dir + "/prompt.txt", "quitter");
  writeFileSync(dir + "/helper-mode", mode);
  const tasks = ["0", "1"].map((id) => ({ id, version: "v", kind: "doc", note: id + ".md", disposition: "actionable" }));
  writeFileSync(dir + "/tasks.json", JSON.stringify({ view: { tasks }, jobs: {}, forms: {}, urgent: [], helperLimit: 2 }));
  const env = {
    PATH: base + ":" + process.env.PATH, HOME: base, DIR: dir, MODEL: "fixture",
    HELPER_MODELS: JSON.stringify({ small: "fixture-small", medium: "fixture-medium", large: "fixture-large" }),
    UNIFIED_INBOX: "1", INBOX_HELPER_LIMIT: "2", MCP_CONFIG: config, AGENTS: JSON.stringify({ helper: { prompt: "fixture helper" } }),
  };
  const shell = (script) => promisify(execFile)("bash", ["-c", fix(script)], { env, cwd: base, timeout: 25000 });
  try { await shell(harnesses["claude-code"].command(seconds)); } catch { throw Error("run failed: " + readFileSync(dir + "/err.log", "utf8").slice(-1500)); }
  const result = JSON.parse((await shell(resultCommand()[2])).stdout);
  const stats = JSON.parse(readFileSync(dir + "/helper-stats.json", "utf8"));
  const helper = (group) => JSON.parse(readFileSync(dir + "/helper-" + group + ".json", "utf8"));
  return { result, stats, helper };
}

test("helpers that crash record their exit code and scrubbed stderr, and the run is flagged all-failed",
  { skip: process.platform !== "linux", timeout: 30000 }, async (t) => {
    const { result, stats, helper } = await runPool(t, "crash", 20);
    for (const group of [1, 2]) {
      const outcome = helper(group);
      assert.equal(outcome.status, "failed");
      assert.equal(outcome.reason, "exit");
      assert.equal(outcome.exit, 3);
      assert.equal(outcome.killed, null);
      assert.equal(outcome.reported, false);
      // What the helper last said still reaches the orchestrator.
      assert.equal(outcome.report, "working on " + group);
      assert.match(outcome.stderr, /^Error: upstream refused, Authorization: .*\[redacted\]$/);
      assert.ok(!outcome.stderr.includes(TOKEN));
    }
    assert.equal(stats.started, 2);
    assert.equal(stats.failed, 2);
    assert.equal(stats.allFailed, true);
    assert.deepEqual(stats.failures.map((f) => [f.group, f.model, f.reason, f.exit, "report" in f]).sort(),
      [[1, "fixture-small", "exit", 3, false], [2, "fixture-medium", "exit", 3, false]]);
    assert.deepEqual(result.helpers, [2, 2, 2]);
    assert.equal(result.helpersAllFailed, true);
    assert.equal(result.modelExit, 0);
    assert.match(errorOf(0, result), /Every helper failed/);
    // The runner's sample of the stats keeps the reasons for the log line and the note.
    const counts = helperCounts({ ...stats, limit: 2 });
    assert.equal(counts.allFailed, true);
    assert.equal(counts.failures.length, 2);
    assert.ok(counts.failures.every((f) => f.reason === "exit" && f.exit === 3 && !f.stderr.includes(TOKEN)));
  });

test("helpers still running at the run's deadline are recorded as killed by the deadline, not as crashes",
  { skip: process.platform !== "linux", timeout: 30000 }, async (t) => {
    const { stats, helper } = await runPool(t, "hang", 3);
    for (const group of [1, 2]) {
      const outcome = helper(group);
      assert.equal(outcome.status, "failed");
      assert.equal(outcome.reason, "killed-deadline");
      assert.equal(outcome.killed, "deadline");
      assert.equal(outcome.signal, "SIGKILL");
      assert.equal(outcome.report, "working on " + group);
    }
    assert.equal(stats.running, 0);
    assert.equal(stats.allFailed, true);
  });

test("a ledger read that throws skips a pass and never stops the running helpers", { skip: process.platform !== "linux", timeout: 20000 }, async (t) => {
  const { dir } = sandbox(t);
  const { supervise } = await import(pathToFileURL(join(dir, "helperPool.mjs")).href);
  process.env.AGENTS = JSON.stringify({ helper: { prompt: "fixture helper" } });
  delete process.env.POOL_DEADLINE_MS;
  let reads = 0;
  const snapshot = () => {
    reads++;
    // Workhorse, 2026-12-17: an unreadable ledger mid-run ended the pool and killed every helper.
    if (reads === 1 || reads === 3) throw new SyntaxError("Unexpected end of JSON input");
    return new Map([[1, [{ id: "a", claim: "a:v" }]]]);
  };
  const helper = `node -e 'setTimeout(()=>{console.log(JSON.stringify({type:"result",result:"verified a"}));require("fs").writeFileSync(${JSON.stringify(dir)}+"/model-exit","0")},600)'`;
  await supervise(dir, snapshot, helper, 2);
  const stats = JSON.parse(readFileSync(join(dir, "helper-stats.json"), "utf8"));
  assert.equal(stats.started, 1);
  assert.equal(stats.failed, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, "helper-1.json"), "utf8")).status, "done");
  assert.ok(stats.snapshotErrors >= 1);
  assert.equal(stats.snapshotError, "SyntaxError");
  const { ledgerErrors } = await import("../src/progress.js");
  assert.deepEqual(ledgerErrors(stats), { snapshotErrors: stats.snapshotErrors, snapshotError: "SyntaxError" });
  assert.deepEqual(ledgerErrors({ snapshotErrors: 2, snapshotError: "bad name!" }), { snapshotErrors: 2 });
  assert.deepEqual(ledgerErrors({ snapshotErrors: -1 }), {});
});

// SUPA-241: each run's session note says how much memory the box and its largest helper used, from numbers only.
test("the result reads the box's cgroup peak, limit and out-of-memory kills, and the largest helper",
  { skip: process.platform !== "linux" }, async (t) => {
  const { base, dir, fix } = sandbox(t);
  const cgroup = join(base, "cgroup");
  mkdirSync(cgroup);
  writeFileSync(join(cgroup, "memory.peak"), "1788456960\n");
  writeFileSync(join(cgroup, "memory.max"), "4294967296\n");
  writeFileSync(join(cgroup, "memory.events"), "low 0\nhigh 0\nmax 3\noom 1\noom_kill 2\noom_group_kill 0\n");
  writeFileSync(join(dir, "helper-stats.json"), JSON.stringify({ started: 4, peak: 4, failed: 0, helperRssPeakKiB: 750000 }));
  const run = async (folder) => JSON.parse((await promisify(execFile)("bash", ["-c", fix(resultCommand(folder)[2])], { cwd: base })).stdout);
  const result = await run(cgroup);
  assert.deepEqual(result.memory, { peak: 1788456960, max: 4294967296, oomKills: 2, helperPeak: 768000000 });
  // What the pool named is carried with the counts.
  const oomVictims = [{ name: "node", inHelper: true, program: "expo/cli", parent: "pnpm", helper: 3 }];
  writeFileSync(join(dir, "helper-stats.json"), JSON.stringify({ started: 4, peak: 4, failed: 0, helperRssPeakKiB: 750000, oomVictims }));
  assert.deepEqual((await run(cgroup)).memory.oomVictims, oomVictims);
  // An unlimited box says "max"; a box without cgroup files and no helper reading reports no memory at all.
  writeFileSync(join(cgroup, "memory.max"), "max\n");
  assert.equal((await run(cgroup)).memory.max, undefined);
  writeFileSync(join(dir, "helper-stats.json"), JSON.stringify({ started: 0, peak: 0, failed: 0 }));
  assert.equal((await run(join(base, "none"))).memory, undefined);
});

test("the session note carries the run's memory as a line and as bytes in its front matter", () => {
  const diagnostics = runDiagnostics({ memory: { peak: 1788456960, max: 4294967296, oomKills: 0, helperPeak: 768000000, extra: "x" } });
  assert.deepEqual(diagnostics.memory, { peak: 1788456960, max: 4294967296, helperPeak: 768000000, oomKills: 0 });
  assert.equal(runDiagnostics({ memory: { peak: "1e9", max: -1, oomKills: 1.5 } }).memory, undefined);
  const note = transcriptMarkdown({ botName: "Worker", harness: "claude-code", model: "m", startedAt: 0, endedAt: 60000, exit: 0, diagnostics, asks: [], events: [] });
  assert.match(note, /^memory_peak: 1788456960$/m);
  assert.match(note, /^helper_memory_peak: 768000000$/m);
  assert.match(note, /Memory: The box peaked at 1\.67 GiB of 4\.00 GiB \(cache included\)\. The largest helper, with its tools, used 0\.72 GiB\. No out-of-memory kills\./);
  const killed = transcriptMarkdown({ botName: "Worker", startedAt: 0, exit: 0, diagnostics: { memory: { oomKills: 1, max: 4294967296 } }, asks: [], events: [] });
  assert.match(killed, /Memory: The box has 4\.00 GiB\. 1 out-of-memory kill\./);
  assert.match(killed, /1 out-of-memory kill\. The kernel log did not name the killed process\./);
  const named = transcriptMarkdown({ botName: "Worker", startedAt: 0, exit: 0, diagnostics: { memory: { oomKills: 2, oomKilled: ["claude", "tsc", "bad name!"] } }, asks: [], events: [] });
  assert.match(named, /2 out-of-memory kills\. Killed: claude \(no match\), tsc \(no match\)\./);
  assert.doesNotMatch(killed, /memory_peak/);
  // A forged front-matter value never reaches the note.
  const forged = transcriptMarkdown({ botName: "Worker", startedAt: 0, exit: 0, diagnostics: { memory: { peak: "1\nkind: other" } }, asks: [], events: [] });
  assert.doesNotMatch(forged, /kind: other|Memory:/);
});

// Workhorse, 2026-12-19: helpers still running at the 2-hour stop were SIGKILLed with the orchestrator, so neither saved
// a result. The pool now stops them at POOL_DEADLINE_MS, before the model's stop, with their last report kept.
test("a helper still running at the pool deadline is stopped while the model runs, and its last report is kept",
  { skip: process.platform !== "linux", timeout: 20000 }, async (t) => {
    const { dir } = sandbox(t);
    const { supervise } = await import(pathToFileURL(join(dir, "helperPool.mjs")).href);
    process.env.AGENTS = JSON.stringify({ helper: { prompt: "fixture helper" } });
    process.env.POOL_DEADLINE_MS = String(Date.now() + 1500);
    t.after(() => { delete process.env.POOL_DEADLINE_MS; });
    // Group 2 is dispatched after the deadline: the pool must not start it.
    const snapshot = () => new Map([[1, [{ id: "a", claim: "a:v" }]], ...(Date.now() >= Number(process.env.POOL_DEADLINE_MS) ? [[2, [{ id: "b", claim: "b:v" }]]] : [])]);
    // The model reads the stopped helper's result, then ends its turn.
    let ending;
    const watch = setInterval(() => {
      if (ending || !existsSync(join(dir, "helper-1.json"))) return;
      clearInterval(watch);
      ending = setTimeout(() => writeFileSync(join(dir, "model-exit"), "0"), 600);
    }, 100);
    t.after(() => { clearInterval(watch); clearTimeout(ending); });
    const line = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "working on a" }] } });
    const helper = `node -e 'console.log(${JSON.stringify(line)});setInterval(()=>{},1000)'`;
    const started = Date.now();
    await supervise(dir, snapshot, helper, 2);
    const outcome = JSON.parse(readFileSync(join(dir, "helper-1.json"), "utf8"));
    assert.equal(outcome.status, "failed");
    assert.equal(outcome.killed, "deadline");
    assert.equal(outcome.report, "working on a");
    assert.equal(existsSync(join(dir, "helper-2.json")), false);
    assert.ok(Date.now() - started < 10000);
    const stats = JSON.parse(readFileSync(join(dir, "helper-stats.json"), "utf8"));
    assert.equal(stats.started, 1);
  });

test("the harness stops helpers 5 minutes before the model's 2-hour stop, and a tenth of a short run before it", () => {
  for (const id of ["claude-code", "codex", "antigravity"]) {
    assert.match(harnesses[id].command(7200), /export POOL_DEADLINE_MS=\$\(\( \(\$\(date \+%s\) \+ 7200 - 300\) \* 1000 \)\)/);
    assert.match(harnesses[id].command(7200), /timeout --kill-after=30 7200 /);
  }
  assert.match(harnesses["claude-code"].command(20), /POOL_DEADLINE_MS=\$\(\( \(\$\(date \+%s\) \+ 20 - 2\) \* 1000/);
});

test("worktree telemetry keeps only bounded lifecycle values across repeated reads", () => {
  const sample = { limit: 2, started: 2, running: 0, peak: 2, failed: 1, details: [
    { group: 1, worktreeCwd: "group", worktreeCleanup: "failed" },
    { group: 2, worktreeCwd: "/private/path", worktreeCleanup: "raw command output" },
  ] };
  const result = helperCounts(helperCounts(sample));
  assert.deepEqual(result.details, [sample.details[0], { group: 2 }]);
});

test("cleanup transcripts keep refusal codes without disclosing private repository names", () => {
  const cleanup = { repo: "private-project-fox", check: "locked", repoIndex: 0 };
  const failure = { group: 1, reason: "worktree", detail: "worktree-cleanup", cleanup };
  const helpers = { limit: 1, started: 1, running: 0, peak: 1, failed: 1, failures: [failure] };
  const note = transcriptMarkdown({ botName: "Worker", harness: "claude-code", model: "m", startedAt: 0, endedAt: 60000,
    exit: 0, asks: [], events: [], diagnostics: { modelExit: 0, helpers } });
  assert.match(note, /worktree-cleanup: locked/);
  assert.doesNotMatch(note, /private-project-fox/);
  assert.deepEqual(helperCounts(helpers).failures[0].cleanup, { repoIndex: 0, check: "locked" });
});

test("a cache stop in a failed CLI's stderr gives its coordinator a recovery note without raw diagnostics", async t => {
  const { helperOutcome } = await pool(t);
  const stderr = "403 box_cache_stop: extra details";
  const stop = helperOutcome({ code: 1, stderr, report: "saved edits" });
  assert.equal(stop.reason, "cache-stop");
  assert.match(stop.report, /smaller context.*saved edits/s);
  assert.doesNotMatch(stop.report, /extra details/);
  assert.equal(helperOutcome({ code: 0, sawResult: true, report: "box_cache_stop" }).status, "done");
});
