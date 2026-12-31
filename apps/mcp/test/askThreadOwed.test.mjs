// An ask still owed is never dropped when its thread is archived, whoever else wrote in the thread, whoever it was
// handed to, and whatever could not be read (`src/workspaceStore/askThread.js`). Over the real queue, ask states, mail
// watch, handover sweep, alarm, mail rows and archive plan. Made-up mail only.
//
// Sabotage: let anyone's line answer an ask → "only another bot answered" fails; let any line of the bot's own answer
// every ask it owes → "stays owed after" fails; judge a handed-over ask by its state
// row alone (`askStates.js`) → "clock anew" fails; drop `wholeNote` → "too large" and "behind the note"
// fail; take the first line of that sender and time → "same millisecond" fails; drop `tidy` from the alarm
// (`routineClock.js` `run`) → the alarm test fails.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/texShared/mail.cjs";
import { addToCopy, planArchive } from "../src/mail/archive.js";
import { areaRoutinesWatch } from "../src/workspaceStore/routinesWatch.js";
import { lateAnswers } from "../src/workspaceStore/asks/answerBy.js";
import { askStates, withAskStates } from "../src/workspaceStore/askStates.js";
import { botHandover } from "../src/workspaceStore/botHandover.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { at, line, ms, note, workspace } from "./mailRowsFixture.mjs";

const LIVE = "areas/finance/mail/lead.md";
const COPY = `archive/mail-2026-12/${LIVE}`;
const THREAD = mail.threadIdOf(at(0));
const LATER = ms(0, 30);
const ASK = line(at(0), "lead", "builder", "[topic: Totals] Can you fix it?", { kind: "ask" });
const DONE = line(at(5), "builder", "lead", "Done.", { re: at(0) });

async function world(lines, asks = []) {
  const space = workspace();
  await space.make("n1", LIVE, note(lines));
  space.mail.run();
  const now = () => space.clock.now;
  const deps = { rows: space.rows, objects: space.objects, now };
  obligations(space.sql);
  const states = askStates(space.sql, deps);
  const inbox = withAskStates(botInbox(space.sql, deps), states, space.sql, deps);
  const ask = (more) => inbox.add({ bot: "builder", noteId: "n1", note: LIVE, kind: "mail", from: "lead", ask: true, addressed: "one", thread: THREAD, ...more });
  for (const each of asks) ask(each);
  space.clock.now = LATER;
  const check = (bot = "builder") => inbox.check(bot, () => true, LATER, true);
  const state = (bot = "builder") => space.all("SELECT * FROM ws_ask_states WHERE bot = ?", bot)[0];
  return { space, states, inbox, ask, check, state };
}

/** The archive's own plan, saved as `archiveOne` saves it: the copy first, then the live note without those lines. */
async function archive(space, copyPath = COPY) {
  const plan = planArchive(space.text("n1"), { now: LATER });
  assert.equal(plan.closedArchived, 1);
  await space.make("copy", copyPath, addToCopy(null, plan.lines, LIVE).text);
  await space.put("n1", plan.text);
}

/** The area's mail as it arrives, watched by the real mail watch: builder holds the area, so every line queues for it. */
async function watched(lines) {
  const w = await world([]);
  const { space, inbox } = w;
  const about = "areas/finance/about.md";
  const facts = { props: ({ paths }) => ({ served: true, props: paths.filter((path) => path === about).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: { owner: "Builder" } }) })) }) };
  const routines = { inbox, recordMail() {}, budget: () => null, spent: () => false, areaOfRoutine: () => null, areasRoot: () => "areas" };
  const watch = botMailWatch(space.sql, { rows: space.rows, objects: space.objects, facts, tell: () => null, routines, defer: () => {}, now: () => space.clock.now });
  space.clock.now = ms(0);
  for (let count = 1; count <= lines.length; count += 1) {
    space.clock.now = ms(count);
    await space.put("n1", note(lines.slice(0, count)));
    watch.noted("notes/n1.md", { created: false, changed: true });
    watch.drain();
  }
  space.clock.now = LATER;
  return w;
}

