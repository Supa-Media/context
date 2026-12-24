/**
 * When a bot read a message (`src/workspaceStore/mailRows/botReads.js`, `src/mail/threadsShown.js`, SUPA-290).
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `threads` in `countAiMailRead` taken from the answer's text whatever was asked → "a read says the threads it handed over".
 *  2. The `through` check dropped from `readTimes` → "a message sent after the read is not read".
 *  3. The `held.through >= reached` line dropped → "reading it again keeps the first time".
 *  4. `readTimes` taking any bot's mark → "attack: an app that is not bound as the bot marks nothing".
 *  5. The `first` check dropped from `readTimes` → "a bot nothing is known of is never called late".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { countAiMailRead } from "../src/mail/reads.js";
import { showed, takeShown, throughOf } from "../src/mail/threadsShown.js";
import { MAIL_OPS, serveMail } from "../src/workspaceStore/mailOps.js";
import { markBotReads } from "../src/workspaceStore/mailRows/botReads.js";
import { serveMailRowAsk } from "../src/workspaceStore/mailRows/reads.js";
import { at, line, ms, note, workspace } from "./mailRowsFixture.mjs";
import { seedSeats } from "./orgSeats.mjs";

const NOTE = "0199b000-0000-7000-8000-0000000000b1";
const OTHER = "0199b000-0000-7000-8000-0000000000b2";
const PATH = "inbox/mail/direct/ada.md";
const everything = { clearance: "team", sees: () => true };
const nothing = { clearance: "team", sees: () => false };

/** One note with two threads: ada asks marlow for the crane in one, and for the rails in the other. */
async function world({ to = "marlow" } = {}) {
  const space = workspace({ now: ms(30) });
  const lines = [line(at(1), "@ada", to, "Can the crane move?", { kind: "ask" }), line(at(2), "@ada", to, "Are the rails in?", { kind: "ask" })];
  await space.make(NOTE, PATH, note(lines));
  const [crane, rails] = space.threads(NOTE).map((row) => row.id);
  const store = { sql: space.sql, rows: { ...space.rows, home: () => "object" }, objects: space.objects, mailRows: { ...space.mail, changes: { changed: (event) => space.told.push(event) }, writer: space.mail, visible: (judge) => ({ sees: () => judge.sees({}) }) } };
  const read = (threads, { bot = "marlow", judge = everything } = {}) =>
    serveMail(store, MAIL_OPS.READ, { path: PATH, reader: "ai:u1:c1", name: "@ada", by: "ai", clientName: "Marlow", ...(bot === null ? {} : { bot }), threads }, judge);
  const messages = (thread) => serveMailRowAsk(store, { ask: "thread", thread, userId: "u1", handles: ["@ada"] }, everything, { now: ms(30) }).messages;
  return { space, store, lines, crane, rails, read, messages, marks: () => space.all("SELECT thread, bot, through, at FROM ws_mail_bot_reads ORDER BY thread").map((row) => ({ ...row })) };
}
const short = (id) => id.split(":")[1];
/** Each message as it is told: when it was read, null for not yet, undefined where nothing is known. */
const readAt = (messages) => messages.map((message) => message.read_at);

test("opening one thread leaves the others unread", async () => {
  const w = await world();
  await w.read([{ thread: short(w.crane), through: ms(1) }]);
  assert.equal(typeof readAt(w.messages(w.crane))[0], "number");
  assert.deepEqual(readAt(w.messages(w.rails)), [undefined], "sent before the bot had read anything here, so nothing is known");
  assert.deepEqual(w.space.told.filter((event) => event.what === "read").map((event) => event.threads), [[w.crane]], "the open pages hear which thread");
});

test("a message sent after the read is not read, and the one before it still is", async () => {
  const w = await world();
  markBotReads(w.store, "marlow", NOTE, [{ thread: short(w.crane), through: ms(1) }], ms(5));
  await w.space.put(NOTE, note([...w.lines, line(at(9), "@ada", "marlow", "Before noon?", { re: at(1) })]));
  assert.deepEqual(readAt(w.messages(w.crane)), [null, ms(5)]);
});

test("a bot nothing is known of is never called late", async () => {
  const w = await world();
  assert.deepEqual(readAt(w.messages(w.crane)), [undefined], "it never read anything here");
  markBotReads(w.store, "marlow", NOTE, [{ thread: short(w.rails), through: ms(2) }], ms(5));
  assert.deepEqual(readAt(w.messages(w.crane)), [undefined], "this was sent before its marks begin");
});

