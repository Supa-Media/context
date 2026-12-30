/**
 * "Working", its step, "Read" and "Stopped" in Agent Mail for a bot Tex runs (Dev, 2026-12-27: "messages sent to our
 * bots dont show the time lapse, the status messages"): `src/workspaceStore/texSigns.js`. The first half goes through the
 * real gate and the real workspace object (`texBotsWorld.mjs`), the second through its mail rows (`mailRowsWorld.mjs`).
 * Fake values throughout.
 *
 * ## Sabotage record
 *
 * Each was applied alone, run, seen to fail the test in brackets, and reverted: `taken` not said by the gate (the first);
 * `over` not said, or not dropping its row ("a turn that is over"); any step shown as it came ("attack: a tool nobody
 * listed"); the note's `sees` not asked ("only someone who may read"); every sender's thread kept ("another bot's
 * message"); a joined message marked read at once ("is read when that turn is over"); helpers not looked for ("goes on
 * while its helpers do"); a lost turn leaving no stop ("a turn lost after"); a renewal on every report ("written only").
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { shortModel } from "../../../packages/shared/src/botSign.cjs";
import mail from "../../../packages/shared/src/mail.cjs";
import { routeMachineEvent } from "../src/botRunner/machineRun.js";
import { serveTexBotMessage } from "../src/botRunner/texBots.js";
import { botStates } from "../src/workspaceStore/botStates.js";
import { TEX_GIVEN_OP } from "../src/workspaceStore/texGiven.js";
import { texHelpers } from "../src/workspaceStore/texHelpers.js";
import { TURN_KEPT_MS, signsOf, texSigns } from "../src/workspaceStore/texSigns.js";
import { HR_NOTE, HR_THREAD, mailWorld, TEAM_THREAD } from "./mailRowsWorld.mjs";
import { WS, gateway, objectOf, quiet } from "./texBotsWorld.mjs";

const COMPUTER = { harness: "codex", runs_on: "computer", computer: "any", model: "gpt-6-luna" };
const NOTE = "0199a000-0000-7000-8000-0000000000a1";
const everyone = { judge: { sees: () => true }, handles: ["@nora"] };

/** A bot on Tex whose person has just written to it, through the real gate. */
async function wrote(t, { lines = COMPUTER, tex, from = "@nora" } = {}) {
  quiet(t);
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, status: 200 }));
  const w = gateway({ card: { props: { system: "tex", ...lines } }, ...(tex === undefined ? {} : { tex }) });
  w.deps.computers = async () => ({ ok: true, status: { state: "idle" } });
  const TexBotGate = { fetch: async (_url, init) => await serveTexBotMessage(new Request("https://tex-bots/message", init), w.env, w.deps) };
  const space = await objectOf(WS, { exports: { TexBotGate }, lines });
  w.objects.set(WS, space);
  const text = mail.appendMail("", { from, text: "Please check.", at: new Date().toISOString() }).changes.map((change) => change.insert).join("");
  await space.call("ws.create", { path: "bots/nora/ledger/mail/chat.md", noteId: NOTE, key: `notes/${NOTE}.md`, text, tier: "team", at: 5 });
  await space.settle();
  const sign = (as = everyone) => space.store.botStates.signOf(space.store.areaRoutines.bots.cardOfMail("ledger"), as);
  const run = () => w.seen.told.at(-1)?.grants[0];
  const over = (runs, bot = "ledger") => space.call(TEX_GIVEN_OP, { act: "over", bot, runs });
  /** Word from the computer the bot's turn (or a helper of its) runs on, the way the object hears it. */
  const heard = (event, row = {}) => {
    const held = { runId: "run_1", kind: "helper", bot: "ledger", turn: { id: "bot_1" }, ...row };
    return routeMachineEvent({ runId: held.runId, ...event }, { machines: { run: () => held }, computers: null, tex: async () => {}, sign: (each, said) => signsOf(space.store).heard(each, said) });
  };
  const step = (tool, action) => heard({ kind: "step", step: { tool, action } });
  return { w, space, sign, run, over, heard, step };
}

