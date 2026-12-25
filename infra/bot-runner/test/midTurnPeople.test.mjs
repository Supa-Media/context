// SUPA-430: a person who writes while a coordinator is in a turn is told to that turn, not only to the next one.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { coordinate } from "../src/coordinator.mjs";
import { claudeArgs } from "../src/coordinatorModels.mjs";
import { KNOWN_FILE, midTurnText, takePeople, toldNames } from "../src/midTurnPeople.mjs";
import { mcpConfigOf, runEnvOf } from "../src/scripts.js";
import { linux, scratch } from "./coordinatorBox.mjs";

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
 */
async function midTurn(t, { list = {}, refresh = 0, acts = true, env: extra = {} } = {}) {
  const base = scratch(t, "mid-turn-loop-");
  const dir = join(base, "run"), home = join(base, "home's");
  for (const d of [join(dir, "inbox"), home]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dir, "prompt.txt"), "RULES");
  writeFileSync(join(dir, "mcp.json"), mcpConfigOf("http://127.0.0.1:1/mcp"));
  const empty = { people: [], threads: [], work: [], moreWork: 0, running: 0, free: 6, late: false, moved: "" };
  writeFileSync(join(dir, "work"), `#!/usr/bin/env node
const fs = require("node:fs"), dir = ${JSON.stringify(dir)};
if (process.argv[2] !== "snapshot") process.exit(${refresh});
console.log(JSON.stringify(fs.existsSync(dir + "/turns") && fs.readFileSync(dir + "/turns", "utf8").trim().split("\\n").length === 1 ? ${JSON.stringify({ ...empty, ...list })} : ${JSON.stringify(empty)}));
`, { mode: 0o755 });
  const bin = join(base, "claude");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs"), { execSync } = require("node:child_process"), args = process.argv.slice(2), input = fs.readFileSync(0, "utf8"), dir = ${JSON.stringify(dir)};
const first = !fs.existsSync(dir + "/turns");
fs.appendFileSync(dir + "/turns", JSON.stringify({ args, input }) + "\\n");
const emit = (row) => fs.writeSync(1, JSON.stringify(row) + "\\n");
if (first) {
  fs.writeFileSync(dir + "/inbox/9.json", ${JSON.stringify(JSON.stringify(person()))});
  const at = args.indexOf("--settings");
  if (at > 0) fs.writeFileSync(dir + "/heard", execSync(JSON.parse(fs.readFileSync(args[at + 1], "utf8")).hooks.PostToolUse[0].hooks[0].command));
}
emit({ type: "assistant", message: { id: "a", content: [{ type: "tool_use", name: ${JSON.stringify(acts ? "mcp__context__write" : "mcp__context__fetch")} }], usage: { input_tokens: 5 } } });
emit({ type: "user", message: { content: [{ type: "tool_result", content: "ok" }] } });
emit({ type: "result", result: "done", is_error: false, usage: { input_tokens: 5, output_tokens: 1 } });
`, { mode: 0o755 });
  const env = { PATH: process.env.PATH, HOME: home, COORDINATOR_HOME: join(home, ".coordinator"), MODEL: "claude-opus-5-6", ...extra };
  const { failed } = await coordinate({ dir, env, times: FAST, claude: bin, emit: () => {} });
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