const OTHERS = {
  "a second ask": [ASK, line(at(1), "lead", "worker", "And can you check it?", { re: at(0), kind: "ask" }), line(at(2), "worker", "lead", "Checked.", { re: at(0) })],
  "a comment and a word from the asker": [ASK, line(at(1), "worker", "lead", "I saw this.", { re: at(0) }), line(at(2), "lead", "everyone", "Noted.", { re: at(0) })],
  "a close by nobody, the newest line the ask to the other": [ASK, line(at(1), "lead", "worker", "And you?", { re: at(0), kind: "ask" }), line(at(2), "worker", "everyone", "Yes.", { re: at(0) })],
};
for (const [name, lines] of Object.entries(OTHERS)) {
  test(`an ask stays when only another bot answered in its thread: ${name}`, async () => {
    const { space, states, check, state } = await watched(lines);
    assert.equal(space.all("SELECT * FROM ws_bot_asks WHERE bot = 'builder'").length, 1);
    if (space.threads("n1")[0].closes_at === null) {
      // Still waiting on somebody, so only its copy exists: the live note lost it.
      await space.make("copy", COPY, note(lines));
      await space.put("n1", note([]));
    } else await archive(space);
    assert.equal(check().length, 1);
    states.run(LATER);
    assert.equal(state().done_at, null);
  });
}

test("the same thread ends for the bot once it answered too", async () => {
  const lines = [ASK, line(at(1), "builder", "lead", "Fixed.", { re: at(0) }), line(at(2), "lead", "worker", "And can you check it?", { re: at(0), kind: "ask" }), line(at(3), "worker", "lead", "Checked.", { re: at(0) })];
  const { space, states, check, state } = await watched(lines);
  assert.equal(space.all("SELECT * FROM ws_bot_asks WHERE bot = 'builder'").length, 1, "worker's line queued after builder's own");
  await archive(space);
  assert.deepEqual(check(), []);
  states.run(LATER);
  assert.equal(state().done_by, "archived");
});

const OPENED = line(at(0), "builder", "lead", "[topic: Totals] Can you review it?", { kind: "ask" });
const WORK = line(at(1), "lead", "builder", "Please fix the totals first.", { re: at(0), kind: "ask" });
const WHICH = line(at(2), "builder", "lead", "Which list?", { re: at(0), kind: "ask" });
const SECOND = line(at(3), "lead", "builder", "The second one.", { re: at(0) });
/** Workhorse's thread (review of 98f5f7e8): lead opens it, and a second bot's part is what lets it close. */
const HELPED = (...more) => [
  ASK,
  line(at(1), "builder", "lead", "Which list?", { re: at(0), kind: "ask" }),
  line(at(2), "lead", "builder", "List B.", { re: at(0) }),
  ...more,
  line(at(4), "lead", "worker", "Can you check the totals after?", { re: at(0), kind: "ask" }),
  line(at(5), "worker", "lead", "Checked.", { re: at(0) }),
];
for (const [name, lines] of Object.entries({ "": HELPED(), " and an ack": HELPED(line(at(3), "builder", "lead", "On it.", { re: at(0), kind: "ack" })) })) {
  test(`an ask stays after a question back${name}, when another bot's answer closes the thread`, async () => {
    const { space, states, check, state } = await watched(lines);
    assert.equal(space.all("SELECT * FROM ws_bot_asks WHERE bot = 'builder'").length, 1);
    await archive(space);
    assert.equal(check().length, 1);
    states.run(LATER);
    assert.equal(state().done_at, null);
  });
}

/** Asks nobody for anything, so the work lead then asks for is the one thing owed. */
const TOLD = line(at(0), "builder", "everyone", "[topic: Totals] On the totals today.");
/** What builder wrote after lead asked it for work, none of it an answer to lead, and what was said after that. */
const NOT_ANSWERS = {
  "a question back to the asker": [WORK, WHICH, SECOND],
  "a question back, then an ack": [WORK, WHICH, SECOND, line(at(4), "builder", "lead", "On it.", { re: at(0), kind: "ack" })],
  "a question to everyone": [WORK, line(at(2), "builder", "everyone", "Which list?", { re: at(0), kind: "ask" })],
  "a question to another bot": [WORK, line(at(2), "builder", "worker", "Which list is it?", { re: at(0), kind: "ask" }), line(at(3), "worker", "builder", "The second one.", { re: at(0) })],
  "a plain line to another bot": [WORK, line(at(2), "builder", "worker", "Lead wants the totals fixed.", { re: at(0) }), line(at(3), "worker", "builder", "Good.", { re: at(0) })],
  "an answer to a second asker": [WORK, line(at(2), "ada", "builder", "And is it live?", { re: at(0), kind: "ask" }), line(at(3), "builder", "ada", "Not yet.", { re: at(0) }), line(at(4), "ada", "everyone", "Thanks.", { re: at(0) })],
  "one line to everyone, with two askers": [WORK, line(at(2), "ada", "builder", "And is it live?", { re: at(0), kind: "ask" }), line(at(3), "builder", "everyone", "It is live.", { re: at(0) })],
};
for (const [name, after] of Object.entries(NOT_ANSWERS)) {
  test(`work asked of a bot stays owed after ${name}`, async () => {
    // A question back closes only the thread lead's answer ends, the one builder opened to lead (Torvalds' lines).
    const lines = [after.includes(WHICH) ? OPENED : TOLD, ...after];
    const { space, ask, states, check, state } = await watched(lines);
    // The bot's own line took its entry off the live queue; a later line to it, here sent again on a join, puts it back.
    if (space.all("SELECT * FROM ws_bot_asks WHERE bot = 'builder'").length === 0) ask({ at: ms(9) });
    await archive(space);
    assert.equal(check().length, 1);
    states.run(LATER);
    assert.equal(state().done_at, null);
  });
}

