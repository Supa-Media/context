// The simulator that scores this Worker (`sim/`): its days replay exactly, use no network, and still see the failures
// they were written for.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Box } from "../sim/box.mjs";
import { Clock, seeded } from "../sim/clock.mjs";
import { SCENARIOS, TROUBLE, namedDay, randomDay } from "../sim/days.mjs";
import { SPENT, assumptionsOf, breakdownOf } from "../sim/money.mjs";
import { ANSWER_LOST_MS, ANSWER_MS, NOTICE_MS, PARTS, answerCredit, noticeCredit, scoreOf } from "../sim/score.mjs";
import { loadCode } from "../sim/world.mjs";
import { humanInboxCommand } from "../src/humanReplyPlan.mjs";
import { inboxCommand, itemsOf, leftoverCommand, parseExit, parseResult, pollCommand, prepareCommand, resultCommand } from "../src/scripts.js";

const code = await loadCode(fileURLToPath(new URL("../../../", import.meta.url)));
const calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  throw new Error("no network in a simulated day");
};

async function played({ world, minutes }) {
  await world.run(minutes);
  assert.deepEqual(world.errors, []);
  return scoreOf(world);
}
const named = (name, options = {}) => played(namedDay(code, name, { seed: 1, ...options }));
const words = (score) => score.gaps.map((gap) => gap.words).join("\n");

test("a day with every kind of trouble replays exactly from its seed, and uses no network", async () => {
  const day = (seed) => {
    const made = randomDay(code, { seed, hours: 4 });
    assert.deepEqual([...new Set(made.world.faults.map((fault) => fault.kind))].sort(), [...TROUBLE].sort());
    return played(made);
  };
  const first = await day(3);
  assert.ok(first.facts.people > 3 && first.facts.tasksFinished > 3 && first.facts.runs > 5, "the day did nothing");
  assert.deepEqual(await day(3), first);
  assert.notEqual((await day(4)).score, first.score);
  assert.deepEqual(calls, []);
});

test("a kept box's next run is not stopped by the last run's 2-hour limit", async () => {
  const { world, minutes } = randomDay(code, { seed: 1, hours: 4, trouble: false });
  await world.run(minutes);
  const exits = world.logs.filter((line) => line.event === "run_result").map((line) => line.exit);
  assert.ok(exits.length > 10);
  assert.deepEqual(exits.filter((exit) => exit !== 0), []);
});

