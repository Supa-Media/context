// SUPA-241: a session note said only "Killed: node", which is a helper, its build and the pool alike. It now names the
// program, what started it and the helper it ran in, and never an argument.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { kernelKills, noteVictims, oomWatch, programOf } from "../src/oomVictims.mjs";
import { memoryLine, runDiagnostics } from "../../../packages/shared/src/botRunErrors.cjs";

const SECRET = "hunter2222";
const line = (name, mib, adj) => `[ 12.5] Out of memory: Killed process 90210 (${name}) total-vm:9999999kB, anon-rss:${mib * 1024}kB, file-rss:12kB, shmem-rss:0kB, UID:1000 pgtables:99kB oom_score_adj:${adj}`;

function box(t) {
  const base = mkdtempSync(join(tmpdir(), "oom-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const proc = join(base, "proc");
  mkdirSync(proc);
  const log = [];
  const kills = (n) => writeFileSync(join(base, "memory.events"), `oom ${n}\noom_kill ${n}\n`);
  kills(0);
  return {
    log, kills,
    add(pid, ppid, group, mib, name, argv) {
      const dir = join(proc, String(pid));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "stat"), `${pid} (${name}) S ${ppid} ${group} ${group} 0 -1 0 0 0 0 0 0 0 0 0 0`);
      writeFileSync(join(dir, "status"), `VmRSS:\t ${mib * 1024} kB\nRssAnon:\t ${mib * 1024} kB\nRssShmem:\t 0 kB\n`);
      writeFileSync(join(dir, "cmdline"), argv.join("\0") + "\0");
    },
    end: (pid) => rmSync(join(proc, String(pid)), { recursive: true }),
    // `reading` runs as the kernel log is read, after the first reading and the count.
    watch: (reading = () => {}) => oomWatch({ proc, cgroup: base, kernelLog: () => { reading(); return log.join("\n"); } }),
  };
}

/** Helper 3 running `pnpm export` through a shell, beside the pool. */
function busy(t) {
  const b = box(t);
  b.add(10, 1, 10, 60, "MainThread", ["node", "/usr/local/lib/helperPool.mjs", "claude -p"]);
  b.add(100, 10, 100, 200, "claude", ["claude", "-p", "--token", SECRET]);
  b.add(110, 100, 110, 2, "bash", ["/bin/bash", "-c", `KEY=${SECRET} pnpm export`]);
  b.add(111, 110, 110, 90, "node", ["node", "/usr/bin/pnpm", "export", `--key=${SECRET}`]);
  b.add(112, 111, 110, 900, "node", ["node", "/w/app/node_modules/expo/bin/cli", "export", SECRET]);
  return { b, children: [{ pid: 100, group: "3", watch: { groups: new Set([100, 110]) } }] };
}

test("a program is named without its arguments", () => {
  const cases = [
    [["claude", "-p", SECRET], "claude"],
    [["/usr/bin/git", "clone", `https://x:${SECRET}@example.com`], "git"],
    [["node", "/a/node_modules/.pnpm/expo@1/node_modules/expo/bin/cli", "export", SECRET], "expo/cli"],
    [["node", "--max-old-space-size=4096", "/a/node_modules/@acme/tool/dist/run.js"], "@acme/tool/run"],
    [["node22", "scripts/typecheck.mjs", SECRET], "typecheck.mjs"],
    [["node", "-e", `const k = "${SECRET}"`], "node"],
    [["node", "-pe", `/${SECRET}`], "node"],
    [["node", "--title", SECRET, "x.js"], "node"],
    [["node", "--api-key", `/Zm9vYmFy/${SECRET}`, "x.js"], "node"],
    [["node", "--token", "abc.js", "s.js"], "node"],
    [["node", "--require", "./hook.cjs", "s.js"], "node"],
    [["node", "--enable-source-maps", "s.js"], "s.js"],
    // These carry the code or the task themselves, so the next word is an argument.
    [["node", "--eval=1", `/k/${SECRET}`], "node"],
    [["node", "--print=1", `/k/${SECRET}`], "node"],
    [["node", "--run=build", `/k/${SECRET}`], "node"],
    [["node", "--no-warnings", "--eval=1", `/k/${SECRET}`], "node"],
    [[`npm run build --token ${SECRET}`], "npm"],
    [["/tmp/sk-ant-abcdefgh12345678"], null],
    [[], null],
  ];
  for (const [argv, name] of cases) assert.equal(programOf(argv), name, argv.join(" "));
});

