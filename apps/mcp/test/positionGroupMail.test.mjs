// SUPA-234 "Group and inbox behavior" on the real store (`orgCoreStore.mjs` adapter): in a project's mail, Engineering
// and QA each owe an answer, Operations gets an FYI. Engineering's reply clears only its ask; reads and acks clear none.
import assert from "node:assert/strict";
import { test } from "node:test";

import { createStoreAdapter } from "./orgCoreStore.mjs";
import { chart } from "../src/workspaceStore/positionMail.js";
import { actsAs, positionInbox, settleRef, startRef } from "../src/workspaceStore/positionConversations.js";

const SEED = {
  actors: { Lee: { kind: "human" }, Atlas: { kind: "bot" }, Wren: { kind: "bot" }, Beacon: { kind: "bot" }, Quill: { kind: "bot" } },
  positions: [
    { id: "pos-1", title: "Ops lead", aliases: ["ops-lead"], holder: "Beacon", manager: "pos-7" },
    { id: "pos-2", title: "Engineering lead", aliases: ["engineering"], holder: "Atlas", manager: "pos-7" },
    { id: "pos-5", title: "QA lead", aliases: ["qa"], holder: "Wren", manager: "pos-7" },
    { id: "pos-7", title: "Company lead", aliases: [], holder: "Lee", manager: null },
    { id: "pos-9", title: "Executive assistant", aliases: [], holder: "Quill", manager: "pos-7" },
  ],
  powers: [{ assistant: "pos-9", person: "Lee", powers: ["mail", "obligations"], limit: ["pos-7"] }],
};
const PROJECT = "projects/launch/mail.md";

function world() {
  const w = createStoreAdapter().create(SEED);
  const inbox = (as, by) => {
    const found = positionInbox(w.sql, w.bots, { as, by, routing: { hold: [] }, now: w.now() });
    assert.ok(found.ok, `inbox of ${as}`);
    return found.items.map((item) => w.topicOf(item.noteId, item.thread));
  };
  const ask = (to, topic) => {
    const sent = w.write(PROJECT, { from: "beacon", to: `role:${to}`, mailKind: "ask", text: `[topic: ${topic}] Can you take this?` });
    return { ...sent, ref: w.refOf(sent.noteId, sent.line.thread, to) };
  };
  return { w, inbox, ask };
}

test("SUPA-234 group mail: each addressed position owes its own ask and is woken; an FYI owes nothing", () => {
  const { w, inbox, ask } = world();
  const eng = ask("pos-2", "Ship the fix");
  const qa = ask("pos-5", "Test the fix");
  assert.deepEqual(eng.told, ["atlas"]);
  assert.deepEqual(qa.told, ["wren"]);
  assert.match(eng.ref, /^r_/);
  assert.match(qa.ref, /^r_/);
  assert.notEqual(eng.ref, qa.ref);
  const fyi = w.write(PROJECT, { from: "beacon", to: "everyone", mailKind: "note", text: "[topic: Heads up] The fix lands Friday." });
  assert.deepEqual(w.sql.exec("SELECT position FROM ws_position_mail WHERE note_id = ? AND thread = ?", fyi.noteId, fyi.line.thread).toArray(), []);
  assert.deepEqual(w.sql.exec("SELECT ref FROM ws_mail_refs WHERE note_id = ? AND thread = ?", fyi.noteId, fyi.line.thread).toArray(), []);
  assert.deepEqual(inbox("pos-2", "atlas"), ["Ship the fix"]);
  assert.deepEqual(inbox("pos-5", "wren"), ["Test the fix"]);
  assert.deepEqual(inbox("pos-1", "beacon"), []);
});

test("SUPA-234 group mail: an ack picks up an ask and settles nothing; a reply by reference settles only its own ask", () => {
  const { w, inbox, ask } = world();
  const eng = ask("pos-2", "Ship the fix");
  ask("pos-5", "Test the fix");
  // Engineering acks ("on it") in its thread: still owed.
  w.write(PROJECT, { from: "atlas", to: "role:pos-1", mailKind: "ack", replyTo: w.openerAt(eng.noteId, eng.line.thread), text: "On it." });
  assert.ok(startRef(w.sql, { ref: eng.ref, by: "atlas", at: w.now() }).ok !== false);
  assert.deepEqual(inbox("pos-2", "atlas"), ["Ship the fix"]);
  // QA writes an FYI in Engineering's thread: it clears nothing of Engineering's, nor its own.
  w.write(PROJECT, { from: "wren", to: "everyone", mailKind: "note", replyTo: w.openerAt(eng.noteId, eng.line.thread), text: "Watching this one." });
  assert.deepEqual(inbox("pos-2", "atlas"), ["Ship the fix"]);
  assert.deepEqual(inbox("pos-5", "wren"), ["Test the fix"]);
  // Engineering answers by reference: only its ask clears.
  w.write(PROJECT, { from: "atlas", to: "role:pos-1", mailKind: "note", replyTo: w.openerAt(eng.noteId, eng.line.thread), text: "Shipped." });
  const acting = actsAs(chart(w.sql), "atlas", "pos-2", { now: w.now() });
  const done = settleRef(w.sql, { ref: eng.ref, by: "atlas", at: w.now(), signer: "atlas for pos-2", acting });
  assert.ok(done.receipt, "a receipt for the settled ask");
  assert.deepEqual(inbox("pos-2", "atlas"), []);
  assert.deepEqual(inbox("pos-5", "wren"), ["Test the fix"]);
});

