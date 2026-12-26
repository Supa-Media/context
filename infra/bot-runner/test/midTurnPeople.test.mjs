// SUPA-430: a person who writes while a coordinator is in a turn is told to that turn, not only to the next one.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { coordinate } from "../src/coordinator.mjs";
import { claudeArgs } from "../src/coordinatorModels.mjs";
import { KNOWN_FILE, midTurnText, replyWatch, takePeople, toldNames } from "../src/midTurnPeople.mjs";
import { mcpConfigOf, runCommand, runEnvOf } from "../src/scripts.js";
import { box, linux, mail, scratch, until } from "./coordinatorBox.mjs";

const person = (extra = {}) => ({ type: "mail", note: "inbox/direct.md", thread: "t_b", from: "@ada", human: "1", unified: "1", ...extra });

test("only a person's new message is told, once, by who and where and never its words", (t) => {
  const dir = scratch(t, "mid-turn-");
  mkdirSync(join(dir, "inbox"));
  const put = (name, item) => writeFileSync(join(dir, "inbox", name), typeof item === "string" ? item : JSON.stringify(item));
  put("1.json", person({ thread: "t_a" }));
  assert.deepEqual(takePeople(dir), [], "nothing is new without the loop's own list");
  writeFileSync(join(dir, KNOWN_FILE), '["1.json"]');
  put("2.json", person({ text: "the private words" }));
  put("3.json", { type: "mail", note: "inbox/direct.md", thread: "t_c", from: "worker" });
  put("4.json", { type: "signal", signal: "quiet", thread: "t-1" });
  put("5.json", { ...person(), type: "steer" });
  put("6.json", "{ not whole");
  const items = takePeople(dir);
  assert.deepEqual(items.map((item) => item.thread), ["t_b"]);
  assert.deepEqual(takePeople(dir), []);
  assert.deepEqual(toldNames(dir), ["2.json"]);
  const text = midTurnText(items);
  assert.match(text, /New mail from @ada \(note inbox\/direct\.md, thread t_b\)/);
  assert.match(text, /fetch \{"id":"inbox\/direct\.md","args":\{"mail":"t_b"\}\}/);
  assert.doesNotMatch(text, /private words/);
  assert.equal(midTurnText([]), null);
  put("6.json", person({ thread: "t_d" }));
  assert.equal(takePeople(dir).length, 1, "a file that was still being written is told at the next call");
});

const FAST = { poll: 10, turn: 5000, turnForPerson: 5000, kill: 50, burst: 20, gap: 20, refresh: 2000, refreshForPerson: 2000, backoff: [10, 10, 10], limited: 50, last: 500 };
/**
 * The loop with a stand-in `claude`: its first turn makes a tool call, after which @ada's message lands and the turn's
 * own hook command is run, as Claude Code runs it. `list` is the work list from then on; `refresh` the exit of reading it.
 * `batch`: the reply is the second call of one model message, whose first call had ended when hers came. `hook` false:
 * hers came after the last call. `takes`: reading the list lasts that many ms and moves the inbox files, as the real one.
 */
async function midTurn(t, { list = {}, refresh = 0, acts = true, batch = false, hook = true, takes = null, times = FAST, env: extra = {} } = {}) {
  const base = scratch(t, "mid-turn-loop-");
  const dir = join(base, "run"), home = join(base, "home's");
  for (const d of [join(dir, "inbox"), home]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dir, "prompt.txt"), "RULES");
  writeFileSync(join(dir, "mcp.json"), mcpConfigOf("http://127.0.0.1:1/mcp"));
  const empty = { people: [], threads: [], work: [], moreWork: 0, running: 0, free: 6, late: false, moved: "" };
  writeFileSync(join(dir, "work"), `#!/usr/bin/env node
const fs = require("node:fs"), dir = ${JSON.stringify(dir)};
if (process.argv[2] !== "snapshot") { ${takes === null ? "" : `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${takes}); for (const name of fs.readdirSync(dir + "/inbox")) fs.rmSync(dir + "/inbox/" + name);`} process.exit(${refresh}); }
console.log(JSON.stringify(fs.existsSync(dir + "/turns") && fs.readFileSync(dir + "/turns", "utf8").trim().split("\\n").length === 1 ? ${JSON.stringify({ ...empty, ...list })} : ${JSON.stringify(empty)}));
`, { mode: 0o755 });
  const bin = join(base, "claude");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs"), { execSync } = require("node:child_process"), args = process.argv.slice(2), input = fs.readFileSync(0, "utf8"), dir = ${JSON.stringify(dir)};
