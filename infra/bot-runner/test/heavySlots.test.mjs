// SUPA-317: light helpers and heavy slots (`src/heavy-lock.sh`, brief projects/helper-classes-and-budgets/brief.md).
// Every live light process holds `light.<id>`, heavy commands share `heavy.slot.1..N`, and both start under one
// admission lock only while 1 GiB + 0.5 GiB x light + 1.5 GiB x heavy <= the box and enough memory is free.
// The single-lock rollback (HELPER_CLASSES=0) is in heavyLock.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../src/heavy-lock.sh", import.meta.url));
const GiB = 1024;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function box(t, { memory = 8 * GiB, available = 7000 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "heavy-slots-"));
  const children = new Set();
  t.after(() => {
    for (const child of children) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* ended */ } }
    rmSync(root, { recursive: true, force: true });
  });
  const shims = join(root, "sbin");
  const bin = join(root, "bin");
  const cgroup = join(root, "cgroup");
  const proc = join(root, "proc");
  for (const dir of [shims, bin, cgroup, proc]) mkdirSync(dir);
  const log = join(root, "log");
  writeFileSync(log, "");
  const fake = (file) => {
    // The real command: writes when it starts and ends, and sleeps FAKE_SLEEP seconds. NESTED runs pnpm again inside.
    writeFileSync(file, [
      // Bash's own clock: the runner image's `date` ignores %3N's width and drops leading zeros, so its stamps misorder.
      "#!/bin/bash",
      `echo "start $FAKE_ID \${EPOCHREALTIME//[.,]/}" >> ${JSON.stringify(log)}`,
      '[ -n "${NESTED:-}" ] && NESTED= pnpm install',
      'sleep "${FAKE_SLEEP:-0}" > /dev/null 2>&1 & wait $!',
      `echo "end $FAKE_ID \${EPOCHREALTIME//[.,]/}" >> ${JSON.stringify(log)}`,
    ].join("\n") + "\n");
    chmodSync(file, 0o755);
  };
  for (const name of ["npm", "pnpm", "npx", "yarn", "tsc", "vitest", "jest", "expo", "light-run"]) symlinkSync(SCRIPT, join(shims, name));
  for (const name of ["npm", "pnpm", "npx", "yarn"]) fake(join(bin, name));
  // A repository's own tools, found from inside it through node_modules/.bin, never on PATH.
  const repo = join(root, "repo");
  mkdirSync(join(repo, "node_modules", ".bin"), { recursive: true });
  mkdirSync(join(repo, "src", "deep"), { recursive: true });
  for (const name of ["tsc", "vitest", "jest", "expo"]) fake(join(repo, "node_modules", ".bin", name));
  const meminfo = join(root, "meminfo");
  const memory_ = (total, free) => writeFileSync(meminfo, `MemTotal:       ${total * 1024} kB\nMemFree:        1 kB\nMemAvailable:   ${free * 1024} kB\n`);
  memory_(memory, available);
  const env = {
    PATH: `${shims}:${bin}:/usr/bin:/bin`, HEAVY_LOCK_FILE: join(root, "heavy.lock"), BOX_MEMORY_MIB: String(memory),
    HEAVY_MEMINFO: meminfo, HEAVY_CGROUP: cgroup, HEAVY_PROC: proc, HEAVY_POLL_S: "0.05",
  };
  const run = (args, extra = {}, cwd = root) => {
    const child = spawn(join(shims, args[0]), args.slice(1), { cwd, env: { ...env, ...extra }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const done = new Promise((resolve) => child.on("close", (code, signal) => { children.delete(child); resolve({ code, signal, stderr }); }));
    return { child, done, stderr: () => stderr, kill: () => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* ended */ } } };
  };
  const status = (extra = {}) => {
    const text = execFileSync("bash", [SCRIPT, "--status"], { env: { ...env, ...extra }, encoding: "utf8" });
    return Object.fromEntries(text.trim().split("\n").map((line) => line.split("=")).map(([k, v]) => [k, /^\d+$/.test(v) ? Number(v) : v]));
  };
  // The main run's light lock, as the run script takes it (`scripts.js` runCommand).
  const main = () => run(["light-run", "main", "sleep", "60"]);
  const helper = (id) => run(["light-run", "helper-" + id, "sleep", "60"]);
  const events = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => {
    const [what, id, at] = line.split(" ");
    assert.match(at, /^\d{16}$/, "a stamp in microseconds");
    return { what, id, at: Number(at) };
  });
  const started = (id) => events().some((e) => e.what === "start" && e.id === id);
  // The bound, from what the locks hold now.
  const within = () => {
    const s = status();
    return 1024 + 512 * s.light + 1536 * s.held <= s.box_mib;
  };
  return { root, repo, run, status, main, helper, events, started, within, memory: memory_, cgroup, env };
}

