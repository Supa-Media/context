// Tex's own inbox for a position it holds (SUPA-367, `src/workspaceStore/texInbox.js`): what is sent there is Tex's to
// work, off its person's Mail and Needs you, until Tex passes it on or leaves it two hours. Made-up people and mail only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `passOn` dropped after the open in `positionMail.js` → "straight to the person" and "stays theirs" fail.
//  2. `approvalOf` dropped there → "an ask for approval" fails.
//  3. `toTexSeat` made always false → "attack: another person's Tex" fails.
//  4. The person's own line routed as any other, or Tex kept as a comment's worker → "no ask on themselves" fails.
//  5. `ctx.withTex` ignored in `mailRows/asks.js`, or `withoutTexMail` dropped from `chatSides.js` → "neither the person's Mail" fails.
//  6. `ownChat` dropped from `sameChat.js` → "once, in their own chat" fails; its account check dropped → "attack" fails.
//  7. `only` dropped from `readThreads` → "asks from before the switch" fails.
//  8. `ownForms` made `forms` in `callsReader` → "a note many write in" fails.
//  9. The due time kept on a hand-back → "leaves two hours" fails; Tex's rows counted by `overdueIn` → "passes on" fails.
// 10. Tex's rows left in `owedList.js` → "leaves two hours" fails.
// 11. Any routed ask waking in `positionMail.js` (`handler === TEX` dropped), or an approval → "wakes nobody" fails.
// 12. The `human` side dropped from `visible` in `positionMail.js` → "a bot of its person's began" fails; its handle not compared → "attack: a thread somebody else's bot began" fails.
// 13. `awaitOpening` dropped from `positionMail.js` or called for any ask, `hasTex` made always true, the busy wait dropped, `isOpen` dropped,
//     another person's line skipped as the person's own is, or their own not skipped, the switch not asked, `hasOpened` made always false, or the row kept after a wake → an "approval" case fails for each.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { seedSeats } from "./orgSeats.mjs";
import { at, line, ms, note, workspace } from "./mailRowsFixture.mjs";
import { serveAsksLeave } from "../src/workspaceStore/asks/looks.js";
import { serveAsksList } from "../src/workspaceStore/asks/list.js";
import { commentRoles } from "../src/workspaceStore/commentRoles.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { serveMailRowAsk } from "../src/workspaceStore/mailRows/reads.js";
import { sameChats } from "../src/workspaceStore/mailRows/sameChat.js";
import { obligations, obligationsDue } from "../src/workspaceStore/obligations.js";
import { owedList } from "../src/workspaceStore/owedList.js";
import { indexPositionLine, positionAsks, preparePositions } from "../src/workspaceStore/positionMail.js";
import { mailSeen } from "../src/workspaceStore/mailRows/seen.js";
import { BUSY_MS, RAISE_AFTER_MS, unopenedApprovals } from "../src/workspaceStore/unopenedApprovals.js";
import { setTexInbox, tellHandedBack, TEX_MAIL_DUE_MS, texInboxOn, texWake } from "../src/workspaceStore/texInbox.js";

const ME = "acct-reader-01";
const seat = (id, actor, parent, more = {}) => ({ id, kind: "bot", actor, parent, title: `Job ${id}`, areas: [], path: `organization/positions/${id}.md`, ...more });
/** Ada is pos-4; Tex holds pos-9, her assistant's position; Planner and Scribe work for her, nobody holds pos-8, and Rhea is above. */
const SEATS = [
  seat("pos-1", "acct-rhea", null, { kind: "human", handle: "@rhea" }),
  seat("pos-4", ME, "pos-1", { kind: "human", handle: "@ada" }),
  seat("pos-6", "planner", "pos-4"),
  seat("pos-7", "scribe", "pos-4"),
  seat("pos-8", null, "pos-6"),
  seat("pos-9", "tex", "pos-4"),
];
const OWN = "inbox/mail/direct/pos-4--pos-6.md";
const TEXS = "inbox/mail/direct/pos-6--pos-9.md";
const AREA = "areas/fair/mail/fair.md";
const RHEAS = "inbox/mail/direct/pos-1--pos-6.md";
const PEOPLE = "inbox/mail/direct/pos-1--pos-4.md";
const ID = Object.fromEntries([OWN, TEXS, AREA, RHEAS, PEOPLE].map((path, n) => [path, `0199a000-0000-7000-8000-00000000000${n + 1}`]));
const ALL = { sees: () => true, clearance: "team" };
const ask = (minute, topic, more = {}) => line(at(minute, 21), more.from ?? "planner", more.to ?? "role:pos-9", `${topic === null ? "" : `[topic: ${topic}] `}${more.text ?? "Which one?"}`, { kind: "ask", ...more });

