/**
 * The helpers Tex asked for, in the box (`src/texPool.mjs`, SUPA-367): the shipped launch command, pool and stop, with a
 * stand-in `claude`. Real processes, no model and no Context.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted): not counting busy processes as progress fails "says
 * nothing but works"; a reap that kills nothing fails "hands back its answer", which
 * looks for what a helper left running; opening a conversation that isn't there fails "is refused when it can't".
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { finishCommand, helperCommandOf, messageCommand, assignCommand, outcomeOf, poolCommand, readCommand, readOf, reapCommand, stopCommand } from "../src/texHelperScripts.js";
import { box, linux, until } from "./coordinatorBox.mjs";

/** A box with the pool running, driven by the commands the runner sends. */
async function pool(t, extra = {}) {
  // Before the box's own, which deletes the folder the helpers watch.
  let stop = () => {};
  t.after(() => stop());
  const b = await box(t, [], "");
  // A helper that works until its brief's file is there, leaving a process behind in a group of its own.
  writeFileSync(join(b.base, "bin", "claude"), `#!/usr/bin/env node
const fs = require("node:fs"), { spawn } = require("node:child_process");
const input = fs.readFileSync(0, "utf8"), args = process.argv.slice(2), base = ${JSON.stringify(b.base)};
const { brief, name } = JSON.parse(input.slice(input.indexOf("[{"), input.indexOf("}]") + 2))[0];
const resumed = args.includes("--resume"), session = args[args.indexOf(resumed ? "--resume" : "--session-id") + 1];
const file = process.env.HOME + "/.claude/projects/-home-bot-work/" + session + ".jsonl";
fs.mkdirSync(require("node:path").dirname(file), { recursive: true });
fs.appendFileSync(file, JSON.stringify({ type: "user", brief: brief.length }) + "\\n");
fs.appendFileSync(base + "/began", JSON.stringify({ name, brief: brief.length, resumed, session, model: process.env.MODEL, group: process.env.HELPER_OF.split(":").pop(), token: process.env.CONTEXT_TOKEN }) + "\\n");
const left = spawn("bash", ["-c", brief === "busy" ? "while :; do :; done" : "sleep 300 & sleep 300"], { detached: true, stdio: "ignore" }); left.unref();
fs.appendFileSync(base + "/pids-" + name, process.pid + "\\n" + left.pid + "\\n");
const wait = setInterval(() => {
  if (!fs.existsSync(base + "/done-" + name)) return;
  clearInterval(wait);
  console.log(JSON.stringify({ type: "result", result: "Did " + name + ". token=hunter2222", is_error: false, usage: { input_tokens: 10, output_tokens: 1 } }));
}, 25);
`);
  chmodSync(join(b.base, "bin", "claude"), 0o755);
  const local = (text) => text.replaceAll("/usr/local/lib/", b.lib + "/").replaceAll("/tmp/botrun", b.dir).replaceAll("/home/bot", b.home);
  const env = { PATH: join(b.base, "bin") + ":" + process.env.PATH, HOME: b.home, COORDINATOR_HOME: join(b.home, ".coordinator"), MCP_CONFIG: '{"mcpServers":{"context":{"type":"http","url":"http://127.0.0.1:9/mcp"}}}', MODEL: "claude-opus-5-6",
    COORDINATOR: "1", THREAD_RESUME: "1", THREAD_MESSAGES: "0", HELPER_NOTES: "0", HELPER_HARNESS: "claude-code", INBOX_HELPER_LIMIT: "2", HELPER_CLASSES: "0", BOX_MEMORY_MIB: "12288", CONTEXT_TOKEN: "placeholder-injected",
    HELPER_MODELS: '{"small":"claude-haiku-5-5","medium":"claude-sonnet-5-5","large":"claude-opus-5-6"}', AGENTS: '{"helper":{"prompt":"Do the brief."}}', HELPER_COMMAND: local(helperCommandOf("claude-code")), ...extra };
  const run = (command, { stdin = "", more = {} } = {}) => new Promise((resolve) => {
    const [program, ...args] = command.map(local);
    const child = execFile(program, args, { env: { ...env, ...more }, encoding: "utf8", maxBuffer: 1e7 }, (error, stdout) => resolve({ code: error ? error.code ?? 1 : 0, stdout }));
    // A command that reads nothing may be over before this is written: its own end is the answer.
    child.stdin.on("error", (error) => { if (error.code !== "EPIPE") throw error; });
    child.stdin.end(stdin);
  });
  const read = async (...groups) => readOf((await run(readCommand(groups))).stdout, groups);
  const assign = (group, task) => run(assignCommand(group), { stdin: JSON.stringify(task) });
  // Whole lines only: the stand-in makes the file a moment before it writes to it.
  const began = () => (existsSync(join(b.base, "began")) ? readFileSync(join(b.base, "began"), "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line)) : []);
  const pids = (name) => readFileSync(join(b.base, "pids-" + name), "utf8").trim().split("\n").map(Number);
  const start = async () => assert.equal((await run(poolCommand("claude-code"))).code, 0);
  await start();
  stop = async () => { for (const name of ["a", "b", "c"]) writeFileSync(join(b.base, "done-" + name), ""); await run(finishCommand()); for (let group = 1; group <= 5; group += 1) await run(reapCommand(group, 2000)); };
  return { ...b, run, read, assign, began, pids, start, done: (name) => writeFileSync(join(b.base, "done-" + name), "") };
}
const alive = (pid) => { try { return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };

test("a helper starts on its size's model with a brief longer than an environment may hold, and hands back its answer", linux, async (t) => {
  const p = await pool(t);
  await p.assign(1, { name: "a", brief: "x".repeat(200_000), size: "large" });
  await until(() => p.began().length === 1, "the helper");
  const { session, ...began } = p.began()[0];
  assert.deepEqual(began, { name: "a", brief: 200_000, resumed: false, model: "claude-opus-5-6", group: "1", token: "placeholder-injected" });
  const going = await p.read(1, 2);
  assert.equal(going.helpers[1].session, session);
  assert.equal(going.helpers[1].started, true);
  assert.equal(going.helpers[1].result, null);
  assert.deepEqual([going.helpers[2].assigned, going.helpers[2].started], [false, false]);
  p.done("a");
  await until(() => existsSync(join(p.dir, "helper-1.json")), "its result");
  assert.equal((await p.run(reapCommand(1, 5000))).code, 0);
  assert.deepEqual(p.pids("a").filter(alive), [], "what it left in the background is dead too");
  const said = await p.read(1);
  assert.deepEqual(outcomeOf(said.helpers[1].result), { outcome: "finished", answer: "Did a. token=[redacted]" });
  assert.equal(said.usageByModel["claude-opus-5-6"].input_tokens, 10);
});

test("a stop ends every process of that helper and none of its neighbour's", linux, async (t) => {
  const p = await pool(t);
  await p.assign(1, { name: "a", brief: "one" });
  await p.assign(2, { name: "b", brief: "two" });
  await until(() => p.began().length === 2 && existsSync(join(p.base, "pids-a")) && existsSync(join(p.base, "pids-b")), "both");
  assert.equal((await p.run(reapCommand(1, 300))).code, 1, "one nobody stopped is not reaped");
  assert.equal(p.pids("a").filter(alive).length, 2);
  await p.run(stopCommand(1));
  assert.equal((await p.run(reapCommand(1, 10_000))).code, 0);
  assert.deepEqual(p.pids("a").filter(alive), []);
  assert.equal(p.pids("b").filter(alive).length, 2);
  const said = await p.read(1, 2);
  assert.equal(outcomeOf(said.helpers[1].result, "cancelled").outcome, "cancelled");
  assert.equal(said.helpers[2].result, null);
});

test("a helper stopped before it started never does: no file yet, or waiting for room", linux, async (t) => {
  const p = await pool(t, { INBOX_HELPER_LIMIT: "1" });
  await p.run(stopCommand(3));
  assert.equal((await p.run(reapCommand(3, 1000))).code, 0, "nothing of it can start");
  await p.assign(3, { name: "c", brief: "late" });
  await p.assign(4, { name: "a", brief: "one" });
  await until(() => p.began().length === 1, "the first");
  await p.assign(5, { name: "b", brief: "two" });
  await p.run(stopCommand(5));
  assert.equal((await p.run(reapCommand(5, 5000))).code, 0);
  p.done("a");
  await until(() => existsSync(join(p.dir, "helper-4.json")), "the first's end");
  await sleep(600);
  assert.deepEqual(p.began().map((each) => each.name), ["a"]);
});

test("a later helper goes on in an earlier one's conversation, and is refused when it can't", linux, async (t) => {
  const p = await pool(t);
  p.done("a");
  await p.assign(1, { name: "a", brief: "one" });
  await until(() => existsSync(join(p.dir, "helper-1.json")), "the first");
  const { session } = p.began()[0];
  // A new box, on the kept workspace.
  assert.equal((await p.run(finishCommand())).code, 0);
  await p.start();
  p.done("b");
  await p.assign(2, { name: "b", brief: "more", session });
  await p.assign(3, { name: "c", brief: "more", session: "00000000-0000-4000-8000-000000000000" });
  await until(() => existsSync(join(p.dir, "helper-2.json")) && existsSync(join(p.dir, "helper-3.json")), "both");
  assert.deepEqual(p.began().slice(1).map(({ name, resumed, session: on }) => ({ name, resumed, on })), [{ name: "b", resumed: true, on: session }]);
  const gone = outcomeOf((await p.read(3)).helpers[3].result);
  assert.deepEqual([gone.outcome, gone.error], ["error", "sessionGone"]);
});

test("a helper whose command says nothing but works still counts as getting on", linux, async (t) => {
  const p = await pool(t);
  await p.assign(1, { name: "a", brief: "busy" });
  await until(() => p.began().length === 1, "the helper");
  const at = async () => (await p.read(1)).helpers[1].lastProgressAt;
  const first = await at();
  // Two readings of its processes, five seconds apart (`helperPool.mjs` MEMORY_SAMPLE_MS).
  for (let i = 0; i < 28 && (await at()) <= first + 4000; i += 1) await sleep(500);
  assert.ok((await at()) > first + 4000);
});

test("a message is one file however often it is sent, and the run's end leaves the box checked for secrets", linux, async (t) => {
  const p = await pool(t);
  for (let i = 0; i < 2; i += 1) await p.run(messageCommand(1, "5-00-m1"), { more: { MESSAGE: '{"text":"Use main"}' } });
  assert.equal(readFileSync(join(p.dir, "thread-nudges/1/5-00-m1.json"), "utf8"), '{"text":"Use main"}');
  assert.equal((await p.run(finishCommand())).code, 0);
  assert.ok(existsSync(join(p.dir, "clean")));
  assert.equal((await p.read(1)).ended, true);
});
