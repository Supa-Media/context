// SUPA-309: heavy commands on a bot's box take turns through one lock (`src/heavy-lock.sh`), so several helpers can be
// on code steps at once without two app exports or full test runs filling the box (SUPA-241). These run with
// HELPER_CLASSES=0, the rollback to that single lock; SUPA-317's heavy slots are in heavySlots.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../src/heavy-lock.sh", import.meta.url));

function box(t) {
  const root = mkdtempSync(join(tmpdir(), "heavy-lock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const shims = join(root, "sbin");
  const bin = join(root, "bin");
  mkdirSync(shims);
  mkdirSync(bin);
  const log = join(root, "log");
  writeFileSync(log, "");
  for (const name of ["npm", "pnpm", "npx", "yarn"]) {
    symlinkSync(SCRIPT, join(shims, name));
    // The real command: writes when it starts and ends, and sleeps FAKE_SLEEP seconds. NESTED runs pnpm again inside.
    writeFileSync(join(bin, name), [
      // Bash's own clock: the runner image's `date` ignores %3N's width and drops leading zeros, so its stamps misorder.
      "#!/bin/bash",
      `echo "start $FAKE_ID \${EPOCHREALTIME//[.,]/}" >> ${JSON.stringify(log)}`,
      '[ -n "${NESTED:-}" ] && NESTED= pnpm install',
      // In the background, so a TERM ends this command at once, as it ends a real one.
      'sleep "${FAKE_SLEEP:-0}" > /dev/null 2>&1 & wait $!',
      `echo "end $FAKE_ID \${EPOCHREALTIME//[.,]/}" >> ${JSON.stringify(log)}`,
    ].join("\n") + "\n");
    chmodSync(join(bin, name), 0o755);
  }
  const env = { PATH: `${shims}:${bin}:/usr/bin:/bin`, HEAVY_LOCK_FILE: join(root, "heavy.lock"), HELPER_CLASSES: "0" };
  const run = (args, extra = {}) => {
    const child = spawn(join(shims, args[0]), args.slice(1), { env: { ...env, ...extra }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const done = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal, stderr })));
    return { child, done, stderr: () => stderr };
  };
  const events = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => {
    const [what, id, at] = line.split(" ");
    assert.match(at, /^\d{16}$/, "a stamp in microseconds");
    return { what, id, at: Number(at) };
  });
  return { run, events, root };
}

const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
};

test("two heavy commands run one after the other, and the second says it is waiting for another build", async (t) => {
  const { run, events } = box(t);
  const first = run(["pnpm", "test"], { FAKE_ID: "a", FAKE_SLEEP: "0.6" });
  await until(() => events().some((e) => e.what === "start"));
  const second = run(["npx", "expo", "export"], { FAKE_ID: "b", FAKE_SLEEP: "0" });
  const [a, b] = await Promise.all([first.done, second.done]);
  assert.equal(a.code, 0);
  assert.equal(b.code, 0);
  const log = events();
  const endA = log.find((e) => e.what === "end" && e.id === "a").at;
  const startB = log.find((e) => e.what === "start" && e.id === "b").at;
  assert.ok(startB >= endA, `the second started ${endA - startB} ms before the first ended`);
  assert.match(b.stderr, /heavy-lock: waiting for another build \(pnpm test, pid \d+\) to finish before npx export/);
  assert.match(b.stderr, /the other build finished; starting npx export/);
});

test("a light command runs beside a heavy one without waiting", async (t) => {
  const { run, events } = box(t);
  const heavy = run(["pnpm", "install"], { FAKE_ID: "a", FAKE_SLEEP: "0.8" });
  await until(() => events().some((e) => e.what === "start"));
  const light = run(["npm", "view", "react", "version"], { FAKE_ID: "b" });
  const b = await light.done;
  assert.equal(b.code, 0);
  assert.ok(events().some((e) => e.what === "end" && e.id === "b"));
  assert.ok(!events().some((e) => e.what === "end" && e.id === "a"), "the light command waited for the heavy one");
  assert.doesNotMatch(b.stderr, /waiting/);
  await heavy.done;
});

