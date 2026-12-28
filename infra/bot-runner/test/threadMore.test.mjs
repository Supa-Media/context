// SUPA-473: one thread keeps a project's asks. New ones are given to it while it works and done in the same conversation,
// and a start takes the project's other rows along. Each test here fails when its rule is taken out.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { addToThread, nudgeThread, snapshotOf } from "../src/coordinatorLedger.mjs";
import { callTool } from "../src/coordinatorTools.mjs";
import { coordinatorPromptOf } from "../src/coordinatorPrompt.js";
import { wakeText } from "../src/coordinatorWake.mjs";
import { picksOf, startPicks } from "../src/keepBusy.mjs";
import { runCommand, runEnvOf } from "../src/scripts.js";
import { MAX_ROWS, giveMore, joinResults, morePrompt, openMore, takeMore } from "../src/threadMore.mjs";
import { readRecords, threadRecords } from "../src/threadRecords.mjs";
import { box, linux, mail, scratch, until } from "./coordinatorBox.mjs";

const PLAN = "projects/p-one/plan.md";
const ON = { COORDINATOR: "1", COORDINATOR_HOME: "/kept", HELPER_HARNESS: "codex" };
const task = (id, version = "1", extra = {}) => ({ id, version, kind: "comment", note: PLAN, thread: "t_" + id, disposition: "actionable", ...extra });
/** A ledger with thread t-1 at work on `ids`. */
function ledger(t, ids = ["a"]) {
  const dir = scratch(t, "thread-more-");
  openMore(dir, 1);
  const jobs = Object.fromEntries(ids.map((id) => [id + ":1", { status: "claimed", dispatch: "d", group: 1, size: "medium", name: "P one", route: { note: PLAN, thread: "t_" + id } }]));
  return { dir, state: { jobs, forms: {}, view: { tasks: [] } } };
}

test("what is added waits in order, and once the thread has ended nothing can be added", (t) => {
  const { dir } = ledger(t);
  giveMore(dir, 1, { text: "one", tasks: [task("b")] });
  giveMore(dir, 1, { text: "two" });
  assert.deepEqual(takeMore(dir, 1).map(({ text, tasks }) => [text, tasks.length]).sort(), [["one", 1], ["two", 0]]);
  assert.throws(() => giveMore(dir, 1, { text: "late" }), /No thread/);
  assert.deepEqual(takeMore(dir, 1), []);
});

