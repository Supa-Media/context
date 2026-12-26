/**
 * Signals to a bot's coordinator (SUPA-325, lane D): what each change in a thread makes, that a burst is one delivery,
 * and that a run's ending never loses one. The runner's own class runs here, and its box commands run for real in a
 * temporary folder standing in for `/tmp/botrun`. Fake names throughout.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

register(new URL("./stubs/loader.mjs", import.meta.url).href);
const { BotRunner } = await import("../src/runner.js");
const { coordinatorOn } = await import("../src/coordinatorPlan.mjs");
const { MAX_QUEUE, coversSignal, enqueue } = await import("../src/ledger.js");
const { fromPerson } = await import("../src/personFirst.mjs");
const { isPersonAsk } = await import("../src/reliableAsks.js");
const { QUIET_MS, parsePulls, parseRead, pullOf, pullsCommand, readPulls, signalItem, signalsFrom, signalsOn } = await import("../src/signals.js");

const NOW = Date.parse("2026-12-24T02:10:00Z");
const SHA = "a".repeat(40);
const thread = (id, state, extra = {}) => ({ id, state, ended: false, pull: null, progressAt: NOW, ...extra });
const kinds = (answer) => answer.signals.map((item) => `${item.thread}:${item.signal}`);

test("each change of state makes its one signal, in the shared shape", () => {
  const first = signalsFrom({ threads: [thread("t-1", "working"), thread("t-2", "working"), thread("t-3", "working"), thread("t-4", "working")], seen: undefined, now: NOW });
  assert.deepEqual(first.signals, []);
  const next = signalsFrom({ threads: [thread("t-1", "done"), thread("t-2", "failed"), thread("t-3", "waiting"), thread("t-4", "review")], seen: first.seen, now: NOW });
  assert.deepEqual(kinds(next), ["t-1:finished", "t-2:failed", "t-3:question", "t-4:finished"]);
  assert.deepEqual(next.signals[0], { type: "signal", signal: "finished", thread: "t-1", at: "2026-12-24T02:10:00.000Z", unified: "1" });
  // Told once; review turning to done is no second finish; a second question is a new one.
  const same = signalsFrom({ threads: [thread("t-1", "done"), thread("t-2", "failed"), thread("t-3", "working"), thread("t-4", "done")], seen: next.seen, now: NOW });
  assert.deepEqual(same.signals, []);
  assert.deepEqual(kinds(signalsFrom({ threads: [thread("t-3", "waiting")], seen: same.seen, now: NOW })), ["t-3:question"]);
});

test("quiet: at 10 minutes, once more at 20, then silent until the thread moves again", () => {
  let seen;
  const at = (minutes, progressAt = NOW, state = "working") => {
    const answer = signalsFrom({ threads: [thread("t-1", state, { progressAt })], seen, now: NOW + minutes * 60_000 });
    seen = answer.seen;
    return kinds(answer);
  };
  assert.deepEqual(at(9.9), []);
  assert.deepEqual(at(10), ["t-1:quiet"]);
  assert.deepEqual(at(10.5), []);
  assert.deepEqual(at(20), ["t-1:quiet"]);
  assert.deepEqual(at(60), []);
  assert.deepEqual(at(61, NOW + 60.5 * 60_000), [], "a long build that moves is not quiet");
  assert.deepEqual(at(71, NOW + 60.5 * 60_000), ["t-1:quiet"]);
  assert.deepEqual(at(200, NOW + 60.5 * 60_000, "waiting"), ["t-1:question"], "a thread waiting on a person is not quiet");
  assert.equal(QUIET_MS, 600_000);
});

test("pull requests: a merge once, red checks once per commit", () => {
  const pull = "acme/app#12";
  const threads = [thread("t-1", "review", { pull })];
  const seen = { threads: { "t-1": { s: "review" } } };
  const red = signalsFrom({ threads, seen, pulls: new Map([[pull, { merged: false, red: SHA }]]), now: NOW });
  assert.deepEqual(kinds(red), ["t-1:checks_red"]);
  assert.deepEqual(kinds(signalsFrom({ threads, seen: red.seen, pulls: new Map([[pull, { merged: false, red: SHA }]]), now: NOW })), []);
  assert.deepEqual(kinds(signalsFrom({ threads, seen: red.seen, pulls: new Map([[pull, { merged: false, red: "b".repeat(40) }]]), now: NOW })), ["t-1:checks_red"]);
  const merged = signalsFrom({ threads, seen: red.seen, pulls: new Map([[pull, { merged: true, red: null }]]), now: NOW });
  assert.deepEqual(kinds(merged), ["t-1:pr_merged"]);
  assert.deepEqual(kinds(signalsFrom({ threads, seen: merged.seen, pulls: new Map([[pull, { merged: true, red: null }]]), now: NOW })), []);
});

test("the daily limit is one signal a run, and an ending cuts off only what was still going", () => {
  const over = signalsFrom({ threads: [], seen: undefined, over: true, now: NOW });
  assert.deepEqual(kinds(over), [":budget"]);
  assert.deepEqual(signalsFrom({ threads: [], seen: over.seen, over: true, now: NOW }).signals, []);
  const threads = [thread("t-1", "working"), thread("t-2", "waiting"), thread("t-3", "waiting", { ended: true }), thread("t-4", "review"), thread("t-5", "done")];
  const { seen } = signalsFrom({ threads, seen: undefined, now: NOW });
  assert.deepEqual(kinds(signalsFrom({ threads, seen, ending: true, now: NOW })), ["t-1:exited", "t-2:exited"]);
  assert.deepEqual(kinds(signalsFrom({ threads: null, seen, ending: true, now: NOW })), ["t-1:exited", "t-2:exited"], "the same from memory when the box is gone");
});

test("what the box says is checked: bad ids, states and pull requests never reach a signal", () => {
  const raw = { threads: [{ id: "t-1", state: "working", pr: "https://github.com/acme/app/pull/7", lastProgressAt: 5, startedAt: 9 }, { id: "t-1", state: "done" }, { id: "a b\n", state: "done" }, { id: "t-2", state: "odd" }, null] };
  assert.deepEqual(parseRead(JSON.stringify(raw)).threads, [{ id: "t-1", state: "working", ended: false, pull: "acme/app#7", progressAt: 9 }]);
  assert.equal(parseRead("nonsense").threads, null);
  for (const bad of ["acme/app", "acme/../x#1", "../..#1", "https://evil.test/acme/app/pull/1", "acme/app#1;rm", null, 4]) assert.equal(pullOf(bad), null, String(bad));
  assert.equal(parsePulls(JSON.stringify({ rows: [{ pull: "acme/app#1", red: "not a sha" }, { pull: "x" }] })).get("acme/app#1").red, null);
  assert.equal(signalItem({ type: "signal", signal: "made_up", thread: "t-1", at: "2026-12-24T02:10:00Z" }), null);
  assert.deepEqual(Object.keys(signalItem({ type: "signal", signal: "quiet", thread: "t-1", at: "2026-12-24T02:10:00Z", human: "1", from: "@nora", urgency: "urgent" })), ["type", "signal", "thread", "at", "unified"]);
});

test("a signal is never a person's message, and never pushes mail out of a full queue", () => {
  const signal = { type: "signal", signal: "finished", thread: "t-3", at: "2026-12-24T02:10:00Z", unified: "1" };
  assert.equal(fromPerson(signal), false);
  assert.equal(isPersonAsk(signal), false);
  const later = { ...signal, at: "2026-12-24T02:20:00Z" };
  assert.equal(coversSignal([signal], signal), true);
  assert.equal(coversSignal([signal], later), false);
  assert.equal(coversSignal([signal], { ...signal, signal: "failed" }), false);
  let queue = [{ type: "mail", note: "first.md", from: "@nora" }];
  for (let i = 0; i < MAX_QUEUE * 2; i += 1) queue = enqueue(queue, { ...signal, thread: `t-${i}` });
  assert.equal(queue.length, MAX_QUEUE);
  assert.equal(queue[0].note, "first.md");
  for (let i = 0; i < MAX_QUEUE; i += 1) queue = enqueue(queue, { type: "mail", note: `${i}.md` });
  assert.equal(queue.length, MAX_QUEUE);
  assert.equal(queue.some((item) => item.type === "signal"), false);
});

test("the switches: a coordinator run needs the card, a unified run on a harness that has the loop, and no kill switch", () => {
  const run = { coordinator: true, harness: "claude-code" };
  assert.equal(coordinatorOn(undefined, run, true), true);
  for (const [value, each, unified] of [["0", run, true], ["off", run, true], ["1", run, false], ["1", { ...run, coordinator: "on" }, true], ["1", { ...run, harness: "antigravity" }, true]])
    assert.equal(coordinatorOn(value, each, unified), false);
  assert.deepEqual([undefined, "1", "0", "off"].map(signalsOn), [true, true, false, false]);
});

// Each conclusion is one check suite's run; a { state } is the commit's status.
const found = (head, nodes = [], more = false, extra = {}) => {
  const status = nodes.find((node) => node.state) ?? null;
  const suites = nodes.filter((node) => !node.state).map((node) => ({ checkRuns: { nodes: [node] } }));
  return { pullRequest: { merged: false, state: "OPEN", headRefOid: head, commits: { nodes: [{ commit: { oid: head, status, checkSuites: { pageInfo: { hasNextPage: more }, nodes: suites } } }] }, ...extra } };
};
const github = (body, ok = true) => {
  const calls = [];
  return { calls, request: async (url, options) => (calls.push({ url, ...options }), { ok, json: async () => body }) };
};
const pullsUpTo = (count) => Array.from({ length: count }, (_, i) => `acme/app#${i + 1}`);

test("GitHub: one question; merged, closed, red from a check, a timeout or a status, and green", async () => {
  const { calls, request } = github({ data: {
    rateLimit: { cost: 1, remaining: 4999 },
    p0: { pullRequest: { merged: true, state: "MERGED" } },
    p1: { pullRequest: { merged: false, state: "CLOSED" } },
    p2: found(SHA, [{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }]),
    p3: found("b".repeat(40), [{ state: "ERROR" }]),
    p4: found("c".repeat(40), [{ conclusion: "TIMED_OUT" }]),
    p5: found("d".repeat(40), [{ conclusion: null }, { conclusion: "SKIPPED" }, { state: "PENDING" }]),
  } });
  const answer = await readPulls(pullsUpTo(6), "gh://", request);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "gh:///graphql");
  assert.match(JSON.parse(calls[0].body).query, /rateLimit \{ cost remaining \}.*p5: repository\(owner: "acme", name: "app"\) \{ pullRequest\(number: 6\)/);
  assert.deepEqual(answer.rows, [
    { pull: "acme/app#1", merged: true },
    { pull: "acme/app#2", merged: false },
    { pull: "acme/app#3", merged: false, red: SHA },
    { pull: "acme/app#4", merged: false, red: "b".repeat(40) },
    { pull: "acme/app#5", merged: false, red: "c".repeat(40) },
    { pull: "acme/app#6", merged: false, red: null },
  ]);
});

// What GitHub gave for this repository's commit 3abaf724: its rollup left out the failed manual `Full checks` run, which
// only its check suite shows. The stand-in answers each field only when the question asks for it.
test("GitHub: a failed manual run, which the rollup leaves out, is red", async () => {
  const request = async (url, { body }) => {
    const { query } = JSON.parse(body);
    const commit = { oid: SHA };
    if (query.includes("statusCheckRollup")) commit.statusCheckRollup = { contexts: { pageInfo: { hasNextPage: false }, nodes: [{ conclusion: "SUCCESS" }] } };
    if (query.includes("checkSuites(")) {
      assert.match(query, /checkRuns\(first: 1, filterBy: \{ checkType: LATEST, conclusions: \[FAILURE, TIMED_OUT\] \}\)/);
      commit.checkSuites = { pageInfo: { hasNextPage: false }, nodes: [{ checkRuns: { nodes: [] } }, { checkRuns: { nodes: [{ conclusion: "FAILURE" }] } }] };
    }
    return { ok: true, json: async () => ({ data: { p0: { pullRequest: { merged: false, state: "OPEN", headRefOid: SHA, commits: { nodes: [{ commit }] } } } } }) };
  };
  assert.deepEqual((await readPulls(pullsUpTo(1), "gh://", request)).rows, [{ pull: "acme/app#1", merged: false, red: SHA }]);
});

test("GitHub: what can't be read is unknown, never not red, and one bad pull request keeps the others", async () => {
  const green = () => found(SHA, [{ conclusion: "SUCCESS" }]);
  const { request } = github({
    data: { p0: null, p1: green(), p2: green(), p3: found(SHA, [{ conclusion: "SUCCESS" }], true), p4: found(SHA, [{ conclusion: "FAILURE" }], true), p5: found(SHA, [], false, { headRefOid: "b".repeat(40) }) },
    errors: [{ path: ["p0"] }, { path: ["p1", "pullRequest", "commits"] }],
  });
  assert.deepEqual((await readPulls(pullsUpTo(6), "gh://", request)).rows, [
    { pull: "acme/app#3", merged: false, red: null },
    { pull: "acme/app#5", merged: false, red: SHA },
  ]);
  const none = { rows: [], limit: null };
  assert.deepEqual(await readPulls(pullsUpTo(2), "gh://", github({ data: { p0: green() } }, false).request), none);
  assert.deepEqual(await readPulls(pullsUpTo(2), "gh://", async () => { throw Error("no answer"); }), none);
  assert.deepEqual((await readPulls(pullsUpTo(1), "gh://", github({ data: { p0: green() }, errors: [{ message: "limited" }] }).request)).rows, []);
});

test("GitHub: what the question cost and what is left reach the log", (t) => {
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  const map = parsePulls(JSON.stringify({ rows: [{ pull: "acme/app#1", merged: true }], limit: { cost: 1, remaining: 4321 } }));
  assert.equal(map.get("acme/app#1").merged, true);
  assert.deepEqual(lines.map((line) => JSON.parse(line)), [{ worker: "bot-runner", event: "pulls_read", cost: 1, remaining: 4321 }]);
});

const WHO = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };

/** The runner with a coordinator run going, its box a temporary folder where every command really runs. */
function live(t, { env = {}, run = {}, pulls = [], start = null, noLoop = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), "signals-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, "botrun");
  mkdirSync(join(dir, "inbox"), { recursive: true });
  const data = new Map();
  let alarm = null;
  const bot = { data, dir, puts: 0, bursts: 0, refuse: false, pulls };
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => {
      bot.puts += 1;
      for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) data.set(k, structuredClone(v));
    },
    delete: async (key) => data.delete(key),
    getAlarm: async () => alarm,
    setAlarm: async (at) => { alarm = at; },
  };
  const container = {
    running: start === null,
    images: { base: "fixture" },
    start() { this.running = true; },
    setInactivityTimeout: async () => undefined,
    destroy: async function () { this.running = false; },
    exec: async (argv, options = {}) => {
      if (noLoop && argv[0] === "test" && argv[2].endsWith("/coordinator.mjs")) return { exitCode: Promise.resolve(1) };
      if (start && options.env?.PROMPT) bot.launched = options.env;
      if (start) return { exitCode: 0, output: async () => ({ stdout: Buffer.from(""), exitCode: 0 }) };
      if (argv[2] === pullsCommand()[2]) return { exitCode: 0, output: async () => ({ stdout: Buffer.from(JSON.stringify({ rows: bot.pulls.filter((row) => options.env.PULLS.split("\n").includes(row.pull)) })) }) };
      if (argv[3] === "signals") {
        bot.bursts += 1;
        if (bot.refuse) return { exitCode: Promise.resolve(1) };
      }
      const [program, ...args] = argv.map((part) => part.replaceAll("/tmp/botrun", dir));
      const done = new Promise((resolve) => execFile(program, args, { env: { ...process.env, ...options.env, PATH: process.env.PATH } }, (error, stdout) => resolve({ stdout: Buffer.from(stdout), exitCode: error ? error.code ?? 1 : 0 })));
      return { exitCode: done.then((out) => out.exitCode), output: () => done };
    },
  };
  // What a poll sends in the background (`botState.js`) is done before the next one is looked at.
  const behind = [];
  const ctx = { storage, container, waitUntil: (work) => void behind.push(work), blockConcurrencyWhile: (work) => work(), exports: { InjectSecrets: () => ({}), AllowHost: () => ({}) } };
  bot.runner = new BotRunner(ctx, { ...env, GATEWAY: { fetch: async (request) => Response.json(start && request.url.endsWith("/runner/start") ? { run: start } : { ok: true }) } });
  bot.container = container;
  bot.alarm = () => alarm;
  bot.threads = (rows) => writeFileSync(join(dir, "threads.json"), JSON.stringify({ threads: rows.map((row) => ({ startedAt: Date.now(), lastProgressAt: Date.now(), pr: null, ...row })) }));
  bot.inbox = () => readdirSync(join(dir, "inbox")).sort().map((name) => JSON.parse(readFileSync(join(dir, "inbox", name), "utf8")));
  bot.poll = async () => {
    const say = console.log;
    console.log = () => undefined;
    try { await bot.runner.alarm(); await Promise.all(behind.splice(0)); } finally { console.log = say; }
  };
  data.set("who", WHO);
  data.set("state", "running");
  data.set("run", { unified: true, coordinator: true, limitUsd: 50, harness: "claude-code", model: "claude-sonnet-5-5", startedAt: Date.now(), secretsAt: Date.now(), asks: [], ...run });
  return bot;
}
const of = (items) => items.map((item) => `${item.thread}:${item.signal}`);
const old = (minutes) => ({ startedAt: Date.now() - 60 * 60_000, lastProgressAt: Date.now() - minutes * 60_000 });