test("killing the holder frees the lock for the next build", async (t) => {
  const { run, events } = box(t);
  const holder = run(["pnpm", "build"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => events().some((e) => e.what === "start"));
  const waiter = run(["yarn", "test"], { FAKE_ID: "b" });
  await until(() => /waiting for another build/.test(waiter.stderr()));
  // The helper pool stops a helper by killing its whole process group (`helperPool.mjs`).
  process.kill(-holder.child.pid, "SIGKILL");
  const b = await waiter.done;
  assert.equal(b.code, 0);
  assert.ok(events().some((e) => e.what === "end" && e.id === "b"));
  assert.ok(!events().some((e) => e.what === "end" && e.id === "a"));
});

test("a stopped holder stops its command too, so no build runs on outside the lock", async (t) => {
  const { run, events } = box(t);
  const holder = run(["pnpm", "build"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  await until(() => events().some((e) => e.what === "start"));
  holder.child.kill("SIGTERM");
  const a = await holder.done;
  assert.notEqual(a.code, 0);
  assert.ok(!events().some((e) => e.what === "end" && e.id === "a"));
  const b = await run(["pnpm", "test"], { FAKE_ID: "b" }).done;
  assert.doesNotMatch(b.stderr, /waiting/);
});

test("a wait ends at the run's deadline, and nothing runs once it has passed", async (t) => {
  const { run, events } = box(t);
  const holder = run(["pnpm", "test"], { FAKE_ID: "a", FAKE_SLEEP: "30" });
  t.after(() => { try { process.kill(-holder.child.pid, "SIGKILL"); } catch { /* ended */ } });
  await until(() => events().some((e) => e.what === "start"));
  const started = Date.now();
  const waiter = await run(["npm", "run", "typecheck"], { FAKE_ID: "b", POOL_DEADLINE_MS: String(Date.now() + 700) }).done;
  assert.equal(waiter.code, 75);
  assert.ok(Date.now() - started < 5000);
  assert.match(waiter.stderr, /waiting for another build/);
  assert.match(waiter.stderr, /gave up waiting for another build at the run's deadline; npm typecheck did not run/);
  const late = await run(["npm", "ci"], { FAKE_ID: "c", POOL_DEADLINE_MS: String(Date.now() - 1000) }).done;
  assert.equal(late.code, 75);
  assert.match(late.stderr, /deadline passed \d+ ms ago/);
  assert.ok(!events().some((e) => e.id !== "a"), "a command ran after giving up");
});

test("a heavy command that runs another inside it does not wait for itself", async (t) => {
  const { run, events } = box(t);
  const outer = await run(["pnpm", "precheck"], { FAKE_ID: "a", NESTED: "1", POOL_DEADLINE_MS: String(Date.now() + 3000) }).done;
  assert.equal(outer.code, 0);
  assert.doesNotMatch(outer.stderr, /waiting/);
  assert.equal(events().filter((e) => e.what === "end").length, 2);
});

test("the shims stand in /usr/local/bin and find the real command where the image moved it", async (t) => {
  const { run, events, root } = box(t);
  // PATH without the real commands' folder: the shim falls back to HEAVY_LOCK_REAL (the image's heavy-lock/real).
  const result = await run(["npm", "test"], { FAKE_ID: "a", PATH: `${join(root, "sbin")}:/usr/bin:/bin`, HEAVY_LOCK_REAL: join(root, "bin") }).done;
  assert.equal(result.code, 0);
  assert.ok(events().some((e) => e.what === "end" && e.id === "a"));
  const missing = await run(["npm", "test"], { PATH: `${join(root, "sbin")}:/usr/bin:/bin`, HEAVY_LOCK_REAL: join(root, "none") }).done;
  assert.equal(missing.code, 127);
});

test("HEAVY_LOCK=0 turns the lock off", async (t) => {
  const { run, events } = box(t);
  const holder = run(["pnpm", "test"], { FAKE_ID: "a", FAKE_SLEEP: "0.8" });
  await until(() => events().some((e) => e.what === "start"));
  const b = await run(["pnpm", "test"], { FAKE_ID: "b", HEAVY_LOCK: "0" }).done;
  assert.equal(b.code, 0);
  assert.ok(!events().some((e) => e.what === "end" && e.id === "a"));
  await holder.done;
});

test("the image puts the lock in front of pnpm, npm, npx, yarn, tsc, vitest, jest and expo, as root, for login shells and Node 22 too", () => {
  const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
  const install = dockerfile.indexOf("ln -s /usr/local/lib/heavy-lock/heavy-lock.sh /usr/local/bin/$name");
  assert.ok(install > 0);
  assert.match(dockerfile, /for name in pnpm npm npx yarn tsc vitest jest expo; do/);
  // SUPA-317: helpers start through light-run, and work.mjs reads the budget through budget.mjs beside it.
  assert.match(dockerfile, /ln -s \/usr\/local\/lib\/heavy-lock\/heavy-lock.sh \/usr\/local\/lib\/heavy-lock\/light-run/);
  assert.match(dockerfile, /COPY [^\n]*src\/budget\.mjs[^\n]* \/usr\/local\/lib\//);
  assert.ok(install < dockerfile.indexOf("USER bot"), "installed as root");
  // After every global npm install, so the image's own installs never wait on the lock.
  assert.ok(install > dockerfile.lastIndexOf("npm install -g"));
  assert.match(dockerfile, /PATH="\/usr\/local\/lib\/heavy-lock\/bin:\/opt\/node22\/bin:\$PATH"/);
});

test("the runner Worker's HELPER_CLASSES and the person's flag reach the box as 1 or 0 (SUPA-317)", async () => {
  const { runEnvOf } = await import("../src/scripts.js");
  const of = (worker, run = {}) => runEnvOf({ harness: "claude-code", ...run }, {}, worker).HELPER_CLASSES;
  assert.equal(of({}), "1");
  assert.equal(of({ HELPER_CLASSES: "1" }), "1");
  assert.equal(of({ HELPER_CLASSES: "0" }), "0");
  assert.equal(of({ HELPER_CLASSES: "off" }), "0");
  // The gateway's `runner.helper-classes` flag, off for the bot's person; an older gateway sends no field: on.
  assert.equal(of({}, { helperClasses: false }), "0");
  assert.equal(of({}, { helperClasses: true }), "1");
  assert.equal(of({ HELPER_CLASSES: "0" }, { helperClasses: true }), "0");
  assert.equal(runEnvOf({ harness: "claude-code", environment: { variables: { HELPER_CLASSES: "0" } } }, {}, {}).HELPER_CLASSES, "1");
});

test("the runner Worker's HEAVY_LOCK reaches the box as 1 or 0: on unless 0 or off", async () => {
  const { runEnvOf } = await import("../src/scripts.js");
  const of = (value) => runEnvOf({ harness: "claude-code" }, {}, value === undefined ? {} : { HEAVY_LOCK: value }).HEAVY_LOCK;
  assert.equal(of(undefined), "1");
  assert.equal(of("1"), "1");
  assert.equal(of("0"), "0");
  assert.equal(of("off"), "0");
  // An environment variable of the bot's own never turns it off: the Worker's value is set after them.
  assert.equal(runEnvOf({ harness: "claude-code", environment: { variables: { HEAVY_LOCK: "0" } } }, {}, {}).HEAVY_LOCK, "1");
});