function office({ on = true } = {}) {
  const space = workspace({ now: ms(30, 21) });
  seedSeats(space.sql, SEATS);
  const flag = { on };
  preparePositions(space.sql);
  const woken = [];
  setTexInbox(space.sql, () => flag.on, (account) => woken.push(account));
  const mailRows = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact, now: () => space.clock.now });
  const bots = { cards: () => [], cardOf: () => null, cardOfMail: (name) => (["planner", "scribe"].includes(name) ? { props: { belongs_to: "@ada" } } : null) };
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows, facts: workspaceFacts(space.sql, space.objects), areaRoutines: { bots } };
  const told = [];
  mailRows.changes.listen((change) => told.push(change));
  const lines = {};
  const now = () => space.clock.now;
  /** Lines saved into a note and filed as the object files them; the bots each would wake. */
  async function send(path, text, { person = null } = {}) {
    const first = lines[path] === undefined;
    (lines[path] ??= []).push(text);
    await (first ? space.make(ID[path], path, note(lines[path])) : space.put(ID[path], note(lines[path])));
    const event = mail.parseMail(note(lines[path])).events.at(-1);
    return indexPositionLine(space.sql, bots, ID[path], event, { orgCore: { hold: [] }, now: now(), path, person });
  }
  const as = { userId: ME, handles: ["@ada"], audience: "member" };
  const read = (fields, who = as) => serveMailRowAsk(store, { ...who, ...fields }, ALL, { now: now() });
  const owed = obligations(space.sql);
  const row = () => space.all("SELECT * FROM ws_obligations ORDER BY opened_at DESC")[0];
  const inbox = () => read({ ask: "chats", view: "inbox" }).chats;
  const withPlanner = () => inbox().filter((each) => each.with.some(({ id }) => id === "pos-6"));
  const threads = (closed = false) => read({ ask: "threads", chat: "pos-4--pos-6", closed });
  const needsYou = () => read({ ask: "asks" }).you.map((each) => each.topic);
  const texList = () => serveAsksList(store, as, ALL, { now: now() }).you;
  const leave = (id) => serveAsksLeave(store, { ...as, app: "Tex", asks: [id], seen: now(), why: "Yours to pick" }, ALL, { now: now() });
  return { space, store, bots, flag, woken, told, send, read, owed, row, inbox, withPlanner, threads, needsYou, texList, leave };
}

test("an ask to a position Tex holds is Tex's, owed by its person, due in two hours, and wakes no bot", async () => {
  const w = office();
  assert.deepEqual(await w.send(TEXS, ask(1, "Tent")), []);
  const { owed_by, handled_by, via, power, position, due_at } = w.row();
  assert.deepEqual({ owed_by, handled_by, via, power, position, due: due_at - ms(1, 21) }, { owed_by: ME, handled_by: "tex", via: "assistant", power: "mail", position: "pos-9", due: TEX_MAIL_DUE_MS });
  assert.deepEqual(positionAsks(w.space.sql, w.bots, () => true, undefined, { orgCore: { hold: [] }, now: w.space.clock.now }), [], "it is in no bot's queue");
});

test("it is on neither the person's Mail nor their Needs you, and one row stands for each bot", async () => {
  const w = office();
  await w.send(OWN, ask(1, "Stall", { to: "role:pos-4" }));
  await w.send(TEXS, ask(2, "Tent"));
  assert.deepEqual(w.withPlanner().map((each) => [each.chat, each.last_at, each.waiting_on_you, each.unread_count]), [["pos-4--pos-6", ms(1, 21), 1, 0]]);
  assert.deepEqual(w.threads().threads.map((each) => each.topic), ["Stall"]);
  assert.deepEqual(w.needsYou(), ["Stall"]);
  assert.equal(w.read({ ask: "asks" }).counts.you, 1);
  assert.deepEqual(w.read({ ask: "chats", view: "team" }).chats, [], "nor in the team's");
});