test("a burst is one delivery; unchanged threads write nothing; the loop's own endings are left to it", async (t) => {
  const bot = live(t);
  bot.threads([{ id: "t-1", state: "working", ...old(11) }, { id: "t-2", state: "waiting" }, { id: "t-3", state: "done" }, { id: "t-4", state: "failed" }]);
  await bot.poll();
  assert.deepEqual(of(bot.inbox()), ["t-1:quiet", "t-2:question"]);
  assert.equal(bot.bursts, 1);
  assert.deepEqual(readdirSync(bot.dir).filter((name) => name.startsWith("signals")), []);
  const puts = bot.puts;
  await bot.poll();
  assert.equal(bot.bursts, 1);
  assert.equal(bot.puts, puts, "a poll with nothing new stores nothing");
});

test("a signal the box refused is sent by the next poll", async (t) => {
  const bot = live(t);
  bot.threads([{ id: "t-1", state: "waiting" }]);
  bot.refuse = true;
  await bot.poll();
  assert.deepEqual(bot.inbox(), []);
  bot.refuse = false;
  await bot.poll();
  assert.deepEqual(of(bot.inbox()), ["t-1:question"]);
});

test("a merged pull request and red checks reach the coordinator, read at most every two minutes", async (t) => {
  const bot = live(t, { pulls: [{ pull: "acme/app#1", merged: true }, { pull: "acme/app#2", merged: false, red: SHA }] });
  bot.threads([{ id: "t-1", state: "review", pr: "acme/app#1" }, { id: "t-2", state: "review", pr: "acme/app#2" }]);
  await bot.poll();
  assert.deepEqual(of(bot.inbox()), ["t-1:pr_merged", "t-2:checks_red"]);
  bot.pulls = [{ pull: "acme/app#2", merged: true }];
  await bot.poll();
  assert.equal(bot.inbox().length, 2);
});

