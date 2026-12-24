/**
 * SUPA-309, reliable human asks: a person's urgent line runs alone, scoped to their threads (fast path); a person ask
 * counts as done only when Context shows a reply, an acknowledgement or a close (disposition tracking); and a run that
 * leaves one waiting on the bot queues a narrow continuation instead of parking, within a retry cap (exit gate).
 * Fake values throughout.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
// SUPA-317: a fixed box size (Standard-4), so the light-helper count never depends on the machine running the tests.
process.env.BOX_MEMORY_MIB ??= "12288";

register(new URL("./stubs/loader.mjs", import.meta.url).href);
const { BotRunner } = await import("../src/runner.js");
const { FOLLOW_UP, OWED_RETRY_CAP, OWED_STREAK_CAP, fastPath, isPersonAsk, reliableAsksOf, reliableAsksOn, settleOwed } = await import("../src/reliableAsks.js");
const { work, inScope, scopeFrom, owedOf } = await import("../src/work.mjs");
const { leftoverCommand, orchestrationEnv, runEnvOf, itemsOf } = await import("../src/scripts.js");
const { harnessOf } = await import("../src/harnesses.js");

const WHO = { workspaceId: "ws_1", bot: "torvalds", owner: "@nora", botName: "Torvalds" };
const NOTE = "inbox/mail/direct/pos-1--pos-3.md";
// The Dec 23 incident: three urgent lines from the owner, beside the hourly sweep and bot-to-bot backlog.
const LINES = ["t_skxk", "t_gr7t", "t_xhz2"].map((thread) => ({ type: "mail", note: NOTE, thread, from: "@nora", unified: "1", urgency: "urgent", human: "1" }));
const SWEEP = { type: "routine", note: "organization/positions/cto/routines/hourly.md", unified: "1", urgency: "urgent" };
const BOT_MAIL = { type: "mail", note: "inbox/mail/direct/pos-2--pos-1.md", thread: "t_bot1", from: "workhorse", unified: "1" };

// ── Part 2: how a run starts ──

test("a person's urgent lines run alone, scoped to their threads; the sweep and bot mail wait", () => {
  const { asks, scope } = fastPath([SWEEP, ...LINES, BOT_MAIL], { on: true, unified: true });
  assert.deepEqual(asks, LINES);
  assert.deepEqual(scope.people, ["@nora"]);
  assert.deepEqual(scope.threads, LINES.map((line) => [NOTE, line.thread]));
  assert.equal(isPersonAsk(SWEEP), false, "an urgent routine is not a person");
  assert.equal(isPersonAsk(BOT_MAIL), false);
  assert.equal(isPersonAsk({ ...BOT_MAIL, urgency: "urgent" }), false, "a bot's urgent escalation is not a person");
  assert.equal(isPersonAsk({ type: "owed", note: NOTE, unified: "1" }), true);
});

test("with no person line, or with the switch off, or on a legacy run, the whole queue runs as before", () => {
  const queue = [SWEEP, BOT_MAIL];
  assert.deepEqual(fastPath(queue, { on: true, unified: true }), { asks: queue, scope: null });
  assert.deepEqual(fastPath([...queue, ...LINES], { on: false, unified: true }), { asks: [...queue, ...LINES], scope: null });
  assert.deepEqual(fastPath([...queue, ...LINES], { on: true, unified: false }), { asks: [...queue, ...LINES], scope: null });
});

test("the kill switch: RELIABLE_ASKS is on unless off or 0, and only 1 or 0 reaches the box", () => {
  assert.equal(reliableAsksOn({}), true);
  assert.equal(reliableAsksOn({ RELIABLE_ASKS: "1" }), true);
  assert.equal(reliableAsksOn({ RELIABLE_ASKS: "off" }), false);
  assert.equal(reliableAsksOn({ RELIABLE_ASKS: "0" }), false);
  assert.equal(runEnvOf({ harness: "claude-code" }, {}, {}).RELIABLE_ASKS, "1");
  assert.equal(runEnvOf({ harness: "claude-code" }, {}, { RELIABLE_ASKS: "off" }).RELIABLE_ASKS, "0");
  assert.equal(reliableAsksOf({ RELIABLE_ASKS: "yes" }), "1");
});

test("a fast run's prompt answers the person only, and a card variable can't scope an ordinary run", () => {
  const adapter = harnessOf("claude-code");
  const { scope } = fastPath(LINES, { on: true, unified: true });
  const fast = orchestrationEnv(adapter, WHO, { helperLimit: 6 }, true, scope);
  assert.match(fast.PROMPT, /fast run: a person is waiting on you/);
  assert.match(fast.PROMPT, /work dispatch is off/);
  assert.doesNotMatch(fast.PROMPT, /work dispatch CLASS/);
  assert.deepEqual(JSON.parse(fast.RUN_SCOPE), scope);
  const full = orchestrationEnv(adapter, WHO, { helperLimit: 6 }, true);
  assert.equal(full.RUN_SCOPE, "");
  assert.match(full.PROMPT, /work dispatch CLASS/);
  const env = runEnvOf({ harness: "claude-code", environment: { variables: { RUN_SCOPE: "{}" } } }, full, {});
  assert.equal(env.RUN_SCOPE, "", "the run's own value wins over the card's");
});

// ── Part 3: what counts as done (the box's work list) ──

const row = (id, extra = {}) => ({ id, version: "v1", kind: "mail", note: NOTE, disposition: "actionable", ...extra });
const ROWS = {
  skxk: row("skxk", { thread: "t_skxk", from: "@nora" }),
  gr7t: row("gr7t", { thread: "t_gr7t", from: "@nora" }),
  xhz2: row("xhz2", { thread: "t_xhz2", from: "@nora" }),
  other: row("other", { thread: "t_o1", from: "@sam", note: "inbox/mail/direct/sam.md" }),
  bot: row("bot", { thread: "t_bot1", from: "workhorse", note: BOT_MAIL.note }),
  sweep: row("sweep", { kind: "routine", note: SWEEP.note }),
};

function box(t, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "supa309-"));
  mkdirSync(join(dir, "inbox"));
  mkdirSync(join(dir, "taken"));
  const saved = {};
  for (const [key, value] of Object.entries(env)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : (process.env[key] = value);
    rmSync(dir, { recursive: true, force: true });
  });
  let view = [];
  return {
    dir,
    set: (tasks) => (view = tasks),
    call: async () => ({ snapshot: "s" + JSON.stringify(view).length + view.map((each) => each.id + each.version).join(), total: view.length, tasks: view }),
  };
}

test("a fast run lists only the person's threads and refuses helpers", async (t) => {
  const scope = fastPath(LINES, { on: true, unified: true }).scope;
  const b = box(t, { RUN_SCOPE: JSON.stringify(scope), RELIABLE_ASKS: "1" });
  b.set(Object.values(ROWS));
  assert.equal(await work(b.dir, b.call, ["start"]), "pending");
  const listed = (await work(b.dir, b.call, ["overview"])).filter((each) => each.claim).map((each) => each.claim.split(":")[0]).sort();
  assert.deepEqual(listed, ["gr7t", "skxk", "xhz2"], "no sweep, no bot backlog, no other person");
  await assert.rejects(work(b.dir, b.call, ["dispatch", "small", "skxk:v1"]), /Fast path/);
  assert.equal((await work(b.dir, b.call, ["claim", "skxk:v1"])).id, "skxk", "the bot answers it itself");
});

test("an ordinary run still sees everything, and a broken scope is narrower, never wider", () => {
  assert.equal(inScope(null, ROWS.sweep), true);
  assert.equal(inScope(scopeFrom("not json"), ROWS.sweep), false);
  assert.equal(inScope(scopeFrom("not json"), ROWS.other), true, "only rows from people");
  assert.equal(inScope(scopeFrom(""), ROWS.bot), true, "no scope at all is an ordinary run");
});

test("Dec 23: rows read and recorded without a reply are owed at the end; answered rows are not", async (t) => {
  const b = box(t, { RUN_SCOPE: "", RELIABLE_ASKS: "1" });
  b.set(Object.values(ROWS));
  await work(b.dir, b.call, ["start"]);
  // The orchestrator claims and records all three without replying, then answers @sam, the bot and the sweep.
  for (const id of ["skxk", "gr7t", "xhz2"]) {
    await work(b.dir, b.call, ["claim", id + ":v1"]);
    await work(b.dir, b.call, ["verified", id + ":v1", "read the thread, will follow up"]);
  }
  b.set([ROWS.skxk, ROWS.gr7t, ROWS.xhz2]);
  assert.equal(await work(b.dir, b.call, ["end"]), "idle", "nothing pending by the run's own records: before SUPA-309 it parked here");
  assert.equal(existsSync(join(b.dir, "continue")), false);
  const owed = itemsOf(readFileSync(join(b.dir, "owed"), "utf8"));
  assert.deepEqual(owed.map((each) => each.thread), ["t_skxk", "t_gr7t", "t_xhz2"]);
  assert.ok(owed.every((each) => each.type === "owed" && each.from === "@nora" && each.dropped === "1"));
  assert.match(leftoverCommand()[2], /cat \/tmp\/botrun\/owed/, "the runner reads it with the leftover");

  // An ack marks one accepted: that is a disposition, not a drop.
  b.set([{ ...ROWS.skxk, state: "accepted", version: "v2" }, ROWS.gr7t, ROWS.xhz2]);
  await work(b.dir, b.call, ["end"]);
  assert.deepEqual(itemsOf(readFileSync(join(b.dir, "owed"), "utf8")).map((each) => each.thread), ["t_gr7t", "t_xhz2"]);

  // A reply took two rows out of the work list; one is still waiting.
  b.set([ROWS.xhz2]);
  await work(b.dir, b.call, ["end"]);
  assert.deepEqual(itemsOf(readFileSync(join(b.dir, "owed"), "utf8")).map((each) => each.thread), ["t_xhz2"]);
  b.set([]);
  await work(b.dir, b.call, ["end"]);
  assert.equal(existsSync(join(b.dir, "owed")), false, "all answered: nothing owed");
});

test("with the switch off the box reports nothing owed", async (t) => {
  const b = box(t, { RUN_SCOPE: "", RELIABLE_ASKS: "0" });
  b.set([ROWS.skxk]);
  await work(b.dir, b.call, ["start"]);
  await work(b.dir, b.call, ["end"]);
  assert.equal(existsSync(join(b.dir, "owed")), false);
});

// ── Part 1: the exit gate ──

const owedLine = (thread, extra = {}) => ({ type: "owed", note: NOTE, thread, from: "@nora", version: "v1", ...extra });

test("owed asks become narrow continuations, each capped at three runs", () => {
  const run = { unified: true };
  let tries = {};
  let streak = 0;
  for (let attempt = 1; attempt <= OWED_RETRY_CAP; attempt++) {
    const gate = settleOwed({ run, leftover: [owedLine("t_skxk")], tries, streak });
    assert.equal(gate.items.length, 1, `attempt ${attempt}`);
    assert.deepEqual(gate.items[0], { type: "owed", unified: "1", urgency: "urgent", note: NOTE, thread: "t_skxk", from: "@nora" });
    ({ tries, streak } = gate);
  }
  const done = settleOwed({ run, leftover: [owedLine("t_skxk")], tries, streak });
  assert.equal(done.items.length, 0, "a broken bot can't loop on one ask");
  assert.equal(done.gaveUp, 1);
  const again = settleOwed({ run, leftover: [owedLine("t_skxk", { version: "v2" })], tries: done.tries, streak: done.streak });
  assert.equal(again.items.length, 1, "a new line from the person in that thread starts again");
  assert.deepEqual(settleOwed({ run, leftover: [], tries, streak }).tries, {}, "an answered ask's count goes");
});

test("a box naming a new ask every run still stops after the streak cap", () => {
  const run = { unified: true };
  let gate = { tries: {}, streak: 0 };
  for (let n = 1; n <= OWED_STREAK_CAP; n++) {
    gate = settleOwed({ run, leftover: [owedLine("t_new" + n)], tries: gate.tries, streak: gate.streak });
    assert.equal(gate.items.length, 1);
  }
  gate = settleOwed({ run, leftover: [owedLine("t_new99")], tries: gate.tries, streak: gate.streak });
  assert.deepEqual(gate.items, []);
  assert.equal(gate.streak, 0);
});

test("owed lines are checked: only a note, a thread and a handle survive, and the rest of the leftover is untouched", () => {
  const leftover = [{ type: "continuation", unified: "1" }, { type: "mail", note: "a.md" }, owedLine("t_1", { human: "1", grantId: "x" }), { type: "owed", note: "" }, { type: "owed", note: "b.md", from: "workhorse" }];
  const gate = settleOwed({ run: { unified: true }, leftover });
  assert.deepEqual(gate.leftover, leftover.slice(0, 2));
  assert.deepEqual(gate.items, [{ type: "owed", unified: "1", urgency: "urgent", note: NOTE, thread: "t_1", from: "@nora" }, { type: "owed", unified: "1", urgency: "urgent", note: "b.md" }]);
  assert.deepEqual(settleOwed({ on: false, run: { unified: true }, leftover }).items, [], "switch off");
  assert.deepEqual(settleOwed({ run: { unified: false }, leftover }).items, [], "legacy run");
});

// ── The Durable Object, end to end ──

function fake(env = {}) {
  const data = new Map();
  let alarm = null;
  const calls = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => {
      if (typeof key === "object") for (const [k, v] of Object.entries(key)) data.set(k, structuredClone(v));
      else data.set(key, structuredClone(value));
    },
    delete: async (key) => data.delete(key),
    getAlarm: async () => alarm,
    setAlarm: async (at) => (alarm = at),
  };
  let leftover = "";
  let launch = null;
  const container = {
    running: true,
    start() { this.running = true; },
    setInactivityTimeout: async () => undefined,
    interceptOutboundHttps: () => undefined,
    interceptOutboundHttp: () => undefined,
    exec: async (argv, options = {}) => {
      if (options.env?.PROMPT) {
        launch = options.env;
        return { exitCode: 0 };
      }
      const script = argv[2] ?? "";
      const text = script.startsWith("cat /tmp/botrun/exit") ? "0" : script.includes("shopt -s nullglob; for f in") ? leftover : "";
      return { exitCode: 0, output: async () => ({ stdout: new TextEncoder().encode(text), exitCode: 0 }) };
    },
    destroy: async function () { this.running = false; },
  };
  const ctx = { storage, container, waitUntil: () => undefined, blockConcurrencyWhile: (work) => work(), exports: { InjectSecrets: () => ({}), AllowHost: () => ({}) } };
  const run = { harness: "claude-code", unified: true, model: "fixture-model", env: {}, mcpUrl: "https://fixture.invalid/mcp", environment: { network: "full" } };
  const runner = new BotRunner(ctx, {
    ...env,
    GATEWAY: { fetch: async (request) => {
      const path = new URL(request.url).pathname;
      calls.push({ path, body: await request.json() });
      return Response.json(path === "/runner/start" ? { run } : { ok: true });
    } },
  });
  return { runner, data, calls, container, alarm: () => alarm, leave: (lines) => (leftover = lines.map((each) => JSON.stringify(each)).join("\n")), launched: () => launch };
}

async function quietly(work) {
  const old = console.log;
  const events = [];
  console.log = (line) => events.push(JSON.parse(line));
  try {
    await work();
  } finally {
    console.log = old;
  }
  return events;
}

/** The incident's run, ending: it read the three threads and nothing new arrived after its last inbox read. */
function incidentRun(env) {
  const bot = fake(env);
  bot.data.set("who", WHO);
  bot.data.set("state", "running");
  bot.data.set("run", { unified: true, harness: "claude-code", model: "fixture-model", startedAt: Date.now() - 28 * 60_000, asks: [SWEEP, ...LINES] });
  bot.leave(["t_skxk", "t_gr7t", "t_xhz2"].map((thread) => owedLine(thread, { dropped: "1" })));
  return bot;
}