test("a person's message Tex takes says Working on its thread, and a turn that is over says nothing", async (t) => {
  for (const lines of [COMPUTER, { harness: "pi", model: "claude-opus-5-6" }]) {
    const s = await wrote(t, { lines });
    const { running, work } = s.sign();
    assert.equal(running, true, lines.harness);
    assert.equal(work.length, 1);
    assert.match(work[0].thread, new RegExp(`^${NOTE}:t_`));
    assert.deepEqual([work[0].how, work[0].until - work[0].since], ["run", TURN_KEPT_MS]);
    await s.over([s.run()], "money");
    await s.over(["0".repeat(64)]);
    assert.equal(s.sign().running, true, "another bot's word, or a run nobody handed over, ends nothing");
    await s.over([s.run()]);
    assert.deepEqual([s.sign().running, s.sign().work], [false, undefined]);
    t.mock.restoreAll();
  }
});

test("what Tex does not take shows nothing", async (t) => {
  const s = await wrote(t, { tex: async () => ({ taken: false, keeps: false, why: "busy" }) });
  assert.deepEqual([s.sign().running, s.sign().work], [false, undefined]);
});

test("another bot's message shows no thread, as for a bot in the cloud", async (t) => {
  const s = await wrote(t, { from: "atlas" });
  assert.notEqual(s.run(), undefined);
  assert.equal(s.sign().work, undefined);
});

test("the turn's step is shown in our words, and attack: a tool nobody listed shows none of its own", async (t) => {
  const s = await wrote(t);
  const shown = async (tool, action) => (await s.step(tool, action), s.sign().work[0].step);
  assert.equal(await shown("context", "fetch"), "Reading notes");
  assert.equal(await shown("context", "write"), "Saving a note");
  assert.equal(await shown("context", "start_thread"), "Starting a helper", "its thread tools come among Context's");
  for (const [tool, action] of [["Reading Ada's pay", "now"], ["context", "Ada is fired"], ["shell", "run"], ["constructor", undefined], ["context", "constructor"]]) assert.equal(await shown(tool, action), undefined, `${tool} ${action}`);
  await s.step("context", "search");
  await s.heard({ kind: "result" });
  assert.equal(s.sign().work[0].step, undefined, "its run is over, its grant not yet");
  await s.step("context", "search");
  // A person's own turn, a job, or another bot's run is no word of this one.
  for (const row of [{ bot: undefined }, { kind: "job" }, { bot: "money" }]) await s.heard({ kind: "result" }, row);
  assert.equal(s.sign().work[0].step, "Searching notes");
});

test("a sign that can't be kept never holds up a run or a message", async (t) => {
  quiet(t);
  let computers = 0;
  await routeMachineEvent({ runId: "r", kind: "step" }, { machines: { run: () => ({ kind: "helper" }) }, computers: { owns: () => false, event: async () => (computers += 1) }, tex: () => {}, sign: () => { throw new Error("full"); } });
  assert.equal(computers, 1);
  const w = gateway();
  const { openWorkspace } = w.deps;
  w.deps.openWorkspace = (...at) => ({ ...openWorkspace(...at), texGiven: async (fields) => { if (fields.act === "taken") throw new Error("away"); return { ok: true }; } });
  assert.equal((await w.message()).answer, "taken");
});

test("a turn lost after it may have acted says Stopped on its thread, and one delivered again goes on working", async (t) => {
  const s = await wrote(t);
  const first = s.run();
  const report = (run, acted) => s.w.lost({ workspaceId: WS, botId: s.space.botId, lost: [{ run, acted }] });
  await report(first, false);
  await s.space.settle();
  assert.notEqual(s.run(), first);
  const again = s.sign().work;
  assert.deepEqual([again.length, again[0].how], [1, "run"]);
  await report(s.run(), true);
  assert.deepEqual([s.sign().running, s.sign().work[0].how], [false, "stopped"]);
});

