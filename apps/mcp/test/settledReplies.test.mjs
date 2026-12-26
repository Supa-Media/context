// A bot's plain note in a thread already answered or closed owes nobody an answer and wakes nobody (SUPA-459):
// "Approved", "Merged" or "No answer needed" sent the thread back to waiting and started a run. Only an ask or an
// interrupt asks again.
//
// ## Sabotage record
//
// - `settledNote` returning false: the first, second and third tests fail.
// - No `if (settled) return` in `botMail.js` `noticeLine`: "no owed row and no wake" fails.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { stagePersonLine } from "../src/workspaceStore/personLines.js";
import { owedTo } from "../src/workspaceStore/mailRedeliver.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

const T0 = Date.parse("2026-12-25T18:00:00.000Z");
const at = (minutes) => new Date(T0 + minutes * 60_000).toISOString();

function withMail(text, entry) {
  const { changes } = mail.appendMail(text, entry);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}
const note = (...entries) => entries.reduce(withMail, "");
const eventsOf = (...entries) => mail.parseMail(note(...entries)).events;
const stateOf = (...entries) => {
  const [thread] = threads.threadsOf(eventsOf(...entries), T0 + 3_600_000);
  return [thread.state, thread.waitingOn];
};

const asked = { at: at(0), from: "muse", to: "grok-bot", mailKind: "ask", text: "[topic: Ship it] Approve the change?" };
const answer = { at: at(1), from: "grok-bot", to: "muse", replyTo: at(0), text: "Approved." };

test("a plain note on an answered thread leaves it answered", () => {
  assert.deepEqual(stateOf(asked, answer), ["answered", null]);
  for (const text of ["Merged.", "No answer needed."]) {
    assert.deepEqual(stateOf(asked, answer, { at: at(2), from: "muse", to: "grok-bot", replyTo: at(0), text }), ["answered", null], text);
  }
  // And the other bot's "noted" after that, too.
  assert.deepEqual(
    stateOf(asked, answer, { at: at(2), from: "muse", to: "grok-bot", replyTo: at(0), text: "Merged." }, { at: at(3), from: "grok-bot", to: "muse", replyTo: at(0), text: "Good." }),
    ["answered", null],
  );
});

test("a plain note on a closed thread does not make it wait, then or on the next note", () => {
  const closed = { at: at(2), from: "muse", to: "everyone", mailKind: "close", replyTo: at(0), text: "done" };
  const merged = { at: at(3), from: "muse", to: "grok-bot", replyTo: at(0), text: "Merged." };
  assert.deepEqual(stateOf(asked, answer, closed, merged), ["answered", null]);
  assert.deepEqual(stateOf(asked, answer, closed, merged, { at: at(4), from: "grok-bot", to: "muse", replyTo: at(0), text: "Good." }), ["answered", null]);
});

test("an ask, an interrupt and a person's line still ask again", () => {
  for (const mailKind of ["ask", "interrupt"]) {
    assert.deepEqual(stateOf(asked, answer, { at: at(2), from: "muse", to: "grok-bot", mailKind, replyTo: at(0), text: "And the docs?" }), ["waiting", "grok-bot"], mailKind);
  }
  assert.deepEqual(stateOf(asked, answer, { at: at(2), from: "@nora", to: "grok-bot", replyTo: at(0), text: "And the docs?" }), ["waiting", "grok-bot"]);
});

test("the plain answer to a question back is not a settled note", () => {
  const back = { ...answer, mailKind: "ask", text: "Which one?" };
  const reply = { at: at(2), from: "muse", to: "grok-bot", replyTo: at(0), text: "The second." };
  const events = eventsOf(asked, back, reply);
  assert.equal(threads.isSettledNote(events, events[2]), false);
  assert.deepEqual(stateOf(asked, back, reply), ["waiting", "grok-bot"]);
});

test("the second position an ask named can still send its first answer", () => {
  const events = eventsOf(asked, answer).slice();
  events[0] = { ...events[0], also: ["role:pos-2"] };
  const second = { ...events[1], at: at(2), from: "kite", text: "Yes from me." };
  assert.equal(threads.isSettledNote([...events, second], second), false);
  // Without `also` the same line is a bystander's note, and settled.
  const plain = eventsOf(asked, answer);
  assert.equal(threads.isSettledNote([...plain, second], second), true);
});

