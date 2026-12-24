/**
 * SUPA-309, a person first and short runs (`src/personFirst.mjs`): every work answer in a run says when a person's
 * message is waiting, a held answer returns when one arrives, and after 15 minutes a run takes only people's messages,
 * finishes what it claimed and ends, with the rest starting the next run uncounted. Fake values throughout.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
// SUPA-317: a fixed box size (Standard-4), so the light-helper count never depends on the machine running the tests.
process.env.BOX_MEMORY_MIB ??= "12288";

register(new URL("./stubs/loader.mjs", import.meta.url).href);
const { BotRunner } = await import("../src/runner.js");
const { isPersonAsk } = await import("../src/reliableAsks.js");
const { SHORT_RUN_MS, fromPerson, personFirstOn } = await import("../src/personFirst.mjs");
const { humanInboxCommand } = await import("../src/humanReplyPlan.mjs");
const { ANSWER_FIRST, SHORT_RUN, work } = await import("../src/work.mjs");
const { inboxCommand, itemsOf, leftoverCommand, orchestrationEnv, runEnvOf } = await import("../src/scripts.js");
const { harnessOf } = await import("../src/harnesses.js");
const { HELPER_AUTHORITY, helperAgentsOf, promptOf } = await import("../src/prompts.js");

const NOTE = "inbox/mail/direct/pos-1--pos-3.md";
const row = (id, extra = {}) => ({ id, version: "v1", kind: "mail", note: NOTE, disposition: "actionable", ...extra });
const PERSON_ROW = row("nora", { thread: "t_nora", from: "@nora" });
const BOT_ROW = row("bot", { thread: "t_bot1", from: "workhorse", note: "inbox/mail/direct/pos-2--pos-1.md" });
const STEP_ROW = row("step", { kind: "lifecycle", step: "code", thread: "lifecycle:code", note: "projects/p/about.md" });
const PERSON_MAIL = { type: "mail", note: NOTE, thread: "t_nora", from: "@nora", unified: "1" };
const BOT_MAIL = { type: "mail", note: BOT_ROW.note, thread: "t_bot1", from: "workhorse", unified: "1" };

function box(t, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "person-first-"));
  mkdirSync(join(dir, "inbox"));
  mkdirSync(join(dir, "taken"));
  const saved = {};
  for (const [key, value] of Object.entries({ RUN_SCOPE: "", RELIABLE_ASKS: "1", PERSON_FIRST: "1", ...env })) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : (process.env[key] = value);
    rmSync(dir, { recursive: true, force: true });
  });
  let view = [];
  const file = join(dir, "tasks.json");
  return {
    dir,
    set: (tasks) => (view = tasks),
    call: async () => ({ snapshot: "s" + view.map((each) => each.id + each.version + (each.state ?? "")).join(), total: view.length, tasks: view }),
    /** Moves the run's clock: it started `minutes` ago. */
    age: (minutes) => {
      const state = JSON.parse(readFileSync(file, "utf8"));
      state.startedAt = Date.now() - minutes * 60_000;
      writeFileSync(file, JSON.stringify(state));
    },
    signal: (item, name = "1-" + Math.random().toString(36).slice(2)) => writeFileSync(join(dir, "inbox", name + ".json"), JSON.stringify(item)),
    result: (group, status = "done") => writeFileSync(join(dir, "helper-" + group + ".json"), JSON.stringify({ status, report: "fixture" })),
  };
}

const noticeOf = (answer) => {
  if (Array.isArray(answer)) return answer.find((each) => each?.personWaiting) ?? null;
  if (typeof answer === "string") {
    const line = answer.split("\n").find((each) => each.startsWith("{"));
    return line ? JSON.parse(line) : null;
  }
  return answer?.personWaiting ? answer : null;
};

// ── One definition of a person's message ──

