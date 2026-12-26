// SUPA-325: a coordinator's old threads outlive the run and a deploy of the runner. The first test plays both runs with
// the shipped scripts and the runner's own copy between them; the rest hold the copy's limits.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { SAVE_MS, bringThreads, dropThreads, saveThreads } from "../src/threadKeeper.js";
import { runCommand } from "../src/scripts.js";
import { dropWorkspace } from "../src/workspace.js";
import { box, linux, mail, until } from "./coordinatorBox.mjs";

const storage = () => {
  const map = new Map();
  return { map, get: async (key) => structuredClone(map.get(key)), put: async (key, value) => { map.set(key, structuredClone(value)); }, delete: async (key) => map.delete(key) };
};
/** A runner whose box answers `exec` with `answer(command, env, stdin)`. */
const runnerOf = (answer, { env = {}, store = storage(), running = true } = {}) => {
  const calls = [];
  return {
    calls, env, storage: store,
    ctx: { container: { running, exec: async (command, options) => {
      calls.push({ command: command.at(-1), options });
      const stdin = options.stdin ? await new Response(options.stdin).text() : "";
      return { output: async () => { const said = await answer(command.at(-1), options.env, stdin); return { stdout: Buffer.from(said.out ?? said), exitCode: said.code ?? 0 }; } };
    } } },
  };
};
/** The shipped `threadRecords.mjs`, run in a test box. */
const inBox = (b) => (command, env, stdin) => new Promise((resolve) => {
  const child = spawn(process.execPath, [join(b.lib, "threadRecords.mjs"), command], { env: { ...env, PATH: process.env.PATH, HOME: b.home, COORDINATOR_HOME: join(b.home, ".coordinator") }, stdio: ["pipe", "pipe", "inherit"] });
  const out = [];
  child.stdout.on("data", (chunk) => out.push(chunk));
  child.on("close", (code) => resolve({ out: Buffer.concat(out), code }));
  child.stdin.end(stdin);
});
const logger = () => { const lines = []; return Object.assign((line) => lines.push(line), { lines }); };
const COORDINATOR = { coordinator: true, startedAt: 1000 };

test("a thread from an earlier run is found by its description and reopened with its conversation, after a deploy", linux, async (t) => {
  const b = await box(t, [mail("a", "@ada")], `
    const has = (key) => input.includes('"key":"' + key + ':1"');
    if (has("a") && !input.includes("t-1")) { await context({ ack: "a" }); await tool("start_thread", { name: "Fix the export", description: "Makes the CSV export keep its header row.", brief: "Fix it. token=hunter2222", size: "large", keys: ["a:1"] }); }
    if (has("b") && !input.includes("t-2")) {
      await context({ ack: "b" });
      const found = JSON.parse((await tool("find_threads", { words: "csv header" })).content[0].text).threads;
      await tool("resume_thread", { thread: found[0].id, message: "The header is gone again; look once more.", keys: ["b:1"] });
    }
    for (const [, id] of input.matchAll(/^- (t-\\d+) .*Ended: settle it now/gm)) {
      await context({ answer: id === "t-1" ? "a" : "b" }); await tool("finish_thread", { thread: id, evidence: "pull request 7" });
    }`);
  b.shell(runCommand());
  await until(() => existsSync(join(b.base, "thread-input")), "the first thread");
  const [runner, log] = [runnerOf(inBox(b)), logger()];
  await saveThreads(runner, COORDINATOR, log);
  writeFileSync(join(b.base, "thread-done"), "");
  await until(() => existsSync(join(b.dir, "exit")), "the first run's end");
  await saveThreads(runner, COORDINATOR, log, { all: true });
  assert.deepEqual(log.lines.map((line) => line.event), ["threads_saved", "threads_saved"]);
  assert.ok(!JSON.stringify(log.lines).includes("export"), "the log says how many, never what");

  // The deploy: the next box is fresh, and nothing of the kept workspace is in it.
  rmSync(b.home, { recursive: true });
  mkdirSync(join(b.home, "work"), { recursive: true });
  await bringThreads(runner, log);
  assert.deepEqual(log.lines.at(-1), { event: "threads_brought", files: 1 });
  b.world.tasks = [mail("b", "@ada")];
  b.shell(runCommand());
  await until(() => existsSync(join(b.dir, "exit")), "the second run's end");

  const threads = b.log("threads").map((line) => JSON.parse(line));
  assert.deepEqual(threads.map((each) => each.resumed), [false, true]);
  assert.equal(threads[1].session, threads[0].session, "the same conversation");
  assert.match(threads[1].said, /Fix it\. token=\[redacted\]/, "it still has what it was first asked, with no secret kept");
  assert.match(threads[1].input, /your own earlier work as thread t-1, which ended .*you are thread t-2 now/s);
  assert.match(threads[1].input, /assignments for group 2:.*The header is gone again/s);
  assert.match(b.log("tools").join("\n"), /resume_thread: Started t-2: Fix the export\. It is t-1 reopened, with its whole conversation\./);
  const records = JSON.parse(readFileSync(join(b.home, ".coordinator", "thread-records.json"), "utf8"));
  assert.deepEqual(records.threads.map(({ id, state, continues, description }) => [id, state, continues, description]),
    [["t-1", "done", undefined, "Makes the CSV export keep its header row."], ["t-2", "done", "t-1", "Makes the CSV export keep its header row."]]);
});