test("Dec 23 replay: a run that left the person's threads waiting does not park; it queues a narrow continuation now", async () => {
  const bot = incidentRun({});
  const before = Date.now();
  const events = await quietly(() => bot.runner.poll());
  assert.equal(bot.data.get("state"), "waiting", "not idle");
  const queue = bot.data.get("queue");
  assert.deepEqual(queue.map((each) => [each.type, each.thread, each.urgency]), [["owed", "t_skxk", "urgent"], ["owed", "t_gr7t", "urgent"], ["owed", "t_xhz2", "urgent"]]);
  assert.ok(bot.alarm() >= before && bot.alarm() <= Date.now(), "starts now");
  assert.deepEqual(events.find((each) => each.event === "asks_owed"), { worker: "bot-runner", event: "asks_owed", owed: 3, queued: 3, gaveUp: 0, streak: 1, fastPath: false });

  // The continuation is a fast run: only those threads, no helpers, and later mail waits for the next run.
  bot.container.running = false;
  await quietly(() => bot.runner.alarm());
  const env = bot.launched();
  assert.equal(bot.data.get("state"), "running");
  assert.deepEqual(JSON.parse(env.RUN_SCOPE).threads, ["t_skxk", "t_gr7t", "t_xhz2"].map((thread) => [NOTE, thread]));
  assert.match(env.PROMPT, /fast run/);
  assert.equal(env.ITEMS.split("\n").length, 3);
  await quietly(() => bot.runner.deliver({ ...WHO, item: BOT_MAIL, urgent: false }));
  assert.deepEqual(bot.data.get("queue"), [BOT_MAIL], "a fast run takes nothing live");

  // It answers two of the three: the third is tried again, and the follow-up run for the rest is queued.
  bot.leave([owedLine("t_xhz2")]);
  await quietly(() => bot.runner.poll());
  const next = bot.data.get("queue");
  assert.deepEqual(next.map((each) => each.type + ":" + (each.thread ?? "")), ["owed:t_xhz2", "mail:t_bot1", "continuation:"]);
  assert.deepEqual(next.at(-1), FOLLOW_UP);
});

