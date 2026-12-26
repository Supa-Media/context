/**
 * What one message sent from the Agent Mail page asks of the workspace object (SUPA-292, 2026-12-23), over the real
 * thing (`mailActWorld.mjs`). Every send opened each position's and each area's note, a call at a time, and listed every
 * note there is, to find one bot: about twelve seconds each in production, where a test copy with three positions took
 * under one. What it asks must not grow with the organization.
 *
 * Sabotage: take `seatHere` out of `resolveRole` → "a send asks the same" fails; drop `narrow` in `listed` → the
 * whole-tree case fails; drop `sees` from the `seat` action → "a position they may not open" fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { actorFor } from "../src/context/identity.js";
import { loadPrivacyState } from "../src/privacy/state.js";
import { sendPositionMail } from "../src/tools/notes/mailPosition.js";
import { keepRead, takeRead } from "../src/tools/notes/readAhead.js";
import { actWorld } from "./mailActWorld.mjs";

/** The calls the workspace object answers while `work` runs: `op` and what it was asked. */
async function callsOf(w, work) {
  const object = w.env.WORKSPACE_STORE.get(w.env.WORKSPACE_STORE.idFromName("workspace:wTeam"));
  const fetch = object.fetch;
  const calls = [];
  object.fetch = async (request, ...rest) => {
    const op = [...request.headers.values()].map((value) => /"op":"([^"]+)"/.exec(decodeURIComponent(value))?.[1]).find(Boolean);
    calls.push({ op, body: await request.clone().json().catch(() => ({})) });
    return await fetch.call(object, request, ...rest);
  };
  try {
    return { answer: await work(), calls: calls.filter(({ op }) => op !== "ws.meaning.build") };
  } finally {
    object.fetch = fetch;
  }
}

const seat = (pos, actor) => `---\nkind: bot\npos: ${pos}\nactor: ${actor}\ntitle: Seat ${pos}\n---\n\n# Seat\n`;

test("a send asks the same of the object however many positions and areas there are, and never lists the whole tree", async () => {
  const w = await actWorld();
  const send = async () => {
    const start = await callsOf(w, () => w.act("nora", { start: { to: "pos-2", topic: `Budget ${Math.random()}`, text: "Can you check it?" } }));
    assert.equal(start.answer.status, 200, JSON.stringify(start.answer));
    const reply = await callsOf(w, () => w.act("nora", { reply: { thread: start.answer.thread, text: "And this one?" } }));
    assert.equal(reply.answer.status, 200, JSON.stringify(reply.answer));
    return [start.calls, reply.calls];
  };
  await send();
  const before = await send();
  for (let at = 0; at < 30; at += 1) {
    await w.put(`organization/positions/seat-${at}/about.md`, seat(10 + at, `bot-${at}`));
    await w.put(`areas/area-${at}/about.md`, `---\nposition: pos-${10 + at}\n---\n\n# Area\n`);
  }
  const after = await send();
  after.forEach((calls, index) => assert.deepEqual(calls.map(({ op }) => op).sort(), before[index].map(({ op }) => op).sort()));
  assert.ok(after[1].length <= 22, `a reply is ${after[1].length} calls`);
  for (const { op, body } of after.flat()) if (op === "ws.rows.manifest") assert.match(body.folder ?? "", /^(bots|areas\/bots|areas\/people)$/);
});

test("a position they may not open is not named to them, whoever holds it", async () => {
  const w = await actWorld();
  const store = await w.called("kim", {}, async (_request, held) => held);
  assert.deepEqual((await store.objectBots.position("seat", { as: "pos-3" })).seat, { id: "pos-3", kind: "bot", actor: "birch" });
  w.team.rows.putRules({ ...w.team.rows.rules(), accessVersion: 2, notes: [{ path: "organization/positions/reviewer/about.md", visibility: "private" }] });
  const hidden = await store.objectBots.position("seat", { as: "pos-3" });
  assert.deepEqual(hidden, await store.objectBots.position("seat", { as: "pos-99" }), "hidden and missing read the same");
  assert.equal(hidden.ok, false);
});

/**
 * How many calls deep the longest line of them is, one waiting for another: each call takes one turn of a clock of our
 * own, and turns are counted. A busy object makes each turn a wait of its own (2026-12-25: 0.1 to 0.8 seconds each), so
 * this, more than the number of calls, is how long a person's message takes to be saved.
 */