const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw Error("timed out");
    await sleep(25);
  }
};

test("the box's size comes from its memory: MemTotal, a cgroup v2 or v1 limit, or BOX_MEMORY_MIB", (t) => {
  const b = box(t);
  const of = (extra) => b.status({ BOX_MEMORY_MIB: "", ...extra });
  // A 4 GiB VM's MemTotal is a little under 4 GiB.
  b.memory(3900, 3000);
  assert.deepEqual([of().label, of().box_mib, of().vcpu, of().slots], ["Standard-1", 4096, "0.5", 1]);
  b.memory(5800, 3000);
  assert.deepEqual([of().label, of().slots], ["Standard-2", 1]);
  b.memory(16000, 9000);
  // cgroup v2: the container's limit wins over a larger MemTotal.
  writeFileSync(join(b.cgroup, "memory.max"), String(8 * 1024 ** 3) + "\n");
  writeFileSync(join(b.cgroup, "memory.current"), String(2 * 1024 ** 3) + "\n");
  assert.deepEqual([of().label, of().box_mib, of().vcpu, of().slots, of().mem_mib], ["Standard-3", 8192, 2, 2, 8192]);
  // Its free room (limit minus use) is the lower of the two.
  assert.equal(of().free_mib, 6144);
  writeFileSync(join(b.cgroup, "memory.max"), "max\n");
  assert.equal(of().label, "Standard-4");
  rmSync(join(b.cgroup, "memory.max"));
  rmSync(join(b.cgroup, "memory.current"));
  // cgroup v1, and v1's "no limit".
  mkdirSync(join(b.cgroup, "memory"));
  writeFileSync(join(b.cgroup, "memory", "memory.limit_in_bytes"), String(12 * 1024 ** 3));
  writeFileSync(join(b.cgroup, "memory", "memory.usage_in_bytes"), String(11 * 1024 ** 3));
  assert.deepEqual([of().label, of().slots, of().free_mib], ["Standard-4", 4, 1024]);
  writeFileSync(join(b.cgroup, "memory", "memory.limit_in_bytes"), "9223372036854771712");
  assert.deepEqual([of().label, of().free_mib], ["Standard-4", 9000]);
  // HEAVY_SLOTS, then INBOX_BUILD_LIMIT (1 to 6), override the slot count.
  assert.equal(b.status({ BOX_MEMORY_MIB: "8192", INBOX_BUILD_LIMIT: "1" }).slots, 1);
  assert.equal(b.status({ BOX_MEMORY_MIB: "8192", INBOX_BUILD_LIMIT: "7" }).slots, 2);
  assert.equal(b.status({ BOX_MEMORY_MIB: "8192", HEAVY_SLOTS: "3", INBOX_BUILD_LIMIT: "1" }).slots, 3);
});

test("for each box, the helpers that fit match the brief's table (1, 2)", async (t) => {
  // box, beside 1 heavy slot, beside its max heavy slots, with no heavy command (before the hard cap of 20).
  const table = [[4 * GiB, 2, 2, 5, 1], [6 * GiB, 6, 6, 9, 1], [8 * GiB, 10, 7, 13, 2], [12 * GiB, 18, 9, 21, 4]];
  for (const [memory, beside1, besideMax, none, slots] of table) {
    const b = box(t, { memory, available: 20000 });
    // The main run is not a dispatchable helper: these counts leave it out.
    assert.equal(b.status().fit, none, `${memory} none`);
    assert.equal(b.status().slots, slots);
    const holders = [];
    for (let i = 0; i < slots; i++) {
      holders.push(b.run(["pnpm", "build"], { FAKE_ID: "h" + i, FAKE_SLEEP: "30" }));
      await until(() => b.status().held === i + 1);
      if (i === 0) assert.equal(b.status().fit, beside1, `${memory} beside 1`);
    }
    assert.equal(b.status().fit, besideMax, `${memory} beside max`);
    for (const holder of holders) holder.kill();
  }
});

