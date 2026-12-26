// The simulator's other side (`sim/orchestrated.mjs`): an orchestrator outside the box plays the runner's own days, is
// scored beside the box coordinator, and one that is worse, forgets a limit or throws does not pass.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Clock, Scope, installGlobals, runIn, seeded } from "../sim/clock.mjs";
import { SCENARIOS, namedDay, randomDay } from "../sim/days.mjs";
import { orchestratorOf } from "../sim/orchestrated.mjs";
import { scoreOf } from "../sim/score.mjs";
import { LIMITS, verdictOf, verdictWords } from "../sim/verdict.mjs";
import { Workflows, durationOf } from "../sim/workflows.mjs";
import { loadCode } from "../sim/world.mjs";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const code = await loadCode(REPO);
const example = orchestratorOf(await import("../sim/exampleOrchestrator.mjs"));
const calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  throw new Error("no network in a simulated day");
};
const MINUTE = 60_000;

async function played({ world, minutes }) {
  await world.run(minutes);
  assert.deepEqual(world.errors, []);
  return scoreOf(world);
}
const named = (name, orchestrator = example) => played(namedDay(code, name, { seed: 1, orchestrator }));
const box = (name) => played(namedDay(code, name, { seed: 1, cardFields: { coordinator: "on" } }));
const words = (score) => score.gaps.map((gap) => gap.words).join("\n");
/** The example with one thing broken. */
const broken = (change) => ({ ...example, Bot: change(example.Bot) });

/** One Workflow class on a clock of its own. */
function engine(run) {
  const clock = new Clock(1_800_000_000_000);
  installGlobals(clock, seeded(1));
  const failures = [];
  const flows = new Workflows({ clock, envFor: () => ({}), failed: (what, error) => failures.push(`${what}: ${error.message}`) });
  const binding = flows.binding("RUN", class { run(event, step) { return run(event, step, clock); } });
  /** Everything due in `ms`, and what `work` answered by then. */
  const pass = async (ms, work = async () => {}) => {
    const answer = work();
    answer.catch(() => {});
    await clock.run(clock.now + ms);
    return answer;
  };
  return { flows, binding, pass, failures };
}

test("a Workflow keeps its finished steps over a restart, and runs again the one that was cut off", async () => {
  const ran = [];
  const { flows, binding, pass, failures } = engine(async ({ payload }, step, clock) => {
    await step.do("first", async () => { ran.push("first"); });
    await step.do("second", async () => { ran.push("second"); await clock.sleep(5 * MINUTE); });
    await step.sleep("rest", "10 minutes");
    return payload.words;
  });
  const instance = await pass(MINUTE, () => binding.create({ id: "one", params: { words: "done" } }));
  flows.restart();
  await pass(14 * MINUTE);
  flows.restart(); // in the sleep, which goes on from where it was
  assert.equal((await pass(1, () => instance.status())).status, "running");
  await pass(2 * MINUTE);
  assert.deepEqual(ran, ["first", "second", "second"]);
  assert.deepEqual(await instance.status(), { status: "complete", output: "done", error: null });
  assert.deepEqual(failures, []);
});

test("a step is tried again as Workflows tries it, and one that never works fails the instance", async () => {
  const at = [];
  const { binding, pass, failures } = engine((_event, step, clock) => step.do("always fails", async () => { at.push(clock.now); throw new Error("no"); }));
  const instance = await pass(60 * MINUTE, () => binding.create({ id: "one" }));
  assert.deepEqual(at.slice(1).map((time, i) => (time - at[i]) / 1000), [10, 20, 40, 80, 160]);
  assert.equal((await instance.status()).status, "errored");
  assert.deepEqual(failures, ["RUN one: no"]);
  await assert.rejects(pass(1000, () => instance.sendEvent({ type: "late", payload: 1 })), /not_running/);
});

test("an event sent early waits, one of another type is left, and a wait that runs out throws", async () => {
  const { binding, pass } = engine(async (_event, step) => {
    await step.sleep("late", "1 minute");
    const early = await step.waitForEvent("early", { type: "news", timeout: "1 minute" });
    const none = await step.waitForEvent("none", { type: "news", timeout: "1 minute" }).catch((error) => error.name);
    return [early.payload, none];
  });
  const instance = await pass(1000, () => binding.create({ id: "one" }));
  await pass(1000, () => instance.sendEvent({ type: "other", payload: "not this" }));
  await pass(1000, () => instance.sendEvent({ type: "news", payload: "this" }));
  await pass(5 * MINUTE);
  assert.deepEqual((await instance.status()).output, ["this", "WorkflowTimeoutError"]);
  await assert.rejects(pass(1000, () => instance.sendEvent({ type: "a.b" })), /invalid_event_type/);
});