test("one definition of a person's message, shared by the fast path and the box", () => {
  assert.equal(fromPerson(PERSON_MAIL), true);
  assert.equal(fromPerson({ type: "mail", human: "1" }), true, "marked as a person's own by the gateway");
  assert.equal(fromPerson(BOT_MAIL), false);
  assert.equal(fromPerson({ type: "routine", note: "organization/positions/cto/routines/hourly.md" }), false);
  assert.equal(fromPerson(PERSON_ROW), true);
  assert.equal(fromPerson(STEP_ROW), false);
  // The fast path takes a person's line only when it is urgent; who counts as a person is the same.
  assert.equal(isPersonAsk({ ...PERSON_MAIL, urgency: "urgent" }), true);
  assert.equal(isPersonAsk(PERSON_MAIL), false);
  assert.equal(isPersonAsk({ ...BOT_MAIL, urgency: "urgent" }), false);
  assert.equal(personFirstOn(undefined), true);
  assert.equal(personFirstOn("off"), false);
  assert.equal(personFirstOn("0"), false);
});

// ── 1. The waiting notice ──

test("person mail arriving during a held work helpers returns at once, naming who, the note and the thread", async (t) => {
  const b = box(t, { WORK_HELPERS_HOLD_MS: "20000" });
  b.set([BOT_ROW]);
  await work(b.dir, b.call, ["start"]);
  await work(b.dir, b.call, ["dispatch", "small", "bot:v1"]);
  setTimeout(() => b.signal(PERSON_MAIL), 300);
  const started = Date.now();
  const answer = await work(b.dir, b.call, ["helpers"]);
  assert.ok(Date.now() - started < 5_000, "the hold broke on the person's mail");
  assert.equal(answer[0].status, "running");
  const notice = noticeOf(answer);
  assert.deepEqual(notice?.personWaiting, [{ from: "@nora", note: NOTE, thread: "t_nora" }]);
  assert.match(notice.answerFirst, /answer this in its thread before anything else/);
  assert.doesNotMatch(JSON.stringify(answer), /text|body/, "no message text: the signal carries none");
});

test("person mail arriving during a held work wait returns at once, with the notice", async (t) => {
  const b = box(t);
  b.set([BOT_ROW]);
  await work(b.dir, b.call, ["start"]);
  await work(b.dir, b.call, ["dispatch", "small", "bot:v1"]);
  setTimeout(() => b.signal(PERSON_MAIL), 300);
  const started = Date.now();
  const answer = await work(b.dir, b.call, ["wait"]);
  assert.ok(Date.now() - started < 5_000);
  assert.match(answer, /^refresh\n/);
  assert.deepEqual(noticeOf(answer).personWaiting, [{ from: "@nora", note: NOTE, thread: "t_nora" }]);
});

test("the notice is on every work answer until a reply or a close takes the row out of the work list", async (t) => {
  const b = box(t);
  b.set([BOT_ROW]);
  await work(b.dir, b.call, ["start"]);
  assert.equal(noticeOf(await work(b.dir, b.call, ["list"])), null, "only bot mail: no notice");
  b.signal(PERSON_MAIL);
  b.set([PERSON_ROW, BOT_ROW]);
  assert.ok(noticeOf(await work(b.dir, b.call, ["claimed"])), "before the read: from the signal");
  await work(b.dir, b.call, ["refresh"]);
  for (const args of [["list"], ["overview"], ["claimed"]]) {
    assert.deepEqual(noticeOf(await work(b.dir, b.call, args))?.personWaiting, [{ from: "@nora", note: NOTE, thread: "t_nora" }], args[0]);
  }
  // Recording it without a reply clears nothing: the row is still waiting in Context.
  await work(b.dir, b.call, ["claim", "nora:v1"]);
  assert.ok(noticeOf(await work(b.dir, b.call, ["verified", "nora:v1", "read the thread, will follow up"])));
  // The reply took the row out of the work list.
  b.set([BOT_ROW]);
  assert.equal(noticeOf(await work(b.dir, b.call, ["refresh"])), null);
  assert.equal(noticeOf(await work(b.dir, b.call, ["list"])), null);
  // An acknowledgement marks it accepted, which clears it too.
  b.set([{ ...PERSON_ROW, id: "nora2", thread: "t_two" }, BOT_ROW]);
  assert.ok(noticeOf(await work(b.dir, b.call, ["refresh"])));
  b.set([{ ...PERSON_ROW, id: "nora2", thread: "t_two", version: "v2", state: "accepted" }, BOT_ROW]);
  assert.equal(noticeOf(await work(b.dir, b.call, ["refresh"])), null);
});

