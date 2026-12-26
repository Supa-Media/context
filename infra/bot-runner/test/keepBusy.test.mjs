// SUPA-473: a coordinator never ends a turn or a run with work it could start and a thread free, and goes straight on to
// a project's next change. Each test here fails when its rule is taken out of `keepBusy.mjs`, `work.mjs` or `coordinator.mjs`.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { AGAIN_MS, MAX_CHANGES, MAX_STARTS, changeDone, forgetMoved, goOn, keepBusyOn, onlyNoHelper, picksOf, projectOf, saveStarts, startPicks, startsIn, threadOn } from "../src/keepBusy.mjs";
import { snapshotOf } from "../src/coordinatorLedger.mjs";
import { runCommand, runEnvOf } from "../src/scripts.js";
import { box, linux, mail, scratch, until } from "./coordinatorBox.mjs";

const NOW = 1_800_000_000_000;
const row = (id, extra = {}) => ({ key: id + ":1", kind: "mail", note: "inbox/direct.md", from: "bot-x", disposition: "actionable", ...extra });
const held = (name, extra = {}) => row(name, { kind: "project", note: `projects/${name}/about.md`, from: undefined, ...extra });
const seen = (work, extra = {}) => ({ work, free: 6, late: false, ...extra });
const keysOf = (picks) => picks.map(({ keys }) => keys);

test("the switch is on unless it is turned off", () => {
  assert.deepEqual([undefined, "1", "0", "off"].map((value) => keepBusyOn(value ?? "")), [true, true, false, false]);
  assert.deepEqual([{}, { KEEP_BUSY: "0" }].map((worker) => runEnvOf({}, {}, worker).KEEP_BUSY), ["1", "0"]);
});

test("a note's project is its folder, in the backlog or not", () => {
  assert.deepEqual(["projects/a-b/about.md", "projects/backlog/a-b/brief.md", "x/projects/a-b/deep/er.md", "inbox/direct.md", undefined].map(projectOf), ["projects/a-b", "projects/backlog/a-b", "x/projects/a-b", null, null]);
});

test("free threads get the work left, in order, one thread to a project and no more than are free", () => {
  const work = [row("a"), held("p-one"), row("b", { note: "projects/p-one/plan.md" }), row("c")];
  assert.deepEqual(keysOf(picksOf(seen(work), {}, NOW)), [["a:1"], ["p-one:1", "b:1"], ["c:1"]]);
  assert.deepEqual(keysOf(picksOf(seen(work, { free: 2 }), {}, NOW)), [["a:1"], ["p-one:1", "b:1"]], "the most urgent first");
  assert.deepEqual(picksOf(seen(work), {}, NOW).map(({ size }) => size), ["medium", "large", "medium"]);
  assert.deepEqual(keysOf(picksOf(seen([row("a", { onIt: true })], { rest: [row("z")] }), {}, NOW)), [["z:1"]], "also from past the rows a wake shows");
  assert.match(picksOf(seen([held("p-one", { remains: "Go on" })]), {}, NOW)[0].brief, /put it on hold.*\n\nGo on$/s);
});

test("nothing is started that isn't the bot's to do now, or that a thread is on, or when none is free", () => {
  const not = [row("person", { from: "@ada" }), row("mine", { onIt: true }), held("p-one", { with: "t-1" }), row("wait", { disposition: "waiting" }), row("stuck", { disposition: "blocked" })];
  for (const each of not) assert.deepEqual(picksOf(seen([each]), {}, NOW), [], each.key);
  assert.deepEqual(picksOf(seen([row("a")], { free: 0 }), {}, NOW), []);
  assert.deepEqual(picksOf(seen([row("a")], { late: true }), {}, NOW), []);
});

test("a row is not started twice in six hours, nor its newer versions without end, unless the first start moved it", () => {
  const recent = NOW - AGAIN_MS + 1;
  assert.deepEqual(picksOf(seen([row("a")]), { "a:1": recent }, NOW), []);
  assert.equal(picksOf(seen([row("a")]), { "a:1": NOW - AGAIN_MS }, NOW).length, 1);
  assert.equal(picksOf(seen([row("a", { key: "a:2" })]), { "a:1": recent }, NOW).length, 1, "a newer version is new work");
  const versions = Object.fromEntries(Array.from({ length: MAX_STARTS }, (_, i) => [`a:v${i}`, recent]));
  assert.deepEqual(picksOf(seen([row("a", { key: "a:2" })]), versions, NOW), []);
  // Two pull requests so far: the starts that led to them are forgotten, the one after them is not.
  const started = { "p-one:1": recent, "p-one:1+1": recent, "p-one:1+2": recent, "a:1": recent };
  forgetMoved(started, [held("p-one", { changes: 2 }), row("a")]);
  assert.deepEqual(Object.keys(started), ["p-one:1+2", "a:1"]);
});

