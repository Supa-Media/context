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