test("the same work clears once the bot answers it, or anyone closes the thread", async () => {
  const fixed = await watched([OPENED, WORK, WHICH, SECOND, line(at(4), "builder", "lead", "Fixed.", { re: at(0) })]);
  assert.deepEqual(fixed.check(), []);
  fixed.states.run(LATER);
  assert.equal(fixed.state().done_by, "thread");
  // An entry the live queue still held is judged by the thread alone.
  for (const end of [line(at(4), "builder", "everyone", "Fixed.", { re: at(0) }), line(at(4), "lead", "everyone", "No longer needed.", { re: at(0), kind: "close" })]) {
    const { space, states, check, state } = await world([OPENED, WORK, WHICH, SECOND, end], [{ at: ms(3) }]);
    await archive(space);
    assert.deepEqual(check(), []);
    states.run(LATER);
    assert.equal(state().done_by, "archived");
  }
});

test("an ask made after a close is owed", async () => {
  const lines = [OPENED, line(at(1), "lead", "everyone", "Reviewed.", { re: at(0), kind: "close" }), line(at(2), "lead", "builder", "One more: fix the totals.", { re: at(0), kind: "ask" }), line(at(3), "builder", "lead", "Which list?", { re: at(0), kind: "ask" }), line(at(4), "lead", "builder", "The second one.", { re: at(0) })];
  const { space, check } = await world(lines, [{ at: ms(4) }]);
  await archive(space);
  assert.equal(check().length, 1);
});

const REVIEWED = line(at(1), "lead", "builder", "Reviewed.", { re: at(0) });

test("an ask stays while its thread is still open in its archive copy, though nobody owes an answer there", async () => {
  // Waiting on lead to read the result, as threads read it: the copy says it was never finished.
  const lines = [OPENED, REVIEWED, line(at(2), "lead", "builder", "Fix the totals.", { re: at(0), kind: "ask" }), line(at(3), "builder", "lead", "Fixed.", { re: at(0) })];
  const { space, check } = await world(lines, [{ at: ms(2) }]);
  await space.make("copy", COPY, note(lines));
  await space.put("n1", note([]));
  assert.equal(space.threads("n1")[0].reason, "archived");
  assert.equal(check().length, 1);
});

test("in another live note, an owed ask follows its quiet thread, and a finished one ends with it", async () => {
  const PAIR = "inbox/mail/direct/bot-builder--bot-lead.md";
  for (const [lines, notes] of [[[OPENED, WORK, WHICH, SECOND], [PAIR]], [[OPENED, REVIEWED], []]]) {
    const last = lines.length - 1;
    const { space, check } = await world(lines, [{ at: ms(last) }]);
    await space.make("n2", PAIR, note(lines));
    await space.put("n1", note([]));
    const [thread] = space.threads("n2");
    assert.equal(thread.state === "answered" && thread.closes_at < LATER, true, "quiet long enough to read as closed");
    assert.deepEqual(check().map((item) => item.note), notes);
  }
});

test("a finished ask goes whatever was said to a position or to everyone, and the queue's log says so", async () => {
  const lines = [OPENED, line(at(1), "builder", "role:pos-3", "Can you look too?", { re: at(0), kind: "ask" }), line(at(2), "builder", "lead", "And you?", { re: at(0) }), line(at(3), "lead", "builder", "Reviewed.", { re: at(0) }), line(at(4), "builder", "everyone", "Thanks all.", { re: at(0) }), line(at(5), "ada", "ada", "Note to self.", { re: at(0) })];
  const { space, check } = await world(lines, [{ at: ms(3) }]);
  await archive(space);
  assert.deepEqual(check(), []);
  const [logged] = space.all("SELECT * FROM ws_obligation_events WHERE event = 'cleared'");
  assert.deepEqual([logged?.by, logged?.outcome], ["thread", "closed"]);
  assert.equal(space.all("SELECT * FROM ws_bot_events WHERE bot = 'builder' AND event = 'closed'").length, 1);
});

