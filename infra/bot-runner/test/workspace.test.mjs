/**
 * A bot's kept workspace (`src/workspace.js`): a container snapshot taken when a run ends, restored when the next one
 * starts on the same image, swept of every credential first, and dropped on reset.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { linkSync, symlinkSync, rmSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { askOf } from "../src/asks.js";
import { statusOf } from "../src/ledger.js";
import { RUN_SECRETS, mcpConfigOf, promptOf, runCommand, secretCheckScript, sweepCommand } from "../src/scripts.js";
import { IMAGE, INSTANCE, RESTORE_FAILED, dropWorkspace, keepWorkspace, openWorkspace, workspaceOf } from "../src/workspace.js";

const IMAGE_A = "registry.example.test/bot-runner@sha256:aaaa";
const IMAGE_B = "registry.example.test/bot-runner@sha256:bbbb";

/** Durable Object storage, in memory. */
function storage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    async get(key) {
      return map.get(key);
    },
    async put(key, value) {
      map.set(key, value);
    },
    async delete(key) {
      return map.delete(key);
    },
  };
}

/**
 * `ctx.container`, mocked: records every call in order. `ready` says whether a restored container answers; `sweep` is
 * the exit code the sweep returns.
 */
function container({ image = IMAGE_A, running = false, ready = true, sweep = 0, snapshotThrows = false, startThrows = false } = {}) {
  const calls = [];
  const box = {
    calls,
    running,
    images: image === null ? undefined : { [IMAGE]: image },
    start(options) {
      calls.push(["start", options]);
      if (startThrows && options.containerSnapshot) throw new Error("snapshot not found");
      box.running = true;
      box.restoring = Boolean(options.containerSnapshot);
    },
    async destroy() {
      calls.push(["destroy"]);
      box.running = false;
    },
    async exec(command, options) {
      calls.push(["exec", command, options]);
      const isSweep = command.join(" ") === sweepCommand().join(" ");
      const code = isSweep ? sweep : box.restoring && !ready ? 1 : 0;
      if (box.restoring && !ready && !isSweep) throw new Error("container not ready");
      return { exitCode: Promise.resolve(code), output: async () => ({ stdout: new Uint8Array(), stderr: new Uint8Array() }) };
    },
    async snapshotContainer(options) {
      calls.push(["snapshot", options]);
      if (snapshotThrows) throw new Error("snapshots need the durable_object policy");
      return { id: "snap-2", size: 1234 };
    },
  };
  return box;
}

const noSleep = async () => {};
const kept = (image = IMAGE_A) => ({ workspace: { snapshot: { id: "snap-1" }, image, at: 1000 } });

test("a kept workspace is restored when the image is the one it was taken on", async () => {
  const box = container();
  const store = storage(kept());
  const opened = await openWorkspace(box, store, { sleep: noSleep });
  assert.deepEqual(opened, { restored: true, note: null });
  const [, options] = box.calls[0];
  assert.deepEqual(options.containerSnapshot, { id: "snap-1" });
  assert.equal("image" in options, false, "image and containerSnapshot are exclusive");
  assert.equal(options.instance, INSTANCE);
  assert.equal(options.enableInternet, true);
  assert.equal(box.calls.filter(([name]) => name === "start").length, 1);
});

test("a workspace kept on another image is not restored, and is dropped", async () => {
  const box = container({ image: IMAGE_B });
  const store = storage(kept(IMAGE_A));
  const opened = await openWorkspace(box, store, { sleep: noSleep });
  assert.deepEqual(opened, { restored: false, note: null });
  const [, options] = box.calls[0];
  assert.equal(options.containerSnapshot, undefined);
  assert.equal(options.image, IMAGE_B);
  assert.equal(store.map.has("workspace"), false);
});

test("with nothing kept the container starts fresh from the image", async () => {
  const box = container();
  const opened = await openWorkspace(box, storage(), { sleep: noSleep });
  assert.deepEqual(opened, { restored: false, note: null });
  assert.deepEqual(box.calls[0], ["start", { image: IMAGE_A, instance: INSTANCE, enableInternet: true }]);
});