test("the daily limit counts today's runs and this run's helpers, and a raise moves it", async (t) => {
  const usage = { input_tokens: 0, output_tokens: 5_000_000 };
  const bot = live(t, { run: { limitUsd: 20 } });
  bot.threads([]);
  await bot.runner.raise({ usd: 100 });
  writeFileSync(join(bot.dir, "helper-stats.json"), JSON.stringify({ usage }));
  await bot.poll();
  assert.deepEqual(bot.inbox(), []);
  bot.data.set("run", { ...bot.data.get("run"), limitUsd: -90 });
  await bot.poll();
  assert.deepEqual(of(bot.inbox()), [":budget"]);
});

test("off: not a coordinator run, or the kill switch, and nothing is read or sent", async (t) => {
  for (const options of [{ run: { coordinator: undefined } }, { env: { COORDINATOR_SIGNALS: "0" } }]) {
    const bot = live(t, options);
    bot.threads([{ id: "t-1", state: "waiting" }]);
    await bot.poll();
    assert.deepEqual(bot.inbox(), []);
    writeFileSync(join(bot.dir, "exit"), "0");
    await bot.poll();
    assert.deepEqual(bot.data.get("queue"), []);
  }
});

test("a box that died: the next run is told now which threads were cut off", async (t) => {
  const bot = live(t);
  bot.threads([{ id: "t-1", state: "working" }, { id: "t-2", state: "done" }]);
  await bot.poll();
  bot.container.running = false;
  await bot.poll();
  assert.deepEqual(of(bot.data.get("queue").filter((item) => item.type === "signal")), ["t-1:exited"]);
  assert.equal(bot.data.get("state"), "waiting");
  assert.ok(bot.alarm() !== null);
});

