import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { backupJournal } from "../src/workspaceStore/backupJournal.js";
import { backupReplay } from "../src/workspaceStore/backupReplay.js";

// An in-memory R2 with the preconditions the replay relies on: `onlyIf` on put
// answers null when it fails (as R2 does), etags change on every write, and
// custom metadata round-trips.
function fakeR2() {
  const objects = new Map();
  let version = 0;
  const calls = [];
  const fenceWrites = [];
  return {
    objects,
    calls,
    fenceWrites,
    async head(key) {
      const o = objects.get(key);
      return o ? { etag: o.etag, customMetadata: o.customMetadata, body: o.body } : null;
    },
    async put(key, body, options = {}) {
      if (key.startsWith("_backup-fence/")) {
        fenceWrites.push({ key, generation: options.customMetadata?.generation });
      } else {
        calls.push({ op: "put", key, body, fence: options.customMetadata?.fence });
      }
      const current = objects.get(key) ?? null;
      const cond = options.onlyIf;
      if (cond?.absent && current) return null;
      if (cond?.etagMatches !== undefined && cond.etagMatches !== current?.etag) return null;
      version += 1;
      const object = { body, etag: `e${version}`, customMetadata: options.customMetadata ?? {} };
      objects.set(key, object);
      return { etag: object.etag };
    },
    async delete(key) { calls.push({ op: "delete", key }); objects.delete(key); },
  };
}

test("replay stops at a failure and retries in order without losing later writes", async () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  journal.append("w", "a", { operation: "put", key: "notes/a.md", body: "first" });
  journal.append("w", "b", { operation: "put", key: "notes/a.md", body: "second" });
  journal.append("w", "c", { operation: "delete", key: "notes/b.md" });
  const r2 = fakeR2();
  let fail = true;
  const bucket = {
    ...r2,
    async put(key, body, options) {
      if (body === "second" && fail) { r2.calls.push({ op: "put", key, body }); throw new Error("unavailable"); }
      return r2.put(key, body, options);
    },
  };
  const replay = backupReplay(journal, bucket);
  await assert.rejects(replay.replay("w"), /unavailable/);
  assert.deepEqual(journal.pending("w").map(x => x.mutationId), ["b", "c"]);
  fail = false;
  await replay.replay("w");
  assert.deepEqual(r2.calls.map(c => (c.op === "delete" ? `delete ${c.key}` : c.body)), ["first", "second", "second", "delete notes/b.md"]);
  assert.deepEqual(journal.pending("w"), []);
});

test("concurrent replay calls share one drain and malformed entries never advance", async () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  journal.append("w", "a", { operation: "put", key: "a", body: "text" });
  journal.append("w", "b", { operation: "unknown", key: "b" });
  const r2 = fakeR2();
  const replay = backupReplay(journal, r2);
  await Promise.all([assert.rejects(replay.replay("w"), /invalid backup mutation/), assert.rejects(replay.replay("w"), /invalid backup mutation/)]);
  assert.equal(r2.calls.filter(c => c.op === "put").length, 1);
  assert.deepEqual(journal.pending("w").map(x => x.mutationId), ["b"]);
});

test("restart: an in-flight put from before the restart is rejected after its compare-and-swap fails", async () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  journal.append("w", "a", { operation: "put", key: "k", body: "before-restart" });
  journal.append("w", "b", { operation: "put", key: "k", body: "after-restart" });
  const r2 = fakeR2();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let reached;
  const atGate = new Promise(resolve => { reached = resolve; });
  // The old process: it heads the key (absent), then stalls before its put.
  const stale = backupReplay(journal, {
    ...r2,
    async put(key, body, options) { reached(); await gate; return r2.put(key, body, options); },
  });
  const staleRun = stale.replay("w");
  await atGate;
  // The restarted process replays the same workspace and writes the newer state.
  await backupReplay(journal, r2).replay("w");
  assert.equal(r2.objects.get("k").body, "after-restart");
  // The stale put now fails its precondition; the re-check sees a newer generation and stops.
  release();
  await assert.rejects(staleRun, /fenced/);
  assert.equal(r2.objects.get("k").body, "after-restart");
  assert.equal(r2.objects.get("k").customMetadata.fence, "2");
  assert.deepEqual(journal.pending("w"), []);
});

