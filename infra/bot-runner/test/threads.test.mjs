// A bot's threads (SUPA-325, lane E): the file its coordinator and the runner's signals read, each thread's checklist,
// its own memory limit, and a stop from the coordinator. The pool here is the real one, with real processes.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { commandWords, openedPull, processTable, readThread, threadBoard, threadMemoryLimit, threadName, threadProcesses } from "../src/threads.mjs";
import { applySteps, readSteps } from "../src/threadSteps.mjs";
import { orchestrationEnv, runEnvOf } from "../src/scripts.js";
import { harnesses } from "../src/harnesses.js";
import { helperCounts } from "../../../packages/shared/src/botRunErrors.cjs";

// Every fixture process ends by itself within 30 s, so a failing case leaves nothing running.
const linux = { skip: process.platform !== "linux", timeout: 40000 };
const STEPS = fileURLToPath(new URL("../src/threadSteps.mjs", import.meta.url));
const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "threads-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const threadsIn = (dir) => JSON.parse(readFileSync(join(dir, "threads.json"), "utf8")).threads;

test("a thread is named by its coordinator, else by its note's path and step, never by the assignment's text", () => {
  assert.equal(threadName([{ name: "Fix card\nlookup", note: "a.md" }]), "Fix card lookup");
  assert.equal(threadName([{ note: "projects/card-lookup/about.md", step: "code", text: "private words" }]), "Card lookup (code)");
  assert.equal(threadName([{ note: "bots/o/example/mail/sam.md" }]), "Sam");
  assert.equal(threadName([{ note: "../secret\nwords", text: "private words" }]), "Managed work");
});

test("only a command that opens a pull request gives a thread its pull request", () => {
  const url = "https://github.com/acme/app/pull/12\n";
  assert.equal(openedPull("cd app && gh pr create --draft --title x", "Creating\n" + url), "acme/app#12");
  assert.equal(openedPull("gh api repos/acme/app/pulls -f title=x -f head=y", JSON.stringify({ html_url: url.trim() })), "acme/app#12");
  assert.equal(openedPull("gh api repos/acme/app/pulls", url), null, "a list");
  assert.equal(openedPull("gh api repos/acme/app/pulls/12/comments -f body=x", url), null, "a comment");
  assert.equal(openedPull("gh pr view 12", url), null);
  assert.equal(openedPull("gh pr create", "failed"), null);
});

test("threads.json: an ended thread stays with its final state", (t) => {
  const dir = folder(t);
  let at = 1000;
  const board = threadBoard(dir, () => at);
  assert.deepEqual(threadsIn(dir), []);
  const add = (group) => board.add({ group, model: "m", tasks: [{ note: "projects/x/about.md" }] });
  const [done, review, waiting, failed] = [1, 2, 3, 4].map(add);
  assert.deepEqual(threadsIn(dir)[0], { id: "t-1", name: "X", task: "projects/x/about.md", state: "working", model: "m", startedAt: 1000, lastProgressAt: 1000, endedAt: null, pr: null, steps: [] });
  at = 2000;
  done.progress();
  done.finish({ status: "done" });
  review.opened("acme/app#12");
  review.finish({ status: "done" });
  waiting.report({ steps: [], state: "waiting" });
  waiting.finish({ status: "done" });
  failed.report({ steps: [], state: "waiting" });
  failed.finish({ status: "failed", reason: "killed-idle", stderr: "private words" });
  failed.report({ steps: [], state: "working" });
  board.flush();
  assert.deepEqual(threadsIn(dir).map((row) => [row.state, row.endedAt, row.pr, row.reason]),
    [["done", 2000, null, undefined], ["review", 2000, "acme/app#12", undefined], ["waiting", 2000, null, undefined], ["failed", 2000, null, "killed-idle"]]);
  assert.equal(threadsIn(dir)[0].lastProgressAt, 2000);
  assert.ok(!readFileSync(join(dir, "threads.json"), "utf8").includes("private words"));
  assert.ok(!existsSync(join(dir, "threads.json.tmp")));
});

