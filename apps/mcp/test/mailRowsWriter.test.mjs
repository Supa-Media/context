// Every mail message and thread as a row, written with the note (`src/workspaceStore/mailRows/writer.js`, SUPA-292).
// Made-up mail only. Each test ends by asking the check, which works every row out again from the notes' text.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/texShared/mail.cjs";
import { archiveRootFor, planArchive } from "../src/mail/archive.js";
import { FILL_BYTES, MAX_NOTE_BYTES } from "../src/workspaceStore/mailRows/writer.js";
import { CHECK_MS, checkInShares } from "../src/workspaceStore/mailRows/check.js";
import { at, line, ms, note, workspace } from "./mailRowsFixture.mjs";

const DIRECT = "inbox/mail/direct/pos-1--pos-3.md";
const COPY = `archive/mail-2026-12/${DIRECT}`;
const ASK = line(at(0), "ada", "bo", "[topic: Budget] Can you check it?", { kind: "ask" });
const REPLY = line(at(5), "bo", "ada", "Checked.", { re: at(0) });
const OTHER = line(at(6), "ada", "bo", "[topic: Launch] When?", { kind: "ask" });
const append = (text, entry) => {
  const { changes, error } = mail.appendMail(text, entry);
  assert.equal(error, undefined);
  return changes.reduce((out, change) => out.slice(0, change.from) + change.insert + out.slice(change.to), text);
};
const agrees = (space) => assert.deepEqual(space.check(), []);
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("a whole-note save writes a row for every message and thread", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK, REPLY, OTHER]));
  assert.deepEqual(space.messages("n1").map(({ id, thread, chat, sender, recipient, kind, reply_to }) => ({ id, thread, chat, sender, recipient, kind, reply_to })), [
    { id: `n1:${ms(0)}`, thread: `n1:${mail.threadIdOf(at(0))}`, chat: "pos-1--pos-3", sender: "ada", recipient: "bo", kind: "ask", reply_to: null },
    { id: `n1:${ms(5)}`, thread: `n1:${mail.threadIdOf(at(0))}`, chat: "pos-1--pos-3", sender: "bo", recipient: "ada", kind: "reply", reply_to: `n1:${ms(0)}` },
    { id: `n1:${ms(6)}`, thread: `n1:${mail.threadIdOf(at(6))}`, chat: "pos-1--pos-3", sender: "ada", recipient: "bo", kind: "ask", reply_to: null },
  ]);
  const [budget, launch] = space.threads("n1");
  assert.equal(budget.topic, "Budget");
  assert.equal(budget.state, "answered");
  assert.equal(budget.closes_at, ms(5, 21));
  assert.equal(budget.last_from, "bo");
  assert.equal(budget.count, 2);
  assert.deepEqual([launch.state, launch.waiting_on, launch.closes_at], ["waiting", "bo", null]);
  agrees(space);
});

test("a send, a reply, a close and a rename each write only their own message and thread", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK, REPLY, OTHER]));
  let text = space.text("n1");
  const steps = [
    [{ at: at(10), from: "bo", to: "ada", text: "Friday.", replyTo: at(6) }, (thread) => thread.state === "answered"],
    [{ at: at(11), from: "ada", to: "everyone", mailKind: "topic", text: "Launch day", replyTo: at(6) }, (thread) => thread.topic === "Launch day"],
    [{ at: at(12), from: "ada", to: "everyone", mailKind: "close", text: "Settled", replyTo: at(6) }, (thread) => thread.state === "closed" && thread.closed_by === "ada" && thread.reason === "Settled"],
  ];
  const thread = `n1:${mail.threadIdOf(at(6))}`;
  for (const [entry, holds] of steps) {
    space.written.length = 0;
    text = append(text, entry);
    await space.put("n1", text);
    assert.deepEqual(space.written, [
      { table: "ws_mail_messages", id: `n1:${Date.parse(entry.at)}` },
      { table: "ws_mail_threads", id: thread },
    ]);
    assert.ok(holds(space.threads("n1").find((row) => row.id === thread)), entry.text);
    agrees(space);
  }
});