test("N + 1 heavy commands never hold more than N slots; the extra one says the slots are in use (3)", async (t) => {
  const b = box(t, { memory: 8 * GiB, available: 7000 });
  b.main();
  await until(() => b.status().light === 1);
  const runs = ["a", "b", "c"].map((id) => b.run(["pnpm", "test"], { FAKE_ID: id, FAKE_SLEEP: "0.6" }));
  const results = await Promise.all(runs.map((r) => r.done));
  for (const r of results) assert.equal(r.code, 0);
  const log = b.events().sort((x, y) => x.at - y.at);
  let running = 0, most = 0;
  for (const e of log) { running += e.what === "start" ? 1 : -1; most = Math.max(most, running); }
  assert.equal(most, 2);
  assert.ok(results.some((r) => /heavy-lock: waiting; heavy slots 2 of 2 in use\. Keep editing; do not start another build\./.test(r.stderr)));
  assert.ok(results.some((r) => /heavy-lock: heavy slot [12] of 2 is free; starting pnpm test\./.test(r.stderr)));
});

test("a light command runs beside full slots without waiting, and so does a single test file", async (t) => {
  const b = box(t, { memory: 4 * GiB, available: 3000 });
  const holder = b.run(["pnpm", "build"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => b.status().held === 1);
  for (const [args, cwd] of [[["npm", "view", "react", "version"], b.root], [["vitest", "run", "src/deep/a.test.ts"], b.repo], [["jest", "src/x.spec.js"], b.repo], [["tsc", "--version"], b.repo], [["expo", "start"], b.repo]]) {
    const r = await b.run(args, { FAKE_ID: args[0] }, cwd).done;
    assert.equal(r.code, 0, args.join(" "));
    assert.doesNotMatch(r.stderr, /waiting/);
  }
  holder.kill();
});

test("tsc, vitest, jest and expo export by name wait for a slot, and find the repository's own tool from inside it", async (t) => {
  const b = box(t, { memory: 4 * GiB, available: 3000 });
  const holder = b.run(["pnpm", "build"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => b.status().held === 1);
  const cwd = join(b.repo, "src", "deep");
  const waiters = [["tsc", "--noEmit"], ["vitest", "run"], ["jest"], ["expo", "export"]].map((args) => b.run(args, { FAKE_ID: args[0] }, cwd));
  await until(() => waiters.every((w) => /heavy slots 1 of 1 in use/.test(w.stderr())));
  assert.ok(!["tsc", "vitest", "jest", "expo"].some(b.started));
  holder.kill();
  for (const w of waiters) assert.equal((await w.done).code, 0);
  assert.ok(["tsc", "vitest", "jest", "expo"].every(b.started));
  // Outside a repository with no tool on PATH: not found, as before.
  assert.equal((await b.run(["tsc"], {}, b.root).done).code, 127);
});

test("a heavy command that runs another inside it reuses its slot (4)", async (t) => {
  const b = box(t, { memory: 4 * GiB, available: 3000 });
  const outer = await b.run(["pnpm", "precheck"], { FAKE_ID: "a", NESTED: "1", POOL_DEADLINE_MS: String(Date.now() + 3000) }).done;
  assert.equal(outer.code, 0);
  assert.doesNotMatch(outer.stderr, /waiting/);
  assert.equal(b.events().filter((e) => e.what === "end").length, 2);
});

test("a killed holder frees its slot (5), and a killed waiter or helper stops counting (13)", async (t) => {
  const b = box(t, { memory: 4 * GiB, available: 3000 });
  const holder = b.run(["pnpm", "build"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => b.status().held === 1);
  const waiter = b.run(["yarn", "test"], { FAKE_ID: "b", FAKE_SLEEP: "30" });
  await until(() => b.status().waiters === 1);
  waiter.kill();
  await until(() => b.status().waiters === 0);
  const next = b.run(["yarn", "test"], { FAKE_ID: "c" });
  await until(() => /heavy slots 1 of 1 in use/.test(next.stderr()));
  // The helper pool stops a helper by killing its whole process group (`helperPool.mjs`).
  holder.kill();
  assert.equal((await next.done).code, 0);
  assert.ok(b.started("c") && !b.events().some((e) => e.what === "end" && e.id === "a"));
  const helper = b.helper(1);
  await until(() => b.status().helpers === 1);
  helper.kill();
  await until(() => b.status().helpers === 0);
});

test("a waiter is counted though a status check reads its file just as it takes the lock", async (t) => {
  const b = box(t, { memory: 4 * GiB, available: 3000 });
  // The first lock on a waiter's file (descriptor 6) meets a shared hold on it, as `--status` takes to look.
  const probe = join(b.root, "probe"), probing = join(b.root, "probing"), flock = join(b.root, "bin", "flock");
  writeFileSync(flock, [
    "#!/bin/bash",
    `if [ "\${!#}" = 6 ] && mkdir "${probe}" 2>/dev/null; then`,
    `  ( exec 7< /proc/self/fd/6 6<&-; /usr/bin/flock -s 7; mkdir "${probing}"; exec sleep 0.5 ) > /dev/null 2>&1 &`,
    `  while [ ! -d "${probing}" ]; do sleep 0.01; done`,
    "fi",
    'exec /usr/bin/flock "$@"',
  ].join("\n") + "\n");
  chmodSync(flock, 0o755);
  const holder = b.run(["pnpm", "build"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => b.status().held === 1);
  const waiter = b.run(["yarn", "test"], { FAKE_ID: "b" });
  await until(() => /heavy slots 1 of 1 in use/.test(waiter.stderr()));
  assert.ok(existsSync(probing), "the check really held the file");
  await sleep(700);
  assert.equal(b.status().waiters, 1);
  holder.kill();
  assert.equal((await waiter.done).code, 0);
  assert.equal(b.status().waiters, 0);
});

test("a waiter exits 75 at the run's deadline and nothing runs (6)", async (t) => {
  const b = box(t, { memory: 4 * GiB, available: 3000 });
  const holder = b.run(["pnpm", "test"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => b.started("a"));
  const started = Date.now();
  const waiter = await b.run(["npm", "run", "typecheck"], { FAKE_ID: "b", POOL_DEADLINE_MS: String(Date.now() + 600) }).done;
  assert.equal(waiter.code, 75);
  assert.ok(Date.now() - started < 5000);
  assert.match(waiter.stderr, /heavy-lock: gave up waiting at the run's deadline; npm typecheck did not run\./);
  const late = await b.run(["npm", "ci"], { FAKE_ID: "c", POOL_DEADLINE_MS: String(Date.now() - 1000) }).done;
  assert.equal(late.code, 75);
  assert.ok(!b.started("b") && !b.started("c"));
  holder.kill();
});

test("with the slot files, heavy.lock or admission.lock unopenable, the command exits 75 and does not run (7)", async (t) => {
  for (const file of ["heavy.slot.1", "heavy.lock", "admission.lock"]) {
    const b = box(t, { memory: 4 * GiB, available: 3000 });
    // A link into a folder that does not exist: cannot be created or opened, even by root.
    symlinkSync(join(b.root, "missing", "lock"), join(b.root, file));
    const r = await b.run(["pnpm", "test"], { FAKE_ID: "a" }).done;
    assert.equal(r.code, 75, file);
    assert.match(r.stderr, /heavy-lock: cannot open the lock files; pnpm test did not run\./);
    assert.ok(!b.started("a"), file);
    // A light command still runs.
    assert.equal((await b.run(["pnpm", "--version"], { FAKE_ID: "v" }).done).code, 0);
    if (file === "admission.lock") {
      // A helper cannot start either, and the budget refuses to count.
      const helper = await b.run(["light-run", "helper-1", "true"]).done;
      assert.equal(helper.code, 75);
      assert.match(helper.stderr, /light-run: cannot open the lock files; helper helper-1 did not start\./);
      assert.throws(() => b.status());
    }
  }
  // Not a run's box (no lock folder at all): runs unlocked, as before.
  const b = box(t);
  const r = await b.run(["pnpm", "test"], { FAKE_ID: "a", HEAVY_LOCK_FILE: join(b.root, "nowhere", "heavy.lock") }).done;
  assert.equal(r.code, 0);
});

test("HEAVY_LOCK=0 runs at once, and light-run passes straight through with the lock or the classes off (8)", async (t) => {
  const b = box(t, { memory: 4 * GiB, available: 3000 });
  const holder = b.run(["pnpm", "test"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => b.started("a"));
  assert.equal((await b.run(["pnpm", "test"], { FAKE_ID: "b", HEAVY_LOCK: "0" }).done).code, 0);
  for (const extra of [{ HEAVY_LOCK: "0" }, { HELPER_CLASSES: "0" }]) {
    const r = b.run(["light-run", "helper-9", "sleep", "30"], extra);
    await sleep(200);
    assert.equal(b.status().helpers, 0);
    r.kill();
  }
  holder.kill();
});

test("transition on Standard-3: 13 helpers, a heavy command starts at 10, a second slot at 7; the bound holds throughout (9)", async (t) => {
  const b = box(t, { memory: 8 * GiB, available: 7000 });
  b.main();
  const helpers = [];
  for (let i = 1; i <= 13; i++) helpers.push(b.helper(i));
  await until(() => b.status().helpers === 13);
  assert.ok(b.within());
  const first = b.run(["pnpm", "build"], { FAKE_ID: "first", FAKE_SLEEP: "30" });
  await until(() => /waiting for helpers to finish; 13 helpers running, 10 fit beside a heavy command\./.test(first.stderr()));
  assert.equal(b.status().waiters, 1);
  // New helpers are held back while it waits, and the readout says 10 fit.
  const late = b.helper(99);
  await until(() => /light-run: helper helper-99 waits to start; 13 helpers running, 10 fit now\./.test(late.stderr()));
  assert.equal(b.status().fit, 10);
  helpers.shift().kill();
  helpers.shift().kill();
  await until(() => b.status().helpers === 11);
  await sleep(300);
  assert.ok(!b.started("first"), "started with 11 helpers");
  assert.ok(b.within());
  helpers.shift().kill();
  await until(() => b.started("first"));
  let s = b.status();
  assert.deepEqual([s.helpers, s.held], [10, 1]);
  assert.ok(b.within());
  // The held-back helper still cannot start: the box is full beside one slot.
  await sleep(300);
  assert.equal(b.status().helpers, 10);
  late.kill();
  const second = b.run(["pnpm", "test"], { FAKE_ID: "second", FAKE_SLEEP: "30" });
  await until(() => /waiting for helpers to finish; 10 helpers running, 7 fit beside 2 heavy commands\./.test(second.stderr()));
  // A waiter for an extra slot does not hold helpers back.
  assert.equal(b.status().fit, 10);
  helpers.shift().kill();
  helpers.shift().kill();
  await until(() => b.status().helpers === 8);
  await sleep(300);
  assert.ok(!b.started("second"));
  helpers.shift().kill();
  await until(() => b.started("second"));
  s = b.status();
  assert.deepEqual([s.helpers, s.held], [7, 2]);
  assert.ok(b.within());
});

test("transition on Standard-4: with 20 helpers running a heavy command starts only at 18 (10)", async (t) => {
  const b = box(t, { memory: 12 * GiB, available: 11000 });
  b.main();
  const helpers = [];
  for (let i = 1; i <= 20; i++) helpers.push(b.helper(i));
  await until(() => b.status().helpers === 20);
  const heavy = b.run(["pnpm", "build"], { FAKE_ID: "h", FAKE_SLEEP: "30" });
  await until(() => /20 helpers running, 18 fit beside a heavy command/.test(heavy.stderr()));
  helpers.shift().kill();
  await until(() => b.status().helpers === 19);
  await sleep(300);
  assert.ok(!b.started("h"));
  helpers.shift().kill();
  await until(() => b.started("h"));
  assert.ok(b.within());
});

test("helpers starting at the same moment as a heavy command never push the box past the bound (11)", async (t) => {
  const b = box(t, { memory: 4 * GiB, available: 3500 });
  b.main();
  await until(() => b.status().light === 1);
  const heavy = b.run(["pnpm", "build"], { FAKE_ID: "h", FAKE_SLEEP: "1" });
  const helpers = Array.from({ length: 6 }, (_, i) => b.helper(i + 1));
  const end = Date.now() + 1500;
  while (Date.now() < end) {
    assert.ok(b.within(), JSON.stringify(b.status()));
    await sleep(30);
  }
  for (const h of helpers) h.kill();
  assert.equal((await heavy.done).code, 0);
});

test("an exclusive holder of heavy.lock and slot holders never overlap, either way; shared holders run up to N at once (12)", async (t) => {
  const b = box(t, { memory: 12 * GiB, available: 11000 });
  // The single-lock path (HELPER_CLASSES=0, or an older script) holds heavy.lock exclusively.
  const legacy = b.run(["pnpm", "build"], { FAKE_ID: "old", FAKE_SLEEP: "0.5", HELPER_CLASSES: "0" });
  await until(() => b.started("old"));
  const slot = await b.run(["pnpm", "test"], { FAKE_ID: "new" }).done;
  assert.match(slot.stderr, /holds the whole box/);
  await legacy.done;
  const at = (what, id) => b.events().find((e) => e.what === what && e.id === id).at;
  assert.ok(at("start", "new") >= at("end", "old"));
  // The other way round.
  const holder = b.run(["pnpm", "build"], { FAKE_ID: "new2", FAKE_SLEEP: "0.5" });
  await until(() => b.started("new2"));
  const old = await b.run(["pnpm", "test"], { FAKE_ID: "old2", HELPER_CLASSES: "0" }).done;
  assert.match(old.stderr, /waiting for another build/);
  await holder.done;
  assert.ok(at("start", "old2") >= at("end", "new2"));
  // Four slots on Standard-4: four heavy commands all run at once.
  const four = ["p", "q", "r", "s"].map((id) => b.run(["pnpm", "build"], { FAKE_ID: id, FAKE_SLEEP: "0.8" }));
  await until(() => ["p", "q", "r", "s"].every(b.started));
  assert.ok(!b.events().some((e) => e.what === "end" && ["p", "q", "r", "s"].includes(e.id)));
  await Promise.all(four.map((r) => r.done));
});

test("file cache the kernel can drop is free memory, so a typecheck does not wait for it", async (t) => {
  const b = box(t, { available: 7900 });
  const MiB = 1024 ** 2;
  const stat = (values) => Object.entries(values).map(([k, v]) => `${k} ${v * MiB}`).join("\n") + "\n";
  // A real box, 2026-12-24, whose MemAvailable was 7,234 MiB: 8 GiB, 730 MiB in programs, 3,504 MiB of file cache and 502 MiB of kernel cache.
  writeFileSync(join(b.cgroup, "memory.max"), String(8192 * MiB));
  writeFileSync(join(b.cgroup, "memory.current"), String(4768 * MiB));
  const real = { anon: 730, file: 3504, active_file: 1500, inactive_file: 2004, slab_reclaimable: 502, file_dirty: 4, file_writeback: 0, file_mapped: 100 };
  // Without memory.stat every used page counts as used, as before.
  assert.equal(b.status().free_mib, 3424);
  writeFileSync(join(b.cgroup, "memory.stat"), stat(real));
  assert.equal(b.status().free_mib, 3424 + 3504 + 502 - 4 - 100);
  const check = b.run(["pnpm", "typecheck"], { FAKE_ID: "check" });
  await until(() => b.started("check"));
  await check.done;
  // Programs' own memory, dirty pages and mapped files are not free: such a box still makes a typecheck wait.
  writeFileSync(join(b.cgroup, "memory.stat"), stat({ anon: 4000, active_file: 300, inactive_file: 300, slab_reclaimable: 0, file_dirty: 500, file_writeback: 0, file_mapped: 50 }));
  assert.equal(b.status().free_mib, 3424 + 50);
  const waits = b.run(["pnpm", "typecheck"], { FAKE_ID: "waits" });
  await until(() => /only 3\.4 GiB memory free/.test(waits.stderr()));
  assert.equal(b.started("waits"), false);
  waits.kill();
  // Still never more than MemAvailable, and never more than the whole box.
  b.memory(8192, 2000);
  writeFileSync(join(b.cgroup, "memory.stat"), stat(real));
  assert.equal(b.status().free_mib, 2000);
  b.memory(8192, 20000);
  writeFileSync(join(b.cgroup, "memory.stat"), stat({ active_file: 9000, inactive_file: 9000 }));
  assert.equal(b.status().free_mib, 8192);
  // A file that can't be parsed counts no cache.
  writeFileSync(join(b.cgroup, "memory.stat"), "garbage\n");
  assert.equal(b.status().free_mib, 3424);
  // cgroup v1 reads its hierarchy totals.
  rmSync(join(b.cgroup, "memory.max"));
  mkdirSync(join(b.cgroup, "memory"));
  writeFileSync(join(b.cgroup, "memory", "memory.limit_in_bytes"), String(8192 * MiB));
  writeFileSync(join(b.cgroup, "memory", "memory.usage_in_bytes"), String(4768 * MiB));
  writeFileSync(join(b.cgroup, "memory", "memory.stat"), stat({ active_file: 1, inactive_file: 1, total_active_file: 1000, total_inactive_file: 2000, total_dirty: 10, total_writeback: 0, total_mapped_file: 90 }));
  assert.equal(b.status().free_mib, 3424 + 2900);
});

test("live memory: a heavy command waits while MemAvailable or the cgroup's room is too low, then runs", async (t) => {
  const b = box(t, { memory: 8 * GiB, available: 900 });
  const heavy = b.run(["pnpm", "build"], { FAKE_ID: "a" });
  await until(() => /heavy-lock: waiting; only 0\.9 GiB memory free, a heavy command needs about 1\.6 GiB\. Keep editing; do not start another build\./.test(heavy.stderr()));
  await sleep(200);
  assert.ok(!b.started("a"));
  b.memory(8 * GiB, 4000);
  assert.equal((await heavy.done).code, 0);
  // The cgroup's limit minus its use (v2), lower than MemAvailable.
  writeFileSync(join(b.cgroup, "memory.max"), String(8 * 1024 ** 3));
  writeFileSync(join(b.cgroup, "memory.current"), String(8 * 1024 ** 3 - 1000 * 1024 ** 2));
  const cg = b.run(["pnpm", "build"], { FAKE_ID: "b" });
  await until(() => /only 1\.0 GiB memory free/.test(cg.stderr()));
  writeFileSync(join(b.cgroup, "memory.current"), String(2 * 1024 ** 3));
  assert.equal((await cg.done).code, 0);
  rmSync(join(b.cgroup, "memory.max"));
  rmSync(join(b.cgroup, "memory.current"));
  // cgroup v1.
  mkdirSync(join(b.cgroup, "memory"));
  writeFileSync(join(b.cgroup, "memory", "memory.limit_in_bytes"), String(8 * 1024 ** 3));
  writeFileSync(join(b.cgroup, "memory", "memory.usage_in_bytes"), String(8 * 1024 ** 3 - 500 * 1024 ** 2));
  const v1 = b.run(["pnpm", "build"], { FAKE_ID: "c" });
  await until(() => /only 0\.5 GiB memory free/.test(v1.stderr()));
  writeFileSync(join(b.cgroup, "memory", "memory.usage_in_bytes"), String(1024 ** 3));
  assert.equal((await v1.done).code, 0);
});

test("live memory: a slot already held counts what it may still grow to before its peak", async (t) => {
  const b = box(t, { memory: 8 * GiB, available: 2500 });
  const first = b.run(["pnpm", "build"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => b.started("a"));
  // The first holder's tree is 0 MiB in this /proc, so it may still grow by 1.5 GiB: 1.5 + 1.5 + margin is needed.
  const second = b.run(["pnpm", "test"], { FAKE_ID: "b" });
  await until(() => /only 2\.4 GiB memory free, a heavy command needs about 3\.1 GiB/.test(second.stderr()));
  first.kill();
  assert.equal((await second.done).code, 0);
});

test("live memory: a typecheck or a precheck waits for the 4.5 GiB it grows to, and no build starts on what it still needs", async (t) => {
  const b = box(t, { memory: 8 * GiB, available: 4000 });
  const check = b.run(["pnpm", "--dir", "apps/mobile", "typecheck"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => /only 3\.9 GiB memory free, a heavy command needs about 4\.6 GiB/.test(check.stderr()));
  // A build is not held to that, and a typecheck by its own name is.
  assert.equal((await b.run(["pnpm", "build"], { FAKE_ID: "b" }).done).code, 0);
  const tsc = b.run(["tsc", "--noEmit"], { FAKE_ID: "c" }, b.repo);
  await until(() => /needs about 4\.6 GiB/.test(tsc.stderr()));
  tsc.kill();
  assert.ok(!b.started("a"));
  b.memory(8 * GiB, 5000);
  await until(() => b.started("a"));
  const second = b.run(["pnpm", "precheck"], { FAKE_ID: "d" });
  const build = b.run(["pnpm", "build"], { FAKE_ID: "e" });
  await until(() => /needs about 9\.1 GiB/.test(second.stderr()) && /needs about 6\.1 GiB/.test(build.stderr()));
  check.kill();
  assert.equal((await second.done).code, 0);
  assert.equal((await build.done).code, 0);
});

test("a typecheck that has waited long enough starts on what any heavy command needs, and a small box asks for less", async (t) => {
  const b = box(t, { memory: 8 * GiB, available: 3000 });
  assert.equal((await b.run(["pnpm", "typecheck"], { FAKE_ID: "a", HEAVY_PATIENCE_S: "1" }).done).code, 0);
  assert.ok(b.started("a"));
  const small = box(t, { memory: 4 * GiB, available: 2300 });
  assert.equal((await small.run(["pnpm", "typecheck"], { FAKE_ID: "a" }).done).code, 0);
});

test("with helper classes off, tsc, vitest, jest and expo by name run straight through, as before", async (t) => {
  const b = box(t, { memory: 4 * GiB, available: 3000 });
  const holder = b.run(["pnpm", "build"], { FAKE_ID: "a", FAKE_SLEEP: "30", HELPER_CLASSES: "0" });
  await until(() => b.started("a"));
  for (const args of [["tsc"], ["vitest", "run"], ["jest"], ["expo", "export"]]) {
    const r = await b.run(args, { FAKE_ID: args[0], HELPER_CLASSES: "0" }, b.repo).done;
    assert.equal(r.code, 0, args[0]);
    assert.doesNotMatch(r.stderr, /waiting/);
  }
  holder.kill();
});

test("a repository can leave a heavy command to GitHub: exit 3 stops it before it takes a slot, and anything else runs it", async (t) => {
  const b = box(t);
  mkdirSync(join(b.repo, "scripts"));
  const rule = (body) => writeFileSync(join(b.repo, "scripts", "bot-machine.mjs"), body);
  const cwd = join(b.repo, "src", "deep");
  // Node alone, not its folder: on a bot's machine that folder holds the installed lock too, and the two would start
  // each other for good.
  symlinkSync(process.execPath, join(b.root, "bin", "node"));
  const env = { BOT_LEAVE_FULL_RUNS: "1" };
  rule('if (process.argv.slice(2).join(" ") === "refuse jest --ci") { console.error("GitHub runs it"); process.exit(3); }');
  const refused = await b.run(["jest", "--ci"], { ...env, FAKE_ID: "refused" }, cwd).done;
  assert.deepEqual([refused.code, refused.stderr.trim()], [3, "GitHub runs it"]);
  assert.equal(b.started("refused"), false);
  assert.equal((await b.run(["jest"], { ...env, FAKE_ID: "allowed" }, cwd).done).code, 0);
  assert.equal((await b.run(["jest", "--ci"], { ...env, HEAVY_LOCK_HELD: "1", FAKE_ID: "nested" }, cwd).done).code, 0, "a precheck's own runs are never asked");
  rule("throw new Error('broken')");
  assert.equal((await b.run(["jest", "--ci"], { ...env, FAKE_ID: "broken" }, cwd).done).code, 0, "a broken rule never blocks");
  rule("setTimeout(() => process.exit(3), 5000)");
  assert.equal((await b.run(["jest", "--ci"], { ...env, HEAVY_RULE_S: "0.3", FAKE_ID: "hung" }, cwd).done).code, 0, "a rule that hangs is given up on");
  rule("process.exit(3)");
  assert.equal((await b.run(["jest", "--ci"], { ...env, HEAVY_LOCK: "0", FAKE_ID: "off" }, cwd).done).code, 0, "HEAVY_LOCK=0 turns the rule off too");
  assert.equal((await b.run(["jest", "--ci"], { FAKE_ID: "default" }, cwd).done).code, 0, "without BOT_LEAVE_FULL_RUNS=1 the rule is off by default");
  for (const id of ["allowed", "nested", "broken", "hung", "off", "default"]) assert.ok(b.started(id), id);
});