test("a bot with mail only to Tex's position is still listed once, with no time", async () => {
  const w = office();
  await w.send(TEXS, ask(2, "Tent"));
  assert.deepEqual(w.withPlanner().map((each) => [each.chat, each.last_at]), [["pos-4--pos-6", null]]);
});

test("Tex finds it on its person's list, marked as its own", async () => {
  const w = office();
  await w.send(OWN, ask(1, "Stall", { to: "role:pos-4" }));
  await w.send(TEXS, ask(2, "Tent"));
  assert.deepEqual(w.texList().map((each) => [each.topic, each.with_tex]).sort(), [["Stall", undefined], ["Tent", true]]);
});

test("Tex's answer clears it for its person, under the mail power, and nothing of it is shown to them", async () => {
  const w = office();
  await w.send(TEXS, ask(2, "Tent"));
  await w.send(TEXS, line(at(3, 21), "tex", "planner", "The blue one.", { re: at(2, 21) }));
  const { receipt } = w.owed.get(w.row().id);
  assert.deepEqual([receipt.by, receipt.for_whom, receipt.power], ["tex", ME, "mail"]);
  assert.deepEqual([w.needsYou(), w.threads(), w.threads(true)].map((each) => each.threads?.length ?? each.found ?? each.length), [0, false, false]);
  assert.deepEqual(w.withPlanner().map((each) => each.last_at), [null]);
});

test("what Tex passes on is the person's at once: once, in their own chat with that bot, and not late", async () => {
  const w = office();
  await w.send(OWN, ask(1, "Stall", { to: "role:pos-4" }));
  await w.send(TEXS, ask(2, "Tent"));
  await w.send(TEXS, ask(3, "Flags"));
  w.told.length = 0;
  const tent = w.texList().find((each) => each.topic === "Tent");
  assert.equal(w.leave(tent.ask).results[0].outcome, "left");
  assert.deepEqual([w.row().handled_by, w.owed.get(w.space.all("SELECT id FROM ws_obligations WHERE opened_at = ?", ms(2, 21))[0].id).via], ["tex", "returned"]);
  assert.deepEqual(w.needsYou().sort(), ["Stall", "Tent"]);
  assert.deepEqual(w.threads().threads.map((each) => each.topic), ["Tent", "Stall"]);
  const [row, ...more] = w.withPlanner();
  assert.deepEqual([more.length, row.chat, row.last_at, row.waiting_on_you, row.overdue], [0, "pos-4--pos-6", ms(2, 21), 2, false]);
  assert.deepEqual(w.told.map((each) => each.what), ["state", "asks"], "their open page hears of it");
  assert.equal(w.texList().find((each) => each.topic === "Tent").with_tex, undefined);
  w.space.clock.now = ms(4, 21) + TEX_MAIL_DUE_MS;
  assert.equal(w.withPlanner()[0].overdue, false, "what Tex still has in the same note is not late for its person");
});

test("what Tex leaves two hours goes to the person once, whether or not Tex is up", async () => {
  const w = office();
  await w.send(OWN, ask(1, "Stall", { to: "role:pos-4" }));
  await w.send(TEXS, ask(2, "Tent"));
  const due = obligationsDue(w.space.sql, { handedBack: (handed) => tellHandedBack(w.store, handed) });
  const late = ms(2, 21) + TEX_MAIL_DUE_MS;
  assert.equal(due.run(late).length, 0, "not a moment before");
  const older = () => owedList(w.space.sql, { actors: [ME, "@ada"], sees: () => true, pathOf: (id) => w.space.rows.byNoteId(id)?.path ?? null, now: w.space.clock.now }).counts.yours.open;
  assert.deepEqual([w.needsYou(), older()], [["Stall"], 0]);
  w.space.clock.now = late + 1;
  w.told.length = 0;
  assert.equal(due.run(late + 1).length, 1);
  assert.equal(due.run(late + 2).length, 0);
  assert.deepEqual([w.needsYou().sort(), older(), w.withPlanner().length, w.withPlanner()[0].overdue], [["Stall", "Tent"], 1, 1, false]);
  assert.deepEqual(w.told.map((each) => each.what), ["state", "asks"]);
});