test("Dec 23 replay with RELIABLE_ASKS off: the old behaviour, the run parks with the asks unanswered", async () => {
  const bot = incidentRun({ RELIABLE_ASKS: "off" });
  await quietly(() => bot.runner.poll());
  assert.equal(bot.data.get("state"), "idle");
  assert.deepEqual(bot.data.get("queue"), []);
});

test("a person's waking line starts a fast run; the sweep and bot mail run right after it, not dropped", async () => {
  const bot = fake({});
  bot.container.running = false;
  await quietly(async () => {
    for (const item of [SWEEP, BOT_MAIL, LINES[0]]) await bot.runner.deliver({ ...WHO, item, urgent: item.urgency === "urgent" });
    await bot.runner.alarm();
  });
  const env = bot.launched();
  assert.deepEqual(env.ITEMS.split("\n").map((line) => JSON.parse(line)), [LINES[0]]);
  assert.deepEqual(JSON.parse(env.RUN_SCOPE).people, ["@nora"]);
  assert.deepEqual(bot.data.get("queue"), [SWEEP, BOT_MAIL], "the background work stays queued");
  assert.deepEqual(bot.data.get("run").scope.people, ["@nora"]);

  // The person was answered: nothing owed, and the follow-up run starts now with the rest.
  bot.container.running = true;
  bot.leave([]);
  await quietly(() => bot.runner.poll());
  assert.deepEqual(bot.data.get("queue"), [SWEEP, BOT_MAIL, FOLLOW_UP]);
  assert.ok(bot.alarm() <= Date.now());
  bot.container.running = false;
  await quietly(() => bot.runner.alarm());
  assert.equal(bot.launched().RUN_SCOPE, "", "the follow-up is an ordinary run");
  assert.equal(bot.launched().ITEMS.split("\n").length, 3);
});