test("it goes on while its helpers do, a helper's wake takes the thread up again, and then it ends", async (t) => {
  const s = await wrote(t);
  const first = s.run();
  const helper = (fields) => s.space.call("ws.bots.texhelper", { bot: "ledger", userId: "u_nora", ...fields });
  await helper({ act: "started", helper: "t-1", run: first });
  const { since } = s.sign().work[0];
  await s.over([first]);
  const waiting = s.sign().work[0];
  assert.deepEqual([waiting.step, waiting.since, s.sign().running], ["Waiting on its helpers", since, true]);
  const { grant } = await s.w.wake({ workspaceId: WS, botId: s.space.botId, helper: "t-1", run: first });
  assert.deepEqual(s.sign().work.map((each) => [each.since, each.step]), [[since, undefined]], "the same time goes on");
  await s.over([grant.grant]);
  assert.deepEqual([s.sign().running, s.sign().work], [false, undefined]);
});

/** One bot over real mail rows, for what is read and by whom. */
function rows() {
  const world = mailWorld();
  const clock = { at: 1_793_770_000_000 };
  const now = () => clock.at;
  const card = { path: "bots/ada/ledger/about.md", slug: "ledger", ownerFolder: "ada", props: { system: "tex", belongs_to: "@ada", ...COMPUTER } };
  const { store } = world;
  store.areaRoutines = { bots: { cards: () => [card], cardOfMail: (name) => (name === "ledger" ? card : null) }, inbox: { lastCheck: () => null } };
  store.texSigns = texSigns(store, { now });
  store.texHelpers = texHelpers(store, { now });
  store.botStates = botStates(store, { now });
  const told = [];
  store.botStates.listen((which) => told.push(which));
  const see = (who = "ada") => store.botStates.signOf(card, { judge: { sees: (row) => row.path === card.path || world.judged(who).judge.sees(row) }, handles: [`@${who}`] });
  const TEAM = { note: "inbox/mail/direct/pos-1--pos-4.md", thread: "t_8f2a", from: "@ada" };
  const HR = { note: "inbox/mail/direct/pos-2--pos-3.md", thread: "t_9c1b", from: "@ada" };
  const given = (message, more = {}) => ({ bot_id: "b1", bot: "ledger", again: null, state: "given", at: clock.at, message: JSON.stringify(message), ...more });
  const marks = () => world.sql.exec("SELECT thread FROM ws_mail_bot_reads ORDER BY thread").toArray().map((row) => row.thread);
  return { store, clock, see, told, signs: store.texSigns, TEAM, HR, given, marks };
}

test("only someone who may read the note is told of a thread in it", () => {
  const w = rows();
  w.signs.taken("a", w.given({ ...w.HR, others: [w.TEAM] }), true);
  assert.deepEqual(w.see("ada").work.map((each) => each.thread).sort(), [HR_THREAD, TEAM_THREAD].sort());
  assert.deepEqual([w.see("lin").running, w.see("lin").work.map((each) => each.thread)], [true, [TEAM_THREAD]]);
  assert.doesNotMatch(JSON.stringify(w.see("lin")), new RegExp(HR_NOTE));
});

test("the message a turn starts on is read then; one that joins it is read when that turn is over", () => {
  const w = rows();
  w.signs.taken("a", w.given(w.TEAM), true);
  assert.deepEqual(w.marks(), [TEAM_THREAD]);
  w.clock.at += 1000;
  w.signs.taken("b", w.given(w.HR), false);
  assert.deepEqual(w.marks(), [TEAM_THREAD]);
  assert.equal(w.see().work.length, 2, "the bot is at work, and this is next");
  w.signs.over("a", w.given(w.TEAM));
  assert.deepEqual(w.marks(), [TEAM_THREAD, HR_THREAD].sort());
  assert.equal(w.see().work, undefined);
});