test("an ask stays while its note's rows are marked failed", async () => {
  const { space, check } = await world([ASK, DONE], [{ at: ms(0) }]);
  await archive(space);
  space.sql.exec("INSERT INTO ws_mail_fill (name, value) VALUES ('failed:n1', '1')");
  assert.equal(check().length, 1);
  space.sql.exec("DELETE FROM ws_mail_fill WHERE name = 'failed:n1'");
  assert.deepEqual(check(), []);
});

test("two asks in the same millisecond that could both be the bot's are never taken for each other", async () => {
  const others = { words: line(at(0), "lead", "builder", "[topic: Other] Is it live?", { kind: "ask" }), reader: line(at(0), "lead", "other", "[topic: Totals] Can you fix it?", { kind: "ask" }) };
  for (const [name, other] of Object.entries(others)) {
    const { space, check } = await world([ASK], [{ at: ms(0) }]);
    space.sql.exec("UPDATE ws_bot_asks SET handed_from = 'other'");
    // The ask's own copy names no live note, so only its line could say which of the two it is.
    await space.put("n1", note([]));
    await space.make("n2", "areas/other/mail/lead.md", note([other]));
    await space.make("copy", "archive/mail-2026-12/areas/old/mail/lead.md", note([ASK]));
    assert.deepEqual(check().map((item) => item.note), [LIVE], name);
  }
});

test("an owed ask is not judged by an older thread of its note with the same short id", async () => {
  // A real clash: both openers read as one short id, and in one text the parser gives the later one another.
  const later = "2026-12-20T09:21:22.045Z";
  assert.equal(mail.threadIdOf(later), THREAD);
  const { space, ask, check, states, state } = await world([ASK, DONE]);
  await space.make("copy", COPY, note([ASK, DONE]));
  const owed = line(later, "lead", "builder", "[topic: Release] Can you ship it?", { kind: "ask" });
  await space.put("n1", note([owed]));
  ask({ at: Date.parse(later) });
  assert.equal(check().length, 1);
  await space.put("copy", note([ASK, DONE, owed]));
  await space.put("n1", note([]));
  assert.equal(check().length, 1);
  states.run(LATER);
  assert.equal(state().done_at, null);
});

test("a note that can't be read keeps its own asks, and fails neither the check-in nor the alarm", async () => {
  const { space, inbox, states, check, state } = await world([ASK, DONE], [{ at: ms(0) }]);
  await space.make("n2", "areas/other/mail/lead.md", note([ASK, DONE, line(at(0, 29), "ada", "worker", "[topic: Other] Still here?", { kind: "ask" })]));
  inbox.add({ bot: "builder", noteId: "n2", note: "areas/other/mail/lead.md", kind: "mail", from: "lead", at: ms(0), ask: true, addressed: "one", thread: THREAD });
  await archive(space);
  const plan = planArchive(space.text("n2"), { now: LATER });
  await space.make("copy2", "archive/mail-2026-12/areas/other/mail/lead.md", addToCopy(null, plan.lines, "areas/other/mail/lead.md").text);
  await space.put("n2", plan.text);
  const { get } = space.objects;
  space.objects.get = (key, ...rest) => { if (key === "notes/n1.md") throw new Error("storage"); return get(key, ...rest); };
  assert.deepEqual(check().map((item) => item.note), [LIVE], "only the entry of the note that failed");
  states.run(LATER);
  assert.equal(state().done_at, null);
  space.objects.get = get;
  assert.deepEqual(check(), [], "read again, it clears");
});