const ID = "11111111-2222-4333-8444-555555555555", OTHER = "11111111-2222-4333-8444-666666666666";
const data = (text) => gzipSync(text).toString("base64");
const conversation = (name, stamp, text = "{}\n") => ({ name, stamp, harness: "claude-code", path: `-home-bot-work/${name}.jsonl`, lines: text.split("\n").length - 1, data: data(text) });
const printed = (...rows) => rows.map((row) => JSON.stringify(row)).join("\n");
const records = (stamp = "s1") => ({ name: "records", stamp, data: data('{"last":1,"threads":[]}') });
const parts = (store) => [...store.map.keys()].filter((key) => key.startsWith("threadFile:")).length;

test("between two polls the object can lose its memory, and a save still waits its 5 minutes", async () => {
  const store = storage();
  const answer = () => printed({ sessions: [ID] }, records());
  const polls = async (run = COORDINATOR, options) => { const runner = runnerOf(answer, { store }); await saveThreads(runner, run, () => {}, options); return runner.calls.length; };
  assert.deepEqual([await polls(), await polls(), await polls()], [1, 0, 0]);
  assert.equal(await polls(COORDINATOR, { all: true }), 1, "a run's end never waits");
  await store.put("threadsSavedAt", Date.now() - SAVE_MS);
  assert.equal(await polls(), 1);
});

test("only what moved is sent, and an old copy goes when its new one is whole", async () => {
  const known = [];
  let rows = printed({ sessions: [ID] }, records(), conversation(ID, "a"));
  const runner = runnerOf((_command, env) => { known.push(JSON.parse(env.KNOWN)); return rows; });
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  const first = (await runner.storage.get("threadFiles"))[ID];
  rows = printed({ sessions: [ID] }, conversation(ID, "b", "{}\n{}\n"));
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  assert.deepEqual(known, [{}, { records: "s1", [ID]: "a" }]);
  const now = (await runner.storage.get("threadFiles"))[ID];
  assert.equal(now.lines, 2);
  assert.equal(runner.storage.map.has(`threadFile:${first.key}:0`), false);
  assert.equal(parts(runner.storage), 2);
});

test("a large conversation is kept in values the storage takes, and comes back whole", async () => {
  const text = [...crypto.getRandomValues(new Uint8Array(60_000))].map((n) => n.toString(16)).join("") + "\n";
  const big = conversation(ID, "a", text);
  big.data = Buffer.concat([gzipSync(text), ...Array.from({ length: 20 }, () => gzipSync(crypto.getRandomValues(new Uint8Array(60_000))))]).toString("base64");
  let said = "";
  const runner = runnerOf((command, _env, stdin) => {
    if (command === "unpack") said = stdin;
    return command === "pack" ? printed({ sessions: [ID] }, records(), big) : "{}";
  });
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  assert.ok(parts(runner.storage) >= 3);
  for (const value of runner.storage.map.values()) assert.ok(JSON.stringify(value).length < 2_000_000);
  await bringThreads(runner, () => {});
  const back = said.trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(back.map((row) => row.name), ["records", ID], "the records come first");
  assert.equal(back[1].data, big.data);
  assert.ok(gunzipSync(Buffer.from(back[1].data, "base64")).length > 0);
});