const first = !fs.existsSync(dir + "/turns");
fs.appendFileSync(dir + "/turns", JSON.stringify({ args, input }) + "\\n");
const emit = (row) => fs.writeSync(1, JSON.stringify(row) + "\\n");
if (first) {
  if (${batch}) { emit({ type: "assistant", message: { id: "a", content: [{ type: "tool_use", id: "u0", name: "mcp__context__fetch", input: {} }] } }); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200); }
  fs.writeFileSync(dir + "/inbox/9.json", ${JSON.stringify(JSON.stringify(person()))});
  const at = args.indexOf("--settings");
  if (${hook} && at > 0) fs.writeFileSync(dir + "/heard", execSync(JSON.parse(fs.readFileSync(args[at + 1], "utf8")).hooks.PostToolUse[0].hooks[0].command));
}
emit({ type: "assistant", message: { id: "a", content: [{ type: "tool_use", id: "u1", name: ${JSON.stringify(acts ? "mcp__context__write" : "mcp__context__fetch")}, input: ${JSON.stringify(acts ? { action: "mail", path: "inbox/direct.md", args: { text: "Done", reply_to: "t_b" } } : {})} }], usage: { input_tokens: 5 } } });
emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "u1", content: "ok" }] } });
emit({ type: "result", result: "done", is_error: false, usage: { input_tokens: 5, output_tokens: 1 } });
`, { mode: 0o755 });
  const env = { PATH: process.env.PATH, HOME: home, COORDINATOR_HOME: join(home, ".coordinator"), MODEL: "claude-opus-5-6", ...extra };
  const { failed } = await coordinate({ dir, env, times, claude: bin, emit: () => {} });
  assert.equal(failed, false);
  const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "");
  return { turns: read("turns").trim().split("\n").map((line) => JSON.parse(line).input), heard: read("heard"), ends: JSON.parse(read("human-stats.json") || '{"ends":[]}').ends };
}

test("a person who writes mid-turn is told to that turn, and once answered starts no turn of their own", linux, async (t) => {
  const { turns, heard, ends } = await midTurn(t);
  const { hookSpecificOutput: said } = JSON.parse(heard);
  assert.equal(said.hookEventName, "PostToolUse");
  assert.match(said.additionalContext, /New mail from @ada .*thread t_b[\s\S]*Answer them now/);
  assert.equal(turns.length, 1);
  assert.deepEqual(ends.map((end) => [end.outcome, end.mode, end.turns]), [["answered", "coordinator", 0]], "and the runner's log counts them");
});

test("a person told mid-turn who may still wait is in the next turn too", linux, async (t) => {
  const row = { key: "b:1", note: "inbox/direct.md", thread: "t_b", from: "@ada" };
  const next = async (why, options) => {
    const { turns, heard } = await midTurn(t, options);
    assert.match(heard, /@ada/, why);
    assert.ok(turns.length > 1, why);
    assert.match(turns[1], /New mail from @ada/, why);
  };
  await Promise.all([
    next("no answer was sent", { list: { people: [row] } }),
    next("only an ack was, so a thread is still owed", { list: { work: [{ ...row, onIt: true }] } }),
    next("the list was cut", { list: { moreWork: 3 } }),
    next("the list could not be read again", { refresh: 1 }),
    next("the turn wrote nothing", { acts: false }),
  ]);
});

/**
 * The shipped run with its real `work refresh`, which moves inbox files away. A thread works all through, and two earlier
 * messages are answered first, so the loop has turns behind it that moved nothing and rests after one more. @ada's
 * message t_d lands in the turn for t_c, which hears of it and does `then`; `late` keeps it off the work list until that
 * turn is over.
 */
async function realRun(t, then, { late = false, again = true } = {}) {
  const b = await box(t, [mail("a", "@ada")], `
    const { execSync } = require("node:child_process");
    const send = async (thread, ask, kind) => {
      const id = "u" + Math.random();
      emit({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "mcp__context__write", input: { action: "mail", path: "inbox/direct.md", args: { text: "words", reply_to: thread, kind } } }] } });
      await context(ask);
      emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
    };
    if (input.includes('"key":"a:1"') && !fs.existsSync(base + "/tools")) { await send("t_a", { ack: "a" }, "ack"); await tool("start_thread", { name: "Fix the export", brief: "Fix it.", size: "large", keys: ["a:1"] }); }
    if (input.includes('"key":"b:1"')) await send("t_b", { answer: "b" });
    if (input.includes('"key":"c:1"')) {
      fs.writeFileSync(base + "/in-c", "");
      while (!fs.existsSync(base + "/go")) await new Promise((r) => setTimeout(r, 20));
      fs.writeFileSync(base + "/told", execSync(JSON.parse(fs.readFileSync(args[args.indexOf("--settings") + 1], "utf8")).hooks.PostToolUse[0].hooks[0].command));
      ${then}
      await send("t_c", { answer: "c" });
    } else if (input.includes("thread t_d")) await send("t_d", { answer: "d" });`);
  const write = (id) => {
    if (id !== "d" || !late) b.world.tasks.push(mail(id, "@ada"));
    writeFileSync(join(b.dir, "inbox", id + ".json"), JSON.stringify(person({ thread: "t_" + id })));
  };
  const ends = () => { try { return JSON.parse(readFileSync(join(b.dir, "human-stats.json"), "utf8")).ends; } catch { return []; } };
  const quiet = async () => { for (let n = -1; n !== b.wakes().length; await new Promise((r) => setTimeout(r, 900))) n = b.wakes().length; };
  b.shell(runCommand());
  await until(() => existsSync(join(b.base, "thread-input")), "the thread");
  await quiet();
  write("b");
  await until(() => !b.world.tasks.some((x) => x.id === "b"), "the first answer");
  await quiet();
  write("c");
  await until(() => existsSync(join(b.base, "in-c")), "the turn she writes in");
  write("d");
  await new Promise((r) => setTimeout(r, 300));
  const turn = b.wakes().length;
  writeFileSync(join(b.base, "go"), "");
  await until(() => !b.world.tasks.some((x) => x.id === "c"), "the turn's own answer");
  await until(() => !existsSync(join(b.dir, "inbox", "d.json")), "the real refresh to take the file");
  if (again) await until(() => b.wakes().length > turn, "a later turn", 10_000);
  await quiet();
  const after = b.wakes().slice(turn).map((w) => w.input), counted = ends();
  assert.match(b.log("told").join("\n"), /thread t_d/);
  assert.equal(existsSync(join(b.dir, "exit")), false, "the thread still works");
  writeFileSync(join(b.base, "thread-done"), "");
  b.world.tasks = [];
  await until(() => existsSync(join(b.dir, "exit")), "the run's end");
  return { after, counted };
}

test("only an ack mid-turn, or a work list that shows her late: the next turn comes at once and has her message", linux, async (t) => {
  const runs = await Promise.all([realRun(t, 'await send("t_d", { ack: "d" }, "ack");'), realRun(t, "", { late: true })]);
  for (const { after } of runs) assert.match(after[0], /New mail from @ada \(note inbox\/direct\.md, thread t_d\)/);
});

test("answered mid-turn, through the real refresh: no second turn, and her wait is counted from when it came", linux, async (t) => {
  const { after, counted } = await realRun(t, 'await send("t_d", { answer: "d" });', { again: false });
  assert.deepEqual(after.filter((input) => input.includes("t_d")), []);
  const end = counted.filter((each) => each.turns === 0);
  assert.equal(end.length, 1);
  assert.ok(end[0].waitMs >= 300, "waited " + end[0].waitMs);
});

test("a reply counts for a message only in its own thread, after it was told, sent, and not an ack", () => {
  const item = person(), told = Date.now() - 1000;
  const after = (input, { error = false, name = "mcp__context__write", at = told } = {}) => {
    const replies = replyWatch();
    replies.hear({ message: { content: [{ type: "tool_use", id: "1", name, input }] } });
    assert.equal(replies.answered(item, at), false, "not before its result");
    replies.hear({ message: { content: [{ type: "tool_result", tool_use_id: "1", is_error: error }] } });
    return replies.answered(item, at);
  };
  const reply = (args = {}, more = {}) => ({ action: "mail", path: "inbox/direct.md", args: { text: "Done", reply_to: "t_b", ...args }, ...more });
  assert.equal(after(reply()), true);
  assert.equal(after(reply({ kind: "ack" })), false);
  assert.equal(after(reply({ reply_to: "t_other" })), false);
  assert.equal(after(reply({}, { path: "inbox/other.md" })), false);
  assert.equal(after(reply(), { error: true }), false);
  assert.equal(after(reply(), { name: "mcp__context__fetch" }), false);
  assert.equal(after(reply(), { at: Date.now() + 1000 }), false);
});

test("a crowd is named up to a limit, as in a wake", () => {
  const text = midTurnText(Array.from({ length: 201 }, (_, i) => person({ thread: "t_" + i })));
  assert.equal(text.match(/New mail/g).length, 20);
  assert.match(text, /and 181 more/);
});

test("a reply the model was already writing when she wrote again is no answer to that", linux, async (t) => {
  const { turns, heard } = await midTurn(t, { batch: true, takes: 600 });
  assert.match(heard, /@ada/);
  assert.match(turns[1] ?? "no later turn", /New mail from @ada/);
});

test("a message that lands after the last call is in the next turn, however fast the list is read", linux, async (t) => {
  const { turns } = await midTurn(t, { hook: false, takes: 0, times: { ...FAST, poll: 500 } });
  assert.match(turns[1] ?? "no later turn", /New mail from @ada/);
});

test("MID_TURN_PEOPLE turns it off, and the message waits for the next turn", linux, async (t) => {
  const { turns, heard } = await midTurn(t, { env: { MID_TURN_PEOPLE: "0" } });
  assert.equal(heard, "");
  assert.match(turns[1], /New mail from @ada/);
  assert.deepEqual([runEnvOf({}, {}, { MID_TURN_PEOPLE: "off" }).MID_TURN_PEOPLE, runEnvOf({}, {}, {}).MID_TURN_PEOPLE], ["0", "1"]);
  assert.ok(!claudeArgs({ session: { id: "x" } }).includes("--settings"));
});

test("the box's image holds the hook", () => {
  assert.match(readFileSync(new URL("../Dockerfile", import.meta.url), "utf8"), /^COPY .*src\/coordinator\.mjs.*src\/midTurnPeople\.mjs/m);
  // As a program with nothing to say it is silent and never fails the tool call it follows.
  assert.equal(execFileSync("node", [fileURLToPath(new URL("../src/midTurnPeople.mjs", import.meta.url)), "/nonexistent"], { encoding: "utf8" }), "");
});
