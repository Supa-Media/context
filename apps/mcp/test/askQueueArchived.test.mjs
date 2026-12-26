// What waits in a bot's own queue follows its thread out of the note (`src/workspaceStore/botInbox.js` `tidy`,
// `askThread.js`), and a blocker its bot recorded holds in the check the work list reads (`askStates.js` `check`). Over
// the real queue, ask states, mail rows and archive plan. Made-up mail only.
//
// Sabotage: drop `tidy` from `list` → "ended and was archived" fails; drop the search by the ask's line (`lineOf`) → the
// renamed folder and the moved thread fail; drop `unanswered` → "still owed" fails; drop `rowsReady` → "not read yet"
// fails; let the ask's state replace "blocked" → the blocker test fails; look only at the row's exact time, or past
// `CLOCK_BEHIND_MS` → "queue's clock was behind" fails; take the first of several lines → "several lines" fails.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/texShared/mail.cjs";
import { addToCopy, planArchive } from "../src/mail/archive.js";
import { askStates, withAskStates } from "../src/workspaceStore/askStates.js";
import { CLOCK_BEHIND_MS } from "../src/workspaceStore/askThread.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { workList } from "../src/orient/workList.js";
import { at, line, ms, note, workspace } from "./mailRowsFixture.mjs";

const LIVE = "areas/mail/builder.md";
const COPY = `archive/mail-2026-12/${LIVE}`;
const PAIR = "inbox/mail/direct/bot-builder--bot-lead.md";
const THREAD = mail.threadIdOf(at(0));
const HOUR = 3_600_000;
const LATER = ms(0, 30);
/** builder asks, lead answers builder: the answer waits in builder's queue, an ack accepts it, and the thread goes quiet. */
const ASK = line(at(0), "builder", "lead", "[topic: Allowlist] Can you push it?", { kind: "ask" });
const ANSWER = line(at(5), "lead", "builder", "Passed on.", { re: at(0) });
const ACK = line(at(6), "builder", "lead", "Thanks.", { re: at(0), kind: "ack" });
const FINISHED = [ASK, ANSWER, ACK];
const OPEN = line(at(5), "lead", "builder", "[topic: Release] Can you ship it?", { kind: "ask" });
const OPEN_THREAD = mail.threadIdOf(at(5));

/** `lines` in builder's note, and lead's line at minute 5 waiting for builder, acked. */
async function queued(lines, { thread = THREAD, filled = true, behind = 0 } = {}) {
  const space = workspace();
  await space.make("n1", LIVE, note(lines));
  if (filled) space.mail.run();
  const now = () => space.clock.now;
  obligations(space.sql);
  const states = askStates(space.sql, { rows: space.rows, objects: space.objects, now });
  const inbox = withAskStates(botInbox(space.sql, { rows: space.rows, objects: space.objects, now }), states, space.sql, { rows: space.rows, objects: space.objects, now });
  // With its clock `behind`, the queue keeps its own, earlier time.
  if (behind > 0) space.clock.now = ms(5) - behind;
  inbox.add({ bot: "builder", noteId: "n1", note: LIVE, kind: "mail", from: "lead", at: ms(5), ask: true, addressed: "one", thread });
  states.accepted("builder", { noteId: "n1", note: LIVE }, thread, ms(6));
  const check = (when = LATER) => inbox.check("builder", () => true, when, true);
  const tasks = async (when) => JSON.parse((await workList("builder", { items: check(when), cursor: 1 }, { managed: true })).content[0].text).tasks;
  const state = () => space.all("SELECT * FROM ws_ask_states WHERE bot = 'builder'")[0];
  assert.deepEqual(check(ms(7)).map((item) => [item.thread, item.state]), [[thread, "accepted"]]);
  space.clock.now = LATER;
  return { space, states, inbox, check, tasks, state };
}

/** The archive's own plan, saved as `archiveOne` saves it: the copy first, then the live note without those lines. */
async function archive(space, copyPath = COPY) {
  const plan = planArchive(space.text("n1"), { now: LATER });
  assert.equal(plan.closedArchived, 1);
  await space.make("copy", copyPath, addToCopy(null, plan.lines, LIVE).text);
  await space.put("n1", plan.text);
}

test("a queued answer whose thread ended and was archived leaves the bot's queue and work list", async () => {
  const { space, states, check, tasks, state } = await queued(FINISHED);
  assert.equal((await tasks()).length, 1, "ended, still in its note");
  await archive(space);
  assert.deepEqual(await tasks(), []);
  assert.deepEqual(check(), []);
  assert.equal(space.all("SELECT * FROM ws_bot_asks").length, 0);
  assert.deepEqual(states.run(LATER).dead, [], "never read as dropped unanswered");
  assert.equal(state().done_by, "archived");
});