test("an edit to one message rewrites that message alone, and an edit above the mail rewrites none", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK, REPLY, OTHER]));
  space.written.length = 0;
  await space.put("n1", note([ASK, REPLY, OTHER], "New words above."));
  assert.deepEqual(space.written, []);
  await space.put("n1", note([ASK, REPLY.replace("Checked.", "Checked twice."), OTHER], "New words above."));
  assert.deepEqual(space.written, [
    { table: "ws_mail_messages", id: `n1:${ms(5)}` },
    { table: "ws_mail_threads", id: `n1:${mail.threadIdOf(at(0))}` },
  ]);
  agrees(space);
  // An edit that keeps the block's length, with a line added in the same save.
  await space.put("n1", note([ASK, REPLY.replace("Checked.", "Checked thrice"), OTHER], "New words above."));
  await space.put("n1", note([ASK, REPLY.replace("Checked.", "Checked thrixe"), OTHER, line(at(7), "bo", "ada", "Soon.", { re: at(6) })], "New words above."));
  assert.match(space.messages("n1")[1].text, /thrixe/);
  agrees(space);
});

test("text added to the last message is not taken for a new line", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK]));
  await space.put("n1", note([ASK, "    And a second line."]));
  assert.match(space.messages("n1")[0].text, /\nAnd a second line\.$/);
  agrees(space);
});

test("lines taken out of a note, or the note itself, take their rows with them", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK, REPLY, OTHER]));
  await space.put("n1", note([OTHER]));
  assert.deepEqual(space.messages("n1").map((row) => row.at), [ms(6)]);
  assert.equal(space.threads("n1").length, 1);
  agrees(space);
  space.erase("n1");
  assert.deepEqual([space.messages("n1"), space.threads("n1")], [[], []]);
  agrees(space);
});

test("a save that fails leaves no rows, and tells nobody", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK]));
  await tick();
  space.told.length = 0;
  const bytes = new TextEncoder().encode(append(space.text("n1"), { at: at(9), from: "bo", to: "ada", text: "Lost.", replyTo: at(0) }));
  assert.throws(() =>
    space.transact(() => {
      space.objects.putPrepared("notes/n1.md", bytes, "unsaved");
      assert.equal(space.messages("n1").length, 2, "the row is written inside the save");
      throw new Error("the save failed");
    }),
  );
  await tick();
  assert.equal(space.messages("n1").length, 1);
  assert.deepEqual(space.told, []);
  agrees(space);
});

test("each save that changes mail says which threads, once it has landed", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK]));
  await space.make("n2", "projects/budget/mail/general.md", note([ASK]));
  await tick();
  // A new note is told once, when its tree row has said which chat it is.
  assert.deepEqual(space.told.map(({ chat, threads }) => [chat, threads.length]), [["pos-1--pos-3", 1], ["n2", 1]]);
  space.told.length = 0;
  const thread = `n1:${mail.threadIdOf(at(0))}`;
  await space.put("n1", append(space.text("n1"), { at: at(5), from: "bo", to: "ada", text: "Checked.", replyTo: at(0) }));
  await space.put("n1", space.text("n1").replace("Words above", "Other words above"));
  await tick();
  assert.deepEqual(space.told, [{ note_id: "n1", chat: "pos-1--pos-3", threads: [thread], at: ms(5), what: "message" }]);
});

test("one workspace's rows never appear in another", async () => {
  const [mine, theirs] = [workspace(), workspace()];
  await mine.make("n1", DIRECT, note([ASK]));
  assert.equal(theirs.all("SELECT * FROM ws_mail_messages").length + theirs.all("SELECT * FROM ws_mail_threads").length, 0);
  await theirs.make("n1", DIRECT, note([OTHER]));
  assert.deepEqual(mine.messages("n1").map((row) => row.at), [ms(0)]);
  assert.deepEqual(theirs.messages("n1").map((row) => row.at), [ms(6)]);
});