test("a killed build is named with what started it and its helper, and no argument reaches the note", (t) => {
  const { b, children } = busy(t);
  const watch = b.watch(), stats = {};
  assert.equal(noteVictims(stats, watch, children), false);
  // The package manager ends with it, in the same reading; the size tells them apart.
  b.end(112); b.end(111);
  b.log.push(line("node", 1400, 500));
  b.kills(1);
  assert.equal(noteVictims(stats, watch, children), true);
  assert.deepEqual(stats.oomVictims, [{ name: "node", inHelper: true, program: "expo/cli", parent: "pnpm", helper: 3 }]);
  assert.equal(noteVictims(stats, watch, children), false, "a kill is named once");
  const { memory } = runDiagnostics({ memory: { oomKills: 1, oomKilled: ["node"], oomVictims: stats.oomVictims } });
  assert.equal(memoryLine(memory), "Memory: 1 out-of-memory kill. Killed: node (likely expo/cli, started by pnpm, in helper 3).");
  assert.ok(!JSON.stringify([stats, memory]).includes(SECRET));
});

test("a killed helper reads differently from its build", (t) => {
  const { b, children } = busy(t);
  const watch = b.watch(), stats = {};
  noteVictims(stats, watch, children);
  b.end(100);
  b.log.push(line("claude", 210, 500));
  b.kills(1);
  // The pool has already dropped the helper that ended: the last reading still knows its number.
  noteVictims(stats, watch, []);
  assert.equal(memoryLine({ oomKills: 1, oomKilled: ["claude"], oomVictims: stats.oomVictims }),
    "Memory: 1 out-of-memory kill. Killed: claude (likely claude, started by helperPool.mjs, in helper 3).");
});

test("a process that only ended is never named as the one killed", (t) => {
  const { b, children } = busy(t);
  const watch = b.watch();
  watch.sample(children);
  b.end(111); b.end(112);
  assert.deepEqual(watch.sample(children), [], "no kill was counted");
  b.add(120, 100, 120, 40, "node", ["node", "/w/small.js"]);
  watch.sample(children);
  b.end(120);
  b.log.push(line("node", 2000, 500), line("node", 40, 0));
  b.kills(2);
  assert.deepEqual(watch.sample(children), [{ name: "node", inHelper: true }, { name: "node", inHelper: false }],
    "one far too large to be it, and one from outside any helper");
});

test("a large process that ended beside a small kill is not named for it", (t) => {
  const { b, children } = busy(t);
  const watch = b.watch();
  watch.sample(children);
  b.end(112);
  b.log.push(line("node", 50, 500));
  b.kills(1);
  assert.deepEqual(watch.sample(children), [{ name: "node", inHelper: true }]);
});

test("a helper's browser, which sets its own score, is matched, and claimed for neither when it can't be", (t) => {
  const { b, children } = busy(t);
  b.add(130, 100, 130, 300, "chrome-headless", ["/opt/chrome-headless-shell", "--type=renderer"]);
  const watch = b.watch(), stats = {};
  noteVictims(stats, watch, children);
  b.end(130);
  b.log.push(line("chrome-headless", 320, 300), line("chrome-headless", 90, 200));
  b.kills(2);
  noteVictims(stats, watch, children);
  assert.equal(memoryLine({ oomKills: 2, oomKilled: ["chrome-headless", "chrome-headless"], oomVictims: stats.oomVictims }),
    "Memory: 2 out-of-memory kills. Killed: chrome-headless (likely chrome-headless-shell, started by claude, in helper 3), chrome-headless (no match).");
});

test("a browser whose helper was never seen is not said to be outside one", (t) => {
  const { b, children } = busy(t);
  b.add(140, 1, 140, 300, "chrome-headless", ["/opt/chrome-headless-shell", "--type=renderer"]);
  const watch = b.watch();
  watch.sample(children);
  b.end(140);
  b.log.push(line("chrome-headless", 320, 300));
  b.kills(1);
  const [victim] = watch.sample(children);
  assert.equal(victim.program, "chrome-headless-shell");
  assert.ok(!("inHelper" in victim));
});

test("a kill between the reading and the count is still named", (t) => {
  const { b, children } = busy(t);
  let first = true;
  const watch = b.watch(() => { if (!first) return; first = false; b.end(112); });
  watch.sample(children);
  b.log.push(line("node", 950, 500));
  b.kills(1);
  assert.equal(watch.sample(children)[0].program, "expo/cli");
});

test("kills from before the pool started, and an unreadable kernel log, name nothing", (t) => {
  const { b, children } = busy(t);
  b.kills(4);
  const old = b.watch();
  assert.deepEqual(old.sample(children), []);
  b.kills(5);
  assert.deepEqual(old.sample(children), []);
  assert.deepEqual(kernelKills("nothing here"), []);
});

test("the note takes only program names, and pairs a missed kill with its bare name", () => {
  const forged = { name: "node", inHelper: true, program: `expo --token ${SECRET}`, parent: "a\nkind: x", helper: "3" };
  const read = memoryLine({ oomKills: 3, oomKilled: ["node", "tsc", "node"], oomVictims: [forged, { name: "bad name" }, null] });
  assert.equal(read, "Memory: 3 out-of-memory kills. Killed: node (no match), tsc (no match), node (no match, in a helper).");
});
