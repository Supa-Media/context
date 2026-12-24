// An ask still owed is never dropped when its thread is archived, whoever else wrote in the thread, whoever it was
// handed to, and whatever could not be read (`src/workspaceStore/askThread.js`). Over the real queue, ask states, mail
// watch, handover sweep, alarm, mail rows and archive plan. Made-up mail only.
//
// Sabotage: let anyone's line answer an ask → "only another bot answered" fails; judge a handed-over ask by its state
// row alone (`askStates.js`) → "clock anew" fails; drop `wholeNote` → "too large" and "behind the note"
// fail; take the first line of that sender and time → "same millisecond" fails; drop `tidy` from the alarm
// (`areaRoutines.js` `run`) → the alarm test fails.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/texShared/mail.cjs";
import { addToCopy, planArchive } from "../src/mail/archive.js";
import { areaRoutinesWatch } from "../src/workspaceStore/areaRoutines.js";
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
  space.objects.get = () => assert.fail("read whole, it could take the object's memory");
  assert.equal(space.all("SELECT * FROM ws_mail_threads WHERE archived IS NULL").length, 0, "no row for the live thread");
  assert.equal(check().length, 1);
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
