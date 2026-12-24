/**
 * Which threads a run says it is on (`src/workSignal.js`, SUPA-290).
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. The one-note check on a step dropped → "attack: a step is never sent for a helper that holds work in two notes".
 *  2. `stopped` kept for a thread the run takes up → "a run that fails leaves its unanswered threads stopped".
 *  3. `failed` ignored → "a run that ends as it should leaves nothing behind".
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { MAX_WORK, QUICK_KEPT_MS, STOPPED_KEPT_MS, WORK_KEPT_MS, boxWork, stoppedWork, workLine, workOf } from "../src/workSignal.js";

const NOW = 1_800_000_000_000;
const NOTE = "inbox/mail/direct/pos-1--pos-3.md";
const OTHER = "inbox/mail/direct/pos-2--pos-3.md";
const crane = { type: "mail", note: NOTE, thread: "t_crane", from: "@nora", human: "1" };
const rails = { ...crane, thread: "t_rails" };
const run = (over = {}) => ({ startedAt: NOW - 60_000, unified: true, asks: [crane], ...over });

/** The box's own files, read by the line the poll runs. */
function box(t, { jobs = {}, threads = [], active = [], waiting = [], log = null }) {
  const dir = mkdtempSync(join(tmpdir(), "work-signal-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "tasks.json"), JSON.stringify({ jobs }));
  writeFileSync(join(dir, "threads.json"), JSON.stringify({ threads }));
  if (log !== null) writeFileSync(join(dir, "out.jsonl"), log.map((each) => (typeof each === "string" ? each : JSON.stringify(each))).join("\n") + "\n");
  for (const [name, items] of [["human-active", active], ["human-inbox", waiting]]) {
    mkdirSync(join(dir, name));
    items.forEach((item, n) => writeFileSync(join(dir, name, `${n}.json`), JSON.stringify(item)));
  }
  return execFileSync("bash", ["-c", workLine().replaceAll("/tmp/botrun", dir)], { encoding: "utf8" });
}
const claimed = (note, thread, group) => ({ status: "claimed", group, route: { kind: "mail", note, thread } });

test("a run a person's message started is on that thread from its start, and says until when", () => {
  assert.deepEqual(workOf({ run: run({ scope: { people: ["@nora"], threads: [] } }), now: NOW }), [{ note: NOTE, thread: "t_crane", how: "run", since: NOW - 60_000, until: NOW + WORK_KEPT_MS }]);
  assert.equal(workOf({ run: run(), now: NOW }).length, 0, "an ordinary run says only what it has claimed");
  assert.equal(workOf({ run: run({ unified: false }), now: NOW })[0].how, "run", "one with no list of work has what it was given");
  assert.deepEqual(workOf({ now: NOW }), []);
});

test("a coordinator is on a person's message it has, claimed or not, and on a bot's only once it claims it", () => {
  const bots = { ...crane, thread: "t_bot", from: "quill", human: undefined };
  const held = workOf({ run: run({ coordinator: true, asks: [crane, bots] }), now: NOW });
  assert.deepEqual(held.map(({ thread, how }) => [thread, how]), [["t_crane", "run"]]);
  const claims = [{ note: NOTE, thread: "t_crane", step: "Checking the crane bookings" }];
  assert.deepEqual(workOf({ run: run({ coordinator: true }), box: { claims, quick: [] }, now: NOW }).map(({ how, step }) => [how, step]), [["main", "Checking the crane bookings"]]);
});

const call = (name, more = {}) => ({ type: "assistant", message: { content: [{ type: "text", text: "secret words" }, { type: "tool_use", id: "u", name, input: { path: "projects/secret.md" } }] }, ...more });
const doing = (t, files) => {
  const output = box(t, files);
  assert.doesNotMatch(output, /secret/, "no call's words or note leave the box");
  return workOf({ run: run({ coordinator: true }), box: boxWork(output), now: NOW })[0].step;
};

test("a coordinator says what it is doing by its main session's last call", (t) => {
  assert.equal(doing(t, { log: [call("mcp__context__search"), call("mcp__context__fetch"), call("mcp__context__write", { parent_tool_use_id: "h1" }), { type: "user" }] }), "Reading notes", "a helper's own call is not it");
  assert.equal(doing(t, { log: [call("mcp__context__write")] }), "Saving a note", "\"Writing\" is an answer on its way");
  assert.equal(doing(t, { log: ["{\"cut", call("mcp__threads__start_thread")] }), "Starting a helper");
  assert.equal(doing(t, { log: [call("Bash"), { type: "result", result: "secret" }], threads: [{ id: "t-1", endedAt: null }] }), "Waiting on its helpers");
  assert.equal(doing(t, { log: [call("Bash"), { type: "result" }], threads: [{ id: "t-1", endedAt: 5 }] }), undefined, "a finished turn with nobody at work");
  assert.equal(doing(t, { log: [{ ...call("Bash"), pad: "x".repeat(10) }, ...Array.from({ length: 3 }, () => ({ type: "user", pad: "y".repeat(60_000) }))] }), undefined, "only the end of a long log is read");
  assert.equal(doing(t, {}), undefined);
});

test("the time never goes back: every report of a slot, and the work after it, gives one start", () => {
  const quick = [{ note: NOTE, thread: "t_crane" }];
  const starts = [0, 30_000, 60_000].map((later) => workOf({ run: run(), box: { claims: [], quick }, now: NOW + later })[0].since);
  assert.deepEqual([...starts, workOf({ run: run(), box: { claims: quick, quick: [] }, now: NOW + 90_000 })[0].since], Array(4).fill(NOW - 60_000));
});

test("attack: a tool nobody listed, or words the box made up, are never shown", (t) => {
  for (const name of ["Salaries for March", "constructor", "__proto__", "mcp__other__tool"]) assert.equal(doing(t, { log: [call(name)] }), undefined);
  assert.equal(boxWork('work {"doing":{"a":1}}').doing, undefined);
  assert.equal(workOf({ run: run({ scope: { people: [], threads: [] } }), box: { claims: [], quick: [], doing: "Reading notes" }, now: NOW })[0].step, undefined, "only a coordinator's session is the one that answers");
});

test("the box's claims, steps and quick replies are what the run is on", (t) => {
  const output = box(t, {
    jobs: { a: claimed(NOTE, "t_crane", 1), b: { ...claimed(NOTE, "t_done", 2), status: "verified" } },
    threads: [{ id: "t-1", endedAt: null, steps: [{ text: "Read the plan", state: "done" }, { text: "Checking the crane bookings", state: "doing" }] }],
    active: [{ ...rails, secret: "words" }],
  });
  assert.doesNotMatch(output, /secret|words/, "only where an item is leaves the box");
  assert.deepEqual(workOf({ run: run(), box: boxWork(output), now: NOW }), [
    { note: NOTE, thread: "t_rails", how: "quick", since: NOW - 60_000, until: NOW + QUICK_KEPT_MS },
    { note: NOTE, thread: "t_crane", how: "main", since: NOW - 60_000, until: NOW + WORK_KEPT_MS, step: "Checking the crane bookings" },
  ]);
});

test("a helper that ended has no step, and a box with nothing in hand says nothing", (t) => {
  const ended = box(t, { jobs: { a: claimed(NOTE, "t_crane", 1) }, threads: [{ id: "t-1", endedAt: 5, steps: [{ text: "Old", state: "doing" }] }] });
  assert.equal(workOf({ run: run(), box: boxWork(ended), now: NOW })[0].step, undefined);
  assert.equal(box(t, {}).trim(), "");
});

test("attack: a step is never sent for a helper that holds work in two notes", (t) => {
  const steps = [{ id: "t-1", endedAt: null, steps: [{ text: "Sorting out the pay review", state: "doing" }] }];
  const two = box(t, { jobs: { a: claimed(NOTE, "t_crane", 1), b: claimed(OTHER, "t_pay", 1) }, threads: steps });
  assert.ok(workOf({ run: run(), box: boxWork(two), now: NOW }).every((each) => each.step === undefined));
  // One with no thread of its own is still another note's work.
  const task = box(t, { jobs: { a: claimed(NOTE, "t_crane", 1), b: { status: "claimed", group: 1, route: { kind: "task", note: "projects/pay/about.md" } } }, threads: steps });
  assert.deepEqual(workOf({ run: run(), box: boxWork(task), now: NOW }).map((each) => each.step), [undefined]);
  // Rows past what is sent can't be checked, so nothing is said of any.
  const jobs = Object.fromEntries(Array.from({ length: 70 }, (_, n) => [n, claimed(n === 69 ? OTHER : NOTE, `t_${n}`, 1)]));
  assert.ok(workOf({ run: run(), box: boxWork(box(t, { jobs, threads: steps })), now: NOW }).every((each) => each.step === undefined));
});

test("attack: what the box says is checked: no other shape, no control characters, never more than a page", () => {
  const many = Array.from({ length: 200 }, (_, n) => ({ note: NOTE, thread: `t_${n}`, group: n }));
  const raw = { claims: [null, 5, { note: 7, thread: "t_a" }, { note: "a\nb", thread: "t_a" }, { note: NOTE, thread: "../x" }, ...many], quick: "all", steps: { 0: "Line one\nline two\u0007", 1: { text: "x" }, 2: "y".repeat(500) } };
  const work = workOf({ run: run(), box: boxWork(`executing\nwork ${JSON.stringify(raw)}`), now: NOW });
  assert.equal(work.length, MAX_WORK);
  assert.equal(work[0].step, "Line one line two");
  assert.equal(work[1].step, undefined);
  assert.equal(work[2].step.length, 80);
  for (const bad of ["", "work {", "work null", "work 5", null]) assert.deepEqual(boxWork(bad), { claims: [], quick: [] });
});

test("a run that fails leaves its unanswered threads stopped, until one takes them up or a day passes", () => {
  const failed = run({ scope: { people: [], threads: [] }, asks: [crane, rails, { ...crane, thread: "t_bot", from: "quill", human: undefined }] });
  const stopped = stoppedWork({ run: failed, failed: true, queued: [rails], now: NOW });
  assert.deepEqual(stopped, [{ note: NOTE, thread: "t_crane", since: NOW, until: NOW + STOPPED_KEPT_MS }], "not what another run takes at once, nor what no person asked");
  assert.deepEqual(workOf({ stopped, now: NOW }), [{ note: NOTE, thread: "t_crane", how: "stopped", since: NOW, until: NOW + STOPPED_KEPT_MS }]);
  assert.deepEqual(workOf({ run: failed, stopped, now: NOW }).map((each) => [each.thread, each.how]), [["t_crane", "run"], ["t_rails", "run"]]);
  assert.deepEqual(workOf({ stopped, now: NOW + STOPPED_KEPT_MS }), []);
});

test("a run that ends as it should leaves nothing behind, and keeps what an earlier one left", () => {
  const scoped = run({ scope: { people: [], threads: [] } });
  assert.deepEqual(stoppedWork({ run: scoped, failed: false, now: NOW }), []);
  const earlier = [{ note: OTHER, thread: "t_pay", since: 1, until: NOW + 5 }, { note: OTHER, thread: "t_old", since: 1, until: NOW - 5 }];
  assert.deepEqual(stoppedWork({ run: scoped, failed: false, stopped: earlier, now: NOW }), [earlier[0]]);
});