test("a box that still has its conversations is sent only the records", async () => {
  let said = "";
  const runner = runnerOf((command, _env, stdin) => {
    if (command === "unpack") said = stdin;
    return command === "pack" ? printed({ sessions: [ID] }, records(), conversation(ID, "a")) : command === "have" ? JSON.stringify({ [ID]: 1 }) : "";
  });
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  const log = logger();
  await bringThreads(runner, log);
  assert.equal(said.trim().split("\n").length, 1);
  assert.deepEqual(log.lines, []);
});

test("the box can't make the runner keep a wrong name, a wrong shape or anything but base64", async () => {
  const runner = runnerOf(() => printed({ sessions: [ID] }, records(), { ...conversation(ID, "a"), name: "state" }, { ...conversation(OTHER, "a"), data: "<script>" },
    { ...conversation(OTHER, "a"), harness: "sh" }, { ...conversation(OTHER, "a"), lines: "1" }) + "\nnot json");
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  assert.deepEqual(Object.keys(await runner.storage.get("threadFiles")), ["records"]);
  assert.deepEqual([...runner.storage.map.keys()].filter((key) => !key.startsWith("threadFile")), ["threadsSavedAt"]);
});

test("a conversation no record names any more is dropped, and a box with no records drops nothing", async () => {
  let rows = printed({ sessions: [ID, OTHER] }, records(), conversation(ID, "a"), conversation(OTHER, "a"));
  const runner = runnerOf(() => rows);
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  rows = printed({ sessions: [ID] });
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  assert.deepEqual(Object.keys(await runner.storage.get("threadFiles")).sort(), [ID, "records"]);
  assert.equal(parts(runner.storage), 2);
  // A fresh box that never got its threads back must not empty the runner's copy.
  rows = printed({ sessions: [] });
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  assert.equal(parts(runner.storage), 2);
});

test("a reset forgets the threads, and a run that was going on then can't bring them back", async () => {
  const runner = runnerOf(() => printed({ sessions: [ID] }, records(), conversation(ID, "a")));
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  assert.equal(parts(runner.storage), 2);
  await dropWorkspace(runner.storage, 5000);
  assert.equal(parts(runner.storage), 0);
  await saveThreads(runner, COORDINATOR, () => {}, { all: true });
  assert.deepEqual([parts(runner.storage), await runner.storage.get("threadFiles")], [0, undefined]);
  await saveThreads(runner, { ...COORDINATOR, startedAt: 6000 }, () => {}, { all: true });
  assert.equal(parts(runner.storage), 2);
  await dropThreads(runner.storage);
  assert.equal(parts(runner.storage), 0);
});

test("off with THREAD_RESUME, for a run with no coordinator and for a stopped box; a failure is one log line", async () => {
  const pack = () => printed({ sessions: [ID] }, records());
  for (const [run, options] of [[COORDINATOR, { env: { THREAD_RESUME: "0" } }], [{ startedAt: 1 }, {}], [COORDINATOR, { running: false }]]) {
    const runner = runnerOf(pack, options);
    await saveThreads(runner, run, () => {});
    assert.equal(runner.calls.length, 0);
  }
  const log = logger();
  await saveThreads(runnerOf(() => ({ out: "", code: 1 })), COORDINATOR, log);
  const store = storage();
  await store.put("threadFiles", { records: { stamp: "a", key: "k", parts: 1, size: 4 } });
  await bringThreads(runnerOf(() => "not json", { store }), log);
  assert.deepEqual(log.lines, [{ event: "threads_save_failed", why: "refused" }, { event: "threads_bring_failed" }]);
});