test("an ask for approval goes straight to the person, and Tex's answer in it is not theirs", async () => {
  const w = office();
  await w.send(TEXS, ask(2, "Spend", { text: "[approval] Buy the tent?" }));
  assert.deepEqual([w.row().handled_by, w.row().via, w.needsYou()], [ME, "returned", ["Spend"]]);
  await w.send(TEXS, line(at(3, 21), "tex", "planner", "Yes.", { re: at(2, 21) }));
  assert.equal(w.row().receipt, null, "attack: Tex's line is no yes of the person's");
  await w.send(TEXS, line(at(4, 21), "@ada", "planner", "Yes.", { re: at(2, 21) }), { person: ME });
  assert.notEqual(w.row().receipt, null);
});

test("a thread handed to the person stays theirs when it is asked again, answered or not", async () => {
  const w = office();
  await w.send(TEXS, ask(2, "Tent"));
  w.leave(w.texList()[0].ask);
  await w.send(TEXS, ask(3, null, { re: at(2, 21), text: "And the poles?" }));
  assert.deepEqual([w.row().handled_by, w.needsYou()], [ME, ["Tent"]]);
  await w.send(TEXS, line(at(4, 21), "@ada", "planner", "Steel.", { re: at(2, 21) }), { person: ME });
  assert.deepEqual(w.threads().threads.map((each) => each.topic), ["Tent"], "their answer does not take it away");
  await w.send(TEXS, ask(5, null, { re: at(2, 21), text: "And the pegs?" }));
  assert.equal(w.row().handled_by, ME);
});

test("asks from before the switch stay with the person", async () => {
  const w = office({ on: false });
  await w.send(TEXS, ask(2, "Tent"));
  assert.equal(w.row(), undefined);
  w.flag.on = true;
  await w.send(TEXS, ask(3, "Flags"));
  assert.deepEqual(w.needsYou(), ["Tent"]);
  assert.deepEqual(w.threads().threads.map((each) => each.topic), ["Tent"]);
  assert.equal(w.withPlanner().length, 1);
});

test("turned off, everything is the person's again, with nothing lost", async () => {
  const w = office();
  await w.send(TEXS, ask(2, "Tent"));
  w.flag.on = false;
  assert.deepEqual(w.needsYou(), ["Tent"]);
  assert.ok(w.inbox().some((each) => each.chat === "pos-6--pos-9"));
});

test("in a note many write in, a thread to Tex's position does not call the person until it is theirs", async () => {
  const w = office();
  await w.send(AREA, ask(2, "Tent", { from: "planner" }));
  await w.send(AREA, line(at(3, 21), "scribe", "planner", "[topic: Paint] Done."));
  assert.ok(!w.inbox().some((each) => each.chat === ID[AREA]));
  w.leave(w.texList()[0].ask);
  assert.ok(w.inbox().some((each) => each.chat === ID[AREA] && each.waiting_on_you === 1));
});

test("attack: another person's Tex writing to that position answers nothing, and nobody else's mail moves", async () => {
  const w = office();
  await w.send(TEXS, ask(2, "Tent"));
  await w.send(TEXS, line(at(3, 21), "tex", "role:pos-9", "Any news?", { re: at(2, 21) }));
  assert.equal(w.row().receipt, null);
  // Rhea is told of her own chats only, by their own keys: the fold is the assisted person's.
  const rhea = sameChats(w.store, { person: "acct-rhea" });
  assert.equal(rhea.of(ID[TEXS], "pos-6--pos-9"), "pos-6--pos-9");
  assert.equal(sameChats(w.store, { person: ME }).of(ID[TEXS], "pos-6--pos-9"), "pos-4--pos-6");
});

test("what the person writes to that position is no ask on themselves, and a comment there still asks them", async () => {
  const w = office();
  await w.send(TEXS, ask(2, "Tent", { from: "@ada" }), { person: ME });
  assert.equal(w.row(), undefined);
  const roles = commentRoles(w.space.sql, { enabled: () => true, routing: () => ({ hold: [] }), userOf: () => ME });
  assert.equal(roles.botFor("role:pos-9"), null);
  assert.ok(roles.ownOf("@ada").works.has("role:pos-9"));
});