test("SUPA-234 group mail: a person-held position asked in a project reaches its assistant, owed by the person", () => {
  const { w, inbox, ask } = world();
  const lead = ask("pos-7", "Approve the date");
  assert.deepEqual(lead.told, ["quill"]);
  assert.match(lead.ref, /^r_/);
  assert.deepEqual(inbox("pos-7", "quill"), ["Approve the date"]);
  assert.deepEqual(inbox("pos-2", "atlas"), []);
});

// One ask line owed by several positions (`[also: role:pos-5]` after its topic, `mail.cjs` `alsoOf`): stored once, and
// each position owes, is woken for and settles its own ask.
test("SUPA-234 group mail: one ask line owed by Engineering and QA opens an ask for each; each reply settles only its own", () => {
  const { w, inbox } = world();
  const sent = w.write(PROJECT, { from: "beacon", to: "role:pos-2", also: ["role:pos-5"], mailKind: "ask", text: "[topic: Ship and test] Can you both take this?" });
  assert.equal(sent.line.topic, "Ship and test");
  assert.deepEqual(sent.line.also, ["role:pos-5"]);
  assert.deepEqual([...sent.told].sort(), ["atlas", "wren"]);
  const eng = w.refOf(sent.noteId, sent.line.thread, "pos-2");
  const qa = w.refOf(sent.noteId, sent.line.thread, "pos-5");
  assert.match(eng, /^r_/);
  assert.match(qa, /^r_/);
  assert.notEqual(eng, qa);
  // Stored once: one line in the note, one entry per position owing it.
  const lines = w.sql.exec("SELECT position FROM ws_position_mail WHERE note_id = ? AND thread = ? ORDER BY position", sent.noteId, sent.line.thread).toArray();
  assert.deepEqual(lines.map((row) => row.position), ["pos-2", "pos-5"]);
  assert.deepEqual(inbox("pos-2", "atlas"), ["Ship and test"]);
  assert.deepEqual(inbox("pos-5", "wren"), ["Ship and test"]);
  assert.deepEqual(inbox("pos-1", "beacon"), []);
  // An ack from Engineering settles nothing.
  const opener = w.openerAt(sent.noteId, sent.line.thread);
  w.write(PROJECT, { from: "atlas", to: "role:pos-1", mailKind: "ack", replyTo: opener, text: "On it." });
  assert.deepEqual(inbox("pos-2", "atlas"), ["Ship and test"]);
  // Engineering answers in the shared thread: QA still owes its own.
  w.write(PROJECT, { from: "atlas", to: "role:pos-1", mailKind: "note", replyTo: opener, text: "Shipped." });
  const acting = actsAs(chart(w.sql), "atlas", "pos-2", { now: w.now() });
  assert.ok(settleRef(w.sql, { ref: eng, by: "atlas", at: w.now(), signer: "atlas for pos-2", acting }).receipt);
  assert.deepEqual(inbox("pos-2", "atlas"), []);
  assert.deepEqual(inbox("pos-5", "wren"), ["Ship and test"]);
  // QA's own answer clears QA's.
  w.write(PROJECT, { from: "wren", to: "role:pos-1", mailKind: "note", replyTo: opener, text: "Tested." });
  const qaActing = actsAs(chart(w.sql), "wren", "pos-5", { now: w.now() });
  assert.ok(settleRef(w.sql, { ref: qa, by: "wren", at: w.now(), signer: "wren for pos-5", acting: qaActing }).receipt);
  assert.deepEqual(inbox("pos-5", "wren"), []);
});

test("SUPA-234 group mail: a line owed by a bot-held and a person-held position reaches the holder and the assistant", () => {
  const { w, inbox } = world();
  const sent = w.write(PROJECT, { from: "beacon", to: "role:pos-2", also: ["role:pos-7", "role:pos-2"], mailKind: "ask", text: "[topic: Date and build] Can you each confirm?" });
  assert.deepEqual(sent.line.also, ["role:pos-7"]);
  assert.deepEqual([...sent.told].sort(), ["atlas", "quill"]);
  assert.deepEqual(inbox("pos-2", "atlas"), ["Date and build"]);
  assert.deepEqual(inbox("pos-7", "quill"), ["Date and build"]);
  assert.match(w.refOf(sent.noteId, sent.line.thread, "pos-7"), /^r_/);
});

test("SUPA-234 group mail: in a position conversation an ask naming other positions is owed only by the one it is to", () => {
  const { w } = world();
  const sent = w.write("inbox/mail/direct/pos-1--pos-2.md", { from: "beacon", to: "role:pos-2", also: ["role:pos-5"], mailKind: "ask", text: "[topic: Pair only] Can you?" });
  // A conversation is between its two positions: only the one it is to owes the ask.
  assert.match(w.refOf(sent.noteId, sent.line.thread, "pos-2"), /^r_/);
  assert.equal(w.refOf(sent.noteId, sent.line.thread, "pos-5"), undefined);
  assert.deepEqual(sent.told, ["atlas"]);
});

test("SUPA-234 group mail: a text that names [also: …] itself is refused, so no position is owed unchecked", () => {
  const { w } = world();
  assert.throws(() => w.write(PROJECT, { from: "beacon", to: "role:pos-2", mailKind: "ask", text: "[topic: Sneak] [also: role:pos-5] Can you?" }), /pass the other positions in mail\.also/);
});