/** `other` owes lead an answer in finance's mail, and the real sweep hands it to `backup`, who holds finance now. */
async function handedOver(answer, copyPath = COPY) {
  const lines = [line(at(0), "other", "lead", "[topic: Totals] Can you push it?", { kind: "ask" }), answer, line(at(6), "other", "lead", "Ok.", { re: at(0), kind: "ack" })];
  const w = await world(lines, [{ bot: "other", at: ms(5), seat: "areas/finance" }]);
  const cards = ["other", "backup"].map((name) => ({ path: `bots/sam/${name}/about.md`, folder: `bots/sam/${name}`, mail: name, props: { holder: name, belongs_to: "@sam", owner: "@sam", kind: "agent" } }));
  const bots = { cards: () => cards, cardOfMail: (name) => cards.find((card) => card.mail === name) ?? null, mailOf: (holder) => holder.toLowerCase(), seatOf: () => null };
  const facts = { props: () => ({ props: [{ path: "areas/finance/about.md", sealed: false, props: JSON.stringify({ properties: { owner: "Backup" } }) }] }) };
  assert.equal(botHandover(w.space.sql, { inbox: w.inbox, bots, facts, now: () => w.space.clock.now }).sweep(ms(0, 21)).handed, 1);
  w.states.settle(null, {}, ms(0, 21));
  assert.equal(w.state("backup").done_at, null);
  await archive(w.space, copyPath);
  return w;
}

test("a handed-over ask still owed is not marked done, and still escalates", async () => {
  const { states, check, state, space } = await handedOver(line(at(5), "lead", "other", "Which list?", { re: at(0), kind: "ask" }));
  const { escalated_at: before } = state("backup");
  assert.equal(before, null);
  states.run(LATER);
  assert.equal(state("backup").done_by, null);
  assert.notEqual(state("backup").escalated_at, null, "unseen past its limit, it escalates as any other");
  const [item] = check("backup");
  assert.deepEqual([item.thread, item.handedFrom, item.state === "done"], [THREAD, "other", false]);
  assert.equal(space.all("SELECT * FROM ws_bot_asks").length, 1);
});

test("a handed-over ask whose thread finished goes, by the queue's reading and the state's alike", async () => {
  const { states, check, state } = await handedOver(line(at(5), "lead", "other", "Passed on.", { re: at(0) }));
  states.run(LATER);
  assert.equal(state("backup").done_by, "archived");
  assert.deepEqual(check("backup"), []);
});

test("a handed-over ask is found by its line though the handover started its state's clock anew", async () => {
  const answer = line(at(5), "lead", "other", "Passed on.", { re: at(0) });
  // Its thread went on in another note: its state is not done, even read before the queue has followed it there.
  const live = await handedOver(answer);
  await live.space.make("n2", "inbox/mail/direct/bot-lead--bot-other.md", note([line(at(0), "other", "lead", "[topic: Totals] Can you push it?", { kind: "ask" }), answer, line(at(0, 29), "lead", "other", "One more thing?", { re: at(0), kind: "ask" })]));
  live.states.settle(null, {}, LATER);
  assert.equal(live.state("backup").done_at, null);
  assert.deepEqual(live.check("backup").map((item) => item.note), ["inbox/mail/direct/bot-lead--bot-other.md"]);
  // Archived before its folder was renamed: found by the line, which names the bot it was handed from.
  const renamed = await handedOver(line(at(5), "lead", "other", "Passed on.", { re: at(0) }), "archive/mail-2026-12/areas/old/mail/lead.md");
  renamed.states.settle(null, {}, LATER);
  assert.equal(renamed.state("backup").done_by, "archived");
  assert.deepEqual(renamed.check("backup"), []);
});

test("an open ask in a live note too large for the rows stays", async () => {
  const lines = [ASK, DONE];
  const { space, ask, check, states, state } = await world(lines, [{ at: ms(0) }]);
  await space.make("copy", COPY, note(lines));
  await space.put("n1", note([...lines, line(at(0, 29), "lead", "builder", "Not fixed. Look again?", { re: at(0), kind: "ask" })], "x".repeat(8 * 1024 * 1024 + 10)));
  ask({ at: ms(0, 29) });
  const read = [];
  const { get } = space.objects;
  space.objects.get = (key, ...rest) => (read.push(key), get(key, ...rest));
  assert.equal(space.all("SELECT * FROM ws_mail_threads WHERE archived IS NULL").length, 0, "no row for the live thread");
  assert.equal(check().length, 1);
  assert.deepEqual(read, [], "read whole, it could take the object's memory");
  states.run(LATER);
  assert.equal(state().done_at, null);
});

test("an ask stays while its note's rows, or the copy's, are behind the note", async () => {
  const other = line(at(0, 29), "ada", "worker", "[topic: Other] Still here?", { kind: "ask" });
  for (const behind of ["n1", "copy"]) {
    const { space, check } = await world([ASK, DONE, other], [{ at: ms(0) }]);
    await archive(space);
    const [{ etag }] = space.all("SELECT etag FROM objects WHERE key = ?", `notes/${behind}.md`);
    const stored = (value) => space.sql.exec("UPDATE objects SET etag = ? WHERE key = ?", value, `notes/${behind}.md`);
    // A version of the note its rows were never made from.
    stored("newer");
    assert.equal(check().length, 1, behind);
    stored(etag);
    assert.deepEqual(check(), [], `${behind} read again`);
  }
});