test("a person who writes after the main session ends is answered at once, and without the reply slot is a named gap", async () => {
  const now = await named("after-main");
  assert.equal(now.facts.people, 1);
  assert.equal(now.parts.people, 1);
  const without = await named("after-main", { switches: { HUMAN_REPLY_SLOT: "0" } });
  assert.match(words(without), /@nora's message to harbor waited \d+(\.\d+)? minutes \(the main session had ended, 4 helpers still running\)/);
  assert.ok(without.score < now.score - 5);
});

test("a renamed bot still answers", async () => {
  assert.equal((await named("renamed")).parts.people, 1);
});

test("a bot idle with work left is started again within the hour; one that leaves it every time is not tried all day", async () => {
  assert.equal((await named("left-work")).facts.tasksFinished, 3);
  const stuck = await named("stuck-work");
  assert.ok(stuck.facts.runs > 6 && stuck.facts.runs <= 16, `${stuck.facts.runs} runs in 8 hours`);
});

test("the other known failures play to the end with something to score", async () => {
  for (const name of Object.keys(SCENARIOS).filter((each) => !["after-main", "renamed"].includes(each))) {
    const score = await named(name);
    assert.ok(score.facts.asks + score.facts.people > 0, name);
    assert.ok(score.score > 0 && score.score <= 100, name);
    if (name.startsWith("hung")) assert.equal(score.facts.stalls, 1, name);
  }
});

test("a thread from before a deploy is reopened with its conversation, and without THREAD_RESUME it is a named gap", async () => {
  const now = await named("old-thread");
  assert.deepEqual([now.facts.stalls, now.parts.stalls], [1, 1]);
  const without = await named("old-thread", { switches: { THREAD_RESUME: "0" } });
  assert.match(words(without), /harbor's old thread went silent and nothing noticed/);
});

test("the money is split over what it bought, and many days are added up before they are scored", async () => {
  const [fine, hung] = [await named("mid-run"), await named("hung")];
  assert.equal(fine.counts.usd.retried, 0);
  assert.equal(fine.counts.usd.unfinished, 0);
  assert.ok(fine.counts.usd.reading > 0);
  // The helper that went silent had spent money on a task another one finished.
  assert.ok(hung.counts.usd.retried > 0);
  const both = breakdownOf([fine, hung]);
  const total = [fine, hung].flatMap((day) => Object.values(day.counts.usd)).reduce((sum, each) => sum + each, 0);
  assert.equal(both.tokens.usdPerTask.toFixed(6), (total / 4).toFixed(6));
  assert.equal(both.tokens.score.toFixed(6), ((100 * (fine.counts.usd.finished + hung.counts.usd.finished)) / total).toFixed(6));
  assert.equal(both.work.score, 100);
  for (const name of Object.values(SPENT)) assert.match(both.tokens.words, new RegExp(`\\d+% ${name}`));
  const assumed = assumptionsOf([fine, hung], code).join("\n");
  for (const said of [/claude-opus-5-5: \$\d/, /standard-\d box: \$\d/, /made up, not measured/]) assert.match(assumed, said);
});

test("a task left open is work not done, and its money is not finished work", async () => {
  const score = await played({ world: namedDay(code, "mid-run", { seed: 1 }).world, minutes: 12 });
  assert.equal(score.counts.tasksFinished, 0);
  assert.ok(score.counts.usd.unfinished > 0);
  const { work, tokens } = breakdownOf([score]);
  assert.equal(work.score, 0);
  assert.match(tokens.words, /with no task finished/);
});

test("a box kept for the next run is paid for only until its card's minutes are up", async () => {
  // Harbor keeps its box 30 minutes; Quill keeps none.
  const hours = async (mail) => {
    const { world } = namedDay(code, "restart", { seed: 1 });
    world.context.send({ from: "@nora", to: mail, kind: "message" });
    await world.run(300);
    return world.samples.filter((sample) => sample.bot === mail && sample.box !== null).length;
  };
  assert.ok((await hours("quill")) <= 5);
  const kept = await hours("ledger");
  assert.ok(kept >= 29 && kept <= 36, `kept ${kept} minutes`);
});

test("the points add up to 100, and credit falls with the wait", () => {
  assert.equal(Object.values(PARTS).reduce((sum, { points }) => sum + points, 0), 100);
  assert.equal(answerCredit(ANSWER_MS), 1);
  assert.ok(answerCredit(5 * ANSWER_MS) < answerCredit(2 * ANSWER_MS));
  assert.equal(answerCredit(ANSWER_LOST_MS), 0);
  assert.equal(noticeCredit(NOTICE_MS), 1);
  assert.equal(noticeCredit(30 * 60_000), 0);
});

// The box answers the runner's small file scripts from fast copies. Each must say what the real script says.
const world = { clock: new Clock(1_800_000_000_000), random: seeded(1), code, exact: false, pulls: new Map(), sawItem() {}, broken(error) { throw error; } };
const box = new Box(world, { bot: { mail: "harbor", name: "Harbor" }, runs: 0 }, "standard-1");
after(() => box.end());

function lay(files) {
  rmSync(box.dir, { recursive: true, force: true });
  mkdirSync(box.dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(box.dir, name, ".."), { recursive: true });
    writeFileSync(join(box.dir, name), text);
  }
}
async function asked(command, env = {}) {
  const answers = [];
  for (const exact of [false, true]) {
    world.exact = exact;
    const work = box.exec(command, { env });
    await world.clock.run(world.clock.now + 60_000);
    const out = await (await work).output();
    answers.push({ text: Buffer.from(out.stdout).toString("utf8"), code: out.exitCode });
  }
  return answers;
}

const mail = '{"type":"mail","thread":"t_1","unified":"1"}';
const stats = '{"started":2,"peak":2,"failed":1,"running":0,"usage":{"input_tokens":5,"output_tokens":7}}';
const states = {
  "nothing yet": {},
  preparing: { preparing: "" },
  running: { preparing: "", launched: "", prepare: "ok", "helper-stats.json": stats, "out.jsonl": '{"type":"system"}\n' },
  "ended well": { launched: "", exit: "0\n", prepare: "ok", "model-exit": "0\n", "helper-stats.json": stats, "out.jsonl": '{"type":"assistant","message":{"id":"m1","usage":{"input_tokens":3}}}\n{"type":"result","subtype":"success","is_error":false,"num_turns":4,"result":"done","usage":{"input_tokens":9,"output_tokens":2}}\n' },
  "ended badly": { exit: "75\n", "pool-failed": "", "inbox-stage": "end", "inbox-error": "timeout", continue: "", cutoff: "", owed: `${mail}\n`, "inbox/1.json": mail, "human-inbox/1.json": mail, "human-active/1.json": mail, "tasks.json": '{"jobs":{"c1":{"status":"claimed","group":"g1","route":{"note":"a/mail/ada.md","thread":"t_1"}}}}', "threads.json": '{"threads":[{"id":"t-g1","steps":[{"text":"Reading","state":"doing"}]}]}', "steers/1.json": '{"type":"steer"}', "steers/2.json": '{"type":"steer","carried":true}' },
  "hit the provider's limit": { exit: "1\n", "out.jsonl": '{"type":"result","is_error":true,"result":"You\'ve hit your session limit"}\n' },
};

test("the box's fast copies answer as the real scripts do", async () => {
  for (const [name, files] of Object.entries(states)) {
    lay(files);
    const [poll, realPoll] = await asked(pollCommand(true));
    assert.equal(parseExit(poll.text.split("\n")[0]), parseExit(realPoll.text.split("\n")[0]), `${name}: exit`);
    assert.deepEqual(poll.text.split("\n").filter((line) => !line.startsWith("probe")), realPoll.text.split("\n").filter((line) => !line.startsWith("probe")), `${name}: poll`);
    const [left, realLeft] = await asked(leftoverCommand());
    assert.deepEqual(itemsOf(left.text), itemsOf(realLeft.text), `${name}: leftover`);
    const [prepared, realPrepared] = await asked(prepareCommand());
    assert.equal(prepared.text.trim(), realPrepared.text.trim(), `${name}: prepare`);
    const [result, realResult] = (await asked(resultCommand())).map(({ text }) => parseResult(text));
    for (const key of ["poolFailed", "modelExit", "inboxStage", "inboxCode", "usage", "helpers", "helpersAllFailed", "limited", "subtype", "is_error", "num_turns"]) assert.deepEqual(result[key], realResult[key], `${name}: ${key}`);
  }
});

test("the box's fast copy of head answers as the real one does", async () => {
  const command = ["head", "-c", "5", "/tmp/botrun/human-stats.json"];
  lay({});
  const [missing, realMissing] = await asked(command);
  assert.deepEqual([missing.text, missing.code !== 0], [realMissing.text, realMissing.code !== 0]);
  lay({ "human-stats.json": '{"turns":3}' });
  const [short, realShort] = await asked(command);
  assert.deepEqual([short.text, short.code], ['{"tur', 0]);
  assert.deepEqual([realShort.text, realShort.code], ['{"tur', 0]);
});

test("the supervisor in a simulated box sees no process or memory count of this machine", async () => {
  // It read this machine's whole process list every simulated 5 seconds: slow, and nothing a simulated day is about.
  const { processTable } = await import("../src/threads.mjs");
  assert.equal(processTable("/proc").size, 0);
});

test("the box's fast copies put mail where the real scripts do", async () => {
  lay({});
  const [inbox, realInbox] = await asked(inboxCommand(), { ITEM: mail });
  assert.equal(inbox.code, realInbox.code);
  const taken = (await asked(leftoverCommand()))[1];
  assert.deepEqual(itemsOf(taken.text), [JSON.parse(mail), JSON.parse(mail)]);
  const [slot, realSlot] = await asked(humanInboxCommand(), { ITEM: mail });
  assert.notEqual(slot.code, 0);
  assert.notEqual(realSlot.code, 0);
});

test("a card that says `coordinator: on` really runs the coordinator's loop", async () => {
  // From 2026-12-23 to 24 the runner's check for the loop's files failed here, and every coordinator day was an ordinary one.
  const { world, minutes } = namedDay(code, "coordinator", { seed: 1 });
  await world.run(minutes);
  assert.ok(world.turns.some((turn) => turn.kind === "wake"));
});

test("a day with coordinators on never plays, or scores, like one with them off", async () => {
  // Two gaps made it so on 2026-12-24, and neither failed anything: the box had no loop, and the simulated coordinator
  // showed no answer to its tool calls, so the runner took its runs for ones that never reached their tools.
  const day = async (cardFields) => {
    const made = randomDay(code, { seed: 3, trouble: false, cardFields });
    const score = await played(made);
    const kinds = Map.groupBy(made.world.turns, (turn) => turn.kind);
    return { main: kinds.get("main")?.length ?? 0, wakes: kinds.get("wake")?.length ?? 0, usdPerTask: breakdownOf([score]).tokens.usdPerTask };
  };
  const [off, on] = [await day({}), await day({ coordinator: "on" })];
  assert.ok(off.main > 0 && off.wakes === 0);
  assert.ok(on.wakes > 0 && on.main === 0, `${on.main} turns of ordinary sessions with every coordinator on`);
  assert.ok(on.usdPerTask < 0.75 * off.usdPerTask, `$${on.usdPerTask} a task with coordinators on, $${off.usdPerTask} with them off`);
});

test("a bot that leaves its helpers idle has them started, and goes straight on to a project's next change", async () => {
  const both = async (name) => [(await named(name)).facts, (await named(name, { switches: { KEEP_BUSY: "0" } })).facts];
  const [slots, slotsBefore] = await both("left-slots");
  assert.deepEqual([slots.tasksFinished, slotsBefore.tasksFinished], [10, 0]);
  const [next, nextBefore] = await both("next-change");
  assert.equal(next.tasksFinished, 4);
  assert.ok(nextBefore.tasksFinished < 4, `${nextBefore.tasksFinished} of 4 changes without it`);
});

test("small asks about a few projects go to one helper a project at a time, all of them done", async () => {
  const day = (switches = {}) => played(randomDay(code, { seed: 1, hours: 4, related: 20, readIn: 3, trouble: false, cardFields: { coordinator: "on" }, switches }));
  const [now, before] = [(await day()).batches, (await day({ THREAD_MORE: "0" })).batches];
  assert.deepEqual([now.waits.length, before.waits.length], [80, 80]);
  assert.ok(now.helpers < before.helpers * 0.7, `${now.helpers} helpers, ${before.helpers} without it`);
  assert.ok(now.together < before.together / 5, `${now.together} minutes with two on one project, ${before.together} without it`);
});

test("asks of a minute or two about no project share helpers, all of them done", async () => {
  const day = (switches = {}) => played(randomDay(code, { seed: 1, hours: 4, loose: 20, trouble: false, cardFields: { coordinator: "on" }, switches }));
  const [now, before] = [(await day()).batches, (await day({ THREAD_MORE: "0" })).batches];
  assert.deepEqual([now.waits.length, before.waits.length], [80, 80]);
  assert.ok(now.helpers < before.helpers * 0.8, `${now.helpers} helpers, ${before.helpers} without it`);
});

test("a simulated card starts helpers on the class its helper_models line allows", () => {
  const opus = { model: "claude-opus-5-5", billing: "subscription", harness: "claude-code" };
  const sonnet = { model: "claude-sonnet-5-5", billing: "subscription", harness: "claude-code" };
  assert.equal(code.modelFor(opus, "small"), "claude-haiku-5-5");
  assert.equal(code.modelFor(opus, "large"), "claude-opus-5-5");
  assert.equal(code.modelFor(sonnet, "large"), "claude-sonnet-5-5");
  assert.equal(code.modelFor({ ...sonnet, helper_models: "large" }, "small"), "claude-opus-5-5");
  assert.equal(code.modelFor({ ...opus, helper_models: "small" }, "large"), "claude-haiku-5-5");
  assert.equal(code.modelFor({ ...opus, helper_models: "sonnet or less" }, "large"), "claude-sonnet-5-5");
});

test("a day from a list of projects: only what is started moves today, and a bot with room takes the rest when it pulls, or later when its owner assigns it", async () => {
  const { RULES, listDay } = await import("../sim/backlog.mjs");
  const list = {
    bots: [{ mail: "harbor", helpers: 2 }, { mail: "quill", helpers: 4 }, { mail: "maple", helpers: 1 }],
    projects: [
      { name: "going", started: true, holder: "harbor", size: "S", priority: 1 },
      { name: "nobody", started: false, holder: null, size: "S", priority: 2 },
      { name: "waiting", started: false, holder: "quill", size: null, priority: 3 },
      { name: "theirs", started: true, holder: "elsewhere", size: "L", priority: 0 },
    ],
  };
  const [taken, first] = [{}, {}];
  for (const rule of RULES) {
    const { world, minutes } = listDay(code, list, { rule, seed: 1, hours: 2, trouble: false });
    await world.run(minutes);
    assert.deepEqual(world.errors, []);
    first[rule] = Math.min(...[...world.context.threads.values()].filter(({ project }) => project === "nobody").map(({ at }) => at)) / 60_000;
    taken[rule] = [...new Set([...world.context.threads.values()].filter((thread) => thread.kind === "work").map((thread) => `${thread.project}:${thread.to}`))].sort();
  }
  assert.deepEqual(taken.today, ["going:harbor"]);
  assert.deepEqual(taken.pull, ["going:harbor", "nobody:quill", "waiting:quill"]);
  assert.deepEqual(taken.assign, taken.pull, "owners hand out the same projects");
  assert.ok(first.assign > first.pull + 1, `later, by the owner's own delay: ${first.assign} against ${first.pull}`);
  assert.throws(() => listDay(code, list, { rule: "other", seed: 1, hours: 1 }), /no rule called "other"/);
});