test("the checklist: one step is under way, ticks survive a changed plan, and bad input changes nothing", () => {
  const set = applySteps({ steps: [], state: "working" }, ["set", "Read", " Write\nit ", "x".repeat(100)]);
  assert.deepEqual(set.steps, [{ text: "Read", state: "doing" }, { text: "Write it", state: "todo" }, { text: "x".repeat(80), state: "todo" }]);
  const done = applySteps(set, ["done", "1"]);
  assert.deepEqual(done.steps.map((step) => step.state), ["done", "doing", "todo"]);
  assert.deepEqual(applySteps(done, ["set", "Read", "Test"]).steps.map((step) => step.state), ["done", "doing"]);
  assert.equal(applySteps(done, ["waiting"]).state, "waiting");
  assert.throws(() => applySteps(done, ["done", "4"]), /1 to 3/);
  assert.throws(() => applySteps(done, ["set", ...Array(13).fill("a")]), /1 to 12/);
  assert.throws(() => applySteps(done, ["finish"]), /Use:/);
});

test("the thread-steps command writes its own thread's list and refuses an id that is a path", (t) => {
  const dir = folder(t);
  const run = (...args) => execFileSync(process.execPath, [STEPS, ...args], { encoding: "utf8", stdio: "pipe", env: { ...process.env, HELPER_RUN_DIR: dir } });
  assert.match(run("3", "set", "Read the brief", "Write the fix"), /1\. \[doing\] Read the brief/);
  run("3", "done", "1");
  assert.deepEqual(readSteps(dir, 3).steps.map((step) => step.state), ["done", "doing"]);
  assert.deepEqual(readSteps(dir, 4), { steps: [], state: "working" });
  assert.throws(() => run("../3", "waiting"));
  writeFileSync(join(dir, "thread-steps", "5.json"), JSON.stringify({ steps: [{ text: "ok", state: "sideways" }, null, { text: "a\u0007b", state: "todo" }], state: "x" }));
  assert.deepEqual(readSteps(dir, 5), { steps: [{ text: "a b", state: "todo" }], state: "working" });
});

function fakeProc(t, rows) {
  const proc = folder(t);
  for (const [pid, ppid, group, rss, anon, ticks = 0, name = "node"] of rows) {
    mkdirSync(join(proc, String(pid)));
    // A command name with spaces and a parenthesis must not shift the fields.
    writeFileSync(join(proc, String(pid), "stat"), `${pid} (${name}) S ${ppid} ${group} ${group} 0 -1 0 0 0 0 0 ${ticks} 0 0 0`);
    writeFileSync(join(proc, String(pid), "status"), `Name:\t${name}\nVmHWM:\t 999999 kB\nVmRSS:\t ${rss} kB\n${anon === null ? "" : `RssAnon:\t ${anon} kB\nRssShmem:\t 1 kB\n`}`);
  }
  mkdirSync(join(proc, "self"));
  return processTable(proc);
}

test("a thread's processes are its session, the commands it runs in groups of their own, and their orphans", (t) => {
  const rows = [
    [100, 1, 100, 200, 100, 10], [101, 100, 101, 5000, 4000, 100, "bash (a) b"], [102, 101, 101, 300, null],
    [200, 1, 200, 200, 100], [300, 1, 300, 9000, 9000],
  ];
  const watch = { groups: new Set() };
  const first = readThread(fakeProc(t, rows), watch, 100, 0);
  assert.deepEqual([first.rss, first.own, first.busy], [5500, 101 + 4001 + 300, false]);
  // 101 died and left 102 behind: still this thread's, and nobody else's process is.
  const orphaned = fakeProc(t, [[100, 1, 100, 200, 100, 12], [102, 1, 101, 300, null, 90], ...rows.slice(3)]);
  assert.deepEqual([...threadProcesses(orphaned, 100, watch.groups)].sort(), [100, 102]);
  assert.equal(readThread(orphaned, watch, 100, 5000).busy, true, "a silent build that uses the CPU is progress");
  assert.equal(readThread(orphaned, watch, 100, 10000).busy, false);
  // Its groups are forgotten once empty, so a number used again is not this thread's.
  threadProcesses(fakeProc(t, rows.slice(3)), 100, watch.groups);
  assert.equal(threadProcesses(fakeProc(t, [[101, 1, 101, 1, 1]]), 100, watch.groups).size, 0);
});

