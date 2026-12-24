// SUPA-317: helpers are light and heavy commands share slots (brief projects/helper-classes-and-budgets/brief.md).
// Dispatch is no longer held to 3 code steps; it is held to the light helpers the box's bound allows now, and
// `work budget` (and the top of `work overview`) says how many light helpers and heavy slots are free.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { correctiveHint, orient, overviewText, work } from "../src/work.mjs";
import { budgetText, helperSpawnOf, lightCap, lightFull } from "../src/budget.mjs";
import { runCommand } from "../src/scripts.js";
import { workList } from "../../../apps/mcp/src/orient/workList.js";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import flags from "../../../packages/shared/src/flags.cjs";

process.env.WORK_HELPERS_HOLD_MS = "0";

function withEnv(t, values) {
  const old = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  t.after(() => {
    for (const [name, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

function codeRows(t, count) {
  const dir = mkdtempSync(join(tmpdir(), "runner-classes-"));
  const holders = new Set();
  t.after(() => {
    for (const child of holders) { try { child.kill("SIGKILL"); } catch { /* ended */ } }
    rmSync(dir, { recursive: true, force: true });
  });
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const items = Array.from({ length: count }, (_, i) => ({ kind: "doc", note: "code" + i + ".md", thread: "lifecycle:code", at: i }));
  const call = (fields) => orient("https://test.invalid/mcp", "worker", fields, async (_, init) =>
    Response.json({ result: await workList("worker", { items, projects: [], cursor: 5 }, JSON.parse(init.body).params.arguments) }));
  const invoke = (...args) => work(dir, call, args);
  // A process holding one of the box's locks, as a heavy command or a helper does.
  const hold = async (file) => {
    const child = spawn("flock", ["-x", join(dir, file), "sleep", "60"], { stdio: "ignore" });
    holders.add(child);
    await new Promise((resolve) => setTimeout(resolve, 150));
    return child;
  };
  return { dir, invoke, hold, async claims() {
    await invoke("start");
    return (await invoke("list")).map((row) => row.claim);
  } };
}
const wave = (claims) => claims.flatMap((claim, i) => (i ? ["+", claim] : [claim]));

test("with helper classes on, code steps are not held to 3: up to the helper limit start at once", async (t) => {
  withEnv(t, { HELPER_CLASSES: undefined, HEAVY_LOCK: undefined, INBOX_BUILD_LIMIT: undefined, INBOX_HELPER_LIMIT: "10", BOX_MEMORY_MIB: "8192" });
  const { invoke, claims } = codeRows(t, 10);
  const code = await claims();
  assert.deepEqual(await invoke("dispatch", ...wave(code)), { dispatched: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] });
});

test("off (HELPER_CLASSES=0), the cap of 3 code steps is back", async (t) => {
  withEnv(t, { HELPER_CLASSES: "0", HEAVY_LOCK: undefined, INBOX_BUILD_LIMIT: undefined, INBOX_HELPER_LIMIT: "10", BOX_MEMORY_MIB: "8192" });
  const { invoke, claims } = codeRows(t, 4);
  await assert.rejects(invoke("dispatch", ...wave(await claims())), /Build limit/);
});

test("a dispatch past the light count is refused with the count, and the main run is not a helper", async (t) => {
  withEnv(t, { HELPER_CLASSES: undefined, HEAVY_LOCK: undefined, INBOX_BUILD_LIMIT: undefined, INBOX_HELPER_LIMIT: "20", BOX_MEMORY_MIB: "8192" });
  const { invoke, claims, hold } = codeRows(t, 14);
  const code = await claims();
  // A heavy command holds a slot: 10 helpers fit beside it and the main run on Standard-3.
  await hold("light.main");
  await hold("heavy.slot.1");
  assert.equal((await invoke("dispatch", ...wave(code.slice(0, 10)))).dispatched.length, 10);
  const error = await invoke("dispatch", code[10]).then(() => null, (e) => e);
  assert.equal(error?.message, "Light full");
  assert.equal(correctiveHint(error), "Light helpers full (10 of 10 while a heavy command runs). Wait for a helper to finish, then dispatch.");
});

test("a finished helper frees a light place; with no heavy command 13 fit on Standard-3", async (t) => {
  withEnv(t, { HELPER_CLASSES: undefined, HEAVY_LOCK: undefined, INBOX_BUILD_LIMIT: undefined, INBOX_HELPER_LIMIT: "20", BOX_MEMORY_MIB: "8192" });
  const { dir, invoke, claims } = codeRows(t, 15);
  const code = await claims();
  assert.equal((await invoke("dispatch", ...wave(code.slice(0, 13)))).dispatched.length, 13);
  await assert.rejects(invoke("dispatch", code[13]), (e) => correctiveHint(e) === "Light helpers full (13 of 13). Wait for a helper to finish, then dispatch.");
  writeFileSync(join(dir, "helper-1.json"), JSON.stringify({ status: "done", report: "evidence" }));
  assert.deepEqual(await invoke("dispatch", code[13]), { dispatched: [14] });
});

test("a dispatch is refused when the lock files cannot be opened", async (t) => {
  withEnv(t, { HELPER_CLASSES: undefined, HEAVY_LOCK: undefined, INBOX_HELPER_LIMIT: "6", BOX_MEMORY_MIB: "8192" });
  const { dir, invoke, claims } = codeRows(t, 1);
  const [claim] = await claims();
  symlinkSync(join(dir, "missing", "lock"), join(dir, "admission.lock"));
  const error = await invoke("dispatch", claim).then(() => null, (e) => e);
  assert.equal(error?.message, "Lock files");
  assert.match(correctiveHint(error), /^heavy-lock: cannot open the lock files; the dispatch did not run\./);
});

test("work budget: the box, live memory and its largest processes, light helpers and heavy slots, and both definitions", async (t) => {
  withEnv(t, { HELPER_CLASSES: undefined, HEAVY_LOCK: undefined, INBOX_HELPER_LIMIT: "10", BOX_MEMORY_MIB: "8192" });
  const { dir, invoke, claims, hold } = codeRows(t, 3);
  const code = await claims();
  await invoke("dispatch", ...wave(code));
  await hold("heavy.slot.1");
  const text = await invoke("budget");
  const lines = text.split("\n");
  assert.equal(lines[0], "Box: Standard-3 (8 GiB, 2 vCPU)");
  assert.match(lines[1], /^Memory now: 8\.0 GiB total, \d+\.\d GiB used, \d+\.\d GiB free\. Largest: [^,]+ \d+ MiB(, [^,]+ \d+ MiB){0,4}\.$/);
  assert.equal(lines[2], "Light helpers: 3 of 10 running, 7 free. Light = reading or editing code, docs, reviews, directing, analysis, mail.");
  assert.equal(lines[3], "Heavy slots: 1 of 2 in use, 1 free. Heavy = builds, typechecks, full test runs, installs, exports.");
  // The same lines lead `work overview`, before its rows.
  const printed = overviewText(dir, [{ claim: "a:1" }], { helperLimit: 10, jobs: {} });
  assert.match(printed, /^Box: Standard-3 \(8 GiB, 2 vCPU\)\nMemory now: [^\n]+\nLight helpers: 0 of 10 running, 10 free\. Light = [^\n]+\nHeavy slots: 1 of 2 in use, 1 free\. Heavy = [^\n]+\n\[\{"claim":"a:1"\}\]$/);
});

test("work overview still prints its rows when the budget cannot be read", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "runner-classes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(join(dir, "missing", "lock"), join(dir, "admission.lock"));
  assert.equal(overviewText(dir, [{ claim: "a:1" }, { claim: "b:2" }], null), 'Budget unavailable: run /tmp/botrun/work budget.\n[{"claim":"a:1"},\n{"claim":"b:2"}]');
});

test("budget words: waiting heavy commands, unknown memory, a full box, and helper classes off", () => {
  const status = { label: "Standard-1", box_mib: 4096, vcpu: 0.5, mem_mib: 3900, free_mib: 1000, free_known: 1, light: 3, helpers: 2, held: 1, slots: 1, waiters: 1, counted_slots: 1, fit: 2, top: [] };
  assert.equal(budgetText(status, { helperLimit: 6, running: 2 }), [
    "Box: Standard-1 (4 GiB, 0.5 vCPU)",
    "Memory now: 3.8 GiB total, 2.8 GiB used, 1.0 GiB free.",
    "Light helpers: 2 of 2 running, 0 free. Light = reading or editing code, docs, reviews, directing, analysis, mail.",
    "Heavy slots: 1 of 1 in use, 0 free, 1 waiting. Heavy = builds, typechecks, full test runs, installs, exports.",
  ].join("\n"));
  assert.match(budgetText({ ...status, free_known: 0 }, { helperLimit: 6, running: 0 }), /\nMemory now: unknown on this box\.\n/);
  assert.match(budgetText(status, { helperLimit: 6, running: 2, classes: false, buildLimit: 3 }), /\nHelpers: 2 of 6 running; at most 3 on code steps at once, and one heavy command at a time on this box\.$/);
  // The light count is the bound's, the helper limit's and the hard cap's, whichever is lowest.
  assert.equal(lightCap({ fit: 21 }, 20), 20);
  assert.equal(lightCap({ fit: 13 }, 20), 13);
  assert.equal(lightCap({ fit: 13 }, 6), 6);
  assert.equal(lightFull({ counted_slots: 0 }, 13, 13), "Light helpers full (13 of 13). Wait for a helper to finish, then dispatch.");
});

test("boxFor: helper_limit 10 picks Standard-3, 11 to 20 Standard-4 (14), and each box's counts follow the bound", () => {
  for (const limit of [7, 8, 9, 10]) assert.equal(botRunner.boxFor(limit).instance, "standard-3");
  for (const limit of [11, 12, 15, 18, 19, 20]) assert.equal(botRunner.boxFor(limit).instance, "standard-4");
  for (const box of botRunner.BOXES) {
    const memory = box.memoryGiB;
    assert.equal(box.besideHeavy, (memory - 1 - 1.5) / 0.5 - 1, box.label);
    assert.ok(1 + 0.5 * (box.besideHeavy + 1) + 1.5 <= memory);
    assert.ok(box.heavySlots <= Math.ceil(box.vcpu));
  }
});

test("the runner.helper-classes flag is on by default and expires within 7 days", () => {
  const flag = flags.FLAGS["runner.helper-classes"];
  assert.ok(flag);
  assert.equal(flag.defaultOn, true);
  assert.equal(flag.added, "2026-12-23");
  assert.equal(flag.expires, "2026-12-30");
});

test("helpers start through light-run when the image has it and the switches are on", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "runner-classes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lightRun = join(dir, "light-run");
  writeFileSync(lightRun, "");
  assert.ok(existsSync(lightRun));
  assert.deepEqual(helperSpawnOf("claude -p", 4, {}, lightRun), [lightRun, ["helper-4", "bash", "-c", "exec claude -p"]]);
  for (const env of [{ HELPER_CLASSES: "0" }, { HEAVY_LOCK: "0" }]) assert.deepEqual(helperSpawnOf("claude -p", 4, env, lightRun), ["bash", ["-c", "exec claude -p"]]);
  assert.deepEqual(helperSpawnOf("claude -p", 4, {}, join(dir, "none")), ["bash", ["-c", "exec claude -p"]]);
});

test("the run script takes the main run's light lock unless helper classes are off", () => {
  for (const harness of ["claude-code", "codex", "antigravity"]) {
    const script = runCommand(harness)[2];
    const line = script.split("\n").find((l) => l.includes("light.main"));
    assert.ok(line, harness);
    assert.match(line, /if \[ "\$\{HELPER_CLASSES:-1\}" != 0 \]; then \{ : >> \/tmp\/botrun\/light\.main && exec 7< \/tmp\/botrun\/light\.main && flock -n 7; \} 2>\/dev\/null; fi/);
    assert.ok(script.indexOf(line) < script.indexOf("launched"), "before the harness starts");
  }
});