test("archiving keeps every thread in its chat, marked with the copy that holds it", async () => {
  const space = workspace({ now: Date.parse(at(0, 31)) });
  const text = note([ASK, REPLY, OTHER]);
  await space.make("n1", DIRECT, text);
  await space.make("copy", COPY, text);
  assert.deepEqual(space.messages("n1").map((row) => row.archived), [null, null, null], "the live note holds what both hold");
  agrees(space);
  await space.put("n1", planArchive(text, { now: space.clock.now }).text);
  assert.deepEqual(space.messages("n1").map((row) => row.archived), ["copy", "copy", null]);
  const [budget, launch] = space.threads("n1");
  assert.deepEqual([budget.archived, budget.state, budget.chat, budget.topic], ["copy", "closed", "pos-1--pos-3", "Budget"]);
  assert.deepEqual([launch.archived, launch.state], [null, "waiting"]);
  agrees(space);

  // The live note renamed: the copy still belongs to it.
  space.place("n1", "inbox/mail/direct/pos-1--pos-4.md");
  assert.deepEqual(space.threads("n1").map((row) => row.chat), ["pos-1--pos-4", "pos-1--pos-4"]);
  agrees(space);
  // The live note erased: its copy stands alone, waiting on nobody.
  space.erase("n1");
  assert.deepEqual(space.threads("copy").map((row) => [row.state, row.waiting_on]), [["closed", null], ["closed", null]]);
  agrees(space);
});

test("two copies of one thread leave one row, from the newer", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([OTHER]));
  await space.make("new", COPY, note([ASK, REPLY]));
  await space.make("old", COPY.replace("2026-12", "2026-11"), note([ASK]));
  assert.deepEqual(space.messages("n1").map((row) => row.archived), ["new", "new", null]);
  agrees(space);
  // The newer copy gives up a line the older one has too.
  await space.put("new", note([OTHER.replace(at(6), at(8))]));
  assert.deepEqual(space.messages("n1").map((row) => row.archived), ["old", null, "new"]);
  agrees(space);
  await space.put("new", note([ASK, REPLY]));
  assert.deepEqual(space.messages("n1").map((row) => row.archived), ["new", "new", null]);
  space.erase("new");
  assert.deepEqual(space.messages("n1").map((row) => row.archived), ["old", null]);
  agrees(space);
});

test("a new thread whose short id an archived one had keeps it, and the archived one steps aside", async () => {
  // Two openers a few hours of milliseconds apart whose four letters are the same.
  const seen = new Map();
  let twins = null;
  for (let ms = Date.parse(at(0)); twins === null; ms += 1) {
    const time = new Date(ms).toISOString();
    const id = mail.threadIdOf(time);
    if (seen.has(id)) twins = [seen.get(id), time];
    else seen.set(id, time);
  }
  const [first, second] = twins;
  const space = workspace();
  await space.make("copy", COPY, note([line(first, "ada", "bo", "[topic: Old] One?", { kind: "ask" })]));
  await space.make("n1", DIRECT, note([line(second, "ada", "bo", "[topic: New] Two?", { kind: "ask" })]));
  space.place("copy", COPY);
  await space.put("copy", `${space.text("copy")}\n`);
  const id = `n1:${mail.threadIdOf(second)}`;
  const topics = Object.fromEntries(space.all("SELECT id, topic FROM ws_mail_threads").map((row) => [row.id, row.topic]));
  assert.equal(topics[id], "New");
  assert.ok(Object.values(topics).includes("Old"));
  agrees(space);
  // The usual order: the old thread was archived from this note before the new one was opened in it.
  const later = workspace();
  await later.make("n1", DIRECT, note([OTHER]));
  await later.make("copy", COPY, note([line(first, "ada", "bo", "[topic: Old] One?", { kind: "ask" })]));
  await later.put("n1", note([OTHER, line(second, "ada", "bo", "[topic: New] Two?", { kind: "ask" })]));
  const kept = Object.fromEntries(later.all("SELECT id, topic FROM ws_mail_threads").map((row) => [row.id, row.topic]));
  assert.equal(kept[id], "New");
  assert.equal(kept[`${id}~${Date.parse(first)}`], "Old");
  agrees(later);
});

