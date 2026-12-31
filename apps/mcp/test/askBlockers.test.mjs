// A bot's blocker is kept on the ask itself (`src/workspaceStore/askBlockers.js`; Dev2, 2026-12-16): on its inbox row
// and its obligation, read as waiting by every later run, shown as blocked in the Owed tab and the office, and opened
// again by a newer line in its thread or when it lapses.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { work as runnerWork } from "../../../infra/bot-runner/src/work.mjs";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { owedList } from "../src/workspaceStore/owedList.js";
import { MAX_BLOCK_MS, blockAsk } from "../src/workspaceStore/askBlockers.js";
import { askStates, withAskStates } from "../src/workspaceStore/askStates.js";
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
const rows = {
  byNoteId: (id) => (PATHS[id] ? { path: PATHS[id] } : null),
  byPath: (path) => { const noteId = Object.keys(PATHS).find((id) => PATHS[id] === path); return noteId ? { noteId } : null; },
};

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
  assert.deepEqual(after.blocker, { owner: "Release lead", doneWhen: null, due: NOW + 2 * HOUR, until: NOW + 2 * HOUR });
  const [blocked] = await tasks([after]);
  assert.equal(blocked.disposition, "waiting");
  assert.equal(blocked.blocker.owner, "Release lead");
  // Its key is the one it was settled under (SUPA-325): a new one came straight back and woke the bot again.
  assert.equal(blocked.version, task.version);
});

// A mail row settled as blocked came back at once under a new key, and woke its bot again (Growth Lead, 2026-12-24: one
// row, three keys in a day). The blocker's owner and due time were in the key, and a deadline past a day is cut to a day
// from now, so each settling gave another.
test("mail settled with a far deadline keeps its key, however often it is settled, and the snapshot still tells", async () => {
  const w = world();
  const list = async (items) => JSON.parse((await workList("builder", { items, cursor: 1 }, { managed: true })).content[0].text);
  const settle = (item) => assert.equal(w.inbox.block("builder", { workKey: item.workKey, on: "Release lead", until: NOW + 30 * 24 * HOUR }, w.clock.now), true);
  const open = await list(work(w));
  settle(work(w)[0]);
  const first = await list(work(w));
  w.clock.now += 5 * 60_000;
  settle(work(w)[0]);
  const second = await list(work(w));
  assert.deepEqual([first, second].map(({ tasks: [task] }) => [task.version, task.disposition]), Array(2).fill([open.tasks[0].version, "waiting"]));
  assert.notEqual(first.tasks[0].blocker.due, second.tasks[0].blocker.due);
  assert.equal(new Set([open, first, second].map(({ snapshot }) => snapshot)).size, 3, "an unchanged-snapshot reply can't hide the blocker");
  // It is still found by that key, to settle again.
  const items = work(w);
  assert.equal(await taskItem("builder", items, open.tasks[0].id, open.tasks[0].version), items[0]);
});

test("settled mail opens again when its blocker lapses, and under a new key when a line arrives in its thread", async () => {
  const w = world();
  const [open] = await tasks(work(w));
  w.inbox.block("builder", { workKey: work(w)[0].workKey, on: "Release lead", until: NOW + 30 * 24 * HOUR }, NOW);
  const [lapsed] = await tasks(work(w, NOW + MAX_BLOCK_MS + 1));
  assert.deepEqual([lapsed.disposition, lapsed.blocker, lapsed.version], ["actionable", undefined, open.version]);
  w.clock.now = NOW + 120_000;
  w.inbox.add({ bot: "builder", noteId: "n-1", note: PATHS["n-1"], kind: "mail", from: "lead", at: NOW + 60_000, ask: true, addressed: "one", thread: "t_a" });
  const [answered] = await tasks(work(w));
  assert.equal(answered.disposition, "actionable");
  assert.notEqual(answered.version, open.version, "a run that settled the old line is offered the new one");
});

test("mail the bot has read or acknowledged keeps its key too when it is settled as blocked", async () => {
  const w = world();
  const asks = withAskStates(w.inbox, askStates(w.sql, { rows, now: () => w.clock.now }), w.sql, { rows, now: () => w.clock.now });
  asks.add({ bot: "builder", noteId: "n-1", note: PATHS["n-1"], kind: "mail", from: "lead", at: NOW - HOUR / 2, ask: true, addressed: "one", thread: "t_b" });
  const read = () => asks.check("builder", () => true, w.clock.now, true).find((item) => item.thread === "t_b");
  const settledAt = async (state) => {
    const open = read();
    assert.equal(open.state, state);
    const [before] = await tasks([open]);
    assert.equal(w.inbox.block("builder", { workKey: open.workKey, on: "Release lead", until: w.clock.now + HOUR }, w.clock.now), true);
    const [after] = await tasks([read()]);
    assert.deepEqual([after.state, after.disposition, after.version], ["blocked", "waiting", before.version], state);
    assert.doesNotMatch(JSON.stringify(after), /askState/);
    w.clock.now += 2 * HOUR; // The blocker lapses.
  };
  await settledAt("seen");
  asks.clear("builder", { noteId: "n-1", note: PATHS["n-1"] }, w.clock.now, { ack: true, thread: "t_b" });
  await settledAt("accepted");
});