async function turnsOf(w, work) {
  const get = w.env.WORKSPACE_STORE.get.bind(w.env.WORKSPACE_STORE);
  const held = new Map();
  let waiting = [];
  let turns = 0;
  let done = false;
  w.env.WORKSPACE_STORE.get = (id) => {
    const object = get(id);
    if (!held.has(object)) {
      const { fetch } = object;
      held.set(object, fetch);
      object.fetch = async (request, ...rest) => {
        const op = [...request.headers.values()].map((value) => /"op":"([^"]+)"/.exec(decodeURIComponent(value))?.[1]).find(Boolean);
        if (op !== "ws.meaning.build") await new Promise((go) => waiting.push(go));
        return await fetch.call(object, request, ...rest);
      };
    }
    return object;
  };
  try {
    const answer = work().finally(() => (done = true));
    let idle = 0;
    while (!done) {
      const before = waiting.length;
      await new Promise((go) => setTimeout(go, 5));
      // Everything that can be asked by now has been: the calls held go together, as one turn.
      idle = waiting.length > 0 && waiting.length === before ? idle + 1 : 0;
      if (idle < 2) continue;
      const now = waiting;
      waiting = [];
      turns += 1;
      idle = 0;
      now.forEach((go) => go());
    }
    return { answer: await answer, turns };
  } finally {
    w.env.WORKSPACE_STORE.get = get;
    for (const [object, fetch] of held) object.fetch = fetch;
  }
}

// Sabotage: take `askAhead` or the `Promise.all` out of `reply` → the reply's turns; read the note again in
// `mailNoteAt` (drop `takeRead`) → both; look the row up after the save (drop `landed`) → both.
test("a reply and a close wait for the object in few turns, asking at once what does not depend on the answer before", async () => {
  const w = await actWorld();
  const start = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  const reply = await turnsOf(w, () => w.act("nora", { reply: { thread: start.thread, text: "And this one?" } }));
  assert.equal(reply.answer.status, 200, JSON.stringify(reply.answer));
  assert.ok(reply.turns <= 10, `a reply waited ${reply.turns} turns`);
  const close = await turnsOf(w, () => w.act("nora", { close: start.thread }));
  assert.equal(close.answer.status, 200, JSON.stringify(close.answer));
  assert.ok(close.turns <= 10, `a close waited ${close.turns} turns`);
});

// Sabotage: hand the read ahead to every attempt (`mailNoteAt`, and `takeRead` keeping it) → the send gives up.
test("a reply to a note that changed after it was read keeps both lines", async () => {
  const w = await actWorld();
  const start = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  const object = w.env.WORKSPACE_STORE.get(w.env.WORKSPACE_STORE.idFromName("workspace:wTeam"));
  const { fetch } = object;
  let reads = 0;
  let between = null;
  object.fetch = async (request, ...rest) => {
    const op = [...request.headers.values()].map((value) => /"op":"([^"]+)"/.exec(decodeURIComponent(value))?.[1]).find(Boolean);
    if (op === "get" && between === null) reads += 1;
    // The marks are staged once the note is read and before it is saved: another line lands there, first.
    if (op === "ws.mail.urgent" && between === null) {
      object.fetch = fetch;
      between = await w.act("kim", { reply: { thread: start.thread, text: "Landed in between" } });
      object.fetch = again;
    }
    return await fetch.call(object, request, ...rest);
  };
  let after = 0;
  const again = async (request, ...rest) => {
    const op = [...request.headers.values()].map((value) => /"op":"([^"]+)"/.exec(decodeURIComponent(value))?.[1]).find(Boolean);
    if (op === "get") after += 1;
    return await fetch.call(object, request, ...rest);
  };
  const reply = await w.act("nora", { reply: { thread: start.thread, text: "Read before that" } });
  object.fetch = fetch;
  assert.deepEqual([between?.status, reply.status], [200, 200], JSON.stringify([between, reply]));
  assert.equal(reads, 1, "read once, ahead");
  assert.ok(after >= 1, "the save met the other line, and the note was read again");
  const text = await w.textAt("inbox/mail/direct/pos-1--pos-2.md");
  for (const words of ["Landed in between", "Read before that"]) assert.equal(text.split(words).length, 2, `"${words}" is there once`);
});

// Sabotage: take `dropRead` out of `sendPositionMail` → the reply is told its thread is not there.
test("a position line refused after its note was read leaves nothing for the next line on that store", async () => {
  const w = await actWorld();
  await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  const path = "inbox/mail/direct/pos-1--pos-2.md";
  await w.called("nora", {}, async (_request, store, session) => {
    let ahead = null;
    const refused = async () => {
      ahead = takeRead(store, path);
      keepRead(store, path, ahead);
      return { isError: true, content: [{ type: "text", text: "refused" }] };
    };
    const { rules, overrides } = await loadPrivacyState(store);
    store.actor = actorFor(session);
    const sent = await sendPositionMail(store, "private", rules, overrides, { mail: { to: "role:pos-2", text: "Hello" } }, refused);
    assert.equal(sent.isError, true);
    assert.notEqual(ahead, null, "the note was read ahead for this line");
    assert.equal(takeRead(store, path), null);
  });
});