test("two lines written in one millisecond are two rows", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([line(at(0), "ada", "bo", "[topic: A] One?"), line(at(0), "bo", "ada", "[topic: B] Two?")]));
  assert.deepEqual(space.messages("n1").map((row) => row.id), [`n1:${ms(0)}`, `n1:${ms(0)}~2`]);
  assert.equal(space.threads("n1").length, 2);
  agrees(space);
});

test("notes saved before are read in small shares, going on after a restart, and mail that lands meanwhile is kept", async () => {
  const space = workspace({ on: false });
  const long = "x".repeat(3500);
  for (let index = 0; index < 40; index += 1) {
    const lines = Array.from({ length: 12 }, (_, each) => line(at(each), "ada", "bo", `[topic: T${each}] ${long}`, { kind: "ask" }));
    await space.make(`n${index}`, `inbox/mail/direct/pos-1--pos-${index + 2}.md`, note(lines));
    await space.make(`plain${index}`, `projects/p${index}.md`, "# No mail here\n");
  }
  assert.equal(space.mail, null);
  space.turn(true);
  let runs = 0;
  while (space.mail.wake() !== null) {
    let held = 0;
    const get = space.objects.get;
    space.objects.get = (key, options) => { const found = get(key, options); held += found.body.byteLength; return found; };
    space.mail.run();
    space.objects.get = get;
    if (space.mail.wake() !== null) assert.equal(space.mail.wake(), space.clock.now + 1_000, "the next share waits a second");
    assert.ok(held <= FILL_BYTES, `one run read ${held}`);
    if (runs === 0) {
      assert.ok(space.check().length > 0, "not filled yet, and the check says so");
      await space.put("n9", append(space.text("n9"), { at: at(30), from: "bo", to: "ada", text: "Mid-fill.", replyTo: at(3) }));
      space.open();
    }
    runs += 1;
    assert.ok(runs < 50);
  }
  assert.ok(runs >= 3);
  assert.equal(space.all("SELECT * FROM ws_mail_messages").length, 40 * 12 + 1);
  agrees(space);
  // A save made while off is found when it is turned on again.
  space.turn(false);
  await space.put("n3", append(space.text("n3"), { at: at(31), from: "bo", to: "ada", text: "While off.", replyTo: at(3) }));
  space.turn(true);
  while (space.mail.wake() !== null) space.mail.run();
  assert.equal(space.messages("n3").length, 13);
  agrees(space);
});

test("the check names what is wrong, by id and field, and never a word of the mail", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK, REPLY, OTHER]));
  space.sql.exec("UPDATE ws_mail_messages SET text = 'wrong' WHERE id = ?", `n1:${ms(5)}`);
  space.sql.exec("DELETE FROM ws_mail_threads WHERE id = ?", `n1:${mail.threadIdOf(at(6))}`);
  space.sql.exec(`UPDATE ws_mail_messages SET id = 'n1:stray' WHERE id = ?`, `n1:${ms(0)}`);
  assert.deepEqual(space.check(), [
    { note_id: "n1", id: `n1:${ms(0)}`, what: "missing" },
    { note_id: "n1", id: `n1:${ms(5)}`, what: "differs", fields: ["text"] },
    { note_id: "n1", id: "n1:stray", what: "extra" },
    { note_id: "n1", id: `n1:${mail.threadIdOf(at(6))}`, what: "missing" },
    { note_id: "n1", what: "summary", fields: ["threads", "open", "last_at", "sides"] },
    { note_id: "n1", what: "words" },
  ]);
  assert.deepEqual(space.mail.check({ scope: "team" }), { served: true, ok: false, reason: "owner" });
  assert.deepEqual(space.mail.status({}), { served: true, ok: false, reason: "owner" });
});