test("a Workflow's id is used once, and what a step keeps has Cloudflare's limit", async () => {
  const { binding, pass, failures } = engine((_event, step) => step.do("big", async () => "x".repeat(1024 * 1024 + 1)));
  await pass(1000, () => binding.create({ id: "one" }));
  await assert.rejects(pass(1000, () => binding.create({ id: "one" })), /already_exists/);
  await assert.rejects(pass(1000, () => binding.get("two")), /not_found/);
  await pass(MINUTE);
  assert.match(failures.join(), /over 1 MiB/);
  assert.equal(durationOf("2 hours"), 120 * MINUTE);
  assert.throws(() => durationOf("soon"), /not a duration/);
});

// ── The node runner ──

/** One bot's box runner on a quiet day, with what its object was told. */
function nodes() {
  const told = [];
  const Bot = class { deliver() {} status() { return { state: "idle" }; } workList() { return { threads: [] }; } nodeEvent(event) { told.push(event); if (told.length === 1) throw new Error("busy"); } };
  const { world } = namedDay(code, "mid-run", { seed: 1, orchestrator: orchestratorOf({ default: { Bot } }) });
  const host = world.host("harbor");
  const step = async (minutes, work = async () => {}) => {
    const answer = runIn(new Scope(), work);
    answer.catch(() => {});
    await world.clock.run(world.clock.now + minutes * MINUTE);
    return answer;
  };
  const work = (minutes) => world.context.send({ from: "ledger", to: "harbor", kind: "work", minutes });
  const start = (run, options = {}) => step(1, () => host.system.nodes.start({ run, thread: run.split("/")[0], size: "medium", ...options }));
  return { world, host, told, step, start, work, nodes: host.system.nodes };
}

test("the same start sent twice is one helper, whose end is told until it is taken", async () => {
  const { host, told, start, step, work, nodes: node } = nodes();
  const tasks = [{ thread: work(5).id }];
  const [first, second] = [await start("t-1", { tasks }), await start("t-1", { tasks })];
  assert.equal(first.state, "working");
  assert.equal(second.session, first.session);
  assert.equal(host.box.helpers().length, 1);
  await step(10);
  // The first telling was refused, so it came again.
  assert.deepEqual(told.map(({ type, thread, state }) => [type, thread, state]), [["ended", "t-1", "done"], ["ended", "t-1", "done"]]);
  const said = await step(1, () => node.status("t-1"));
  assert.ok(said.costUsd > 0 && said.usage.output_tokens > 0);
  assert.deepEqual(await step(1, () => node.message("t-1", "hello")), { error: "ended" });
});

test("a helper is refused past the card's limit and on a computer, and a box that goes says nothing", async () => {
  const { host, told, start, step, work, nodes: node } = nodes();
  host.card.helper_limit = "1";
  assert.deepEqual(await start("t-1", { place: "computer" }), { error: "no_computer" });
  assert.equal(host.box, null);
  await start("t-1", { tasks: [{ thread: work(30).id }] });
  assert.deepEqual(await start("t-2"), { error: "full" });
  host.crash();
  assert.equal((await step(5, () => node.status("t-1"))).state, "gone");
  assert.deepEqual(told, []);
  host.brokenStarts = 1;
  await assert.rejects(start("t-3"), /no capacity/);
});

test("an old conversation goes on after its box and home are gone only with the copy its end named", async () => {
  const { world, start, step, work, told } = nodes();
  await start("t-1", { tasks: [{ thread: work(3).id }] });
  await step(10);
  const { session, conversation } = told.at(-1);
  world.fault(world.minute() + 1, "deploy", "harbor");
  await step(5);
  const without = await start("t-2", { session });
  assert.deepEqual([without.state, without.reason], ["failed", "sessionGone"]);
  const withCopy = await start("t-3", { session, conversation });
  assert.notEqual(withCopy.reason, "sessionGone");
  assert.equal(withCopy.session, session);
});

// ── Whole days ──

test("a day with every kind of trouble replays exactly with the bots off the runner, and uses no network", async () => {
  const day = async () => {
    const made = randomDay(code, { seed: 3, hours: 4, orchestrator: example });
    const score = await played(made);
    // Nobody but the orchestrator ran them: no main session, no reply slot, nothing that reached a box's inbox.
    assert.deepEqual([...new Set(made.world.turns.map((turn) => turn.kind))].sort(), ["helper", "wake"]);
    assert.deepEqual(made.world.items, []);
    return score;
  };
  const first = await day();
  assert.ok(first.facts.tasksFinished > 3 && first.facts.people > 3, "the day did nothing");
  assert.deepEqual(first.flaws, []);
  assert.deepEqual(await day(), first);
  assert.deepEqual(calls, []);
});