test("the memory limit fits the box beside the coordinator, and can be turned off", (t) => {
  const none = { meminfo: "/missing", cgroup: "/missing" };
  assert.equal(threadMemoryLimit({ BOX_MEMORY_MIB: "4096" }, none), 2560);
  // The app's typecheck (4.4 GiB) and its session fit on the box a builder gets.
  assert.equal(threadMemoryLimit({ BOX_MEMORY_MIB: "7900" }, none), 6144);
  assert.equal(threadMemoryLimit({ BOX_MEMORY_MIB: "12288" }, none), 6144);
  assert.equal(threadMemoryLimit({}, none), 6144);
  assert.equal(threadMemoryLimit({ HELPER_MEMORY_LIMIT: "0", BOX_MEMORY_MIB: "12288" }, none), 0);
  assert.equal(threadMemoryLimit({ HELPER_HARNESS: "antigravity" }, none), 0);
  const dir = folder(t);
  writeFileSync(join(dir, "meminfo"), "MemTotal:       12000000 kB\n");
  writeFileSync(join(dir, "max"), String(4096 * 1048576) + "\n");
  assert.equal(threadMemoryLimit({}, { meminfo: join(dir, "meminfo"), cgroup: join(dir, "max") }), 2560);
});

test("a process is named by its command, not by the shell or program that carries it", () => {
  assert.equal(commandWords(["/usr/bin/node", "--max-old-space-size=6144", "/w/node_modules/typescript/bin/tsc", "--noEmit", ""]), "tsc --noEmit");
  assert.equal(commandWords(["node", "/usr/local/bin/pnpm", "precheck"]), "pnpm precheck");
  assert.equal(commandWords(["bash", "scripts/local-check.sh"]), "bash scripts/local-check.sh");
  assert.equal(commandWords(["/bin/bash", "-c", "source /x && pnpm test"]), null);
  assert.equal(commandWords(["/bin/bash", "/usr/local/bin/pnpm", "precheck"]), null, "the build lock's own shell");
  assert.equal(commandWords(["node", "-e", "a whole script"]), "node script");
  assert.equal(commandWords([]), null);
  assert.ok(commandWords(["jest", "a".repeat(500)]).length < 110);
});

test("notes and the memory limit are on by default, each with its own switch on the runner Worker", () => {
  const env = (run, worker) => runEnvOf(run, orchestrationEnv(harnesses["claude-code"], { bot: "example" }, run, true), worker);
  assert.equal(env({}, {}).HELPER_NOTES, "1");
  assert.equal(env({ helperNotes: false }, {}).HELPER_NOTES, "0");
  assert.equal(env({ helperNotes: true }, { HELPER_NOTES: "0" }).HELPER_NOTES, "0");
  assert.equal(env({}, {}).HELPER_MEMORY_LIMIT, "1");
  assert.equal(env({}, { HELPER_MEMORY_LIMIT: "off" }).HELPER_MEMORY_LIMIT, "0");
});