/** 1,000 notes, most without mail, with a mail note every 100 and two of those whose rows are wrong. */
async function crowded() {
  const space = workspace();
  const id = (n) => `n${String(n).padStart(4, "0")}`;
  for (let n = 0; n < 1000; n += 1) await space.make(id(n), n % 100 === 50 ? `inbox/mail/direct/c${n}.md` : `docs/d${n}.md`, n % 100 === 50 ? note([ASK, REPLY]) : "# Plain\n");
  for (const n of [150, 950]) space.sql.exec("UPDATE ws_mail_messages SET text = 'wrong' WHERE id = ?", `${id(n)}:${ms(5)}`);
  const share = (cursor) => space.mail.check({ scope: "private", cursor });
  return { space, share, wrong: [150, 950].map(id) };
}
const wrongText = (answer) => answer.differences.filter((each) => each.what === "differs").map((each) => each.note_id);

test("one ask checks a whole workspace of mostly other notes, letting other work in between", async () => {
  const { share, wrong } = await crowded();
  assert.equal(typeof share(null).next, "string", "one share is not enough");
  let turns = 0;
  const whole = await checkInShares(share, { pause: async () => void (turns += 1) });
  assert.equal(whole.next, null);
  assert.deepEqual([whole.notes, whole.messages], [10, 20]);
  assert.deepEqual(wrongText(whole), wrong);
  assert.ok(turns >= 4, `${turns} turns`);
});

test("a check out of time says where to go on, and the asks together say what one would", async () => {
  const { share, wrong } = await crowded();
  const answers = [];
  let cursor = null;
  do {
    let time = 0;
    // Each turn takes over half of what an ask has: two shares an ask.
    answers.push(await checkInShares(share, { cursor, clock: () => time, pause: async () => void (time += CHECK_MS * 0.6) }));
    cursor = answers.at(-1).next;
  } while (cursor !== null);
  assert.ok(answers.length > 1 && answers.length < 6, `${answers.length} asks`);
  assert.equal(answers.reduce((sum, answer) => sum + answer.notes, 0), 10);
  assert.deepEqual(answers.flatMap(wrongText), wrong);
});

test("every difference is counted, and at most fifty are named", async () => {
  const page = (n, next) => ({ notes: 1, threads: 1, messages: 1, differ: n, differences: Array.from({ length: Math.min(n, 50) }, (_, id) => ({ note_id: `n${id}`, what: "behind" })), next });
  const answers = { "": page(30, "a"), a: page(60, "b"), b: page(1, null) };
  const whole = await checkInShares((cursor) => structuredClone(answers[cursor ?? ""]), { pause: async () => {} });
  assert.deepEqual([whole.differ, whole.differences.length, whole.notes, whole.next], [91, 50, 3, null]);
  assert.deepEqual(await checkInShares(() => ({ served: true, ok: false, reason: "owner" })), { served: true, ok: false, reason: "owner" });
});

test("rows that could not be written are made again on the alarm, and the save still lands", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK]));
  while (space.mail.wake() !== null) space.mail.run();
  const exec = space.sql.exec;
  space.sql.exec = (query, ...binds) => { if (query.startsWith("INSERT INTO ws_mail_threads")) throw new Error("no room"); return exec(query, ...binds); };
  await space.put("n1", note([ASK, REPLY]));
  space.sql.exec = exec;
  assert.match(space.text("n1"), /Checked\./);
  assert.equal(space.mail.current("n1"), null);
  const due = space.mail.wake();
  assert.ok(due > space.clock.now);
  space.open();
  space.clock.now = Math.max(due, space.mail.wake());
  space.mail.run();
  assert.equal(space.mail.wake(), null);
  assert.equal(space.mail.current("n1"), space.objects.head("notes/n1.md").etag);
  assert.equal(space.threads("n1")[0].state, "answered");
  agrees(space);
});

test("the check names a note whose rows were made from another version of it", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK]));
  space.sql.exec("UPDATE ws_mail_sources SET etag = 'older'");
  assert.deepEqual(space.check(), [{ note_id: "n1", what: "behind" }]);
});

test("mail is found when its fence is cut between two stored pieces", async () => {
  const space = workspace({ on: false });
  const before = note([ASK], "").indexOf("```mail");
  await space.make("n1", DIRECT, note([ASK], "w".repeat(1024 * 1024 - before - 3)));
  space.turn(true);
  while (space.mail.wake() !== null) space.mail.run();
  assert.equal(space.messages("n1").length, 1);
  agrees(space);
});