test("a clean end queues what the loop never took, once, and nothing it saw itself", async (t) => {
  const bot = live(t);
  bot.threads([{ id: "t-1", state: "waiting" }]);
  await bot.poll();
  bot.threads([{ id: "t-1", state: "done" }]);
  writeFileSync(join(bot.dir, "exit"), "0");
  await bot.poll();
  const queue = bot.data.get("queue");
  assert.deepEqual(of(queue), ["t-1:question"]);
  assert.ok(bot.alarm() <= Date.now(), "and the run that takes it starts now, not after the batch window");

  // The next run starts with it and leaves it too: it is not handed on for ever.
  const next = live(t, { run: { asks: queue } });
  writeFileSync(join(next.dir, "inbox", "0-1.json"), JSON.stringify(queue[0]));
  writeFileSync(join(next.dir, "exit"), "0");
  await next.poll();
  assert.deepEqual(next.data.get("queue"), []);
  assert.ok(existsSync(join(next.dir, "inbox", "0-1.json")));
});

test("a coordinator takes bot mail and a person's line in its one inbox, however old the run is", async (t) => {
  const bot = live(t, { run: { startedAt: Date.now() - 60 * 60_000 } });
  // Even with a reply slot listening, a coordinator's mail stays in its own inbox.
  writeFileSync(join(bot.dir, "human-slot.ready"), String(process.pid));
  const mail = (from, extra) => bot.runner.deliver({ ...WHO, urgent: false, item: { type: "mail", note: `${from}.md`, from, unified: "1", ...extra } });
  await mail("atlas");
  await mail("@nora", { human: "1" });
  assert.deepEqual(bot.inbox().map((item) => item.from), ["atlas", "@nora"]);
});