// Dec 23, 2026, 8:49 PM ET: a person's line with no wake of its own reached a run 4 seconds before it ended, and the
// next run started 5 minutes later, at the end of the batch window.
for (const [where, env, now] of [["", {}, true], [" with RELIABLE_ASKS off: it waits for the batch, as before", { RELIABLE_ASKS: "off" }, false]]) {
  test("a person's line that joined a run as it closed starts the next run now, as a fast run" + where, async () => {
    const bot = fake(env);
    const { urgency: _u, human: _h, ...line } = LINES[0];
    bot.data.set("who", WHO);
    bot.data.set("state", "running");
    bot.data.set("batchMs", 5 * 60_000);
    // One line was handed to the box and left unread there; another came while the run was already finishing.
    const late = { ...line, thread: "t_late" };
    bot.data.set("run", { unified: true, harness: "claude-code", model: "fixture-model", startedAt: Date.now() - 12 * 60_000, asks: [SWEEP, line] });
    bot.data.set("queue", [BOT_MAIL, late]);
    bot.data.set("queuedAt", Date.now());
    bot.leave([line]);
    await quietly(() => bot.runner.poll());
    const wait = bot.alarm() - Date.now();
    if (!now) return assert.ok(wait > 4 * 60_000, "the batch window");
    assert.ok(wait <= 0, "now, not after the batch window");
    const queue = bot.data.get("queue");
    assert.deepEqual(queue.map((each) => [each.thread, each.urgency, each.human]), [[line.thread, "urgent", undefined], [BOT_MAIL.thread, undefined, undefined], ["t_late", "urgent", undefined]]);
    bot.container.running = false;
    await quietly(() => bot.runner.alarm());
    assert.deepEqual(JSON.parse(bot.launched().RUN_SCOPE).threads.map(([, thread]) => thread), [line.thread, "t_late"]);
    assert.equal(bot.calls.find((call) => call.path === "/runner/start").body.urgentHuman, undefined, "nothing past the daily limit");
  });
}