test("a note too large to read whole keeps no rows, and the check says it is missing", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK], "w".repeat(MAX_NOTE_BYTES)));
  assert.deepEqual(space.check(), [{ note_id: "n1", what: "missing_note" }]);
});

test("the archive root the copies are found under is the one the archive writes", () => {
  assert.equal(COPY, `${archiveRootFor(Date.parse(at(0)))}${DIRECT}`);
});

test("a new note whose rows fail is remembered, and one that keeps failing is tried less often, then left to the check", async () => {
  const space = workspace();
  while (space.mail.wake() !== null) space.mail.run();
  const exec = space.sql.exec;
  space.sql.exec = (query, ...binds) => { if (query.startsWith("INSERT INTO ws_mail_messages")) throw new Error("no room"); return exec(query, ...binds); };
  await space.make("n1", DIRECT, note([ASK]));
  await space.make("n2", DIRECT.replace(/[^/]+$/, "other.md"), note([ASK]));
  const waits = [];
  for (let due = space.mail.wake(); due !== null && waits.length < 50; due = space.mail.wake()) {
    waits.push(due - space.clock.now);
    space.clock.now = due;
    space.mail.run();
  }
  assert.ok(waits.length <= 10, `${waits.length} tries`);
  assert.ok(waits.at(-1) > waits[0] * 100);
  space.sql.exec = exec;
  assert.equal(space.mail.status({ scope: "private" }).failed, 2);
  assert.ok(space.check().some((difference) => difference.note_id === "n1"));
  await space.put("n1", note([ASK, REPLY]));
  assert.equal(space.threads("n1")[0].state, "answered");
  assert.equal(space.mail.status({ scope: "private" }).failed, 1);
});

test("a folder that moves takes its notes' chats with it", async () => {
  const space = workspace();
  await space.make("n1", "old/pos-1--pos-3.md", note([ASK]));
  assert.equal(space.threads("n1")[0].chat, "n1");
  space.rows.put([
    { id: "folder", noteId: null, path: "inbox/mail/direct", kind: "folder", storageKey: null, at: 900 },
    { id: "row-n1", noteId: "n1", path: DIRECT, kind: "file", storageKey: "notes/n1.md", at: 901 },
  ]);
  space.mail.treeChanged({ paths: ["old", "inbox/mail/direct"] });
  assert.equal(space.threads("n1")[0].chat, "pos-1--pos-3");
  agrees(space);
});

test("a folder with more notes than are looked at one by one still takes its mail with it", async () => {
  const space = workspace();
  await space.make("n1", "old/pos-1--pos-3.md", note([ASK]));
  space.rows.put([
    { id: "folder", noteId: null, path: "inbox/mail/direct", kind: "folder", storageKey: null, at: 900 },
    ...Array.from({ length: 40 }, (_, i) => ({ id: `row-a${i}`, noteId: `a${i}`, path: `inbox/mail/direct/a${i}.md`, kind: "file", storageKey: `notes/a${i}.md`, at: 900 })),
    { id: "row-n1", noteId: "n1", path: DIRECT, kind: "file", storageKey: "notes/n1.md", at: 901 },
  ]);
  space.mail.treeChanged({ paths: ["old", "inbox/mail/direct"] });
  assert.equal(space.threads("n1")[0].chat, "pos-1--pos-3");
});

test("a new folder looks at what it holds, never at every mail note", async () => {
  const space = workspace();
  for (let i = 0; i < 30; i += 1) await space.make(`m${i}`, `inbox/mail/direct/pos-${i + 1}--pos-90.md`, note([ASK]));
  space.rows.put([{ id: "fresh", noteId: null, path: "projects/fresh", kind: "folder", storageKey: null, at: 900 }]);
  const asked = [];
  const exec = space.sql.exec.bind(space.sql);
  space.sql.exec = (query, ...binds) => (asked.push(query), exec(query, ...binds));
  space.mail.treeChanged({ paths: ["projects/fresh"] });
  space.sql.exec = exec;
  assert.deepEqual(asked.filter((query) => query.includes("ws_mail_sources")), []);
});

