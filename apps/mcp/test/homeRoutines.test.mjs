/**
 * A group chat's routines kept in its home, `tex/groups/<words>/routines/` in `@context-lc` (the owner, 2026-11-02:
 * "we have to be able to see it in order to ... see what routines or reminders it's doing";
 * `src/agent/groupRoutines.js`, `src/notes/chatHomeSeal.js`, docs/decisions/texting-assistant/chat-routines.md).
 *
 * The turn is told to write there; a home routine needs no `chat:` line, since the control plane answers it into the
 * home's own chat; a guest chat or a tagger with no account still sets none; and a write there is reported with its
 * writer, through the home's door, for paths inside that home only.
 *
 * Sabotage record (2026-11-02), each fails a test here:
 *  - `announceRoutineChange` without `isHomeRoutinePath`: "a write in a home's routines is reported";
 *  - `attachHomeRoutineReports` without the `inChatHome` filter: "the home's door reports only its own home";
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { announceRoutineChange } from "../src/activity/record.js";
import { READS_AS_CHAT } from "../src/privacy/engine.js";
import { attachPinnedDoors } from "../src/http/pinnedDoors.js";
import { routineScheduleLine } from "../src/notes/routineConfirm.js";
import { attachHomeRoutineReports, markChatHome } from "../src/notes/chatHomeSeal.js";

const HOME = "tex/groups/orbit-lamp-river";

test("a write in a home's routines is reported, with its writer", () => {
  const reports = [];
  const store = { actor: { userId: "user_ada" }, reportRoutineChange: (paths, who) => reports.push({ paths, who }) };
  announceRoutineChange(store, [`${HOME}/routines/daily/shifts.md`, `${HOME}/jobs.md`]);
  assert.deepEqual(reports, [{ paths: [`${HOME}/routines/daily/shifts.md`], who: "user_ada" }]);
});

test("the home's door reports only its own home, and a door to anywhere else reports nothing new", async () => {
  const sent = [];
  const controlPlane = { reportRoutineChange: async (workspaceId, userId, paths) => sent.push({ workspaceId, userId, paths }) };
  const store = {};
  attachHomeRoutineReports(store, { workspaceId: "ws_pin", chatHome: HOME }, controlPlane);
  markChatHome(store, HOME);
  await store.reportRoutineChange([`${HOME}/routines/daily/a.md`, "tex/groups/another-chat-home/routines/daily/b.md"], "user_ada");
  await store.reportRoutineChange(["tex/groups/another-chat-home/routines/daily/b.md"], "user_ada");
  assert.deepEqual(sent, [{ workspaceId: "ws_pin", userId: "user_ada", paths: [`${HOME}/routines/daily/a.md`] }]);
  const setup = {};
  attachHomeRoutineReports(setup, { workspaceId: "ws_pin" }, controlPlane);
  assert.equal(setup.reportRoutineChange, undefined);
});

test("a home routine's save says what the scheduler says of it", async () => {
  const path = `${HOME}/routines/once/photo.md`;
  const line = (answer) => routineScheduleLine({ actor: { userId: "user_ada" }, confirmRoutine: async () => answer() }, path);
  assert.equal(await line(() => ({ ok: true, taken: [{ path, nextRunAt: Date.UTC(2099, 0, 5, 17, 30), timeZone: "America/New_York" }] })), "scheduled: yes, next at Monday, January 5, 2099 at 12:30 PM EST");
  assert.match(await line(() => ({ ok: true, taken: [] })), /^scheduled: no \(the scheduler has not taken/);
  assert.match(await line(() => ({ ok: true, taken: [{ path, nextRunAt: null, timeZone: "America/New_York" }] })), /^scheduled: no \(as written/);
  assert.match(await line(() => { throw new Error("down"); }), /^scheduled: unknown/);
  // An older control plane answers with no `taken`.
  assert.match(await line(() => ({ ok: true })), /^scheduled: unknown/);
  assert.equal(await routineScheduleLine({ confirmRoutine: async () => assert.fail("asked") }, `${HOME}/plan.md`), null);
});

test("the home's door asks only about its own home", async () => {
  const asked = [];
  const store = {};
  attachHomeRoutineReports(store, { workspaceId: "ws_pin", chatHome: HOME }, { reportRoutineChange: async (...args) => (asked.push(args), { ok: true, taken: [] }) });
  markChatHome(store, HOME);
  assert.equal(await store.confirmRoutine("tex/groups/another-chat-home/routines/once/b.md", "user_ada"), null);
  await store.confirmRoutine(`${HOME}/routines/once/a.md`, "user_ada");
  assert.deepEqual(asked, [["ws_pin", "user_ada", [`${HOME}/routines/once/a.md`], { confirm: true }]]);
});

test("work a home's store starts is held by the request that opened it", async () => {
  const held = [];
  const store = { defer: (work) => held.push(work) };
  const session = {
    workspaceId: "ws_team", accessToken: "token", grantScopes: ["context:read", "context:write"], scopes: ["context:read", "context:write"], role: "editor",
    setupReach: { workspaceId: "ws_pin", slug: "context-lc", kind: "shared", role: "editor", chatHome: HOME, grantedNames: [READS_AS_CHAT.slice(1)] },
  };
  attachPinnedDoors(store, session, async () => ({}));
  const home = (await store.openChatHome()).store;
  home.reportRoutineChange = async () => {};
  announceRoutineChange(home, [`${HOME}/routines/once/photo.md`]);
  assert.equal(held.length, 1);
});