test("under the default scheduling policy (no named images) nothing is restored and start is as before", async () => {
  const box = container({ image: null });
  const opened = await openWorkspace(box, storage(kept()), { sleep: noSleep });
  assert.deepEqual(opened, { restored: false, note: null });
  assert.deepEqual(box.calls[0], ["start", { enableInternet: true }]);
});

test("a restore that fails starts fresh, drops the snapshot and says so", async () => {
  for (const failure of [{ ready: false }, { startThrows: true }]) {
    const box = container(failure);
    const store = storage(kept());
    const opened = await openWorkspace(box, store, { sleep: noSleep });
    assert.deepEqual(opened, { restored: false, note: RESTORE_FAILED }, JSON.stringify(failure));
    assert.equal(RESTORE_FAILED, "Started fresh: the kept workspace couldn't be restored.");
    assert.equal(store.map.has("workspace"), false);
    const starts = box.calls.filter(([name]) => name === "start").map(([, options]) => options);
    assert.deepEqual(starts.at(-1), { image: IMAGE_A, instance: INSTANCE, enableInternet: true });
    assert.equal(box.running, true);
  }
});

test("the hook before each start runs again when a failed restore starts fresh", async () => {
  const box = container({ ready: false });
  let hooked = 0;
  await openWorkspace(box, storage(kept()), { sleep: noSleep, beforeStart: async () => (hooked += 1) });
  assert.equal(hooked, 2);
});

test("a running container is left as it is", async () => {
  const box = container({ running: true });
  assert.deepEqual(await openWorkspace(box, storage(kept()), { sleep: noSleep }), { restored: false, note: null });
  assert.equal(box.calls.length, 0);
});

test("keeping: the credentials are swept before the snapshot, and the handle is stored with the image", async () => {
  const box = container({ running: true });
  const store = storage({ boxImage: IMAGE_A });
  const answer = await keepWorkspace(box, store, { now: 5000 });
  assert.deepEqual(answer, { kept: true });
  const names = box.calls.map(([name]) => name);
  assert.ok(names.indexOf("exec") >= 0 && names.indexOf("exec") < names.indexOf("snapshot"), "the sweep runs before the snapshot");
  assert.deepEqual(box.calls[names.indexOf("exec")][1], sweepCommand());
  assert.deepEqual(store.map.get("workspace"), { snapshot: { id: "snap-2" }, image: IMAGE_A, at: 5000 });
});

test("keeping: a sweep that fails or finds a run's secret keeps nothing new", async () => {
  for (const sweep of [1, 3]) {
    const box = container({ running: true, sweep });
    const store = storage({ ...kept(), boxImage: IMAGE_A });
    assert.equal((await keepWorkspace(box, store, { now: 5000 })).kept, false);
    assert.equal(box.calls.some(([name]) => name === "snapshot"), false, `sweep ${sweep}`);
    assert.deepEqual(store.map.get("workspace"), kept().workspace, "the last clean one stays");
  }
});

test("keeping: nothing under the default policy, nothing after a reset during the run, nothing when the snapshot fails", async () => {
  const plain = container({ running: true, image: null });
  assert.equal((await keepWorkspace(plain, storage(), {})).kept, false);
  assert.equal(plain.calls.length, 0);

  const reset = container({ running: true });
  const store = storage({ workspaceDroppedAt: 2000, boxImage: IMAGE_A });
  assert.equal((await keepWorkspace(reset, store, { startedAt: 1500 })).kept, false);
  assert.equal(reset.calls.length, 0);
  assert.equal((await keepWorkspace(reset, store, { startedAt: 2500 })).kept, true, "a run started after the reset is kept");

  const broken = container({ running: true, snapshotThrows: true });
  const fresh = storage({ boxImage: IMAGE_A });
  assert.equal((await keepWorkspace(broken, fresh, {})).kept, false);
  assert.equal(fresh.map.has("workspace"), false);
});