// The runner's own ledger, over the real list: it shows a row its wake named as one to look into, so only the key it was
// settled under keeps it from being handed back (`infra/bot-runner/src/workHints.mjs` `wokenFor`).
test("a run woken for a mail row and settling it as blocked is not offered it again", async () => {
  const w = world();
  const dir = mkdtempSync(join(tmpdir(), "settled-mail-"));
  mkdirSync(join(dir, "inbox"));
  mkdirSync(join(dir, "taken"));
  const call = async ({ block, ...page }) => {
    const items = work(w);
    if (block) {
      const item = await taskItem("builder", items, block.id, block.version);
      if (item === null) throw new Error("Stale");
      assert.equal(w.inbox.block("builder", { workKey: item.workKey, on: block.on, until: block.until }, w.clock.now), true);
    }
    return JSON.parse((await workList("builder", { items: work(w), cursor: 1 }, { ...page, managed: true, ...(block ? { blocked: true } : {}) })).content[0].text);
  };
  const [task] = await tasks(work(w));
  const woken = process.env.RUN_WOKEN;
  process.env.RUN_WOKEN = task.id;
  try {
    await runnerWork(dir, call, ["start"]);
    const [row] = await runnerWork(dir, call, ["list"]);
    await runnerWork(dir, call, ["claim", row.claim]);
    assert.equal(await runnerWork(dir, call, ["blocked", row.claim, "bot", "Release lead", "2099-01-01", "asked in the thread"]), "blocked");
    assert.deepEqual(await runnerWork(dir, call, ["refresh"]), []);
  } finally {
    if (woken === undefined) delete process.env.RUN_WOKEN;
    else process.env.RUN_WOKEN = woken;
    rmSync(dir, { recursive: true, force: true });
  }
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

// A project, lifecycle step or decision has no ask row: its blocker is kept by task id and version (Dev2, 2026-12-16:
// Workhorse's first run on the new code filed 26 project and step blockers, all "not saved").
test("a blocker on a project is kept by task id and version, and reads as waiting until the project changes", async () => {
  const w = world();
  const project = { note: "projects/plan.md", role: "builder", status: "build", priority: "p1" };
  const list = async (blocks = []) => JSON.parse((await workList("builder", { items: [], projects: [project], cursor: 1, ...(blocks.length ? { taskBlocks: blocks } : {}) }, { managed: true })).content[0].text);
  const before = await list();
  const [task] = before.tasks;
  assert.equal(task.disposition, "review");
  assert.equal(w.inbox.block("builder", { task: task.id, version: task.version, on: "Design lead", until: NOW + 2 * HOUR }, NOW), true);
  const blocks = w.inbox.taskBlocks("builder", NOW + 1);
  assert.deepEqual(blocks, [{ task: task.id, version: task.version, owner: "Design lead", due: NOW + 2 * HOUR }]);
  const after = await list(blocks);
  assert.equal(after.tasks[0].disposition, "waiting");
  assert.equal(after.tasks[0].blocker.owner, "Design lead");
  assert.equal(after.tasks[0].version, task.version, "the claim key doesn't move");
  assert.notEqual(after.snapshot, before.snapshot, "an unchanged-snapshot reply can't hide the blocker");
  // The project moved on: a new version opens it again.
  project.status = "qa";
  assert.equal((await list(blocks)).tasks[0].disposition, "review");
  // And the blocker lapses by itself.
  assert.deepEqual(w.inbox.taskBlocks("builder", NOW + 2 * HOUR), []);
});

test("a task blocker needs a fingerprint id and version, an owner and a future until", () => {
  const w = world();
  const id = "a".repeat(24);
  assert.equal(w.inbox.block("builder", { task: "projects/plan.md", version: id, on: "Lead", until: NOW + HOUR }, NOW), false);
  assert.equal(w.inbox.block("builder", { task: id, version: id, on: "", until: NOW + HOUR }, NOW), false);
  assert.equal(w.inbox.block("builder", { task: id, version: id, on: "Lead", until: NOW - 1 }, NOW), false);
  assert.equal(w.inbox.block("builder", { task: id, version: id, on: "Lead", until: NOW + 3 * MAX_BLOCK_MS }, NOW), true);
  assert.equal(w.inbox.taskBlocks("builder", NOW)[0].due, NOW + MAX_BLOCK_MS);
  assert.deepEqual(w.inbox.taskBlocks("someone-else", NOW), []);
});

test("role mail with no obligation of the bot's keeps its blocker by task id and version", async () => {
  const w = world();
  const id = "b".repeat(24);
  const version = "c".repeat(24);
  const workKey = ["position", "pos-9", "n-1", "t_b"];
  // No obligation names this bot for that thread, so the ask itself can't hold it.
  assert.equal(w.inbox.block("builder", { workKey, on: "Lead", until: NOW + HOUR }, NOW), false);
  assert.equal(w.inbox.block("builder", { workKey, task: id, version, on: "Lead", until: NOW + HOUR }, NOW), true);
  assert.deepEqual(w.inbox.taskBlocks("builder", NOW), [{ task: id, version, owner: "Lead", due: NOW + HOUR }]);
});

// SUPA-367: a waiting project row has an intrinsic blocker of its own; the saved ws_bot_task_blocks row pins the version
// and holds the row to its recheck (`until`), capped at 24h from when the block was recorded (blockFields).
test("a waiting project row with an intrinsic blocker reads its saved block as until, and opens again on a new version or expiry", async () => {
  const w = world();
  const project = { note: "projects/plan.md", role: "builder", status: "blocked", priority: "p1", owner: "Release lead", doneWhen: "Review accepted" };
  const list = async (at = w.clock.now) => JSON.parse((await workList("builder", {
    items: [], projects: [project], cursor: 1, taskBlocks: w.inbox.taskBlocks("builder", at),
  }, { managed: true, now: at })).content[0].text);
  const before = await list();
  const [task] = before.tasks;
  assert.deepEqual([task.disposition, task.blocker.owner, task.until], ["waiting", "Release lead", undefined]);
  assert.equal(w.inbox.block("builder", { task: task.id, version: task.version, on: "Design lead", until: w.clock.now + 30 * 24 * HOUR }, w.clock.now), true);
  assert.equal(w.inbox.taskBlocks("builder", w.clock.now + 1)[0].due, w.clock.now + MAX_BLOCK_MS, "at most 24h from block time");
  const after = await list(w.clock.now + 1);
  assert.deepEqual(
    [after.tasks[0].id, after.tasks[0].version, after.tasks[0].disposition, after.tasks[0].blocker.owner, after.tasks[0].until],
    [task.id, task.version, "waiting", "Release lead", w.clock.now + MAX_BLOCK_MS],
  );
  assert.notEqual(after.snapshot, before.snapshot);
  // The row moved to a new version: the version pin misses, so it reads waiting with no until.
  project.status = "failed";
  const moved = await list(w.clock.now + 1);
  assert.notEqual(moved.tasks[0].version, task.version);
  assert.deepEqual([moved.tasks[0].disposition, moved.tasks[0].until], ["waiting", undefined]);
  // A fresh block pins the new version and drops by itself at its recheck.
  const fresh = moved.tasks[0];
  assert.equal(w.inbox.block("builder", { task: fresh.id, version: fresh.version, on: "Design lead", until: w.clock.now + 2 * HOUR }, w.clock.now), true);
  assert.equal((await list(w.clock.now + 1)).tasks[0].until, w.clock.now + 2 * HOUR);
  assert.equal((await list(w.clock.now + 2 * HOUR)).tasks[0].until, undefined);
  assert.deepEqual(w.inbox.taskBlocks("builder", w.clock.now + 2 * HOUR), []);
});

test("a waiting project row's saved recheck is capped at its own deadline, and a due row is never suppressed", async () => {
  const w = world();
  const project = { note: "projects/plan.md", role: "builder", status: "blocked", priority: "p1", owner: "Release lead", due: w.clock.now + 90 * 60_000 };
  const list = async (at = w.clock.now) => JSON.parse((await workList("builder", {
    items: [], projects: [project], cursor: 1, taskBlocks: w.inbox.taskBlocks("builder", at),
  }, { managed: true, now: at })).content[0].text);
  const [task] = (await list()).tasks;
  assert.equal(task.disposition, "waiting");
  assert.equal(w.inbox.block("builder", { task: task.id, version: task.version, on: "Design lead", until: w.clock.now + 3 * HOUR }, w.clock.now), true);
  assert.equal((await list(w.clock.now + 1)).tasks[0].until, w.clock.now + 90 * 60_000);
  assert.equal((await list(w.clock.now + 90 * 60_000)).tasks[0].until, undefined, "due is never suppressed");
});

test("a task blocker trims its owner to 80 characters", () => {
  const w = world();
  const id = "d".repeat(24);
  const version = "e".repeat(24);
  assert.equal(w.inbox.block("builder", { task: id, version, on: `  ${"x".repeat(100)}  `, until: NOW + HOUR }, NOW), true);
  assert.deepEqual(w.inbox.taskBlocks("builder", NOW), [{ task: id, version, owner: "x".repeat(80), due: NOW + HOUR }]);
});