test("the switch covers the workspaces it names, and only with positions on", () => {
  assert.equal(texInboxOn({ CONTEXT_ORG_CORE: "on", CONTEXT_TEX_INBOX: "@fair" }, "fair"), true);
  for (const env of [{ CONTEXT_ORG_CORE: "on" }, { CONTEXT_ORG_CORE: "on", CONTEXT_TEX_INBOX: "@other" }, { CONTEXT_TEX_INBOX: "on" }, { CONTEXT_ORG_CORE: "on", CONTEXT_TEX_INBOX: "off" }]) assert.equal(texInboxOn(env, "fair"), false);
});

test("a new ask to it wakes its person's Tex, by account and nothing else; what is the person's wakes nobody", async () => {
  const w = office();
  await w.send(TEXS, ask(1, "Tent"));
  assert.deepEqual(w.woken, [ME]);
  await w.send(TEXS, ask(2, "Spend", { text: "[approval] Buy the tent?" }));
  w.leave(w.texList().find((each) => each.topic === "Tent").ask);
  await w.send(TEXS, ask(3, null, { re: at(1, 21), text: "And the poles?" }));
  await w.send(OWN, ask(4, "Stall", { to: "role:pos-4" }));
  await w.send(AREA, ask(4, "Rota", { from: "scribe", to: "role:pos-8" }));
  assert.equal(w.space.sql.exec("SELECT COUNT(*) AS n FROM ws_position_mail WHERE position = 'pos-8' AND routed = 1").toArray()[0].n, 1, "a vacancy's is routed too, and not to Tex");
  w.flag.on = false;
  await w.send(TEXS, ask(5, "Pegs"));
  assert.deepEqual(w.woken, [ME]);
});

test("an approval they have not opened in an hour wakes their Tex, once, and their list says whether they opened it", async () => {
  const w = office();
  const watch = unopenedApprovals(w.space.sql);
  const opened = (topic) => w.texList().find((each) => each.topic === topic).facts.opened;
  await w.send(TEXS, ask(2, "Spend", { text: "[approval] Buy the tent?" }));
  await w.send(OWN, ask(3, "Stall", { to: "role:pos-4", text: "[approval] Book the stall?" }));
  await w.send(OWN, ask(4, "Seen", { to: "role:pos-4", text: "[approval] Order the pegs?" }));
  await w.send(OWN, ask(5, "Plain", { to: "role:pos-4" }));
  assert.equal(w.space.all("SELECT COUNT(*) AS n FROM ws_unopened_approvals")[0].n, 3, "to Tex's position and to their own, and no plain ask");
  assert.equal(watch.wake(), ms(2, 21) + RAISE_AFTER_MS);
  mailSeen(w.space.sql, { now: () => ms(9, 21) }).mark(ME, w.texList().find((each) => each.topic === "Seen").thread, ms(9, 21));
  assert.deepEqual([opened("Spend"), opened("Stall"), opened("Seen"), opened("Plain")], [false, false, true, undefined]);
  assert.equal(watch.run(ms(2, 21) + RAISE_AFTER_MS - 1), 0, "not before the hour");
  assert.equal(watch.run(ms(9, 21) + RAISE_AFTER_MS), 1);
  assert.deepEqual([w.woken, watch.wake()], [[ME], null], "one wake for both, and none is left to tell again");
  await w.send(TEXS, ask(20, null, { re: at(2, 21), text: "[approval] Still: buy the tent?" }));
  assert.equal(watch.wake(), ms(20, 21) + RAISE_AFTER_MS, "asked again, it waits again");
});

test("their list says what each ask says, and one Tex has does not", async () => {
  const w = office();
  await w.send(OWN, ask(2, "Deposit", { to: "role:pos-4", text: `[approval] The booking ends tonight at 8 PM. Pay it? ${"x".repeat(700)}` }));
  await w.send(TEXS, ask(3, "Booth", { text: "Which booth?" }));
  const [booth, deposit] = ["Booth", "Deposit"].map((topic) => w.texList().find((each) => each.topic === topic));
  assert.match(deposit.facts.asked, /^The booking ends tonight at 8 PM\. Pay it\? x+…$/);
  assert.equal(deposit.facts.asked.length, 600);
  assert.deepEqual([booth.with_tex, "asked" in booth.facts], [true, false]);
});