test("with PERSON_FIRST off there is no notice", async (t) => {
  const b = box(t, { PERSON_FIRST: "0" });
  b.set([PERSON_ROW, BOT_ROW]);
  await work(b.dir, b.call, ["start"]);
  assert.equal(noticeOf(await work(b.dir, b.call, ["list"])), null);
});

// ── 2. Short runs, in the box ──

test("bot mail arriving at minute 16 is held back: not listed, not claimable, and the run ends for the next to take it", async (t) => {
  const b = box(t);
  b.set([STEP_ROW]);
  await work(b.dir, b.call, ["start"]);
  await work(b.dir, b.call, ["claim", "step:v1"]);
  b.age(16);
  b.set([STEP_ROW, BOT_ROW]);
  const listed = await work(b.dir, b.call, ["refresh"]);
  assert.deepEqual(listed.filter((each) => each.claim).map((each) => each.claim), [], "the claimed step is held, the bot mail is not offered");
  assert.equal(listed.at(-1).note, SHORT_RUN);
  await assert.rejects(work(b.dir, b.call, ["claim", "bot:v1"]), /Short run/);
  await assert.rejects(work(b.dir, b.call, ["dispatch", "small", "bot:v1"]), /Short run/);
  const overview = await work(b.dir, b.call, ["overview"]);
  assert.equal(overview.find((each) => each.claim === "bot:v1").status, "next run");
  // The step it claimed before the cutoff it still finishes.
  assert.equal(await work(b.dir, b.call, ["verified", "step:v1", "pull request opened, checks green"]), "verified");
  assert.equal(await work(b.dir, b.call, ["wait"]), SHORT_RUN, "nothing of its own left: end the turn");
  assert.equal(await work(b.dir, b.call, ["end"]), "pending");
  assert.ok(existsSync(join(b.dir, "continue")), "the held-back mail is left for the next run");
  assert.ok(existsSync(join(b.dir, "cutoff")));
  assert.match(leftoverCommand()[2], /\/tmp\/botrun\/cutoff/);
});

test("person mail arriving at minute 16 is still taken", async (t) => {
  const b = box(t);
  b.set([BOT_ROW]);
  await work(b.dir, b.call, ["start"]);
  b.age(16);
  b.signal(PERSON_MAIL);
  b.set([BOT_ROW, PERSON_ROW]);
  const listed = await work(b.dir, b.call, ["refresh"]);
  assert.deepEqual(listed.filter((each) => each.claim).map((each) => each.claim), ["nora:v1"]);
  assert.equal((await work(b.dir, b.call, ["claim", "nora:v1"])).id, "nora");
});

test("a helper still running at the cutoff finishes and is recorded; nothing is dropped", async (t) => {
  const b = box(t, { WORK_HELPERS_HOLD_MS: "0" });
  b.set([BOT_ROW, STEP_ROW]);
  await work(b.dir, b.call, ["start"]);
  const { dispatched: [group] } = await work(b.dir, b.call, ["dispatch", "large", "step:v1"]);
  b.age(16);
  const running = await work(b.dir, b.call, ["helpers"]);
  assert.equal(running[0].status, "running");
  assert.equal(running.at(-1).note, SHORT_RUN, "told to finish, not to stop the helper");
  b.result(group);
  assert.match(await work(b.dir, b.call, ["wait"]), /helper results ready/, "the held claim keeps the run on its helper");
  assert.equal((await work(b.dir, b.call, ["helpers"]))[0].status, "done");
  assert.equal(await work(b.dir, b.call, ["verified", "step:v1", "pull request merged on green checks"]), "verified");
  assert.equal(await work(b.dir, b.call, ["end"]), "pending", "the unclaimed bot mail waits for the next run");
});

test("with PERSON_FIRST off a run past 15 minutes takes everything, as before", async (t) => {
  const b = box(t, { PERSON_FIRST: "0" });
  b.set([BOT_ROW]);
  await work(b.dir, b.call, ["start"]);
  b.age(16);
  assert.deepEqual((await work(b.dir, b.call, ["list"])).map((each) => each.claim), ["bot:v1"]);
  assert.equal(await work(b.dir, b.call, ["end"]), "pending");
  assert.equal(existsSync(join(b.dir, "cutoff")), false);
});