test("fast-run triggering thread remains scoped and owed for a human proxy", async (t) => {
  const note = "bots/nora/steve-jobs/mail/noras-driver.md";
  const item = { type: "mail", note, thread: "t_fnmz", from: "noras-driver", human: "1", urgency: "urgent", unified: "1" };
  const { scope } = fastPath([item], { on: true, unified: true });
  const task = row("proxy", { note, thread: item.thread, from: item.from });
  assert.equal(inScope(scope, task), true);
  assert.equal(inScope(scope, { ...task, thread: "t_other" }), false);
  assert.equal(owedOf({ scope, view: { tasks: [task] } }).length, 1);
  assert.equal(owedOf({ scope, view: { tasks: [{ ...task, state: "accepted" }] } }).length, 0);
  const b = box(t, { RUN_SCOPE: JSON.stringify(scope), RELIABLE_ASKS: "1" });
  b.set([task, { ...task, id: "other", thread: "t_other" }]);
  assert.equal(await work(b.dir, b.call, ["start"]), "pending");
  assert.deepEqual((await work(b.dir, b.call, ["overview"])).map((r) => r.claim), ["proxy:v1"]);
  await work(b.dir, b.call, ["end"]);
  assert.equal(itemsOf(readFileSync(join(b.dir, "owed"), "utf8"))[0].thread, item.thread);
});
