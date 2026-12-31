/**
 * "Working" and "Stopped" in Agent Mail for a bot on a computer (Dev2, 2026-12-26): the queue's real rows and sockets
 * (`botOnMachineWorld.mjs`) say how a run goes into the workspace's real sign rows (`botStates.js`), read as a page
 * reads them. Fake values throughout.
 *
 * Sabotage record (each applied alone, the tests named by it observed failing, reverted): no word when a run starts; no
 * word when it ends; a redone run called stopped; every sender's thread kept; no renewal; a renewal on every report;
 * `signOf` leaving out a computer bot's work; a renewal for a computer that is gone.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { botComputers } from "../src/botRunner/machineRun.js";
import { MAX_ASKS, askOf, asksLeft, asksOn, asksTaken, stoppedAsks, withAsk } from "../src/botRunner/askThreads.js";
import { AT_COMPUTER_KEPT_MS, botStates, serveBotState } from "../src/workspaceStore/botStates.js";
import { COMPUTER, MINUTE, world } from "./botOnMachineWorld.mjs";
import { HR_NOTE, HR_THREAD, mailWorld, TEAM_NOTE, TEAM_THREAD } from "./mailRowsWorld.mjs";

const TEAM = { note: "inbox/mail/direct/pos-1--pos-4.md", thread: "t_8f2a" };
const HR = { note: "inbox/mail/direct/pos-2--pos-3.md", thread: "t_9c1b" };
const CARD = { path: "inbox/bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, model: "claude-haiku-5-5", reach: "mail" } };

async function signed({ from = "@nora" } = {}) {
  const mail = mailWorld();
  const clock = { at: 1_793_770_000_000 };
  const said = [];
  const card = structuredClone(CARD);
  mail.store.areaRoutines = { bots: { cards: () => [card], cardOfMail: (name) => (name === "ledger" ? card : null), forget: () => {} }, inbox: { lastCheck: () => null } };
  const states = botStates(mail.store, { now: () => clock.at });
  mail.store.botStates = states;
  const w = world({ cards: { ledger: card }, clock, deps: { sign: (each) => (said.push(each), states.atComputer(each)) } });
  const machine = await w.add("mch_nora", "user_nora");
  const server = await w.connect(machine);
  const see = (who = "ada") => states.signOf(card, { judge: mail.judged(who).judge, handles: [`@${who}`] });
  const send = (at, over = {}) => w.deliver({ ...at, from, ...over });
  const end = (on, outcome) => w.frame(on, { type: "result", runId: w.assigns(on).at(-1).runId, outcome, answer: "", wallMs: 1000 });
  return { w, mail, card, clock, said, machine, server, see, send, end };
}

test("while a computer runs a bot, the thread its person wrote in says so, from when the run started", async () => {
  const s = await signed();
  assert.equal(s.see().running, false);
  await s.send(TEAM);
  const sign = s.see();
  assert.deepEqual([sign.running, sign.model], [true, "Haiku 5.5"]);
  assert.deepEqual(sign.work, [{ thread: TEAM_THREAD, how: "run", since: s.clock.at, until: s.clock.at + AT_COMPUTER_KEPT_MS }]);
  await s.end(s.server, "finished");
  assert.deepEqual([s.see().running, s.see().work], [false, undefined], "it ended as it should: nothing is left standing");
});

test("a thread it is on is told only to someone who may read that note", async () => {
  const s = await signed();
  await s.send(HR);
  assert.deepEqual(s.see("ada").work.map((each) => each.thread), [HR_THREAD]);
  assert.deepEqual([s.see("lin").running, s.see("lin").work], [true, undefined]);
  assert.doesNotMatch(JSON.stringify(s.see("lin")), new RegExp(HR_NOTE));
});

test("an offline computer tells the sender after ten minutes and clears the notice when it reconnects", async () => {
  const s = await signed();
  await s.w.away(s.server);
  await s.send(HR);
  assert.equal(s.see().work, undefined);
  s.clock.at += 10 * MINUTE;
  await s.w.computers.run();
  assert.deepEqual(s.see().work.map(({ thread, how }) => [thread, how]), [[HR_THREAD, "waiting"]]);
  assert.equal(s.see("lin").work, undefined, "a reader without the note cannot see the thread");
  const back = await s.w.connect(s.machine);
  assert.deepEqual(s.see().work.map(({ thread, how }) => [thread, how]), [[HR_THREAD, "run"]]);
  await s.end(back, "finished");
  assert.equal(s.see().work, undefined);
});

test("a run that failed leaves Stopped on the thread, until a run takes it up again", async () => {
  const s = await signed();
  await s.send(TEAM);
  await s.end(s.server, "failed");
  assert.deepEqual([s.see().running, s.see().work.map(({ thread, how }) => [thread, how])], [false, [[TEAM_THREAD, "stopped"]]]);
  // Another thread's run leaves it standing; its own does not.
  await s.send(HR);
  assert.deepEqual(s.see().work.map(({ thread, how }) => [thread, how]), [[HR_THREAD, "run"], [TEAM_THREAD, "stopped"]]);
  await s.end(s.server, "finished");
  await s.send(TEAM);
  assert.deepEqual(s.see().work.map(({ thread, how }) => [thread, how]), [[TEAM_THREAD, "run"]]);
});

test("a message that came during a failed run is the next run's, and has not stopped", async () => {
  const s = await signed();
  await s.send(TEAM);
  await s.send(HR);
  assert.deepEqual(s.see().work.map((each) => each.thread), [TEAM_THREAD], "the run going was not started for it");
  await s.end(s.server, "failed");
  assert.deepEqual(s.see().work.map(({ thread, how }) => [thread, how]), [[HR_THREAD, "run"], [TEAM_THREAD, "stopped"]]);
});

test("work lost with its computer is done again, so it is Working and never Stopped", async () => {
  const s = await signed();
  await s.send(TEAM);
  await s.w.away(s.server);
  s.clock.at += 3 * MINUTE;
  const back = await s.w.connect(s.machine);
  assert.equal(s.said.some((each) => each.stopped?.length > 0), false);
  assert.deepEqual(s.see().work.map(({ thread, how, since }) => [thread, how, since]), [[TEAM_THREAD, "run", s.clock.at]]);
  await s.end(back, "finished");
  assert.equal(s.see().work, undefined);
});

test("another bot's message shows the bot at work, and no thread as a person's", async () => {
  const s = await signed({ from: "birch" });
  await s.send(TEAM, { urgent: true });
  assert.deepEqual([s.see().running, s.see().work], [true, undefined]);
});

test("a long run says so again every 5 minutes, not on every report, and one whose computer vanished goes by itself", async () => {
  const s = await signed();
  await s.send(TEAM);
  const started = s.clock.at;
  const words = () => s.said.filter((each) => each.since !== null).length;
  for (let minute = 1; minute <= 30; minute += 1) {
    s.clock.at += MINUTE;
    await s.w.frame(s.server, { type: "status", ready: true, busy: 1, freeMemoryMb: 4000 });
  }
  assert.equal(words(), 7, "once at its start and every 5 minutes");
  assert.deepEqual([s.see().running, s.see().work[0].since], [true, started], "the time it counts from never moves");
  await s.w.away(s.server);
  s.clock.at += AT_COMPUTER_KEPT_MS;
  await s.w.computers.run();
  assert.deepEqual([s.see().running, s.see().work], [false, undefined]);
});

test("reading a sign costs a computer's bot what it costs a cloud one: one row by its key, and no look at the queue", async () => {
  const s = await signed();
  await s.send(TEAM);
  const asked = [];
  const { exec } = s.mail.sql;
  s.mail.sql.exec = (query, ...binds) => (asked.push(query), exec.call(s.mail.sql, query, ...binds));
  s.see();
  s.mail.sql.exec = exec;
  assert.equal(asked.filter((query) => /ws_bot_states/.test(query)).length, 1);
  assert.match(asked.find((query) => /ws_bot_states/.test(query)), /WHERE bot = \?/);
  assert.equal(asked.some((query) => /ws_bot_computer|ws_machine/.test(query)), false);
});

test("only a bot whose card is a computer's is said this way, and a runner still can't speak for one", async () => {
  const s = await signed();
  assert.equal(serveBotState(s.mail.store, { bot: "ledger", owner: "@nora", health: { running: { until: s.clock.at + MINUTE } } }).kept, false);
  s.card.props.runs_on = "cloudflare";
  assert.equal(s.mail.store.botStates.atComputer({ bot: "ledger", since: s.clock.at, on: [TEAM] }), false);
  assert.equal(s.mail.store.botStates.atComputer({ bot: "nobody", since: s.clock.at, on: [TEAM] }), false);
  assert.equal(s.see().running, false);
});

test("a sign that can't be kept never holds up a run, and an older table gains the column", async () => {
  const w = world({ deps: { sign: () => { throw new Error("no"); } } });
  w.sql.exec("ALTER TABLE ws_bot_computer DROP COLUMN asks");
  botComputers(w.sql, { machines: w.machines, sockets: w.sockets });
  const server = await w.connect(await w.add("mch_nora", "user_nora"));
  await w.deliver({ thread: "t_1" });
  assert.equal(w.row().state, "running");
  await w.frame(server, { type: "result", runId: w.assigns(server)[0].runId, outcome: "finished", answer: "", wallMs: 1 });
  assert.equal(w.row(), null);
});

test("what is kept of a message is its note and thread, bounded, and only a person's", () => {
  assert.deepEqual(askOf({ ...TEAM, from: "@nora", text: "secret" }), TEAM);
  assert.deepEqual(askOf({ ...TEAM, human: true }), TEAM);
  for (const bad of [{ ...TEAM, from: "birch" }, { note: TEAM.note, from: "@nora" }, { ...TEAM, thread: "../x", from: "@nora" }, { ...TEAM, note: "n".repeat(513), from: "@nora" }]) assert.equal(askOf(bad), null);
  let list = "not json";
  for (let n = 0; n < MAX_ASKS + 5; n += 1) list = withAsk(withAsk(list, { note: "n.md", thread: `t_${n}` }), { note: "n.md", thread: `t_${n}` });
  assert.equal(JSON.parse(list).length, MAX_ASKS);
  const both = withAsk(asksTaken(withAsk("[]", TEAM)), TEAM);
  assert.deepEqual([asksOn(both), JSON.parse(asksLeft(both)).length, stoppedAsks(both)], [[TEAM], 1, []], "asked again meanwhile: the next run has it");
});