test("what was started outlives the run, and not the six hours", (t) => {
  const home = scratch(t, "keep-busy-");
  assert.deepEqual(startsIn(home, NOW), {});
  saveStarts(home, { "a:1": NOW, "b:1": NOW - AGAIN_MS });
  assert.deepEqual(startsIn(home, NOW), { "a:1": NOW });
  writeFileSync(join(home, "started.json"), "{");
  assert.deepEqual(startsIn(home, NOW), {});
});

test("the ledger's own limits hold: late work goes to a medium thread, and two refusals in a row stop", async () => {
  const picks = picksOf(seen([held("p-one"), row("a"), row("b"), row("c"), row("d")]), {}, NOW);
  const play = async (takes) => {
    const asked = [], started = {};
    const done = await startPicks(picks, async (args) => { asked.push(args[1] + " " + args.at(-1)); return takes(args) ? { ok: true, out: '{"dispatched":[7]}' } : { ok: false, out: "" }; }, started, NOW);
    return { ...done, asked, started };
  };
  const late = await play(([, size]) => size !== "large");
  assert.deepEqual([late.asked.slice(0, 2), late.refused, late.threads.length, late.threads[0]], [["large p-one:1", "medium p-one:1"], false, 5, { id: "t-7", name: "Next change on p-one" }]);
  const full = await play((args) => args.at(-1) === "a:1");
  assert.deepEqual([full.asked, full.refused, Object.keys(full.started)], [["large p-one:1", "medium p-one:1", "medium a:1", "medium b:1", "medium c:1"], true, ["a:1"]]);
});

test("a thread already on a project is found by its rows or by its brief, never by an everyday word", () => {
  const state = { jobs: { "x:1": { dispatch: "d", status: "claimed", group: 1, route: { note: "projects/p-one/plan.md" } }, "y:1": { dispatch: "d", status: "verified", group: 2, route: { note: "projects/p-two/plan.md" } } } };
  const threads = [{ id: "t-1" }, { id: "t-2" }, { id: "t-3", name: "Ship p-three", brief: "Fix the search box" }];
  const on = (name) => threadOn(state, threads, held(name));
  assert.deepEqual(["p-one", "p-two", "p-three", "p-thre", "search"].map(on), ["t-1", null, "t-3", null, null]);
  assert.equal(threadOn(state, threads, row("a")), null);
});

test("a snapshot names the thread on a row's project, its changes so far and the rows past those a wake shows", (t) => {
  const tasks = Array.from({ length: 25 }, (_, i) => ({ id: "r" + i, version: "1", kind: "mail", note: i ? "inbox/direct.md" : "projects/p-one/plan.md", disposition: "actionable" }));
  const state = { view: { tasks }, forms: {}, projects: { r1: { pulls: ["example/app#1"] } }, jobs: { "x:1": { dispatch: "d", status: "claimed", group: 1, route: { note: "projects/p-one/about.md" } } } };
  const shot = snapshotOf(scratch(t, "keep-busy-shot-"), state, { rows: tasks, people: [], limit: 6, late: false });
  assert.deepEqual([shot.work[0].with, shot.work[1].changes, shot.work.length, shot.rest.length, shot.moreWork], ["t-1", 1, 20, 5, 5]);
});

/** One project row, and what its thread's end leaves of it. */
function project(t) {
  const dir = scratch(t, "keep-busy-go-");
  const task = { id: "p", version: "1", kind: "project", disposition: "actionable", holds: true };
  const state = { view: { tasks: [task] }, jobs: {} };
  let group = 0;
  const end = (pr, evidence = "the change is done") => {
    group += 1;
    writeFileSync(join(dir, "threads.json"), JSON.stringify({ threads: [{ id: "t-" + group, pr }] }));
    const job = state.jobs["p:1"] = { status: "verified", dispatch: "d", group, route: { kind: "project", note: "projects/p-one/about.md" } };
    changeDone(dir, state, "p:1", job, evidence);
    goOn(state);
    return state.jobs["p:1"];
  };
  return { task, state, end };
}

test("a project comes back after each change, and once after work that opened no pull request", (t) => {
  const { state, end } = project(t);
  assert.match(end("example/app#1").remains, /do its next change now/);
  assert.equal(end("example/app#2").status, "retry");
  assert.match(end("example/app#2").remains, /no new pull request/);
  assert.equal(end(undefined).status, "verified", "twice without one rests");
  assert.equal(end("example/app#3").status, "retry", "a new one earns another");
  assert.equal(state.projects.p.pulls.length, 3);
});

test("a project does not go round for ever, or come back when it is cancelled, passed on or waiting", (t) => {
  const many = project(t);
  const back = Array.from({ length: MAX_CHANGES }, (_, i) => many.end("example/app#" + (i + 1)).status);
  assert.deepEqual([back.filter((each) => each === "retry").length, back.at(-1)], [MAX_CHANGES - 1, "verified"]);
  assert.equal(project(t).end("example/app#1", "Cancelled: not wanted").status, "verified");
  for (const change of [{ holds: false }, { disposition: "waiting" }]) {
    const each = project(t);
    Object.assign(each.task, change);
    assert.equal(each.end("example/app#1").status, "verified", JSON.stringify(change));
  }
});