test("an approval another person asks for is raised like a bot's, and one they write themselves is not", async () => {
  const w = office();
  const watch = unopenedApprovals(w.space.sql);
  await w.send(TEXS, ask(1, "Mine", { from: "@ada", text: "[approval] Buy the tent?" }), { person: ME });
  assert.equal(watch.wake(), null, "their own line to their Tex's position");
  await w.send(PEOPLE, ask(2, "Deposit", { from: "@rhea", to: "role:pos-4", text: "[approval] Pay the deposit?" }), { person: "acct-rhea" });
  assert.equal(watch.wake(), ms(2, 21) + RAISE_AFTER_MS);
  assert.deepEqual([watch.run(ms(2, 21) + RAISE_AFTER_MS), w.woken], [1, [ME]]);
});

test("an approval waits while Tex has mail of its own, and wakes nobody once answered, switched off, or for somebody with no Tex", async () => {
  const w = office();
  const watch = unopenedApprovals(w.space.sql);
  const due = ms(2, 21) + RAISE_AFTER_MS;
  await w.send(TEXS, ask(2, "Spend", { text: "[approval] Buy the tent?" }));
  await w.send(RHEAS, ask(2, "Rent", { to: "role:pos-1", text: "[approval] Pay the rent?" }));
  assert.equal(w.space.all("SELECT COUNT(*) AS n FROM ws_unopened_approvals")[0].n, 1, "nobody else's approval is kept");
  await w.send(TEXS, ask(3, "Tent"));
  assert.deepEqual([watch.run(due), watch.wake()], [0, due + BUSY_MS]);
  w.leave(w.texList().find((each) => each.topic === "Tent").ask);
  w.woken.length = 0;
  w.flag.on = false;
  assert.deepEqual([watch.run(due + BUSY_MS), watch.wake(), w.woken], [0, null, []], "switched off");
  w.flag.on = true;
  await w.send(TEXS, ask(6, "Pole", { text: "[approval] Buy a pole?" }));
  await w.send(TEXS, line(at(7, 21), "@ada", "planner", "Yes.", { re: at(6, 21) }), { person: ME });
  assert.deepEqual([watch.run(ms(7, 21) + RAISE_AFTER_MS), w.woken], [0, []], "answered");
});

test("the wake carries an account id, and a Tex that is away or refuses never fails the save", async () => {
  const calls = [];
  const works = [];
  const wake = (asksWaiting) => texWake({ TEXTING: { asksWaiting } }, (work) => works.push(work))(ME);
  wake(async (call) => (calls.push(call), { taken: true }));
  wake(() => { throw new Error("away"); });
  texWake({}, (work) => works.push(work))(ME);
  await Promise.all(works);
  assert.deepEqual([calls, works.length], [[{ userId: ME }], 2]);
});

/** `w`, with an answered ask to pos-9 from when a bot of `owner`'s held it; Tex holds it now. */
async function afterBot(owner) {
  const w = office();
  w.bots.cardOfMail = () => ({ props: { belongs_to: owner } });
  seedSeats(w.space.sql, SEATS.map((each) => (each.id === "pos-9" ? { ...each, actor: "courier" } : each)));
  assert.deepEqual(await w.send(TEXS, ask(1, "Tent")), ["courier"]);
  await w.send(TEXS, line(at(2, 21), "courier", "planner", "The blue one.", { re: at(1, 21) }));
  seedSeats(w.space.sql, SEATS);
  await w.send(TEXS, ask(3, null, { re: at(1, 21), text: "And the poles?" }));
  return w;
}

test("a new ask in a thread a bot of its person's began, before Tex held the position, is Tex's", async () => {
  const w = await afterBot("@ada");
  assert.deepEqual(w.woken, [ME]);
  assert.deepEqual([w.row().owed_by, w.row().handled_by, w.needsYou()], [ME, "tex", []]);
  assert.deepEqual(w.texList().map((each) => [each.topic, each.with_tex]), [["Tent", true]]);
  await w.send(TEXS, line(at(4, 21), "tex", "planner", "Steel.", { re: at(1, 21) }));
  assert.equal(w.owed.get(w.row().id).receipt.by, "tex");
});

test("attack: a thread somebody else's bot began in that position does not become Tex's", async () => {
  const w = await afterBot("@eve");
  assert.deepEqual([w.woken, w.space.all("SELECT handled_by FROM ws_obligations").map((each) => each.handled_by)], [[], ["courier"]]);
});
