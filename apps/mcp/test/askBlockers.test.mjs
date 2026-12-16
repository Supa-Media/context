// A bot's blocker is kept on the ask itself (`src/workspaceStore/askBlockers.js`; Dev2, 2026-12-16): on its inbox row
// and its obligation, read as waiting by every later run, shown as blocked in the Owed tab and the office, and opened
// again by a newer line in its thread or when it lapses.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { owedList } from "../src/workspaceStore/owedList.js";
import { MAX_BLOCK_MS, blockAsk } from "../src/workspaceStore/askBlockers.js";
import { taskItem, workList } from "../src/orient/workList.js";

function sqlite() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(q, ...args) {
      const result = db.prepare(q).all(...args);
      return { toArray: () => result };
    },
  };
}

// Invented bots, notes and people only.
const NOW = Date.UTC(2026, 11, 16, 15, 0, 0);
const HOUR = 3_600_000;
const PATHS = { "n-1": "areas/build/mail/lead.md", "n-2": "projects/plan.md" };
const rows = { byNoteId: (id) => (PATHS[id] ? { path: PATHS[id] } : null) };

function world(clock = { now: NOW }) {
  const sql = sqlite();
  const owed = obligations(sql);
  const inbox = botInbox(sql, { rows, now: () => clock.now });
  inbox.add({ bot: "builder", noteId: "n-1", note: PATHS["n-1"], kind: "mail", from: "lead", at: NOW - HOUR, ask: true, addressed: "one", thread: "t_a" });
  owed.open({ source: "mail", noteId: "n-1", thread: "t_a", owedBy: "builder", at: NOW - HOUR });
  return { sql, owed, inbox, clock };
}
const work = (w, at = w.clock.now) => w.inbox.check("builder", () => true, at, true);
const tasks = async (items) => JSON.parse((await workList("builder", { items, cursor: 1 }, { managed: true })).content[0].text).tasks;

test("a blocker on a mail ask makes the next work list show it waiting on its owner", async () => {
  const w = world();
  const [item] = work(w);
  assert.ok(Array.isArray(item.workKey));
  const [task] = await tasks([item]);
  assert.equal(task.disposition, "actionable");
  assert.equal(w.inbox.block("builder", { workKey: item.workKey, on: "Release lead", until: NOW + 2 * HOUR }, NOW), true);
  const [after] = work(w);
  assert.equal(after.state, "blocked");
  assert.deepEqual(after.blocker, { owner: "Release lead", doneWhen: null, due: NOW + 2 * HOUR });
  const [blocked] = await tasks([after]);
  assert.equal(blocked.disposition, "waiting");
  assert.equal(blocked.blocker.owner, "Release lead");
  assert.notEqual(blocked.version, task.version);
});

test("the blocker is on the obligation too: the Owed tab reads it as blocked, never as waiting on the bot", () => {
  const w = world();
  const [item] = work(w);
  w.inbox.block("builder", { workKey: item.workKey, on: "Release lead", until: NOW + 2 * HOUR }, NOW);
  const answer = owedList(w.sql, { actors: ["builder"], sees: () => true, pathOf: (id) => PATHS[id] ?? null, now: NOW + 1 });
  assert.equal(answer.yours.length, 1);
  assert.equal(answer.yours[0].state, "blocked");
  assert.equal(answer.yours[0].blockedOn, "Release lead");
  assert.equal(answer.yours[0].blockedUntil, NOW + 2 * HOUR);
  assert.deepEqual(answer.counts.yours, { open: 1, working: 0, waiting: 0, blocked: 1, overdue: 0 });
});

test("a newer line in the thread opens the ask and its obligation again", () => {
  const w = world();
  const [item] = work(w);
  w.inbox.block("builder", { workKey: item.workKey, on: "Release lead", until: NOW + 2 * HOUR }, NOW);
  w.clock.now = NOW + 120_000;
  w.inbox.add({ bot: "builder", noteId: "n-1", note: PATHS["n-1"], kind: "mail", from: "lead", at: NOW + 60_000, ask: true, addressed: "one", thread: "t_a" });
  w.owed.open({ source: "mail", noteId: "n-1", thread: "t_a", owedBy: "builder", at: NOW + 60_000 });
  const [after] = work(w);
  assert.equal(after.state, undefined);
  assert.equal(after.blocker, undefined);
  const answer = owedList(w.sql, { actors: ["builder"], sees: () => true, pathOf: (id) => PATHS[id] ?? null, now: w.clock.now });
  assert.equal(answer.yours[0].state, "waiting");
});

test("a blocker lapses on its own, at most a day out, and an old line in the thread doesn't reopen it", () => {
  const w = world();
  const [item] = work(w);
  w.inbox.block("builder", { workKey: item.workKey, on: "x".repeat(200), until: NOW + 30 * 24 * HOUR }, NOW);
  // A repeated save of the line it already saw leaves the blocker.
  w.inbox.add({ bot: "builder", noteId: "n-1", note: PATHS["n-1"], kind: "mail", from: "lead", at: NOW - HOUR, ask: true, addressed: "one", thread: "t_a" });
  const [held] = work(w, NOW + HOUR);
  assert.equal(held.blocker.owner.length, 80);
  assert.equal(held.blocker.due, NOW + MAX_BLOCK_MS);
  const [lapsed] = work(w, NOW + MAX_BLOCK_MS + 1);
  assert.equal(lapsed.blocker, undefined);
});

test("only a named owner and a future time block; a stranger's ask, an unknown key and a past time do nothing", () => {
  const w = world();
  const [item] = work(w);
  assert.equal(w.inbox.block("builder", { workKey: item.workKey, on: " ", until: NOW + HOUR }, NOW), false);
  assert.equal(w.inbox.block("builder", { workKey: item.workKey, on: "Lead", until: NOW - 1 }, NOW), false);
  assert.equal(w.inbox.block("builder", { workKey: ["nope", "t_a"], on: "Lead", until: NOW + HOUR }, NOW), false);
  assert.equal(w.inbox.block("someone-else", { workKey: item.workKey, on: "Lead", until: NOW + HOUR }, NOW), false);
  assert.equal(blockAsk(w.sql, { bot: "builder", workKey: "not a key", on: "Lead", until: NOW + HOUR, at: NOW }), false);
  assert.equal(work(w)[0].blocker, undefined);
  // Another bot's obligation in the same thread is never blocked by this one.
  w.owed.open({ source: "mail", noteId: "n-1", thread: "t_a", owedBy: "reviewer", at: NOW - HOUR });
  w.inbox.block("builder", { workKey: item.workKey, on: "Lead", until: NOW + HOUR }, NOW);
  const theirs = owedList(w.sql, { actors: ["reviewer"], sees: () => true, pathOf: (id) => PATHS[id] ?? null, now: NOW + 1 });
  assert.equal(theirs.yours[0].state, "waiting");
});

test("the gateway finds the ask behind a task only at the version the bot saw, and never a lifecycle step", async () => {
  const w = world();
  const items = work(w);
  const [task] = await tasks(items);
  assert.equal(await taskItem("builder", items, task.id, task.version), items[0]);
  assert.equal(await taskItem("builder", items, task.id, "0".repeat(24)), null);
  const step = { ...items[0], lifecycle: { step: "code", state: "active" } };
  const [stepTask] = await tasks([step]);
  assert.equal(await taskItem("builder", [step], stepTask.id, stepTask.version), null);
});