// ── 2. Short runs, in the runner ──

const WHO = { workspaceId: "ws_1", bot: "torvalds", owner: "@nora", botName: "Torvalds" };

function fake(env = {}) {
  const data = new Map();
  let alarm = null;
  const forwarded = [];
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
  const container = {
    running: true,
    start() { this.running = true; },
    setInactivityTimeout: async () => undefined,
    interceptOutboundHttps: () => undefined,
    interceptOutboundHttp: () => undefined,
    exec: async (argv, options = {}) => {
      if (argv[2] === humanInboxCommand()[2]) return { exitCode: 1 };
      if (argv[2] === inboxCommand()[2]) {
        forwarded.push(JSON.parse(options.env.ITEM));
        return { exitCode: 0 };
      }
      const script = argv[2] ?? "";
      const text = script.startsWith("cat /tmp/botrun/exit") ? "0" : script.includes("shopt -s nullglob; for f in") ? leftover
        : script.includes("helper-stats.json") ? JSON.stringify({ modelExit: 0, is_error: false, helpers: progress }) : "";
      return { exitCode: 0, output: async () => ({ stdout: new TextEncoder().encode(text), exitCode: 0 }) };
    },
    destroy: async function () { this.running = false; },
  };
  let progress = [3, 3, 0];
  const ctx = { storage, container, waitUntil: () => undefined, blockConcurrencyWhile: (each) => each(), exports: { InjectSecrets: () => ({}), AllowHost: () => ({}) } };
  const runner = new BotRunner(ctx, { ...env, GATEWAY: { fetch: async () => Response.json({ ok: true }) } });
  return { runner, data, forwarded, alarm: () => alarm, leave: (lines) => (leftover = lines.map((each) => JSON.stringify(each)).join("\n")), helpers: (counts) => (progress = counts) };
}

async function quietly(each) {
  const old = console.log;
  console.log = () => undefined;
  try {
    await each();
  } finally {
    console.log = old;
  }
}

function running(env, minutes) {
  const bot = fake(env);
  bot.data.set("who", WHO);
  bot.data.set("state", "running");
  bot.data.set("generation", "g1");
  bot.data.set("run", { generation: "g1", unified: true, harness: "claude-code", model: "fixture-model", startedAt: Date.now() - minutes * 60_000, asks: [] });
  return bot;
}

test("the runner: bot mail at minute 16 stays queued; a person's mail is still handed to the run", async () => {
  const bot = running({}, 16);
  await quietly(() => bot.runner.deliver({ ...WHO, item: BOT_MAIL, urgent: false }));
  assert.deepEqual(bot.forwarded, [], "not into a run past its cutoff");
  assert.deepEqual(bot.data.get("queue"), [BOT_MAIL]);
  await quietly(() => bot.runner.deliver({ ...WHO, item: PERSON_MAIL, urgent: false }));
  assert.deepEqual(bot.forwarded, [PERSON_MAIL], "a person's message is taken at any point");
  assert.deepEqual(bot.data.get("queue"), [BOT_MAIL]);

  // Before the cutoff, or with the switch off, bot mail joins the run as before.
  const early = running({}, 5);
  await quietly(() => early.runner.deliver({ ...WHO, item: BOT_MAIL, urgent: false }));
  assert.deepEqual(early.forwarded, [BOT_MAIL]);
  const off = running({ PERSON_FIRST: "off" }, 16);
  await quietly(() => off.runner.deliver({ ...WHO, item: BOT_MAIL, urgent: false }));
  assert.deepEqual(off.forwarded, [BOT_MAIL]);
});