test("one archived before its folder was renamed goes too, though its copy names no live note", async () => {
  const { space, states, check, state } = await queued(FINISHED);
  space.place("n1", `organization/${LIVE}`);
  await archive(space);
  assert.equal(space.threads("n1").length, 0);
  assert.equal(space.threads("copy")[0].archived, "copy");
  assert.deepEqual(check(), []);
  states.run(LATER);
  assert.equal(state().done_by, "archived");
});

test("one kept while the queue's clock was behind the line's goes too, within the limit", async () => {
  for (const [behind, left] of [[143, 0], [CLOCK_BEHIND_MS, 0], [CLOCK_BEHIND_MS + 1, 1]]) {
    const { space, states, check, state } = await queued(FINISHED, { behind });
    assert.equal(space.all("SELECT at FROM ws_bot_asks")[0].at, ms(5) - behind);
    space.place("n1", `organization/${LIVE}`);
    await archive(space);
    assert.equal(check().length, left, `${behind} ms behind`);
    states.run(LATER);
    assert.equal(state().done_by ?? null, left === 0 ? "archived" : null, `${behind} ms behind`);
  }
});

test("a clock behind drops nothing that is owed, nor one that several lines could be", async () => {
  const back = await queued([ASK, line(at(5), "lead", "builder", "Which list?", { re: at(0), kind: "ask" }), ACK], { behind: 143 });
  back.space.place("n1", `organization/${LIVE}`);
  await archive(back.space);
  assert.equal(back.check().length, 1, "still owed");
  const soon = new Date(ms(5) + 500).toISOString();
  const two = await queued([ASK, ANSWER, line(soon, "lead", "builder", "And logged.", { re: at(0), kind: "ack" }), ACK], { behind: 143 });
  two.space.place("n1", `organization/${LIVE}`);
  await archive(two.space);
  assert.equal(two.check().length, 1, "several lines");
});

test("a thread still open in another note takes its ask there, with its state and obligation", async () => {
  const { space, inbox, check, state } = await queued([OPEN], { thread: OPEN_THREAD });
  obligations(space.sql).open({ source: "mail", noteId: "n1", thread: OPEN_THREAD, owedBy: "builder", at: ms(5) });
  await space.make("copy", COPY, note([OPEN]));
  await space.make("n2", PAIR, note([OPEN]));
  await space.put("n1", note([]));
  assert.deepEqual(check().map((item) => [item.note, item.thread, item.state]), [[PAIR, OPEN_THREAD, "accepted"]]);
  assert.equal(state().note_id, "n2");
  assert.deepEqual(space.all("SELECT note_id FROM ws_obligations").map((row) => row.note_id), ["n2"]);
  // An answer there settles it, as it would have in the first note.
  inbox.clear("builder", { noteId: "n2", note: PAIR }, LATER, { thread: OPEN_THREAD });
  assert.deepEqual(check(), []);
  assert.equal(state().done_by, "thread");
});

test("an ask still owed is never dropped, whatever its archived thread says", async () => {
  // Still open in the archive copy, with no live one.
  const open = await queued([OPEN], { thread: OPEN_THREAD });
  await open.space.make("copy", COPY, note([OPEN]));
  await open.space.put("n1", note([]));
  assert.equal(open.check().length, 1);
  // An answer that asks back: the thread reads as answered and goes quiet, and builder still owes the reply.
  const back = await queued([ASK, line(at(5), "lead", "builder", "Which list?", { re: at(0), kind: "ask" }), ACK]);
  await archive(back.space);
  assert.equal(back.check().length, 1);
  back.states.run(LATER);
  assert.equal(back.state().done_at, null);
  // Handed on: the line names the bot it was first sent to.
  back.space.sql.exec("UPDATE ws_bot_asks SET bot = 'backup', handed_from = 'other'");
  assert.equal(back.inbox.check("backup", () => true, LATER, true).length, 1);
});

test("an ask in a thread still in its note stays, quiet or not", async () => {
  const { check } = await queued(FINISHED);
  assert.equal(check().length, 1);
});

test("mail not read yet into the rows settles nothing", async () => {
  const { space, check } = await queued(FINISHED, { filled: false });
  await archive(space);
  assert.equal(check().length, 1);
  while (space.all("SELECT 1 FROM ws_mail_fill WHERE name = 'filled'").length === 0) space.mail.run();
  assert.deepEqual(check(), []);
});

test("a blocker on an accepted ask holds in the work list until it ends", async () => {
  const { inbox, check, tasks } = await queued([OPEN], { thread: OPEN_THREAD });
  const [item] = check();
  assert.equal(inbox.block("builder", { workKey: item.workKey, on: "Release lead", until: LATER + 2 * HOUR }, LATER), true);
  const [held] = await tasks(LATER + HOUR);
  assert.deepEqual([held.disposition, held.state, held.blocker.owner, held.blocker.due], ["waiting", "blocked", "Release lead", LATER + 2 * HOUR]);
  const [after] = await tasks(LATER + 2 * HOUR);
  assert.deepEqual([after.disposition, after.state], ["actionable", "accepted"]);
});