test("a note's own row, its sides and its words follow every save", async () => {
  const space = workspace();
  const found = (words) => space.all("SELECT m.id FROM ws_mail_words w JOIN ws_mail_messages m ON m.seq = w.rowid WHERE ws_mail_words MATCH ? ORDER BY m.seq", words).map((row) => row.id);
  const sides = () => space.all("SELECT side, last_at FROM ws_mail_sides WHERE note_id = 'n1' ORDER BY side").map((row) => [row.side, row.last_at]);
  const own = () => { const [{ chat, last_at, threads, open, joined }] = space.all("SELECT * FROM ws_mail_notes WHERE note_id = 'n1'"); return { chat, last_at, threads, open, joined: JSON.parse(joined) }; };
  const JOIN = `- ${at(0)} cy (Codex) joined`;
  await space.make("n1", DIRECT, note([JOIN, ASK, REPLY, OTHER]));
  assert.deepEqual(own(), { chat: "pos-1--pos-3", last_at: ms(6), threads: 2, open: 2, joined: ["cy"] });
  assert.deepEqual(sides(), ["ada", "bo", "cy", "pos-1", "pos-3"].map((side) => [side, ms(6)]));
  assert.deepEqual(found("budget"), [`n1:${ms(0)}`, `n1:${ms(5)}`]);

  await space.put("n1", append(space.text("n1"), { at: at(9), from: "ada", to: "role:pos-7", also: ["role:pos-8"], app: "Codex", used: 3, mailKind: "ask", text: "[topic: Hiring] Who starts?" }));
  assert.deepEqual(sides(), ["ada", "bo", "cy", "pos-1", "pos-3", "pos-7", "pos-8"].map((side) => [side, ms(9)]));
  const [message] = space.messages("n1").slice(-1);
  assert.deepEqual([message.app, message.used, message.mail_kind, message.recipient, message.seq], ["Codex", 3, "ask", "role:pos-7", ms(9) * 1000]);
  agrees(space);

  await space.put("n1", append(space.text("n1"), { at: at(10), from: "ada", to: "everyone", mailKind: "topic", text: "Runway", replyTo: at(0) }));
  assert.deepEqual(found("topic:budget"), [], "a new name reaches the words of every message");
  assert.equal(found("topic:runway").length, 3);
  agrees(space);

  await space.put("n1", append(space.text("n1"), { at: at(11), from: "ada", to: "everyone", mailKind: "close", text: "Done", replyTo: at(6) }));
  assert.deepEqual([own().threads, own().open], [3, 2]);
  await tick();
  assert.deepEqual(space.told.map((change) => change.what), ["message", "message", "state", "state"]);
  await space.put("n1", append(space.text("n1"), { at: at(12), from: "dee", app: "Codex", kind: "joined" }));
  assert.deepEqual(own().joined, ["cy", "dee"]);
  assert.deepEqual(sides().map(([side]) => side), ["ada", "bo", "cy", "dee", "pos-1", "pos-3", "pos-7", "pos-8"], "everyone is nobody's side");
  await space.put("n1", append(space.text("n1"), { at: at(13), from: "dee", app: "Codex", kind: "left" }));
  assert.equal(sides().some(([side]) => side === "dee"), false, "who left having said nothing is not one either");
  await space.put("n1", note([OTHER]));
  assert.deepEqual(found("checked OR hiring"), []);
  assert.deepEqual(sides(), ["ada", "bo", "pos-1", "pos-3"].map((side) => [side, ms(6)]));
  agrees(space);
  space.erase("n1");
  for (const table of ["messages", "threads", "notes", "sides", "words", "sources"]) assert.equal(space.all(`SELECT COUNT(*) AS n FROM ws_mail_${table}`)[0].n, 0, table);
});

