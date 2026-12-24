// An ask whose thread ended and was moved to the archive leaves the dead-letter list and its sender's list
// (`src/workspaceStore/askStates.js` `settle`), over the real mail rows and the real archive plan. Made-up mail only.
//
// Sabotage: drop the `threadEnded` branch in `settle` → the first two tests fail; drop `own.archived === null` → "ended
// but was not archived" fails; drop both `owed` and `open` in `askThread.js` → "still open in its archive copy" fails.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/texShared/mail.cjs";
import { addToCopy, planArchive } from "../src/mail/archive.js";
import { DEAD_AFTER_MS, PERSON_LIMIT_MS, askStates } from "../src/workspaceStore/askStates.js";
import { at, line, ms, note, workspace } from "./mailRowsFixture.mjs";

const LIVE = "bots/nora/worker/mail/nora.md";
const COPY = `archive/mail-2026-12/${LIVE}`;
const THREAD = mail.threadIdOf(at(0));
const everything = () => true;
const ASK = line(at(0), "ada", "worker", "[topic: Delivery check] Can you see this?", { kind: "ask" });
/** The answer goes back to a bot that never checks in, so it is the line that dead-letters. */
const ANSWER = line(at(5), "worker", "ada", "Yes.", { re: at(0) });

/** `lines` in a live note, and worker's line to ada dead-lettered as unseen. */
async function dead(lines) {
  const space = workspace();
  await space.make("n1", LIVE, note(lines));
  space.mail.run();
  const states = askStates(space.sql, { rows: space.rows, objects: space.objects, now: () => space.clock.now });
  // The queue holds the line until its bot reads it (`botInbox.js`).
  space.sql.exec("CREATE TABLE ws_bot_asks (bot TEXT, note_key TEXT, thread_key TEXT, legacy INTEGER, handed_from TEXT)");
  space.sql.exec("INSERT INTO ws_bot_asks (bot, note_key, thread_key, legacy) VALUES ('ada', 'n1', ?, 0)", THREAD);
  states.sent({ bot: "ada", noteId: "n1", note: LIVE, thread: THREAD, from: "worker", at: ms(5) });
  states.run(ms(5) + PERSON_LIMIT_MS);
  states.run(ms(5) + PERSON_LIMIT_MS + DEAD_AFTER_MS);
  const row = () => space.all("SELECT * FROM ws_ask_states WHERE bot = 'ada'")[0];
  assert.equal(row().dead_reason, "unseen");
  // The dead-letter owner comes from person cards, which this world has none of.
  space.sql.exec("UPDATE ws_ask_states SET dead_owner = 'keeper' WHERE bot = 'ada'");
  const listed = () => ({ owner: states.heldBy("keeper", everything).length, sender: states.sentBy("worker", everything).length });
  assert.deepEqual(listed(), { owner: 1, sender: 1 });
  return { space, states, row, listed };
}

/** The archive's own plan, run as `archiveOne` saves it: the copy first, then the live note without those lines. */
async function archive(space, now) {
  const plan = planArchive(space.text("n1"), { now });
  assert.equal(plan.closedArchived, 1);
  await space.make("copy", COPY, addToCopy(null, plan.lines, LIVE).text);
  await space.put("n1", plan.text);
}

test("a dead letter whose thread ended and was archived leaves both lists on the next run", async () => {
  const { space, states, row, listed } = await dead([ASK, ANSWER]);
  const later = ms(0, 30);
  await archive(space, later);
  states.run(later);
  assert.equal(row().done_by, "archived");
  assert.deepEqual(listed(), { owner: 0, sender: 0 });
});

test("one already stuck when its thread was archived long ago is settled too, dropped or unseen", async () => {
  for (const reason of ["unseen", "dropped"]) {
    const { space, states, row, listed } = await dead([ASK, ANSWER]);
    space.sql.exec("UPDATE ws_ask_states SET dead_reason = ? WHERE bot = 'ada'", reason);
    if (reason === "dropped") space.sql.exec("DELETE FROM ws_bot_asks");
    await archive(space, ms(0, 30));
    // The object starts again on the new code, with nothing said in the thread since.
    askStates(space.sql, { rows: space.rows, objects: space.objects }).run(ms(0, 31));
    assert.equal(row().done_by, "archived", reason);
    assert.deepEqual(listed(), { owner: 0, sender: 0 }, reason);
  }
});

/** Dead letters `run` leaves alone: still listed for both, and not done. */
async function stays({ states, row, listed }, when) {
  states.run(when);
  assert.equal(row().done_at, null);
  assert.deepEqual(listed(), { owner: 1, sender: 1 });
}

test("a thread still open and never delivered keeps showing", async () => {
  await stays(await dead([ASK]), ms(0, 30));
});

test("a thread that ended but was not archived keeps showing", async () => {
  await stays(await dead([ASK, ANSWER, line(at(6), "worker", "everyone", "Done", { re: at(0), kind: "close" })]), ms(0, 21));
});

test("a thread still open in its archive copy keeps showing", async () => {
  const world = await dead([ASK]);
  await world.space.make("copy", COPY, note([ASK]));
  await world.space.put("n1", note([]));
  assert.deepEqual(world.space.threads("n1").map(({ archived, state, reason }) => ({ archived, state, reason })), [{ archived: "copy", state: "closed", reason: "archived" }]);
  await stays(world, ms(0, 30));
});

test("another note's archived thread with the same short id settles nothing here", async () => {
  const world = await dead([ASK]);
  await world.space.make("n2", "bots/kim/kbot/mail/kim.md", note([]));
  await world.space.make("copy2", "archive/mail-2026-12/bots/kim/kbot/mail/kim.md", note([ASK, ANSWER]));
  assert.equal(world.space.threads("n2")[0].archived, "copy2");
  await stays(world, ms(0, 30));
});