test("a blocker that only says no helper is free is told from one on somebody or something", () => {
  // The first four are the words bots used on 2026-12-26.
  const none = ["a running thread settles and frees a slot", "until thread helper capacity frees up", "a helper is available to resume t-1071", "a helper can restart the work", "a light helper is free", "a thread slot opens up"];
  assert.deepEqual(none.filter((words) => !onlyNoHelper(words)), []);
  const real = ["context#2199 merges", "Ada approves the plan", "a calendar slot opens at the dentist", "the helper-classes pull request merges", "the mail thread is open to the client", "storage capacity is available", undefined];
  assert.deepEqual(real.filter(onlyNoHelper), []);
});

test("a snapshot says when the box has room for fewer threads than are free, and only then", (t) => {
  const shot = (room) => snapshotOf(scratch(t, "keep-busy-room-"), { view: { tasks: [] }, forms: {}, jobs: {} }, { rows: [], people: [], limit: 6, late: false, room });
  assert.deepEqual([0, 4, 6, null].map((room) => [shot(room).free, shot(room).room]), [[6, 0], [6, 4], [6, undefined], [6, undefined]]);
});

// ── The shipped loop, ledger and helper pool ──

const TWO = [mail("a", "bot-x"), mail("b", "bot-y")];
const LOOK = `if (!fs.existsSync(base + "/first")) { fs.writeFileSync(base + "/first", ""); await tool("start_thread", { name: "Look", brief: "Look at it.", size: "small", keys: ["a:1"] }); }`;
const SETTLE = `for (const [, id] of input.matchAll(/^- (t-\\d+) .*done/gm)) { await context({ answer: id === "t-1" ? "a" : "b" }); await tool("finish_thread", { thread: id, evidence: "the reply is there" }); }`;
const threadsOf = (b) => JSON.parse(readFileSync(join(b.dir, "threads.json"), "utf8")).threads;

test("work left while a thread is free is told once, then started, and the run ends only when it is done", linux, async (t) => {
  const b = await box(t, TWO, LOOK + SETTLE);
  b.shell(runCommand());
  await until(() => existsSync(join(b.dir, "threads.json")) && threadsOf(b).length === 2, "a thread on the row it left");
  assert.equal(b.wakes().filter(({ input }) => /You left 1 row not started with \d+ thread slots free/.test(input)).length, 1);
  assert.equal(threadsOf(b)[1].name, "Mail from bot-y");
  writeFileSync(join(b.base, "thread-done"), "");
  await until(() => existsSync(join(b.dir, "exit")), "the run's end");
  assert.ok(b.wakes().some(({ input }) => /Started for you.*\n- t-2 "Mail from bot-y"/.test(input)));
  assert.deepEqual([b.world.tasks.length, b.log("threads").length], [0, 2]);
});

test("a bot at its daily limit is started on nothing", linux, async (t) => {
  const b = await box(t, TWO, `if (!fs.existsSync(base + "/first")) { fs.mkdirSync("/tmp/botrun/signals", { recursive: true }); fs.writeFileSync("/tmp/botrun/signals/1.json", JSON.stringify({ type: "signal", signal: "budget", thread: "", at: new Date().toISOString() })); }` + LOOK);
  b.shell(runCommand());
  await until(() => b.wakes().some(({ input }) => input.includes("close to today's spending limit")), "the signal");
  await sleep(1500);
  assert.equal(threadsOf(b).length, 1);
  writeFileSync(join(b.base, "thread-done"), "");
  await until(() => existsSync(join(b.dir, "exit")), "the run's end");
});

test("with no room on the box, work can't be blocked for it, no turn is spent on it, and it starts when there is room", linux, async (t) => {
  const block = `await tool("settle_work", { key: "b:1", outcome: "blocked", evidence: "the start was refused", waits_on: "Worker", until: "a helper is available", deadline: "2099-01-01" });`;
  const b = await box(t, TWO, LOOK.replace(/ }$/, ` ${block} }`) + SETTLE);
  // A box with room for one helper beside its heavy command.
  const full = join(b.base, "one-fits.sh");
  writeFileSync(full, "echo box_mib=4096; echo fit=1; echo counted_slots=1\n");
  b.shell(runCommand(), { HEAVY_LOCK_SCRIPT: full });
  await until(() => b.log("tools").some((line) => line.startsWith("settle_work")), "the block");
  assert.match(b.log("tools").find((line) => line.startsWith("settle_work")), /No free thread is not a blocker/);
  await sleep(1500);
  assert.equal(threadsOf(b).length, 1);
  assert.equal(b.wakes().filter(({ input }) => input.includes("You left")).length, 0);
  writeFileSync(join(b.base, "thread-done"), "");
  await until(() => existsSync(join(b.dir, "exit")), "the run's end");
  assert.deepEqual([threadsOf(b).length, b.world.tasks.length], [2, 0]);
  assert.ok(b.wakes().every(({ input }) => !input.includes("You left")));
});