test("the runner: a run cut short starts the next one now, and it counts toward no park or failure", async () => {
  const bot = running({}, 16);
  bot.data.set("continuations", 3);
  bot.data.set("failStreak", 0);
  await quietly(() => bot.runner.deliver({ ...WHO, item: BOT_MAIL, urgent: false }));
  // The box held back the rest: its own continuation marker and the cutoff, nothing else.
  bot.leave([{ type: "continuation", unified: "1" }, { type: "cutoff", unified: "1" }]);
  const before = Date.now();
  await quietly(() => bot.runner.poll());
  assert.equal(bot.data.get("state"), "waiting");
  assert.equal(bot.data.get("continuations"), 0, "not counted: three before would have parked it on a fourth");
  assert.equal(bot.data.get("failStreak"), 0);
  assert.equal(bot.data.get("lastError"), null);
  assert.deepEqual(bot.data.get("queue").map((each) => each.type), ["continuation", "mail"], "the held-back rows and the queued mail");
  assert.ok(bot.alarm() >= before && bot.alarm() <= Date.now(), "the next run starts now, not after the batch window");

  // Without the queued mail, the cutoff alone still keeps the continuation uncounted.
  const alone = running({}, 16);
  alone.data.set("continuations", 3);
  alone.leave([{ type: "continuation", unified: "1" }, { type: "cutoff", unified: "1" }]);
  await quietly(() => alone.runner.poll());
  assert.equal(alone.data.get("continuations"), 0);
  assert.equal(alone.data.get("lastError"), null, "not parked with 'needs reconciliation'");
  assert.deepEqual(alone.data.get("queue").map((each) => each.type), ["continuation"]);

  // A cut run that made no progress still counts, so a run that skips the same rows every time still rests.
  const idle = running({}, 16);
  idle.data.set("continuations", 1);
  idle.helpers([0, 0, 0]);
  idle.leave([{ type: "continuation", unified: "1" }, { type: "cutoff", unified: "1" }]);
  await quietly(() => idle.runner.poll());
  assert.equal(idle.data.get("continuations"), 2);
});

test("the kill switch reaches the box as 1 or 0", () => {
  assert.equal(runEnvOf({ harness: "claude-code" }, {}, {}).PERSON_FIRST, "1");
  assert.equal(runEnvOf({ harness: "claude-code" }, {}, { PERSON_FIRST: "off" }).PERSON_FIRST, "0");
  assert.equal(itemsOf('{"type":"cutoff","unified":"1"}')[0].type, "cutoff");
  assert.ok(SHORT_RUN_MS === 15 * 60_000);
});

// ── 3. Sweeps go to a helper ──

test("the orchestrator gives its routine's checks to a helper and keeps the decisions", () => {
  const adapter = harnessOf("claude-code");
  const { PROMPT, AGENTS } = orchestrationEnv(adapter, WHO, { helperLimit: 6 }, true, null, true);
  assert.match(PROMPT, /A routine of a position you hold goes to a helper/);
  assert.match(PROMPT, /You keep the decisions: who owns a project, approve or reject, merge or hold/);
  assert.doesNotMatch(PROMPT, /so work through it yourself/, "the old line made the orchestrator run the whole sweep");
  assert.match(PROMPT, /personWaiting/);
  assert.match(PROMPT, /short run/);
  // The helper keeps the authority to hand off and merge, so the old refusals don't come back.
  const helper = JSON.parse(AGENTS).helper.prompt;
  assert.ok(helper.includes(HELPER_AUTHORITY));
  assert.match(helper, /merging green pull requests whose lifecycle gates are clear/);
  assert.match(helper, /assigning work to other bots by Context mail/);
  assert.match(helper, /Never hand those steps back to the orchestrator as reserved/);
  assert.match(helper, /goes back in your report as a decision to make, not a refusal/);
  assert.doesNotMatch(helper, /Never delegate further/);
});

test("with PERSON_FIRST off the prompts are as before", () => {
  const adapter = harnessOf("claude-code");
  const { PROMPT, AGENTS } = orchestrationEnv(adapter, WHO, { helperLimit: 6 }, true, null, false);
  assert.match(PROMPT, /so work through it yourself/);
  assert.doesNotMatch(PROMPT, /personWaiting/);
  assert.doesNotMatch(JSON.parse(AGENTS).helper.prompt, /decision to make, not a refusal/);
  assert.equal(promptOf({ botName: "T", bot: "t", cardPath: "c.md", unified: true }), promptOf({ botName: "T", bot: "t", cardPath: "c.md", unified: true, personFirst: true }), "on by default");
  assert.equal(helperAgentsOf("T", true, "c.md"), helperAgentsOf("T", true, "c.md", true));
  assert.ok(ANSWER_FIRST.length > 0);
});