test("a line of another note in the same millisecond never takes the ask", async () => {
  const other = line(at(0), "lead", "worker", "[topic: Totals] Can you fix it?", { kind: "ask" });
  // With the ask's own thread in its archive copy, then in one that names no live note, then nowhere at all.
  for (const copyPath of [COPY, "archive/mail-2026-12/areas/old/mail/lead.md", null]) {
    const { space, check, state } = await world([ASK], [{ at: ms(0) }]);
    await space.make("n2", "areas/other/mail/worker.md", note([other]));
    if (copyPath !== null) await space.make("copy", copyPath, note([ASK]));
    await space.put("n1", note([]));
    assert.deepEqual(check().map((item) => item.note), [LIVE], String(copyPath));
    assert.equal(state().note_id, "n1");
  }
});

test("an ask sent again on a join is not taken by another note's line of that moment", async () => {
  // Kept by the time it was sent again (`botMail.js` `redeliver`), which is no line's time in its own thread.
  const { space, check } = await world([ASK], [{ at: ms(5) }]);
  await space.make("n2", "areas/other/mail/worker.md", note([line(at(0), "lead", "worker", "[topic: Totals] Can you fix it?", { kind: "ask" }), line(at(5), "lead", "builder", "And you?", { re: at(0), kind: "ask" })]));
  await space.make("copy", COPY, note([ASK]));
  await space.put("n1", note([]));
  assert.deepEqual(check().map((item) => item.note), [LIVE]);
});

test("the object's alarm alone clears a finished ask from its bot's queue", async () => {
  const space = workspace();
  await space.make("n1", LIVE, note([ASK, DONE]));
  space.mail.run();
  const routines = areaRoutinesWatch(space.sql, { rows: space.rows, objects: space.objects, facts: { props: () => ({ served: true, props: [] }) }, findAreasRoot: () => "areas", tell: () => null, defer: (work) => work(), now: () => space.clock.now });
  const add = (bot, from, when) => routines.inbox.add({ bot, noteId: "n1", note: LIVE, kind: "mail", from, at: when, ask: true, addressed: "one", thread: THREAD });
  add("lead", "builder", ms(5));
  space.clock.now = LATER;
  routines.run();
  assert.equal(space.all("SELECT * FROM ws_bot_asks").length, 1, "still in its note");
  await archive(space);
  routines.run();
  assert.equal(space.all("SELECT * FROM ws_bot_asks").length, 0, "with no bot checking in");
  assert.equal(space.all("SELECT * FROM ws_ask_states")[0].done_by, "archived");
});

test("an ask with a due time keeps it where its thread went, and leaves the asker's late list when it ends", async () => {
  const PAIR = "inbox/mail/direct/bot-builder--bot-lead.md";
  const DUE = ms(30);
  const late = (space) => lateAnswers({ sql: space.sql, rows: space.rows }, "lead", () => true, LATER).map((each) => [each.bot, each.note, each.dueAt]);
  const open = ({ sql }) => obligations(sql).open({ source: "mail", noteId: "n1", thread: THREAD, owedBy: "builder", at: ms(0), due: DUE });
  const moved = await world([ASK], [{ at: ms(0) }]);
  open(moved.space);
  assert.deepEqual(late(moved.space), [["builder", LIVE, DUE]]);
  await moved.space.make("n2", PAIR, note([ASK]));
  await moved.space.put("n1", note([]));
  assert.deepEqual(moved.check().map((item) => [item.note, item.due]), [[PAIR, DUE]]);
  assert.deepEqual(late(moved.space), [["builder", PAIR, DUE]]);
  const owed = await world([OPENED, WORK, WHICH, SECOND], [{ at: ms(3) }]);
  open(owed.space);
  await archive(owed.space);
  assert.deepEqual(owed.check().map((item) => [item.note, item.due]), [[LIVE, DUE]], "archived, and still owed");
  assert.deepEqual(late(owed.space).length, 1);
  // Ended with its obligation never receipted, as one from before the queue heard of its answer.
  const ended = await world([ASK, DONE], [{ at: ms(0) }]);
  open(ended.space);
  await archive(ended.space);
  assert.deepEqual(ended.check(), []);
  assert.deepEqual(late(ended.space), []);
});