test("a run that spans a deploy never keeps its old box under the new image", async () => {
  const box = container();
  const store = storage(kept());
  await openWorkspace(box, store, { env: {} }, { sleep: noSleep });
  assert.equal(store.map.get("boxImage"), IMAGE_A);
  box.images = { [IMAGE]: IMAGE_B };
  assert.equal((await keepWorkspace(box, store, { now: 5000 })).kept, false);
  assert.equal(box.calls.some(([name]) => name === "snapshot"), false);
  assert.notEqual(store.map.get("workspace")?.image, IMAGE_B);
  // A run already going when this shipped has no note of its image, so it is not kept either.
  const unknown = container({ running: true });
  assert.equal((await keepWorkspace(unknown, storage(), {})).kept, false);
  assert.equal(unknown.calls.length, 0);
});

test("reset drops the handle and stops a running run from keeping its workspace", async () => {
  const store = storage(kept());
  assert.deepEqual(await dropWorkspace(store, 9000), { ok: true, dropped: true });
  assert.equal(store.map.has("workspace"), false);
  assert.equal(store.map.get("workspaceDroppedAt"), 9000);
  assert.deepEqual(await dropWorkspace(store, 9001), { ok: true, dropped: false });
});

test("status says whether a workspace is kept and since when, never its handle or image", () => {
  assert.deepEqual(workspaceOf(kept().workspace), { kept: true, at: 1000 });
  assert.deepEqual(workspaceOf(null), { kept: false, at: null });
  const status = statusOf({ ledger: null, state: "idle", workspace: kept().workspace });
  assert.deepEqual(status.workspace, { kept: true, at: 1000 });
  assert.equal(JSON.stringify(status).includes("snap-1"), false);
  assert.deepEqual(statusOf({ ledger: null, state: "idle" }).workspace, { kept: false, at: null });
});

test("asks: /reset takes a workspace and a bot, nothing else", () => {
  assert.deepEqual(askOf("/reset", JSON.stringify({ workspaceId: "ws_1", bot: "urkel" })), { workspaceId: "ws_1", bot: "urkel" });
  assert.equal(askOf("/reset", JSON.stringify({ workspaceId: "ws_1", bot: "urkel", snapshot: "x" })), null);
  assert.equal(askOf("/reset", JSON.stringify({ workspaceId: "../x", bot: "urkel" })), null);
});

/** Runs a shell script as if it were the container's, with HOME in a temporary folder. */
function sandbox() {
  const home = mkdtempSync(join(tmpdir(), "bot-home-"));
  const run = join(home, "run");
  mkdirSync(join(home, "work"), { recursive: true });
  mkdirSync(join(home, ".claude", "projects", "p"), { recursive: true });
  mkdirSync(run, { recursive: true });
  return { home, run };
}

const local = (script, { home, run }) => script.replaceAll("/tmp/botrun", run).replaceAll("/tmp/login", join(home, "login"));

test("the sweep removes the run folder and every credential file, and keeps the work and session history", () => {
  const box = sandbox();
  const { home, run } = box;
  writeFileSync(join(run, "mcp.json"), mcpConfigOf("https://example.test/mcp"));
  writeFileSync(join(run, "clean"), "");
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
  writeFileSync(join(home, ".claude.json"), "{}");
  writeFileSync(join(home, ".claude.json.backup"), "{}");
  writeFileSync(join(home, ".git-credentials"), "x");
  mkdirSync(join(home, ".config", "gh"), { recursive: true });
  writeFileSync(join(home, ".config", "gh", "hosts.yml"), "x");
  writeFileSync(join(home, "work", "notes.md"), "kept");
  writeFileSync(join(home, ".claude", "projects", "p", "s.jsonl"), "{}");
  const script = local(sweepCommand()[2], box).replace(/rm -rf \/tmp\/\* \/var\/tmp\/\*/, "true");
  execFileSync("bash", ["-c", script], { env: { HOME: home, PATH: process.env.PATH } });
  for (const gone of [run, join(home, ".claude", ".credentials.json"), join(home, ".claude.json"), join(home, ".claude.json.backup"), join(home, ".git-credentials"), join(home, ".config", "gh", "hosts.yml")]) {
    assert.equal(existsSync(gone), false, gone);
  }
  assert.equal(readFileSync(join(home, "work", "notes.md"), "utf8"), "kept");
  assert.equal(existsSync(join(home, ".claude", "projects", "p", "s.jsonl")), true);
});

