/**
 * What a Codex run used, counted once (`codexUsage.mjs`). The numbers are the shape Codex 0.177.4 printed against a
 * stand-in model on 2026-12-27: three turns of 1,000 input tokens in one session said 1,000, 2,000 and 3,000.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { codexTokens, sessionCounts, usedSince } from "../src/codexUsage.mjs";
import { COORDINATOR_MODELS } from "../src/coordinatorModels.mjs";
import { resultCommand } from "../src/scripts.js";
import { readRecords, threadRecords } from "../src/threadRecords.mjs";
import { linux, scratch } from "./coordinatorBox.mjs";

const said = (n) => ({ input_tokens: 1000 * n, cached_input_tokens: 800 * n, cache_write_input_tokens: 50 * n, output_tokens: 20 * n, reasoning_output_tokens: 0 });
const turns = (n) => ({ input_tokens: 150 * n, output_tokens: 20 * n, cache_creation_input_tokens: 50 * n, cache_read_input_tokens: 800 * n });

test("the cached part is taken out of the input, and an earlier total off a later one", () => {
  assert.deepEqual(codexTokens(said(1)), turns(1));
  assert.deepEqual(codexTokens(undefined), turns(0));
  assert.deepEqual(usedSince(codexTokens(said(3)), codexTokens(said(2))), turns(1));
  assert.deepEqual(usedSince(codexTokens(said(1)), null), turns(1));
  assert.deepEqual(usedSince(codexTokens(said(1)), codexTokens(said(2))), turns(1), "a smaller total is a new count");
  const row = (n) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: said(n) } } });
  assert.deepEqual(sessionCounts(`{}\n${row(1)}\n${row(2)}\n{"token_count" cut`), { total_token_usage: said(2) });
  assert.equal(sessionCounts("{}\n"), null);
});

const ENV = ["COORDINATOR", "COORDINATOR_HOME", "HELPER_HARNESS", "CODEX_HOME", "AGENTS", "HOME", "HELPER_MODELS", "THREAD_RESUME", "THREAD_MORE", "POOL_DEADLINE_MS", "GIVE_TO"];

/** A `codex exec` that keeps its session's total in its own file, as the real one does. */
const CODEX = `const fs = require("node:fs"), id = process.env.HELPER_SESSION || "0199aaaa-2222-7333-8444-" + String(Date.now()).slice(-12);
fs.readFileSync(0);
const day = process.env.CODEX_HOME + "/sessions/2027/01/02", file = day + "/rollout-2027-01-02T03-04-05-" + id + ".jsonl";
fs.mkdirSync(day, { recursive: true });
const n = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\\n").length + 1 : 1;
const usage = { input_tokens: 1000 * n, cached_input_tokens: 800 * n, cache_write_input_tokens: 50 * n, output_tokens: 20 * n };
fs.appendFileSync(file, JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: usage } } }) + "\\n");
// Its coordinator adds to it while its first turn runs.
if (process.env.GIVE_TO && n === 1) fs.writeFileSync(process.env.GIVE_TO + "/1.json", JSON.stringify({ text: "And this", tasks: [] }));
for (const row of [{ type: "thread.started", thread_id: id }, { type: "item.completed", item: { type: "agent_message", text: "did it" } }, { type: "turn.completed", usage }]) console.log(JSON.stringify(row));`;

