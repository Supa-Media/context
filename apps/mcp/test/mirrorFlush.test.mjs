// The flush that sends a workspace object's queued changes to Convex (`src/workspaceStore/mirrorFlush.js`): what the
// mirror took or refused leaves the queue, what it did not take stays, one flush runs at a time, and a change's
// content never reaches a log.
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { flushMirror } from "../src/workspaceStore/mirrorFlush.js";
import { durableSqlite } from "./durableSqlite.mjs";

/** A change the control plane keeps a record of, so it is sent. */
const change = (n) => ({ op: "tree", record: { moves: [], audit: { action: "move", note: `note-${n}.md` } }, objectAt: n });

/** A store with a queue of `changes` (`[workspaceId, n]`), and a log that keeps every line. */
function harness(changes) {
  const { sql } = durableSqlite();
  workspaceRows(sql);
  workspaceAccess(sql);
  const store = { mirror: mirrorOutbox(sql) };
  const seqs = changes.map(([workspaceId, n]) => store.mirror.enqueue(workspaceId, change(n), n));
  const lines = [];
  const log = (event, fields) => lines.push({ event, ...fields });
  return { store, seqs, lines, log };
}

test("what the mirror applied or skipped leaves the queue; a skip is counted and logged with ids only", async () => {
  const { store, seqs, lines, log } = harness([["ws_a", 1], ["ws_a", 2], ["ws_a", 3]]);
  const sent = [];
  const result = await flushMirror(store, async (workspaceId, changes) => {
    sent.push({ workspaceId, changes });
    return { applied: [seqs[0], seqs[1]], skipped: [{ seq: seqs[2], reason: "older" }] };
  }, log);
  assert.deepEqual(result, { done: true });
  assert.equal(store.mirror.count(), 0);
  assert.deepEqual(sent, [{ workspaceId: "ws_a", changes: [
    { seq: seqs[0], ...change(1) },
    { seq: seqs[1], ...change(2) },
    { seq: seqs[2], ...change(3) },
  ] }]);
  assert.equal(store.mirror.stats().skipped, 1);
  assert.deepEqual(lines, [{ event: "workspace_mirror_skipped", seq: seqs[2], reason: "older" }]);
  assert.equal(JSON.stringify(lines).includes("note-3"), false, "a skipped change's path never reaches the log");
});

test("a stopped answer drops what it took and keeps the rest: done is false and the failure is counted", async () => {
  const { store, seqs, lines, log } = harness([["ws_a", 1], ["ws_a", 2], ["ws_a", 3]]);
  const result = await flushMirror(store, async () => ({ applied: [seqs[0]], stopped: true }), log);
  assert.deepEqual(result, { done: false });
  assert.deepEqual(store.mirror.pending().map((item) => item.seq), [seqs[1], seqs[2]]);
  assert.equal(store.mirror.stats().failures, 1);
  assert.deepEqual(lines.map((line) => line.event), ["workspace_mirror_failed"]);
  assert.equal(lines[0].reason, "stopped");
});

test("a throw keeps everything queued, counts the failure and logs no change content", async () => {
  const { store, lines, log } = harness([["ws_a", 1], ["ws_a", 2]]);
  const result = await flushMirror(store, async () => {
    throw new Error("control plane unreachable: note-1.md");
  }, log);
  assert.deepEqual(result, { done: false });
  assert.equal(store.mirror.count(), 2);
  assert.equal(store.mirror.stats().failures, 1);
  assert.deepEqual(lines.map((line) => line.event), ["workspace_mirror_failed"]);
  assert.equal(JSON.stringify(lines).includes("note-1"), false);
});

test("an answer that names none of a group neither drops it nor loops: the flush stops and the changes stay", async () => {
  const { store } = harness([["ws_a", 1]]);
  let calls = 0;
  const result = await flushMirror(store, async () => {
    calls += 1;
    return {};
  }, () => {});
  assert.deepEqual(result, { done: false });
  assert.equal(calls, 1);
  assert.equal(store.mirror.count(), 1);
});

test("two flushes at once send each change once: the second waits for the first, then finds nothing left", async () => {
  const { store } = harness([["ws_a", 1], ["ws_a", 2]]);
  let calls = 0;
  const send = async (_workspaceId, changes) => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { applied: changes.map((change) => change.seq) };
  };
  const [first, second] = await Promise.all([flushMirror(store, send, () => {}), flushMirror(store, send, () => {})]);
  assert.deepEqual(first, { done: true });
  assert.deepEqual(second, { done: true });
  assert.equal(calls, 1, "one batch of both changes, sent once");
  assert.equal(store.mirror.count(), 0);
  assert.equal(store.mirrorRunning, null, "no flush is left marked as running");
});