test("the sweep refuses (exit 3) when the run's own check did not pass", () => {
  const box = sandbox();
  const script = local(sweepCommand()[2], box).replace(/rm -rf \/tmp\/\* \/var\/tmp\/\*/, "true");
  assert.throws(() => execFileSync("bash", ["-c", script], { env: { HOME: box.home, PATH: process.env.PATH }, stdio: "ignore" }), (error) => error.status === 3);
});

test("the run's secret check passes on clean files and fails when a secret of this run was written down", () => {
  const secret = ["sk-ant-oat01", "Z".repeat(30)].join("-");
  for (const leak of [null, ["work", "debug.log"], [".claude", "projects", "p", "s.jsonl"], [".bashrc"]]) {
    const box = sandbox();
    writeFileSync(join(box.home, "work", "notes.md"), "nothing here");
    if (leak) writeFileSync(join(box.home, ...leak), `token was ${secret}\n`);
    execFileSync("bash", ["-c", local(secretCheckScript(), box)], { env: { HOME: box.home, PATH: process.env.PATH, CLAUDE_CODE_OAUTH_TOKEN: secret, CONTEXT_TOKEN: "", SECRET_NAMES: RUN_SECRETS.join(" ") } });
    assert.equal(existsSync(join(box.run, "clean")), leak === null, JSON.stringify(leak));
  }
});