test("an end heard late or first leaves the right run standing", () => {
  const w = rows();
  w.signs.taken("a", w.given(w.TEAM), true);
  w.clock.at += 1000;
  w.signs.taken("b", w.given(w.HR), true);
  w.signs.over("a", w.given(w.TEAM));
  assert.deepEqual(w.see().work.map((each) => each.thread), [HR_THREAD], "the next turn began before the last one's end was heard");
  w.signs.over("c", w.given(w.TEAM));
  w.signs.taken("c", w.given(w.TEAM), true);
  assert.deepEqual(w.see().work.map((each) => each.thread), [HR_THREAD], "over before its start was heard");
});

test("a turn stopped short leaves its own thread stopped and the ones still waiting at work, until one takes it up", () => {
  const w = rows();
  w.signs.taken("a", w.given(w.TEAM), true);
  w.clock.at += 1000;
  w.signs.taken("b", w.given(w.HR), false);
  w.signs.lost("a", w.given(w.TEAM), true);
  assert.deepEqual(Object.fromEntries(w.see().work.map((each) => [each.thread, each.how])), { [HR_THREAD]: "run", [TEAM_THREAD]: "stopped" });
  w.clock.at += 1000;
  w.signs.taken("c", w.given(w.TEAM), true);
  assert.equal(w.see().work.some((each) => each.how === "stopped"), false);
});

test("nothing heard of it ends it, and word of it is written only when it says something new or is due", () => {
  const w = rows();
  const run = { kind: "helper", bot: "ledger", turn: { id: "bot_1" } };
  w.signs.taken("a", w.given(w.TEAM), true);
  const before = w.told.length;
  for (let i = 0; i < 5; i += 1) w.signs.heard(run, { kind: "usage" });
  assert.equal(w.told.length, before);
  w.clock.at += TURN_KEPT_MS * 0.6;
  w.signs.heard(run, { kind: "usage" });
  assert.equal(w.told.length, before + 1);
  assert.equal(w.see().until, w.clock.at + TURN_KEPT_MS);
  w.clock.at += TURN_KEPT_MS + 1;
  assert.deepEqual([w.see().running, w.see().work], [false, undefined]);
});

test("the model by its name is the one that answers: a coordinator's small one, and never a guess", () => {
  const w = rows();
  const card = w.store.areaRoutines.bots.cardOfMail("ledger");
  assert.equal(w.see().model, "Luna 6");
  Object.assign(card.props, { coordinator: "on", model_small: "gpt-6.1-terra" });
  assert.equal(w.see().model, "Terra 6.1");
  card.props.model_people = "gpt-5.5";
  assert.equal(w.see().model, shortModel("gpt-5.5"), "the one it answers people on");
  delete card.props.model_people;
  card.props.model_small = "a model nobody lists";
  assert.doesNotMatch(w.see().model, /nobody/i);
  card.props.system = "runner";
  assert.equal(w.see().model, "Luna 6", "off Tex its card's own");
});

test("while its computer is away and Cloudflare answers, the box's word is shown; without that backup none is taken", () => {
  const w = rows();
  const card = w.store.areaRoutines.bots.cardOfMail("ledger");
  const until = w.clock.at + 60_000;
  const put = () => w.store.botStates.put({ bot: "ledger", owner: "@ada", health: { running: { model: null, until } }, work: [{ ...w.TEAM, how: "run", since: w.clock.at, until }] });
  assert.equal(put(), false);
  Object.assign(card.props, { harness: "claude-code", model: "claude-opus-5-6", computer_backup: "cloudflare", only_my_computers: "on" });
  assert.equal(put(), true);
  assert.deepEqual([w.see().running, w.see().work.map((each) => each.thread)], [true, [TEAM_THREAD]]);
});

test("an interrupted thread cannot override an active turn", () => {
  const w = rows();
  w.store.texGiven = { lostOn: () => ({ since: w.clock.at - 500, until: w.clock.at + 5000 }) };
  assert.equal(w.see().word, "stopped");
  w.signs.taken("new", w.given(w.TEAM), true);
  assert.equal(w.see().running, true);
  assert.equal(w.see().word, undefined);
});
