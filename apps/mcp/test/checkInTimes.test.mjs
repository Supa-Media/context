/**
 * The check-in times a person chose (`packages/shared/src/texContract/checkInTimes.cjs`, SUPA-289): the words read one
 * way, the note keeps the rest of itself, and new times reach Tex's schedule for the signed-in person only.
 *
 * ## Sabotage record (2026-12-23, run as temporary local edits and reverted)
 *  1. `areCheckInTimes` without the six cap → "words that name no usable list" fails.
 *  2. `changeSetting` telling Tex before looking at `saved.ok` → "a refused or failed save tells Tex nothing" fails.
 *  3. `heldUntil` without the past-midnight branch → "a time inside quiet hours is held until they end" fails.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { changeSetting } from "../src/http/texPage/serve.js";
import { call as mcpCall, createEgressWorld, TOKEN_MCP, textOf } from "./agentEgressFixtures.mjs";

const require = createRequire(import.meta.url);
const { heldUntil, readCheckInTimes, sayCheckInTimes } = require("../../../packages/shared/src/texContract/checkInTimes.cjs");
const { readQuietHours } = require("../../../packages/shared/src/texContract/quietHoursWindow.cjs");
const { readHabits, settingSet } = require("../../../packages/shared/src/texContract/settingHabits.cjs");

const PATH = "tex/heartbeat.md";
const h = (hour, minute = 0) => hour * 60 + minute;

test("the words a person or the app writes read as the same times, in order, each once", () => {
  assert.deepEqual(readCheckInTimes("6 pm, 8am and 13:30"), [h(8), h(13, 30), h(18)]);
  assert.deepEqual(readCheckInTimes("10:00 AM, 10 am"), [h(10)]);
  assert.deepEqual(readCheckInTimes('"12:00 AM, 12:00 PM"'), [0, h(12)]);
  const six = [0, h(6), h(9, 5), h(12), h(18), h(23, 59)];
  assert.deepEqual(readCheckInTimes(sayCheckInTimes(six)), six);
  assert.ok(sayCheckInTimes([h(10, 11), h(11, 11), h(12, 11), h(22, 11), h(23, 11), h(23, 59)]).length <= 80, "six long times fit what the page may send");
});

test("words that name no usable list are refused, never half read", () => {
  for (const words of ["", "whenever", "8", "8 am, soon", "25:00", "1am,2am,3am,4am,5am,6am,7am", null, 600]) assert.equal(readCheckInTimes(words), null, String(words));
});

test("a time inside quiet hours is held until they end", () => {
  const night = readQuietHours("10 pm to 7 am");
  assert.equal(heldUntil(h(23), night), h(7));
  assert.equal(heldUntil(h(2), night), h(7));
  assert.equal(heldUntil(h(7), night), null);
  assert.equal(heldUntil(h(21, 59), night), null);
  assert.equal(heldUntil(h(13), readQuietHours("12 pm to 2 pm")), h(14));
  assert.equal(heldUntil(h(23), readQuietHours("")), null);
});

function texting() {
  const told = [];
  return { told, env: { TEXTING: { checkInTimes: async (call) => (told.push(call), { taken: true }) } } };
}

test("a save keeps the rest of the note, reads back, reaches Tex for the session's own person, and default takes it off", async () => {
  const world = await createEgressWorld();
  try {
    const via = (name, args) => mcpCall(world.env, TOKEN_MCP, name, args);
    await via("write_note", { path: PATH, content: "---\nquiet-hours: 10 pm to 7 am\n---\nOnly deadlines.\n" });
    const { told, env } = texting();
    assert.deepEqual(await changeSetting(env, { actorUserId: "user_ada" }, via, "checkin_times", "11 pm, 8 am"), { ok: true });
    const note = textOf(await via("read_note", { path: PATH }));
    assert.match(note, /^check-in-times: 8:00 AM, 11:00 PM$/m);
    assert.match(note, /^quiet-hours: 10 pm to 7 am$/m);
    assert.match(note, /Only deadlines\./);
    assert.equal((await readHabits(via)).checkinTimes, "8:00 AM, 11:00 PM");
    assert.deepEqual(told, [{ userId: "user_ada", times: [h(8), h(23)] }]);

    assert.deepEqual(await changeSetting(env, { actorUserId: "user_ada" }, via, "checkin_times", "default"), { ok: true });
    assert.equal((await readHabits(via)).checkinTimes, "10:00 AM, 2:00 PM, 6:00 PM");
    assert.deepEqual(told.at(-1).times, [h(10), h(14), h(18)]);
    // Another setting is none of the schedule's business.
    await changeSetting(env, { actorUserId: "user_ada" }, via, "checkins", false);
    assert.equal(told.length, 2);
  } finally {
    world.restore?.();
  }
});

test("a refused or failed save tells Tex nothing; a Tex that can't be told never fails a save", async () => {
  const { told, env } = texting();
  const down = async () => ({ isError: true, content: [{ type: "text", text: "failed" }] });
  assert.deepEqual(await changeSetting(env, { actorUserId: "user_ada" }, down, "checkin_times", "8 am"), { ok: false, error: "failed" });
  assert.deepEqual(await changeSetting(env, { actorUserId: "user_ada" }, down, "checkin_times", "never"), { ok: false, error: "invalid" });
  assert.deepEqual(told, []);
  const world = await createEgressWorld();
  try {
    const via = (name, args) => mcpCall(world.env, TOKEN_MCP, name, args);
    const broken = { TEXTING: { checkInTimes: async () => Promise.reject(new Error("no such method")) } };
    assert.deepEqual(await changeSetting(broken, { actorUserId: "user_ada" }, via, "checkin_times", "9 am"), { ok: true });
    assert.deepEqual(await changeSetting({}, { actorUserId: "user_ada" }, via, "checkin_times", "9 am"), { ok: true });
  } finally {
    world.restore?.();
  }
});

test("a line a person broke by hand reads as the default, not as no check-ins", async () => {
  const call = async () => ({ content: [{ type: "text", text: "etag: e1\npath: tex/heartbeat.md\n\n---\ncheck-in-times: mornings\n---\n" }] });
  assert.equal((await readHabits(call)).checkinTimes, "10:00 AM, 2:00 PM, 6:00 PM");
  assert.deepEqual(await settingSet(call, "checkin_times", true), { ok: false, error: "invalid" });
});