test("the secret check never puts a secret in an argument, and runs after Claude Code and before the exit is written", () => {
  assert.doesNotMatch(secretCheckScript(), /grep[^\n]*"\$s"/);
  assert.match(secretCheckScript(), /-f <\(/);
  const script = runCommand()[2];
  const claude = script.indexOf("claude -p");
  const check = script.indexOf(secretCheckScript());
  assert.ok(claude > 0 && check > claude, "the check runs after the harness");
  assert.ok(check < script.indexOf("> /tmp/botrun/exit.tmp"), "and before the poll can see the run as finished");
  assert.match(script, /code=\$\?/);
  assert.match(script, /echo \$code > \/tmp\/botrun\/exit\.tmp/);
  assert.match(mcpConfigOf("https://example.test/mcp"), /\$\{CONTEXT_TOKEN\}/, "the grant stays a placeholder in mcp.json");
});

test("the run's workspace is snapshotted after the transcript and before the container is destroyed", () => {
  const source = readFileSync(new URL("../src/runner.js", import.meta.url), "utf8");
  const poll = source.slice(source.indexOf("  async poll() {"), source.indexOf("  async transcript("));
  const transcript = poll.indexOf("this.transcript(");
  const keep = poll.indexOf("keepWorkspace(");
  assert.ok(transcript > 0 && keep > transcript, "kept after the transcript is read");
  assert.ok(keep < poll.indexOf("this.endRun("), "and before endRun destroys the container");
  const start = source.slice(source.indexOf("  async start() {"), source.indexOf("  async poll() {"));
  assert.match(start, /openBox\(/);
  assert.doesNotMatch(start, /container\.start\(/, "every run starts through openBox (warm.js), which opens the workspace");
  assert.match(readFileSync(new URL("../src/warm.js", import.meta.url), "utf8"), /openWorkspace\(/);
  assert.match(start, /lastError: opened\.note/);
});

test("the prompt tells the bot its workspace is kept and that a browser is there", () => {
  const prompt = promptOf({ botName: "Urkel", cardPath: "bots/ada/urkel/about.md" });
  assert.match(prompt, /~\/work.*kept between runs/);
  assert.match(prompt, /headless Chromium.*Playwright/);
  assert.match(prompt, /screenshot/i);
});

test("config: the kept-workspace class runs on the durable_object scheduling policy and the image has Playwright", () => {
  const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const json = JSON.parse(config.replace(/^\s*\/\/.*$/gm, ""));
  for (const scope of [json, json.env.staging]) {
    const kept = scope.containers.find((entry) => entry.class_name === "BotRunnerKept");
    assert.equal(kept.scheduling_policy, "durable_object");
    assert.deepEqual(kept.images, { [IMAGE]: { dockerfile: "./Dockerfile" } });
    assert.equal("max_instances" in kept, false, "not supported under durable_object");
    assert.deepEqual(scope.durable_objects.bindings, [{ name: "BOT_RUNNER_DO", class_name: "BotRunnerKept" }]);
  }
  assert.ok(json.migrations.some((step) => step.new_sqlite_classes?.includes("BotRunnerKept")));
  const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
  assert.match(dockerfile, /npm install -g playwright@\d+\.\d+\.\d+/);
  assert.match(dockerfile, /playwright install --with-deps chromium/);
  assert.match(dockerfile, /ENV PLAYWRIGHT_BROWSERS_PATH=\/opt\/pw-browsers/);
});

test("Google snapshot runs the real profile cleanup and keeps the last clean handle on failure", async t => {
  for (const scenario of ["clean", "copy", "hardlink", "second home", "symlink", "missing", "recreated", "no marker"]) {
    const root = mkdtempSync(join(tmpdir(), "agy-sweep-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = join(root, "home");
    const profile = join(root, "agy-private");
    const run = join(root, "run");
    const marker = "synthetic-profile-marker";
    mkdirSync(join(home, "work"), { recursive: true });
    writeFileSync(join(home, "work", "project"), "kept");
    mkdirSync(run);
    if (scenario !== "no marker") writeFileSync(join(run, "clean"), "");
    if (scenario === "symlink") symlinkSync(join(home, "work"), profile);
    else if (scenario !== "missing") {
      mkdirSync(join(profile, ".gemini"), { recursive: true });
      const file = join(profile, ".gemini", "session");
      writeFileSync(file, marker);
      if (scenario === "copy") writeFileSync(join(home, "work", "copy"), marker);
      if (scenario === "hardlink") linkSync(file, join(home, "work", "link"));
      if (scenario === "second home") mkdirSync(join(home, ".gemini"));
    }
    const store = storage({ ...kept(), boxImage: IMAGE_A });
    const box = container({ running: true });
    let result;
    box.exec = async ([, , script], options) => {
      if (script.includes("agy-profile.mjs clean")) assert.equal(options?.user, "1001:1001");
      else assert.equal(options?.user, "1000:1000");
      const safe = local(script, { home, run })
        .replaceAll("/tmp/agy-private", profile)
        .replaceAll("/usr/local/lib/agy-profile.mjs", fileURLToPath(new URL("../src/agy-profile.mjs", import.meta.url)))
        .replace("rm -rf /tmp/* /var/tmp/*", scenario === "recreated" ? `mkdir "${profile}"` : "true");
      assert.doesNotMatch(safe, /\/tmp\/\*|\/tmp\/agy-private/);
      result = spawnSync("bash", ["-c", safe], { env: { HOME: home, PATH: process.env.PATH }, encoding: "utf8" });
      return { exitCode: result.status };
    };
    let snapshots = 0;
    box.snapshotContainer = async () => {
      snapshots++;
      assert.equal(existsSync(profile), false);
      assert.equal(existsSync(run), false);
      return { id: "snap-2" };
    };
    const saved = await keepWorkspace(box, store, { harness: "antigravity" });
    assert.equal(result.status, scenario === "clean" ? 0 : scenario === "no marker" ? 3 : 4, scenario);
    assert.equal(result.stdout + result.stderr, "");
    assert.equal(saved.kept, scenario === "clean", scenario);
    assert.equal(snapshots, scenario === "clean" ? 1 : 0);
    assert.equal(store.map.get("workspace").snapshot.id, scenario === "clean" ? "snap-2" : "snap-1");
    assert.equal(readFileSync(join(home, "work", "project"), "utf8"), "kept");
  }
});

test("checking out Context in bot-dev does not block a snapshot on a public placeholder", t => {
  const secret = "placeholder-injected-with-private-suffix";
  for (const leaked of [false, true]) {
    const box = sandbox();
    t.after(() => rmSync(box.home, { recursive: true, force: true }));
    const source = readFileSync(new URL("../src/work.mjs", import.meta.url), "utf8");
    assert.ok(source.includes("placeholder-injected"));
    writeFileSync(join(box.home, "work", "work.mjs"), source);
    if (leaked) writeFileSync(join(box.home, "work", "debug.log"), secret);
    execFileSync("bash", ["-c", local(secretCheckScript(), box)], {
      env: { HOME: box.home, PATH: process.env.PATH, CONTEXT_TOKEN: "placeholder-injected",
        CLAUDE_CODE_OAUTH_TOKEN: secret, SECRET_NAMES: RUN_SECRETS.join(" ") },
    });
    assert.equal(existsSync(join(box.run, "clean")), !leaked);
  }
});

test("all project launchers can find tools installed by setup in the bot home", t => {
  const box = sandbox();
  t.after(() => rmSync(box.home, { recursive: true, force: true }));
  const bin = join(box.home, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "fixture-tool"), "#!/bin/sh\necho ready\n", { mode: 0o700 });
  for (const harness of ["claude-code", "codex", "antigravity"]) {
    const script = runCommand(harness)[2];
    const path = script.split("\n").find(line => line.trim().startsWith("export PATH="));
    assert.ok(path, harness);
    assert.ok(script.indexOf(path) > script.indexOf("setup.sh"));
    assert.ok(script.indexOf(path) < script.indexOf("timeout --kill-after=30"));
    const result = execFileSync("bash", ["-c", path + "\nHOME=/tmp/agy-private fixture-tool"], {
      env: { HOME: box.home, PATH: "/usr/bin:/bin" }, encoding: "utf8",
    });
    assert.equal(result.trim(), "ready");
  }
});

import { boxFor } from "../src/container.js";
test("boxFor: off is always standard-1; on picks the smallest box that holds the limit", () => {
  // The shared flag is on (Seyi, 2026-12-23), so a run with no argument follows its helper limit. With helper classes
  // on (SUPA-317), the limit must fit beside one heavy slot: up to 2 on standard-1, 3 to 6 on standard-2, 7 to 10 on
  // standard-3, 11 and up on standard-4.
  assert.equal(boxFor(2), "standard-1");
  assert.equal(boxFor(6), "standard-2");
  assert.equal(boxFor(10), "standard-3");
  assert.equal(boxFor(22), "standard-4");
  for (const flag of [false, "1", "true", 1]) assert.equal(boxFor(22, flag), "standard-1");
  for (const [limit, box] of [[1, "standard-1"], [2, "standard-1"], [3, "standard-2"], [6, "standard-2"], [7, "standard-3"], [10, "standard-3"], [11, "standard-4"], [18, "standard-4"], [19, "standard-4"], [20, "standard-4"], [99, "standard-4"], [NaN, "standard-1"]]) {
    assert.equal(boxFor(limit, true), box, `helper_limit ${limit}`);
    assert.equal(boxFor(limit, true, "1"), box, `helper_limit ${limit}`);
  }
  // Helper classes off (HELPER_CLASSES=0): the flat count of before.
  assert.equal(boxFor(6, true, "0"), "standard-1");
  assert.equal(boxFor(7, true, "0"), "standard-2");
  assert.equal(boxFor(9, true, "0"), "standard-2");
  // 10 helpers get standard-3 (8 GiB), with room for heavy builds beside the helpers.
  assert.equal(boxFor(10, true, "0"), "standard-3");
  assert.equal(boxFor(14, true, "0"), "standard-3");
  assert.equal(boxFor(15, true, "0"), "standard-4");
  assert.equal(boxFor(99, true, "0"), "standard-4");
  assert.equal(boxFor(NaN, true, "0"), "standard-1");
});

test("asks: /stop takes a workspace and a bot, nothing else", () => {
  assert.deepEqual(askOf("/stop", JSON.stringify({ workspaceId: "ws_1", bot: "workhorse" })), { workspaceId: "ws_1", bot: "workhorse" });
  assert.equal(askOf("/stop", JSON.stringify({ workspaceId: "ws_1", bot: "workhorse", force: true })), null);
});