test("a start: the card's coordinator takes its whole queue unscoped, and the kill switch starts an ordinary fast run", async (t) => {
  const start = { coordinator: true, unified: true, harness: "claude-code", model: "fixture-model", limitUsd: 50, env: {}, mcpUrl: "https://fixture.invalid/mcp", environment: { network: "full" } };
  const begin = async (env, noLoop = false, restUntil = 0) => {
    const bot = live(t, { env, start, noLoop });
    bot.data.set("coordinatorRestUntil", restUntil);
    bot.data.delete("run");
    bot.data.set("workspace", { snapshot: { id: "fixture" }, image: "fixture", at: 1 });
    bot.data.set("state", "waiting");
    bot.data.set("queue", [
      { type: "mail", note: "a.md", thread: "t_1", from: "@nora", human: "1", urgency: "urgent", unified: "1" },
      { type: "signal", signal: "exited", thread: "t-1", at: "2026-12-24T02:10:00Z", unified: "1" },
    ]);
    await bot.runner.raise({ usd: 5 });
    await bot.poll();
    return { ...bot.data.get("run"), launched: bot.launched, kept: bot.data.has("workspace") };
  };
  const on = await begin({});
  assert.equal(on.coordinator, true);
  assert.equal(on.scope, undefined);
  assert.equal(on.asks.length, 2);
  assert.equal(on.limitUsd, 45, "the limit without today's raise, which is read live");
  const off = await begin({ COORDINATOR: "0" });
  assert.equal(off.coordinator, undefined);
  assert.equal(off.asks.length, 1);
  assert.ok(off.scope);
  // So does a bot whose last coordinator run never reached its tools, until that is over.
  const resting = await begin({}, false, Date.now() + 60_000);
  assert.deepEqual([resting.coordinator, resting.launched.COORDINATOR], [undefined, "0"]);
  // A box restored without the loop's file runs the ordinary main session, not a command that ends at once.
  const old = await begin({}, true);
  assert.equal(old.coordinator, undefined);
  assert.ok(old.launched, "the run still launched");
  assert.notDeepEqual(old.launched, on.launched);
  assert.equal(on.launched.COORDINATOR, "1");
  assert.equal(old.launched.COORDINATOR, "0");
  assert.equal(old.kept, false, "a box from an older image is not restored again");
  assert.equal(on.kept, true);
});