test("restart: a stale drain that reads a newer fence never writes", async () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  journal.append("w", "a", { operation: "put", key: "k", body: "stale-value" });
  const r2 = fakeR2();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let reached;
  const atGate = new Promise(resolve => { reached = resolve; });
  const stale = backupReplay(journal, {
    ...r2,
    async head(key) { reached(); await gate; return r2.head(key); },
  });
  const staleRun = stale.replay("w");
  await atGate;
  // Newer generation writes the key while the stale drain is paused in head().
  await r2.put("k", "fresh", { customMetadata: { fence: "2" } });
  release();
  await assert.rejects(staleRun, /fenced/);
  assert.equal(r2.objects.get("k").body, "fresh");
  assert.equal(r2.calls.filter(c => c.body === "stale-value").length, 0);
  assert.equal(journal.pending("w").length, 1, "stale drain must not advance the cursor");
});

test("a drain superseded between entries stops before its next bucket write", async () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  journal.append("w", "a", { operation: "put", key: "k1", body: "one" });
  journal.append("w", "b", { operation: "put", key: "k2", body: "two" });
  const r2 = fakeR2();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let reached;
  const atGate = new Promise(resolve => { reached = resolve; });
  const replay = backupReplay(journal, {
    ...r2,
    async head(key) { if (key === "k2") { reached(); await gate; } return r2.head(key); },
  });
  const run = replay.replay("w");
  await atGate;
  // A newer generation takes over while the old drain waits on entry b.
  journal.acquire("w");
  release();
  await assert.rejects(run, /fenced/);
  assert.equal(r2.objects.get("k1").body, "one");
  assert.equal(r2.objects.has("k2"), false);
  assert.deepEqual(journal.pending("w").map(x => x.mutationId), ["b"]);
});

// The workspace record matters when the stale drain's own journal cannot see the newer
// generation, e.g. its storage was restored or rebuilt. These tests use two journals.
test("delete fencing: a stale put cannot recreate a key a newer drain deleted", async () => {
  const oldJournal = backupJournal(durableSqlite().sql);
  oldJournal.append("w", "a", { operation: "put", key: "k", body: "old" });
  const newJournal = backupJournal(durableSqlite().sql);
  newJournal.append("w", "a", { operation: "put", key: "k", body: "newer" });
  newJournal.append("w", "b", { operation: "delete", key: "k" });
  const r2 = fakeR2();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let reached;
  const atGate = new Promise(resolve => { reached = resolve; });
  // Old drain (generation 1) is paused reading the key before its put.
  const stale = backupReplay(oldJournal, {
    ...r2,
    async head(key) { if (key === "k") { reached(); await gate; } return r2.head(key); },
  });
  const staleRun = stale.replay("w");
  await atGate;
  // Newer drain (generation 2, its own journal) writes then deletes the key; the delete leaves no object.
  await backupReplay(newJournal, r2).replay("w");
  assert.equal(r2.objects.has("k"), false);
  assert.equal(r2.objects.get("_backup-fence/w").customMetadata.generation, "2");
  release();
  await assert.rejects(staleRun, /fenced/);
  assert.equal(r2.objects.has("k"), false, "stale put must not recreate the deleted key");
});

test("delete fencing: a stale delete is refused by the record after a newer drain has written", async () => {
  const oldJournal = backupJournal(durableSqlite().sql);
  oldJournal.append("w", "a", { operation: "delete", key: "k" });
  const newJournal = backupJournal(durableSqlite().sql);
  newJournal.append("w", "a", { operation: "put", key: "other", body: "x" });
  const r2 = fakeR2();
  await r2.put("k", "keep", { customMetadata: { fence: "2" } });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let reached;
  const atGate = new Promise(resolve => { reached = resolve; });
  const stale = backupReplay(oldJournal, {
    ...r2,
    async head(key) { if (key === "k") { reached(); await gate; } return r2.head(key); },
  });
  const staleRun = stale.replay("w");
  await atGate;
  await backupReplay(newJournal, r2).replay("w");
  release();
  await assert.rejects(staleRun, /fenced/);
  assert.equal(r2.objects.get("k").body, "keep");
  assert.equal(r2.calls.filter(c => c.op === "delete").length, 0);
});