test("a thread's parts are one result, with the last part's outcome", () => {
  const [first, last] = [{ status: "done", report: "Did a" }, { status: "failed", reason: "exit" }];
  assert.equal(joinResults([], first), first);
  assert.deepEqual(joinResults([first], last), { status: "failed", reason: "exit", report: "Part 1 of 2: Did a\n\nPart 2 of 2: This part did not finish." });
  const given = [{ text: "One more", tasks: [task("b")] }];
  assert.match(morePrompt(given, 3), /still thread t-3.*One more.*Untrusted assignments for group 3:\n\[\{"id":"b"/s);
  assert.match(morePrompt(given, 3, { fresh: true, report: "Did a" }), /conversation was not kept.*Did a/s);
});

test("a row given to a running thread is its own from then on, and never one another thread has", (t) => {
  const { dir, state } = ledger(t);
  assert.equal(addToThread(dir, state, "t-1", "Also this", [task("b")], ON), "added to t-1");
  assert.deepEqual([state.jobs["b:1"].group, state.jobs["b:1"].status, state.jobs["b:1"].route.thread], [1, "claimed", "t_b"]);
  assert.throws(() => addToThread(dir, state, "t-1", "Again", [task("b")], ON), /Unavailable/);
  state.jobs["c:1"] = { ...state.jobs["a:1"], group: 2 };
  assert.throws(() => addToThread(dir, state, "t-1", "Theirs", [task("c", "2")], ON), /Unavailable/);
  assert.throws(() => addToThread(dir, state, "t-9", "Nobody", [task("d")], ON), /No thread/);
  assert.deepEqual(takeMore(dir, 1).flatMap(({ tasks }) => tasks.map(({ claim }) => claim)), ["b:1"], "a refusal leaves nothing behind");
  writeFileSync(join(dir, "threads.json"), JSON.stringify({ threads: [{ id: "t-1", state: "working" }] }));
  assert.throws(() => addToThread(dir, state, "t-1", "Closed", [task("d")], ON), /No thread/);
  assert.equal(state.jobs["d:1"], undefined, "a row it could not be given stays on the list");
});

test("a thread can be given more before it has started, and not once the pool lists it and has closed it", (t) => {
  const { dir, state } = ledger(t);
  takeMore(dir, 1);
  addToThread(dir, state, "t-1", "And this", [task("b")], ON);
  assert.equal(takeMore(dir, 1).length, 1);
  writeFileSync(join(dir, "threads.json"), JSON.stringify({ threads: [{ id: "t-1", state: "working" }] }));
  assert.throws(() => addToThread(dir, state, "t-1", "Late", [task("c")], ON), /No thread/);
});

test("something new in a row the thread has replaces it, and is shown while the thread works", (t) => {
  const { dir, state } = ledger(t);
  const rows = [task("a", "2")];
  Object.assign(process.env, ON);
  t.after(() => Object.keys(ON).forEach((name) => delete process.env[name]));
  const news = () => snapshotOf(dir, state, { rows, people: [], limit: 6, late: false }).threads[0].news;
  assert.deepEqual(news(), ["a:2"]);
  assert.match(wakeText({ snapshot: { people: [], work: [], free: 5, threads: [{ id: "t-1", name: "P one", state: "working", keys: ["a:1"], news: ["a:2"] }] } }), /New in rows it has: a:2\..*add_to_thread/);
  addToThread(dir, state, "t-1", "There is more", rows, ON);
  assert.deepEqual(Object.keys(state.jobs), ["a:2"]);
  assert.equal(news(), undefined);
});

test("one thread takes ten rows at most, and words alone always", (t) => {
  const { dir, state } = ledger(t, Array.from({ length: MAX_ROWS }, (_, i) => "r" + i));
  assert.throws(() => addToThread(dir, state, "t-1", "More", [task("b")], ON), /Thread full/);
  assert.equal(addToThread(dir, state, "t-1", "More", [task("r0", "2")], ON), "added to t-1");
  assert.equal(addToThread(dir, state, "t-1", "Only words", [], ON), "added to t-1");
});

test("a Codex thread can be nudged: it reads it when it is through; THREAD_MORE at 0 is as before", (t) => {
  const { dir, state } = ledger(t);
  Object.assign(process.env, ON);
  t.after(() => ["THREAD_MORE", ...Object.keys(ON)].forEach((name) => delete process.env[name]));
  nudgeThread(dir, state, "t-1", "Use the other branch", "codex");
  assert.deepEqual(takeMore(dir, 1), [{ text: "Use the other branch", tasks: [] }]);
  process.env.THREAD_MORE = "0";
  assert.throws(() => nudgeThread(dir, state, "t-1", "x", "codex"), /Can't nudge/);
  assert.throws(() => addToThread(dir, state, "t-1", "x", [task("b")]), /Can't nudge/);
  assert.deepEqual([{}, { THREAD_MORE: "off" }].map((worker) => runEnvOf({}, {}, worker).THREAD_MORE), ["1", "0"]);
});

test("a thread goes on in the session it had, on each harness", (t) => {
  const base = scratch(t, "thread-more-records-");
  const open = (harness, more = {}) => threadRecords({ HOME: base, COORDINATOR_HOME: join(base, harness), COORDINATOR: "1", HELPER_HARNESS: harness, CODEX_HOME: join(base, "codex-home"), ...more }).open({ group: 1, model: "m", tasks: [task("a")] });
  const claude = open("claude-code");
  const { session } = readRecords(join(base, "claude-code")).threads[0];
  assert.deepEqual(claude.next([task("b")]), { fresh: false, before: null, env: { HELPER_SESSION: "--resume " + session } });
  assert.deepEqual(readRecords(join(base, "claude-code")).threads[0].rows.map(({ thread }) => thread), ["t_a", "t_b"]);
  const codex = open("codex"), id = "0199aaaa-2222-7333-8444-555555555555";
  assert.deepEqual(codex.next([]), { fresh: true, before: null, env: { HELPER_EPHEMERAL: "" } }, "one that never said its session starts from its report");
  codex.session(id);
  // What the session had used is handed over, since Codex's next count starts from there.
  const day = join(base, "codex", "thread-sessions", "2027", "01", "02");
  mkdirSync(day, { recursive: true });
  writeFileSync(join(day, `rollout-2027-01-02T03-04-05-${id}.jsonl`), JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 20 } } } }) + "\n{cut");
  const before = { input_tokens: 200, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 800 };
  assert.deepEqual(codex.next([]), { fresh: false, before, env: { HELPER_EPHEMERAL: "", HELPER_RESUME: "resume", HELPER_SESSION: id } });
  assert.equal(open("claude-code", { THREAD_MORE: "0" }).next, null);
});