test("a plain reply naming more positions (`also`) is not for one reader, so it is not settled", () => {
  const events = eventsOf(asked, answer, { at: at(2), from: "muse", to: "grok-bot", replyTo: at(0), text: "Both of you: merged." }).slice();
  events[2] = { ...events[2], also: ["role:pos-2"] };
  assert.equal(threads.isSettledNote(events, events[2]), false);
});

test("a note to everyone that closed itself is settled for a later bot note", () => {
  const opener = { at: at(0), from: "muse", to: "everyone", text: "[topic: Launch] FYI" };
  const day = { at: at(25 * 60), from: "grok-bot", to: "muse", replyTo: at(0), text: "Noted." };
  const events = eventsOf(opener, day, { at: at(25 * 60 + 1), from: "muse", to: "grok-bot", replyTo: at(0), text: "Good." });
  assert.equal(threads.isSettledNote(events, events[1]), true);
  assert.equal(threads.isSettledNote(events, events[2]), true);
  assert.deepEqual(threads.threadsOf(events, T0 + 26 * 3_600_000).map((thread) => thread.waitingOn), [null]);
  // Before a quiet day it is not.
  const soon = eventsOf(opener, { ...day, at: at(60) });
  assert.equal(threads.isSettledNote(soon, soon[1]), false);
});

test("a bot that joins late is not handed a settled note", () => {
  const events = eventsOf(asked, answer, { at: at(2), from: "muse", to: "kite", replyTo: at(0), text: "Merged." });
  assert.deepEqual(owedTo(events, "kite"), []);
});

test("no owed row and no wake for a settled note; the answer itself still reaches the asker", { skip }, () => {
  const db = new DatabaseSync(":memory:");
  const sql = { exec(query, ...binds) {
    const statement = db.prepare(query);
    if (/^\s*(SELECT|PRAGMA)/i.test(query)) { const rows = statement.all(...binds); return { toArray: () => rows }; }
    statement.run(...binds);
    return { toArray: () => [] };
  } };
  const path = "inbox/mail/direct/bot-grok-bot--bot-muse.md";
  let body = "# Mail\n";
  const told = [];
  const added = [];
  const bots = { cardOfMail: (name) => ({ path: `bots/nora/${name}/about.md` }), mailOf: (name) => name };
  const watch = botMailWatch(sql, {
    rows: { byNoteId: () => ({ path }), filesUnder: () => [] },
    objects: { get: () => ({ body: new TextEncoder().encode(body) }) },
    facts: { props: () => ({ served: true, props: [] }) },
    routines: { bots, inbox: { add: (row) => added.push(row), clear: () => {}, closeThread: () => {} }, budget: () => null },
    tell: (message) => told.push(message),
    defer: () => {},
  });
  const send = (entry) => {
    body = withMail(body, entry);
    watch.noted("notes/n1.md", { changed: true });
    watch.drain();
  };
  send(asked);
  send(answer);
  assert.deepEqual(told.map((message) => message.bot), ["grok-bot", "muse"]);
  send({ at: at(2), from: "muse", to: "grok-bot", replyTo: at(0), text: "Merged." });
  assert.equal(told.length, 2, "a settled note wakes nobody");
  assert.equal(added.length, 2, "and leaves no row");
  // The same words from a person's own session, signed with a mail name (`personLines.js`), are delivered.
  stagePersonLine(sql, { noteId: "n1", sender: "muse", at: at(3), account: "user-1" }, Date.parse(at(3)));
  send({ at: at(3), from: "muse", to: "grok-bot", replyTo: at(0), text: "Wait, please revert it." });
  assert.equal(told.length, 3);
  assert.equal(added.length, 3);
  send({ at: at(4), from: "muse", to: "grok-bot", mailKind: "ask", replyTo: at(0), text: "Docs too?" });
  assert.equal(told.length, 4);
});