// The pool with one script per group; each script is a helper that prints what Claude Code would.
async function pool(t, scripts, { limitMiB = 0, during = async () => {}, change = {} } = {}) {
  const dir = folder(t);
  for (const file of ["helperPool.mjs", "worktrees.mjs", "helperWorktrees.cjs", "managedHelperNote.mjs", "helperMessages.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadMore.mjs", "codexUsage.mjs", "threadSteps.mjs", "waits.mjs", "threadWaits.mjs", "threadMessages.mjs", "peopleNote.mjs", "personFirst.mjs", "steers.mjs", "coordinatorLedger.mjs", "keepBusy.mjs", "blockers.mjs", "workHints.mjs", "budget.mjs", "heavy-lock.sh"])
    writeFileSync(join(dir, file), readFileSync(new URL("../src/" + file, import.meta.url)));
  for (const [file, [from, to]] of Object.entries(change)) {
    const text = readFileSync(join(dir, file), "utf8");
    assert.ok(text.includes(from), file);
    writeFileSync(join(dir, file), text.replace(from, () => to.replace("DIR", dir)));
  }
  writeFileSync(join(dir, "context-work.mjs"), readFileSync(new URL("../src/work.mjs", import.meta.url)));
  Object.entries(scripts).forEach(([group, script]) => writeFileSync(join(dir, `script-${group}.cjs`), script));
  writeFileSync(join(dir, "helper.cjs"), `const input = require("fs").readFileSync(0, "utf8");
    global.group = /assignments for group (\\d+)/.exec(input)[1]; global.input = input; global.dir = ${JSON.stringify(dir)};
    global.emit = (value) => console.log(JSON.stringify(value));
    global.steps = (...args) => require("child_process").execFileSync(process.execPath, [dir + "/threadSteps.mjs", group, ...args], { env: { ...process.env, HELPER_RUN_DIR: dir } });
    require(dir + "/script-" + group + ".cjs");`);
  process.env.AGENTS = JSON.stringify({ helper: { prompt: "fixture helper" } });
  delete process.env.POOL_DEADLINE_MS;
  const { supervise } = await import(pathToFileURL(join(dir, "helperPool.mjs")).href);
  const groups = new Map(Object.keys(scripts).map((group) => [Number(group), [{ note: `projects/p${group}/about.md`, claim: group + ":v" }]]));
  const running = supervise(dir, () => {
    if ([...groups.keys()].every((group) => existsSync(join(dir, `helper-${group}.json`)))) writeFileSync(join(dir, "model-exit"), "0");
    return groups;
  }, `${JSON.stringify(process.execPath)} ${JSON.stringify(join(dir, "helper.cjs"))}`, 4, null, limitMiB);
  await during(dir);
  await running;
  return { dir, threads: threadsIn(dir), result: (group) => JSON.parse(readFileSync(join(dir, `helper-${group}.json`), "utf8")) };
}
const until = async (check) => {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 50)); }
  throw Error("never happened");
};
const alive = (pid) => { try { process.kill(pid, 0); return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };

test("the pool writes each thread's checklist, pull request and end", linux, async (t) => {
  const { threads } = await pool(t, {
    1: `if (!input.includes("thread-steps 1 set")) process.exit(9);
      steps("set", "Write the fix, token=hunter2222", "Open the pull request"); steps("done", "1", "2");
      emit({ type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "Bash", input: { command: "gh pr create --fill" } }] } });
      emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: "https://github.com/acme/app/pull/7" }] } });
      emit({ type: "result", result: "opened it" });`,
    2: `steps("waiting"); emit({ type: "result", result: "needs an answer" });`,
    3: `process.exit(3);`,
  });
  assert.deepEqual(threads.map((row) => [row.id, row.state, row.pr]).sort(), [["t-1", "review", "acme/app#7"], ["t-2", "waiting", null], ["t-3", "failed", null]]);
  const first = threads.find((row) => row.id === "t-1");
  assert.deepEqual(first.steps.map((step) => step.state), ["done", "done"]);
  assert.ok(!JSON.stringify(threads).includes("hunter2222"));
  assert.equal(threads.find((row) => row.id === "t-3").reason, "exit");
});

const BUILD = (mib) => `const { spawn } = require("child_process");
  // As Claude Code runs a command: in a process group of its own.
  const build = spawn(process.execPath, ["-e", "const held = []; for (let i = 0; i < ${mib}; i += 16) held.push(Buffer.alloc(16 * 1048576, 1)); setTimeout(() => held.length, 30000)"], { detached: true, stdio: "ignore" });
  require("fs").writeFileSync(dir + "/build-" + group, String(build.pid));`;

test("a runaway build is stopped with its own thread at the limit, and the thread beside it finishes", linux, async (t) => {
  const { dir, threads, result } = await pool(t, {
    // A shell, the command it carries, and that command's own build, as `pnpm precheck` runs its typecheck.
    1: `const fs = require("fs");
      fs.writeFileSync(dir + "/typecheck.js", "const held = []; for (let i = 0; i < 480; i += 16) held.push(Buffer.alloc(16 * 1048576, 1)); setTimeout(() => held.length, 30000)");
      fs.writeFileSync(dir + "/precheck.js", 'const c = require("child_process").spawn(process.execPath, [__dirname + "/typecheck.js", "--noEmit"], { stdio: "ignore" }); require("fs").writeFileSync(__dirname + "/build-1", String(c.pid)); setTimeout(() => {}, 30000)');
      require("child_process").spawn("bash", ["-c", process.execPath + " " + dir + "/precheck.js token=hunter2222; true"], { detached: true, stdio: "ignore" });
      setTimeout(() => {}, 30000);`,
    2: `setTimeout(() => emit({ type: "result", result: "fine" }), 7000);`,
  }, { limitMiB: 320 });
  assert.equal(result(1).reason, "killed-memory");
  assert.ok(result(1).memoryMiB >= 320);
  assert.equal(result(1).running.command, "precheck token=[redacted]", "what the thread was running, without its secrets");
  assert.equal(result(1).running.process, "typecheck --noEmit");
  assert.ok(result(1).running.mib >= 256);
  assert.equal(result(2).status, "done");
  assert.equal(alive(Number(readFileSync(join(dir, "build-1"), "utf8"))), false, "the build itself is gone");
  assert.deepEqual(threads.map((row) => row.state).sort(), ["done", "failed"]);
  const stats = JSON.parse(readFileSync(join(dir, "helper-stats.json"), "utf8"));
  assert.ok(stats.helperRssPeakKiB >= 320 * 1024, "the peak counts the build");
  assert.equal(helperCounts({ ...stats, limit: 4 }).failures[0].reason, "killed-memory");
  assert.equal(stats.failures[0].running, undefined, "the run's log names no command");
});

test("the pool names the program the kernel killed, and the helper it was in", linux, async (t) => {
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  const { dir } = await pool(t, {
    1: `require("fs").writeFileSync(dir + "/bigtool.js", "const held = Buffer.alloc(96 * 1048576, 1); setTimeout(() => held.length, 30000)");
      const tool = require("child_process").spawn(process.execPath, [dir + "/bigtool.js", "hunter2222"], { detached: true, stdio: "ignore" });
      require("fs").writeFileSync(dir + "/tool", String(tool.pid));
      tool.on("exit", () => setTimeout(() => emit({ type: "result", result: "built without it" }), 1000));`,
  }, {
    // The box's kill count and kernel log are this test's own; the processes are real.
    change: { "oomVictims.mjs": ['cgroup = "/sys/fs/cgroup"', 'cgroup = "DIR"'], "helperPool.mjs": ["MEMORY_SAMPLE_MS = 5000", "MEMORY_SAMPLE_MS = 200"] },
    during: async (dir) => {
      const anon = (pid) => Number(/^RssAnon:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0);
      await until(() => existsSync(join(dir, "tool")) && anon(readFileSync(join(dir, "tool"), "utf8")) > 96 * 1024);
      const tool = Number(readFileSync(join(dir, "tool"), "utf8"));
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const name = readFileSync(`/proc/${tool}/comm`, "utf8").trim();
      mkdirSync(join(dir, "bin"));
      writeFileSync(join(dir, "bin", "dmesg"), `#!/bin/sh\necho 'Out of memory: Killed process 90210 (${name}) total-vm:1kB, anon-rss:${anon(tool)}kB, file-rss:0kB, shmem-rss:0kB, UID:1000 oom_score_adj:500'\n`, { mode: 0o755 });
      process.env.PATH = join(dir, "bin") + ":" + path;
      process.kill(tool, "SIGKILL");
      writeFileSync(join(dir, "memory.events"), "oom_kill 1\n");
    },
  });
  const text = readFileSync(join(dir, "helper-stats.json"), "utf8");
  const [victim, ...more] = JSON.parse(text).oomVictims;
  assert.deepEqual([victim.program, victim.helper, victim.inHelper, more.length], ["bigtool.js", 1, true, 0]);
  assert.ok(!text.includes("hunter2222"));
});

test("the kernel would pick a thread before the coordinator, and the coordinator can stop one", linux, async (t) => {
  let score, build;
  const { result, threads } = await pool(t, { 1: BUILD(16) + `setInterval(() => emit({}), 200); setTimeout(() => process.exit(), 30000);` }, {
    during: async (dir) => {
      await until(() => existsSync(join(dir, "build-1")) && readFileSync(join(dir, "build-1"), "utf8"));
      build = Number(readFileSync(join(dir, "build-1"), "utf8"));
      score = readFileSync(`/proc/${build}/oom_score_adj`, "utf8").trim();
      mkdirSync(join(dir, "thread-stop"));
      writeFileSync(join(dir, "thread-stop", "1"), "");
    },
  });
  assert.equal(score, "500");
  assert.equal(result(1).reason, "killed-stopped");
  assert.equal(alive(build), false);
  assert.equal(threads[0].reason, "killed-stopped");
});