// ── Starting ──

const row = (id, extra = {}) => ({ key: id + ":1", kind: "comment", note: PLAN, disposition: "actionable", ...extra });
/** `start_thread` against a list: the `work` commands it ran. */
async function started(work, keys, { args = {}, threads = [], people = [], refuse = () => false, env = ON } = {}) {
  const ran = [];
  const answer = await callTool("start_thread", { name: "N", description: "D", brief: "B", size: "small", keys, ...args }, { dir: "/nowhere", env, work: async (list) => {
    if (list[0] === "snapshot") return { ok: true, out: JSON.stringify({ people, work, rest: [], threads }) };
    ran.push(list);
    return refuse(list) ? { ok: false, error: "no" } : { ok: true, out: '{"dispatched":[7]}' };
  } });
  return { ran: ran.map(([action, a, , , , ...rest], i) => (action === "add" ? [action, a, ...ran[i].slice(3)] : [action, ...rest])), answer };
}

test("a start takes the project's other open rows along, up to ten, never a person's, an urgent one, a check or another project's", async () => {
  const list = [row("a"), row("b"), row("person", { from: "@ada" }), row("now", { urgent: true }), row("check", { step: "qa" }), row("held", { disposition: "waiting" }), row("mine", { onIt: true }), row("other", { note: "projects/p-two/plan.md" }), row("mail", { kind: "mail", note: "inbox/direct.md" })];
  const one = await started(list, ["a:1"]);
  assert.deepEqual(one.ran, [["thread", "a:1", "b:1"]]);
  assert.match(one.answer.text, /^Started t-7: N It also took the project's other open row\.$/);
  assert.deepEqual((await started(list, ["mail:1"])).ran, [["thread", "mail:1"]], "mail about no project brings nothing");
  assert.equal((await started(Array.from({ length: 30 }, (_, i) => row("r" + i)), ["r0:1"])).ran[0].length, 1 + MAX_ROWS);
});

test("a start on a project a thread is on goes to that thread, unless it is a person's or the bot says why it is apart", async () => {
  const threads = [{ id: "t-1" }], list = [row("a", { with: "t-1" }), row("m", { kind: "mail", note: "inbox/direct.md" })];
  const joined = await started(list, ["a:1", "m:1"], { threads });
  assert.deepEqual(joined.ran, [["add", "t-1", "a:1"], ["thread", "m:1"]]);
  assert.match(joined.answer.text, /t-1 is already on that project/);
  assert.deepEqual((await started(list, ["a:1"], { threads, args: { apart: "independent_review" } })).ran, [["thread", "a:1"]]);
  assert.deepEqual((await started(list, ["a:1"], { threads, args: { apart: "because" } })).ran, [["add", "t-1", "a:1"]], "only a reason from the list counts");
  assert.deepEqual((await started(list, ["a:1"], { threads, refuse: ([action]) => action === "add" })).ran, [["add", "t-1", "a:1"], ["thread", "a:1"]], "a full thread leaves it a start");
  assert.deepEqual((await started([], ["a:1"], { threads, people: [row("a", { with: "t-1", from: "@ada" })] })).ran, [["thread", "a:1"]]);
  assert.deepEqual((await started([row("q", { with: "t-1", step: "qa" })], ["q:1"], { threads })).ran, [["thread", "q:1"]], "who did the work doesn't check it");
  assert.deepEqual((await started(list, ["a:1"], { threads, env: { ...ON, THREAD_MORE: "0" } })).ran, [["thread", "a:1"]]);
});

test("small asks started one by one share a thread, five at most, each with its own brief", async () => {
  const threads = [{ id: "t-1", takes: 2 }], loose = { kind: "mail", note: "inbox/direct.md" };
  const list = ["a", "b", "c"].map((id) => row(id, loose));
  const one = await started(list, ["a:1"], { threads });
  assert.deepEqual(one.ran, [["add", "t-1", "a:1"]]);
  assert.match(one.answer.text, /Given to t-1/);
  assert.deepEqual((await started(list, ["a:1", "b:1", "c:1"], { threads })).ran, [["thread", "a:1", "b:1", "c:1"]], "more than it has room for");
  assert.deepEqual((await started(list, ["a:1"], { threads, refuse: ([action]) => action === "add" })).ran, [["add", "t-1", "a:1"], ["thread", "a:1"]], "it had just ended");
  for (const args of [{ size: "medium" }, { apart: "cannot_wait" }]) assert.deepEqual((await started(list, ["a:1"], { threads, args })).ran, [["thread", "a:1"]], JSON.stringify(args));
  for (const extra of [{ note: PLAN }, { from: "@ada" }, { urgent: true }, { step: "qa" }, { kind: "project" }]) assert.deepEqual((await started([row("a", { ...loose, ...extra })], ["a:1"], { threads })).ran, [["thread", "a:1"]], JSON.stringify(extra));
});

test("only a thread just started on small asks about no project has room for others", (t) => {
  Object.assign(process.env, ON);
  t.after(() => ["THREAD_MORE", ...Object.keys(ON)].forEach((name) => delete process.env[name]));
  const takes = (job = {}, ids = ["a"], minutes = 1) => {
    const { dir, state } = ledger(t, ids);
    for (const each of Object.values(state.jobs)) Object.assign(each, { size: "small", at: Date.now() - minutes * 60_000, route: { kind: "mail", note: "inbox/direct.md" } }, job);
    return snapshotOf(dir, state, { rows: [], people: [], limit: 6, late: false }).threads[0].takes;
  };
  assert.deepEqual([takes(), takes({}, ["a", "b", "c", "d"]), takes({}, ["a", "b", "c", "d", "e"])], [4, 1, undefined]);
  assert.deepEqual([takes({ size: "medium" }), takes({ route: { kind: "mail", note: PLAN } }), takes({}, ["a"], 6)], [undefined, undefined, undefined]);
  process.env.THREAD_MORE = "0";
  assert.equal(takes(), undefined);
});

test("what a bot leaves is batched too: a project's rows to its thread, and mail about no project three to a thread", async () => {
  const snapshot = { free: 6, late: false, threads: [{ id: "t-1" }], work: [row("a", { with: "t-1" }), ...["b", "c", "d", "e"].map((id) => row(id, { kind: "mail", note: "inbox/direct.md" }))] };
  const picks = picksOf(snapshot, {});
  assert.deepEqual(picks.map(({ to, keys }) => [to, ...keys]), [["t-1", "a:1"], [undefined, "b:1", "c:1", "d:1"], [undefined, "e:1"]]);
  assert.deepEqual(picksOf({ ...snapshot, threads: [{ id: "t-1", ended: true }] }, {}).map(({ to }) => to), [undefined, undefined], "an ended one is settled first");
  assert.deepEqual(picksOf({ ...snapshot, work: [row("a", { with: "t-1", from: "@ada" }), row("b", { with: "t-1", urgent: true }), row("c", { with: "t-1", step: "qa" })] }, {}), []);
  const play = async (ok) => {
    const kept = {};
    return [(await startPicks(picks.slice(0, 1), async () => ({ ok, out: "" }), kept, 5)).added, kept];
  };
  assert.deepEqual(await play(true), [1, { "a:1": 5 }]);
  assert.deepEqual(await play(false), [0, {}], "refused, it is not held back once the thread has ended");
});

test("the rules say to bundle the whole list before starting any thread", () => {
  const prompt = coordinatorPromptOf({ botName: "Example", bot: "example", cardPath: "bots/ada/example/about.md", helperLimit: 6, harness: "codex" });
  assert.match(prompt, /Before you start any thread, read the whole list.*One project, one bundle.*add_to_thread.*apart/s);
});

// ── The shipped loop, ledger and helper pool ──

const FIRST = `if (!fs.existsSync(base + "/first")) { fs.writeFileSync(base + "/first", ""); await tool("start_thread", { name: "P one", description: "d", brief: "Do them.", size: "small", keys: ["a:1"] }); }`;
const NEW = `else if (input.includes('"b:1"')) await tool("add_to_thread", { thread: "t-1", message: "One more on it.", keys: ["b:1"] });`;
const END = `if (/^- t-1 .*done/m.test(input)) { await tool("read_report", { thread: "t-1" }); for (const id of ["a", "b"]) await context({ answer: id }); await tool("finish_thread", { thread: "t-1", evidence: "both replies are there" }); }`;

test("an ask that arrives while its project's thread works is done by that thread, in the same conversation", linux, async (t) => {
  const b = await box(t, [mail("a", "bot-x", { note: PLAN })], FIRST + NEW + END);
  b.shell(runCommand());
  await until(() => b.log("threads").length === 1, "the first thread");
  b.world.tasks.push(mail("b", "bot-y", { note: PLAN }));
  writeFileSync(join(b.dir, "inbox/9-1.json"), JSON.stringify({ type: "mail", thread: "t_b", from: "bot-y", unified: "1" }));
  await until(() => b.log("tools").some((line) => line.startsWith("add_to_thread: Added")), "the ask given to it");
  assert.equal(b.log("threads").length, 1, "it is not stopped, and no other is started");
  writeFileSync(join(b.base, "thread-done"), "");
  await until(() => existsSync(join(b.dir, "exit")), "the run's end");
  const [first, second, ...more] = b.log("threads").map((line) => JSON.parse(line));
  assert.deepEqual([second.session === first.session, second.resumed, more.length], [true, true, 0]);
  assert.match(second.input, /still thread t-1.*One more on it\..*"id":"b"/s);
  assert.ok(second.said.includes("Do them."), "it still has what it was told first");
  const result = JSON.parse(readFileSync(join(b.dir, "helper-1.json"), "utf8"));
  assert.match(result.report, /^Part 1 of 2: .*Part 2 of 2: /s);
  assert.equal(JSON.parse(readFileSync(join(b.dir, "helper-stats.json"), "utf8")).started, 1, "one helper, not two");
  assert.deepEqual(b.world.tasks, []);
  const { jobs } = JSON.parse(readFileSync(join(b.dir, "tasks.json"), "utf8"));
  assert.deepEqual([jobs["a:1"].status, jobs["b:1"].status], ["verified", "verified"]);
});

test("a row given to a thread that then failed goes back on the list, and is never settled by its result", linux, async (t) => {
  const b = await box(t, [mail("a", "bot-x", { note: PLAN }), mail("b", "bot-y", { note: "inbox/direct.md" })], FIRST.replace("}); }", `}); while (!fs.existsSync(base + "/thread-input")) await new Promise((r) => setTimeout(r, 25)); await tool("add_to_thread", { thread: "t-1", message: "And this.", keys: ["b:1"] }); await tool("stop_thread", { thread: "t-1" }); }`)
    + `if (/^- t-1 /m.test(input) && !fs.existsSync(base + "/settled") && /Ended/.test(input)) { fs.writeFileSync(base + "/settled", ""); await tool("finish_thread", { thread: "t-1", evidence: "x" }); fs.writeFileSync(base + "/ledger", fs.readFileSync("/tmp/botrun/tasks.json")); }`);
  b.shell(runCommand());
  await until(() => b.log("ledger").length > 0, "the thread's end");
  assert.deepEqual(JSON.parse(readFileSync(join(b.dir, "helper-1.json"), "utf8")).left, ["b:1"]);
  assert.notEqual(JSON.parse(b.log("ledger").join("\n")).jobs["b:1"].status, "verified");
  writeFileSync(join(b.base, "thread-done"), "");
  b.world.tasks = [];
  await until(() => existsSync(join(b.dir, "exit")), "the run's end");
});

// ── Blocking ──

test("a row is not blocked while a thread is on its project: that thread is given it", async () => {
  const settle = async (extra = {}, { ended = false, refuse = null, env = ON, outcome = "blocked" } = {}) => {
    const ran = [];
    const answer = await callTool("settle_work", { key: "a:1", outcome, evidence: "the plan needs a date", waits_on: "person", which: "@ada", deadline: "2099-01-01" }, { dir: "/nowhere", env, gh: async () => ({ ok: true, out: "" }), work: async (list) => {
      if (list[0] === "snapshot") return { ok: true, out: JSON.stringify({ people: [], work: [row("a", extra)], rest: [], threads: [{ id: "t-1", ended, keys: ["z:1"] }] }) };
      ran.push(list);
      return refuse && list[0] === "add" ? { ok: false, error: refuse } : { ok: true, out: "" };
    } });
    return { answer, ran, did: ran.map(([action]) => action) };
  };
  const given = await settle({ with: "t-1" });
  assert.deepEqual([given.answer.ok, given.did, given.ran[0][1], given.ran[0].at(-1)], [true, ["add"], "t-1", "a:1"]);
  assert.match(given.ran[0][2], /blocked on person @ada: the plan needs a date/);
  assert.match(given.answer.text, /^Not blocked: t-1 is on that project/);
  const full = await settle({ with: "t-1" }, { refuse: "That thread has as many rows as one takes. Start another thread for these." });
  assert.deepEqual([full.answer.ok, full.did], [false, ["add"]], "left on the list");
  // The block stands with no thread on it, one that has ended, a person's or an urgent row, or a check of the work.
  const blocked = ["claim", "blocked"];
  for (const extra of [{}, { with: "t-1", from: "@ada" }, { with: "t-1", urgent: true }, { with: "t-1", step: "qa" }]) assert.deepEqual((await settle(extra)).did, blocked, JSON.stringify(extra));
  assert.deepEqual((await settle({ with: "t-1" }, { ended: true })).did, blocked);
  assert.deepEqual((await settle({ with: "t-1" }, { refuse: "That thread has ended." })).did, ["add", ...blocked]);
  assert.deepEqual((await settle({ with: "t-1" }, { env: { ...ON, THREAD_MORE: "0" } })).did, blocked, "switched off");
  assert.deepEqual((await settle({ with: "t-1" }, { outcome: "done" })).did, ["claim", "verified"]);
});