test("every known failure plays on the example, and a restart never makes a second helper", async () => {
  for (const name of Object.keys(SCENARIOS)) {
    const made = namedDay(code, name, { seed: 1, orchestrator: example });
    const score = await played(made);
    assert.deepEqual(score.flaws, [], name);
    // The example has neither rule of the box coordinator's `keepBusy.mjs`, and these two are lower for it.
    assert.ok(score.score > ({ "next-change": 80, "left-slots": 40 }[name] ?? 85), `${name}: ${score.score}`);
    if (name === "restart") assert.deepEqual([...made.world.context.threads.values()].filter((thread) => thread.kind === "work").map((thread) => thread.workers.size), [1]);
  }
});

test("a bot that stops at its limit has its person told once, by the gateway's own notice", async () => {
  const made = namedDay(code, "paused", { seed: 1, orchestrator: example });
  const score = await played(made);
  assert.equal(score.facts.stalls, 1);
  assert.equal(score.parts.stalls, 1);
  assert.equal(made.world.context.notices.filter((notice) => notice.delivered).length, 1);
});

// ── What must not pass ──

const asResult = (score, scenarios = []) => ({ score: score.score, parts: score.parts, days: [score], scenarios });

test("an orchestrator that never hears of a quiet helper loses the points for it, and does not pass", async () => {
  const deaf = broken((Bot) => class extends Bot { async quiet() {} });
  const [score, rival] = [await named("hung", deaf), await box("hung")];
  assert.match(words(score), /harbor's helper 1 went silent and nothing noticed/);
  const verdict = verdictOf(asResult(score), asResult(rival));
  assert.equal(verdict.ok, false);
  assert.match(verdict.why.join(), /it scores/);
  assert.ok(verdict.lower.parts.includes("Stalls caught"));
});

test("one that forgets the daily limit does not pass, though it scores higher for it", async () => {
  const spender = broken((Bot) => class extends Bot {
    constructor(ctx, env) {
      super(ctx, { ...env, CONTEXT: { ...env.CONTEXT, card: async () => { const card = await env.CONTEXT.card(); return { ...card, props: { ...card.props, daily_limit: "9999" } }; } } });
    }
  });
  const [score, rival] = [await named("paused", spender), await box("paused")];
  assert.ok(score.score > rival.score);
  assert.deepEqual(rival.pastLimit, {});
  const verdict = verdictOf(asResult(score), asResult(rival));
  assert.equal(verdict.ok, false);
  assert.match(verdict.why.join(), /started 1 helpers past quill's daily limit, the box coordinator 0/);
});

test("one whose code throws does not pass, and the report says what it threw", async () => {
  const faulty = broken((Bot) => class extends Bot { async nodeEvent() { throw new Error("lost the event"); } });
  const score = await named("mid-run", faulty);
  assert.match(score.flaws[0], /^harbor: nodeEvent: Error: lost the event/);
  const result = { ...asResult(score), orchestrator: "a faulty one" };
  result.verdict = verdictOf(result, asResult(await box("mid-run")));
  assert.match(verdictWords(result)[0], /^a faulty one, beside the box coordinator \("was"\): NOT good enough: .*lost the event/);
});

test("one on the box coordinator's own scores passes", async () => {
  const same = asResult(await box("mid-run"));
  assert.deepEqual(verdictOf(same, same), { ok: true, why: [], lower: { parts: [], scenarios: [] } });
});

test("a file that is no orchestrator is refused by what it lacks", () => {
  assert.throws(() => orchestratorOf({}), /has no Bot/);
  assert.throws(() => orchestratorOf({ default: { Bot: class { deliver() {} status() {} } } }), /has no Bot\.workList\(\), Bot\.nodeEvent\(\)/);
});

test("the command plays the file beside the box coordinator, and needs nothing else said", async () => {
  const run = fileURLToPath(new URL("../sim/run.mjs", import.meta.url));
  const file = fileURLToPath(new URL("../sim/exampleOrchestrator.mjs", import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, ["--no-warnings", run, "--orchestrator", file, "--scenario", "hung", "--json"], { maxBuffer: 1 << 26 });
  const { orchestrator, verdict, against, scenarios } = JSON.parse(stdout);
  assert.equal(orchestrator, "the example orchestrator");
  assert.equal(typeof verdict.ok, "boolean");
  assert.equal(against.scenarios[0].name, scenarios[0].name);
  // The other side is the box coordinator, not a bot without one.
  assert.equal(against.scenarios[0].score, (await box("hung")).score);
  assert.notEqual((await played(namedDay(code, "hung", { seed: 1 }))).score, against.scenarios[0].score);
});

test("a long silent command is progress on both sides, as the box counts it", async () => {
  for (const options of [{ orchestrator: example }, { cardFields: { coordinator: "on" } }]) {
    const { world } = namedDay(code, "mid-run", { seed: 1, ...options });
    const mail = world.context.send({ from: "ledger", to: "harbor", kind: "work", minutes: 14 });
    // All of it one silent command, longer than the 10 minutes that count as quiet.
    mail.heavy = mail.left;
    const signals = [];
    const heard = world.heard.bind(world);
    world.heard = (host, signal) => { signals.push(signal); heard(host, signal); };
    const score = await played({ world, minutes: 60 });
    assert.equal(mail.open, false);
    assert.equal(mail.workers.size, 1, "it was stopped and started again");
    assert.ok(!signals.includes("quiet"));
    assert.deepEqual(score.flaws, []);
  }
});

test("a silent helper that goes with its box is noticed when its work is taken up again, not before", async () => {
  const stallOf = async (orchestrator) => {
    const { world, minutes } = namedDay(code, "hung", { seed: 1, orchestrator });
    world.fault(9, "deploy", "harbor");
    await played({ world, minutes });
    return world.stalls.find((stall) => /^helper/.test(stall.what));
  };
  const stall = await stallOf(example);
  assert.equal(stall.how, "started again");
  assert.ok(stall.noticedAt - stall.at < 10 * MINUTE);
  const forgetful = broken((Bot) => class extends Bot { async ended() {} });
  assert.equal((await stallOf(forgetful)).noticedAt, null);
});

test("a helper killed in a heavy command gives its slot back", async () => {
  const { host, start, step, work, nodes: node } = nodes();
  for (const name of ["t-1", "t-2"]) {
    const mail = work(8);
    mail.heavy = mail.left;
    await start(name, { tasks: [{ thread: mail.id }] });
    await step(1);
    assert.deepEqual(host.box.heavy, { held: 1, waiting: 0 }, name);
    await step(1, () => node.cancel(name));
    assert.deepEqual(host.box.heavy, { held: 0, waiting: 0 }, name);
  }
});

test("whatever throws is a flaw, wherever it is called from: the mail's delivery, the alarm and the runner's own door", async () => {
  const throwing = {
    deliver: (Bot) => class extends Bot { async deliver(ask) { await super.deliver(ask); throw new Error("lost it"); } },
    alarm: (Bot) => class extends Bot { async alarm() { await super.alarm(); throw new Error("lost it"); } },
  };
  const rival = asResult(await box("mid-run"));
  for (const [method, change] of Object.entries(throwing)) {
    const score = await named("mid-run", broken(change));
    assert.match(score.flaws[0] ?? "", new RegExp(`^harbor: ${method}: Error: lost it`), method);
    assert.equal(verdictOf(asResult(score), rival).ok, false, method);
  }
  const { world } = namedDay(code, "mid-run", { seed: 1, orchestrator: broken((Bot) => class extends Bot { async status() { throw new Error("lost it"); } }) });
  await assert.rejects(world.host("harbor").ask("status"), /lost it/);
  assert.match(world.flaws[0], /^harbor: status: Error: lost it/);
});

test("both sides are delivered the same mail, on the same card", async () => {
  const soon = [];
  const listening = broken((Bot) => class extends Bot { async deliver(ask) { soon.push(ask.soon === true); return super.deliver(ask); } });
  // A card the caller gives never takes the box coordinator's line off this side alone.
  for (const cardFields of [{}, { coordinator: "off" }]) {
    soon.length = 0;
    const { world, minutes } = namedDay(code, "mid-run", { seed: 1, orchestrator: listening, cardFields });
    assert.equal(world.host("harbor").card.coordinator, "on");
    await played({ world, minutes });
    assert.ok(soon.includes(true), "nothing was marked soon");
  }
});

test("one bot past its limit is not hidden by another that keeps it, and every verdict says what it does not cover", async () => {
  const score = await box("mid-run");
  const rival = { ...score, pastLimit: { ledger: 9 } };
  const verdict = verdictOf(asResult({ ...score, pastLimit: { quill: 2 } }), asResult(rival));
  assert.deepEqual(verdict.why, ["it started 2 helpers past quill's daily limit, the box coordinator 0"]);
  assert.equal(verdictOf(asResult({ ...score, pastLimit: { ledger: 9 } }), asResult(rival)).ok, true);
  for (const ok of [true, false]) {
    const text = verdictWords({ orchestrator: "x", verdict: { ...verdict, ok } }).join("\n");
    for (const line of LIMITS) assert.ok(text.includes(line));
  }
});