test("a thread given more, and one reopened in a later run, count each turn once", linux, async (t) => {
  const base = scratch(t, "codex-usage-"), held = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
  t.after(() => { for (const [name, value] of Object.entries(held)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  for (const name of ENV) delete process.env[name];
  writeFileSync(join(base, "codex.cjs"), CODEX);
  // As the box holds them: `work.mjs` under the name the pool imports.
  const src = fileURLToPath(new URL("../src/", import.meta.url)), lib = join(base, "lib");
  mkdirSync(lib);
  for (const file of readdirSync(src).filter((name) => name.endsWith(".mjs") || name === "helperWorktrees.cjs")) copyFileSync(join(src, file), join(lib, file));
  copyFileSync(join(src, "work.mjs"), join(lib, "context-work.mjs"));
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const run = async (name, group, task, more = false) => {
    const dir = join(base, name), codexHome = join(dir, "codex-home");
    mkdirSync(codexHome, { recursive: true });
    Object.assign(process.env, { HOME: base, COORDINATOR: "1", COORDINATOR_HOME: join(base, "kept"), HELPER_HARNESS: "codex", CODEX_HOME: codexHome, MODEL: "gpt-6-luna", AGENTS: JSON.stringify({ helper: { prompt: "helper" } }), ...(more ? { GIVE_TO: join(dir, "thread-more", String(group)) } : {}) });
    if (!more) delete process.env.GIVE_TO;
    await supervise(dir, () => {
      if (existsSync(join(dir, `helper-${group}.json`))) writeFileSync(join(dir, "model-exit"), "0");
      return new Map([[group, [{ claim: "a:v", note: "projects/p/about.md", ...task }]]]);
    }, `${JSON.stringify(process.execPath)} ${JSON.stringify(join(base, "codex.cjs"))}`, 1, null);
    return JSON.parse(readFileSync(join(dir, "helper-stats.json"), "utf8"));
  };
  const first = await run("one", 1, {}, true);
  assert.equal(first.details[0].parts, 2, "it was given more once");
  assert.deepEqual(first.usage, turns(2));
  assert.equal(readRecords(join(base, "kept")).threads.length, 1);
  const second = await run("two", 2, { resume: "t-1" });
  assert.deepEqual(second.usage, turns(1));
});

test("a session's file that can't be read never stops a coordinator's turn or a thread", (t) => {
  const base = scratch(t, "codex-unread-"), id = "0199aaaa-2222-7333-8444-555555555555", file = `rollout-2027-01-02T03-04-05-${id}.jsonl`;
  // A folder by the file's name: found, and impossible to read.
  mkdirSync(join(base, "sessions", "2027", "01", "02", file), { recursive: true });
  const stdout = [{ type: "thread.started", thread_id: id }, { type: "turn.completed", usage: said(1) }].map((row) => JSON.stringify(row)).join("\n");
  const { usage } = COORDINATOR_MODELS.codex.outcome({ stdout, code: 0 }, { sessions: join(base, "sessions") }, { id: null });
  assert.equal(usage.cache_read_input_tokens, 800);
  mkdirSync(join(base, "kept", "thread-sessions", "2027", "01", "02", file), { recursive: true });
  const thread = threadRecords({ HOME: base, COORDINATOR_HOME: join(base, "kept"), COORDINATOR: "1", HELPER_HARNESS: "codex", CODEX_HOME: join(base, "codex-home") }).open({ group: 1, model: "m", tasks: [] });
  thread.session(id);
  assert.equal(thread.next([]).before, null);
});

/** `resultCommand` as Wrangler ships it: its bundle keeps names, so a function's source can call esbuild's `__name`. */
async function shipped() {
  const { build } = await import("esbuild");
  const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL("../src/scripts.js", import.meta.url))], bundle: true, format: "esm", platform: "node", keepNames: true, write: false });
  return (await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"))).resultCommand;
}

test("a bot's own Codex turn is counted the same way, from the Worker's bundle too, and a failed one says why", async () => {
  const bundled = await shipped();
  assert.match(bundled()[2], /__name\(/, "the bundle did not keep names, so this test proves nothing");
  for (const command of [resultCommand, bundled]) {
    const result = (row) => JSON.parse(execFileSync("bash", ["-c", command()[2].replace('"/tmp/botrun/out.jsonl"', "0")], { input: JSON.stringify(row), encoding: "utf8" }));
    assert.deepEqual(result({ type: "turn.completed", usage: said(1) }).usage, turns(1));
    assert.ok(Object.keys(result({ type: "turn.failed", error: { message: "You've hit your usage limit." } })).length > 0);
  }
});