test("a second flush that arrives after the first failed sends again, once", async () => {
  const { store } = harness([["ws_a", 1]]);
  let attempt = 0;
  const send = async (_workspaceId, changes) => {
    attempt += 1;
    if (attempt === 1) throw new Error("down");
    return { applied: changes.map((change) => change.seq) };
  };
  assert.deepEqual(await flushMirror(store, send, () => {}), { done: false });
  assert.deepEqual(await flushMirror(store, send, () => {}), { done: true });
  assert.equal(attempt, 2);
  assert.deepEqual(store.mirror.pending(), []);
});

test("changes are sent in runs of one workspace, in the order taken", async () => {
  const { store, seqs } = harness([["ws_a", 1], ["ws_b", 2], ["ws_a", 3]]);
  const runs = [];
  const result = await flushMirror(store, async (workspaceId, changes) => {
    runs.push([workspaceId, changes.map((change) => change.seq)]);
    return { applied: changes.map((change) => change.seq) };
  }, () => {});
  assert.deepEqual(result, { done: true });
  assert.deepEqual(runs, [["ws_a", [seqs[0]]], ["ws_b", [seqs[1]]], ["ws_a", [seqs[2]]]]);
});

test("a queue longer than one batch is drained in batches of 100 until it is empty", async () => {
  const changes = Array.from({ length: 150 }, (_, index) => ["ws_a", index + 1]);
  const { store } = harness(changes);
  const sizes = [];
  const result = await flushMirror(store, async (_workspaceId, batch) => {
    sizes.push(batch.length);
    return { applied: batch.map((change) => change.seq) };
  }, () => {});
  assert.deepEqual(result, { done: true });
  assert.deepEqual(sizes, [100, 50]);
});

const queue = (store, change, workspaceId = "ws_a") => store.mirror.enqueue(workspaceId, change, 1);
const wrote = { op: "wrote", record: { path: "a.md" }, objectAt: 1 };

/** An empty queue, and a control plane that answers every change `stopped`, keeping what it was sent. */
function held() {
  const { store, lines, log } = harness([]);
  const sent = [];
  const send = async (_workspaceId, changes) => {
    sent.push(changes.map((change) => change.seq));
    return { applied: [], skipped: changes.map((change) => ({ seq: change.seq, reason: "stopped" })) };
  };
  return { store, sent, send, lines, log };
}

test("a change the control plane keeps no record for is not sent, and leaves the queue as a skipped one does", async () => {
  const { store, sent, send, lines, log } = held();
  queue(store, wrote);
  assert.deepEqual(await flushMirror(store, send, log), { done: true });
  assert.deepEqual(sent, []);
  assert.equal(store.mirror.count(), 0);
  assert.equal(store.mirror.stats().skipped, 1);
  assert.deepEqual(lines, [{ event: "workspace_mirror_held", changes: 1 }]);
});

test("what the control plane writes a record for is sent, and only that", async () => {
  const { store, sent, send } = held();
  queue(store, wrote);
  const audited = queue(store, { op: "tree", record: { moves: [], audit: { action: "trash" } }, objectAt: 1 });
  queue(store, { op: "tree", record: { moves: [] }, objectAt: 1 });
  const moved = queue(store, { op: "tree", record: { moves: [{ id: "a", kind: "file", from: "a.md", to: "b.md" }] }, objectAt: 1 });
  const visibility = queue(store, { op: "access", record: { kind: "file", rowId: "r", path: "a.md", audit: {} }, objectAt: 1 });
  queue(store, { op: "access", record: { rows: [] }, objectAt: 1 });
  for (const op of ["adopt", "accessPending", "narrowBases"]) queue(store, { op, record: { rows: [], noteId: "n", path: "n.md", kind: "file", base: null }, objectAt: 1 });
  const dropped = queue(store, { op: "dropGrantee", record: { kind: "user", id: "u" }, objectAt: 1 });
  const unknown = queue(store, { op: "later", record: {}, objectAt: 1 });
  queue(store, wrote);
  await flushMirror(store, send, () => {});
  assert.deepEqual(sent, [[audited, moved, visibility, dropped, unknown]]);
  assert.equal(store.mirror.count(), 0);
});

test("a move the control plane leaves to this object is kept for a push in flight", async () => {
  const { store, sent, send } = held();
  const moves = [{ id: "a", kind: "file", from: "before.md", to: "after.md" }];
  queue(store, { op: "tree", record: { moves }, objectAt: 1 });
  await flushMirror(store, send, () => {}, () => 20_000);
  assert.equal(sent.length, 1);
  assert.deepEqual(store.mirror.unseenMoves(19_000), moves);
});

test("nothing held back is settled ahead of an earlier change that was sent and not answered", async () => {
  const { store } = held();
  queue(store, wrote);
  const audited = queue(store, { op: "dropGrantee", record: { kind: "user", id: "u" }, objectAt: 1 });
  const after = queue(store, wrote);
  const result = await flushMirror(store, async () => ({ applied: [], skipped: [], stopped: true }), () => {});
  assert.deepEqual(result, { done: false });
  assert.deepEqual(store.mirror.pending().map((item) => item.seq), [audited, after]);
});