test("reading it again keeps the first time, and a mark never goes past the newest message or back", async () => {
  const w = await world();
  const thread = short(w.crane);
  assert.equal(markBotReads(w.store, "marlow", NOTE, [{ thread, through: ms(20) }], 1000), 1);
  assert.equal(markBotReads(w.store, "marlow", NOTE, [{ thread, through: ms(20) }], 2000), 0);
  assert.equal(markBotReads(w.store, "marlow", NOTE, [{ thread, through: 5 }], 3000), 0);
  assert.deepEqual(w.marks(), [{ thread: w.crane, bot: "marlow", through: ms(1), at: 1000 }]);
});

test("attack: an app that is not bound as the bot marks nothing, nor does a reader who may not see the note", async () => {
  const w = await world();
  await w.read([{ thread: short(w.crane), through: ms(1) }], { bot: null });
  await w.read([{ thread: short(w.crane), through: ms(1) }], { judge: nothing });
  assert.deepEqual(w.marks(), []);
  // Another bot's read of it is not its own.
  await w.read([{ thread: short(w.crane), through: ms(1) }], { bot: "quill" });
  assert.deepEqual(readAt(w.messages(w.crane)), [undefined]);
});

test("attack: malformed marks and threads of another note keep nothing", async () => {
  const w = await world();
  await w.space.make(OTHER, "inbox/mail/direct/bo.md", note([line(at(3), "@bo", "marlow", "Mine", { kind: "ask" })]));
  const other = short(w.space.threads(OTHER)[0].id);
  await w.read([null, 5, { thread: `${OTHER}:${other}`, through: ms(3) }, { thread: other, through: ms(3) }, { thread: short(w.crane), through: "now" }, { thread: short(w.crane), through: -1 }]);
  await w.read("everything");
  assert.deepEqual(w.marks(), []);
});

test("a message sent to a position is read by the bot that holds it, and never by a person's seat", async () => {
  const w = await world({ to: "pos-3" });
  seedSeats(w.space.sql, [{ id: "pos-3", kind: "bot", actor: "marlow", parent: null, title: "Yard", areas: [], path: "organization/positions/pos-3.md" }]);
  await w.read([{ thread: short(w.crane), through: ms(1) }]);
  assert.equal(typeof readAt(w.messages(w.crane))[0], "number");
});

test("a message to everyone names no one bot, so it says nothing", async () => {
  const w = await world({ to: "everyone" });
  const [thread] = w.space.threads(NOTE);
  await w.read([{ thread: short(thread.id), through: ms(2) }]);
  assert.ok(readAt(w.messages(thread.id)).every((each) => each === undefined));
});

/** The gateway's half: what a tool call says it handed over. */
function reader() {
  const kept = [];
  const deferred = [];
  const objectReading = { client: { mail: { read: async (fields) => kept.push(fields), bound: async () => ({ served: true, bots: [{ bot: "marlow", name: "Marlow" }] }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "w1", userId: "u1" };
  const store = { actor: { userId: "u1", clientId: "c1", clientName: "Claude Code", name: "@ada", grantId: "g1" }, defer: (work) => deferred.push(work), objectReading };
  return { store, threads: async () => (await Promise.all(deferred), kept.map((fields) => fields.threads)) };
}
const answer = (text) => ({ content: [{ type: "text", text }] });

test("a read says the threads it handed over; a list of threads hands over none; the note's text, what is in it", async () => {
  const one = reader();
  showed(one.store, PATH, [{ thread: "n1:t_8f2a", at: 5 }, { thread: "n1:t_8f2a", at: 9 }]);
  countAiMailRead("read_note", { path: PATH, mail: "t_8f2a" }, one.store, answer("thread: t_8f2a"));
  countAiMailRead("read_note", { path: PATH, mail: "threads" }, one.store, answer("- t_9c1b Rails (open)"));
  assert.deepEqual(await one.threads(), [[{ thread: "t_8f2a", through: 9 }], []]);
  const whole = reader();
  countAiMailRead("read_note", { path: PATH }, whole.store, answer(note([line(at(1), "@ada", "marlow", "Crane?", { kind: "ask" })])));
  const [[said]] = await whole.threads();
  assert.equal(said.through, ms(1));
});

test("what one read handed over is not said again by the next, nor under another note", () => {
  const { store } = reader();
  showed(store, PATH, [{ thread: "t_8f2a", at: 5 }]);
  assert.deepEqual(takeShown(store, "other.md"), []);
  assert.deepEqual(takeShown({ ...store }, PATH), [{ thread: "t_8f2a", through: 5 }], "a view of the store is the same request");
  assert.deepEqual(takeShown(store, PATH), []);
  assert.deepEqual(throughOf([{ thread: "nope", at: 5 }, { thread: "t_8f2a", at: NaN }]), []);
});