test("a coordinator run's tokens are priced at each model's own rate; any other run's at its one model", async (t) => {
  const { runCost, usageCost } = await import("../src/ledger.js");
  const { resultCommand } = await import("../src/scripts.js");
  const million = { input_tokens: 0, output_tokens: 1_000_000 };
  const run = { coordinator: true, model: "claude-opus-5-6" };
  const bot = live(t);
  const result = async (row, stats) => {
    writeFileSync(join(bot.dir, "out.jsonl"), JSON.stringify({ type: "result", usage: million, ...row }));
    writeFileSync(join(bot.dir, "helper-stats.json"), JSON.stringify(stats));
    return JSON.parse(String((await (await bot.container.exec(resultCommand())).output()).stdout));
  };
  const priced = await result({ model: "claude-haiku-5-5" }, { usage: million, usageByModel: { "claude-sonnet-5-6": million } });
  assert.equal(runCost(run, priced).costUsd, 10.5);
  assert.equal(runCost(run, priced).tokensOut, 2_000_000);
  assert.equal(runCost({ model: run.model }, priced).costUsd, 40, "not a coordinator: as before");
  // The same model in both adds up, and what no model claims is never free.
  assert.equal(runCost(run, await result({ model: "claude-haiku-5-5" }, { usageByModel: { "claude-haiku-5-5": million } })).costUsd, 1);
  assert.equal(runCost(run, await result({}, { usage: million })).costUsd, 40);
  assert.equal(runCost(run, await result({ model: "made-up" }, {})).costUsd, 20);
  assert.deepEqual(runCost(run, {}), usageCost(run.model, undefined));
});