test("a chat whose mail has all been archived keeps its row, and is not taken for behind after a save", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK, REPLY]));
  await space.make("copy", COPY, note([ASK, REPLY]));
  await space.put("n1", "# Mail\n\nNothing here now.\n");
  assert.deepEqual(space.threads("n1").map((row) => [row.archived, row.state]), [["copy", "closed"]]);
  assert.equal(space.mail.current("n1"), space.objects.head("notes/n1.md").etag);
  await space.put("n1", "# Mail\n\nMore words.\n");
  assert.equal(space.mail.current("n1"), space.objects.head("notes/n1.md").etag);
  agrees(space);
});

test("turned off, nothing of the mail stays, and what people have seen and pinned and bots have read does", async () => {
  const space = workspace();
  await space.make("n1", DIRECT, note([ASK, REPLY]));
  space.sql.exec("INSERT INTO ws_mail_seen (who, thread, seen_at) VALUES ('u', '', 5)");
  space.sql.exec("INSERT INTO ws_mail_pins (who, chat, place) VALUES ('u', 'pos-1--pos-2', 1)");
  space.turn(false);
  assert.deepEqual(space.all("SELECT name FROM sqlite_master WHERE name LIKE 'ws_mail%' AND type = 'table' ORDER BY name").map((row) => row.name), ["ws_mail_bot_reads", "ws_mail_later", "ws_mail_pins", "ws_mail_seen"]);
  for (const kept of ["ws_mail_seen", "ws_mail_pins"]) assert.equal(space.all(`SELECT * FROM ${kept}`).length, 1);
});

// SUPA-459: a save rewrites a thread's row only when it changes it, so a row an older reading left waiting stayed so.
test("a thread left waiting by the older reading of a settled note is read again once, and only its note", async () => {
  const space = workspace();
  while (space.mail.wake() !== null) space.mail.run();
  const merged = line(at(7), "ada", "bo", "Merged.", { re: at(0) });
  await space.make("n1", DIRECT, note([ASK, REPLY, merged]));
  await space.make("n2", DIRECT.replace("pos-3", "pos-4"), note([ASK, REPLY]));
  const thread = `n1:${mail.threadIdOf(at(0))}`;
  // As the older code wrote it, before this pass had ever run here.
  space.sql.exec("UPDATE ws_mail_threads SET state = 'waiting', waiting_on = 'bo', closes_at = NULL WHERE id = ?", thread);
  space.sql.exec("DELETE FROM ws_mail_fill WHERE name = 'rule:settled'");
  space.open();
  await tick();
  space.written.length = 0;
  space.told.length = 0;
  while (space.mail.wake() !== null) space.mail.run();
  await tick();
  assert.deepEqual(space.written, [{ table: "ws_mail_threads", id: thread }]);
  assert.deepEqual(space.threads("n1").map((row) => [row.state, row.waiting_on]), [["answered", null]]);
  assert.deepEqual(space.told, [], "nobody is told: no line is new");
  agrees(space);
  space.open();
  assert.equal(space.mail.wake(), null, "once");
});

test("Tex historical threads require both notes after the seven-day archive", async () => {
  const { threadSources } = await import("../src/workspaceStore/threadMail.js");
  const space = workspace({ now: Date.parse(at(0, 31)) });
  const text = note([ASK, REPLY, OTHER]);
  await space.make("n1", DIRECT, text);
  const sources = (blocked = null) => threadSources(space, { sees: row => row.path !== blocked }, "team");
  const id = "n1:" + mail.threadIdOf(at(0));
  const before = sources().find(id);
  await space.make("copy", COPY, text);
  await space.put("n1", planArchive(text, { now: space.clock.now }).text);
  const after = sources().find(id);
  assert.deepEqual(after.thread.ref, before.thread.ref);
  assert.equal(after.thread.state, "archived");
  assert.deepEqual(after.lines.map(line => line.id), before.lines.map(line => line.id));
  assert.deepEqual(after.thread.sources.map(source => source.id), ["n1", "copy"]);
  assert.equal(sources().list().views.some(row => row.thread.ref.id === id), true);
  assert.equal(sources(COPY).list().views.some(row => row.thread.ref.id === id), false);
  assert.equal(sources(COPY).find(id), null);
  assert.equal(sources(DIRECT).find(id), null);
  await space.erase("copy");
  assert.equal(sources().find(id), null);
});