test("an ask for an idle coordinator starts its run now, never past a pause, a retry or the switch", async (t) => {
  const { askOf } = await import("../src/asks.js");
  const item = { type: "mail", note: "a.md", from: "atlas", unified: "1" };
  const body = (extra) => JSON.stringify({ ...WHO, item, urgent: false, ...extra });
  assert.equal(askOf("/deliver", body({ soon: true })).soon, true);
  assert.equal("soon" in askOf("/deliver", body({})), false);
  assert.equal(askOf("/deliver", body({ soon: "yes" })), null);
  const starts = async ({ soon = true, state = "idle", failStreak = 0, env = {} }) => {
    const bot = live(t, { env });
    bot.container.running = false;
    bot.data.set("state", state);
    bot.data.set("failStreak", failStreak);
    await bot.runner.deliver({ ...WHO, item, urgent: false, ...(soon ? { soon } : {}) });
    assert.equal(bot.data.get("queue")[0].urgency, undefined);
    return bot.alarm() <= Date.now();
  };
  assert.equal(await starts({}), true);
  assert.equal(await starts({ soon: false }), false);
  assert.equal(await starts({ state: "paused" }), false);
  assert.equal(await starts({ failStreak: 2 }), false);
  assert.equal(await starts({ env: { COORDINATOR: "0" } }), false);
});

test("an ask that lands as a coordinator's run ends starts the next run now", async (t) => {
  const bot = live(t);
  bot.data.set("queue", [{ type: "mail", note: "a.md", from: "atlas", unified: "1", soon: "1" }]);
  bot.data.set("queuedAt", Date.now());
  writeFileSync(join(bot.dir, "exit"), "0");
  await bot.poll();
  assert.ok(bot.alarm() <= Date.now());
});

test("a coordinator that never reached its tools: a failure, its next run ordinary at once, its model not rested", async (t) => {
  const bot = live(t, { run: { backup: true, step: "own/claude-code", more: true, asks: [{ type: "mail", note: "a.md", unified: "1" }] } });
  bot.threads([]);
  writeFileSync(join(bot.dir, "out.jsonl"), JSON.stringify({ type: "result", subtype: "error_no_tools", is_error: true, num_turns: 2, result: "2 wakes", usage: {} }) + "\n");
  writeFileSync(join(bot.dir, "exit"), "1");
  await bot.poll();
  assert.ok(bot.data.get("coordinatorRestUntil") > Date.now());
  assert.equal(bot.data.get("failStreak"), 1);
  assert.match(bot.data.get("lastError"), /could not reach its tools/);
  assert.deepEqual([bot.data.get("fallbackUntil"), bot.data.get("rests")], [undefined, undefined], "nothing was wrong with its model");
  assert.equal(bot.data.get("queue").length, 1);
  assert.ok(bot.alarm() <= Date.now());
});
