import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { backupJournal } from "../src/workspaceStore/backupJournal.js";
import { backupReplay } from "../src/workspaceStore/backupReplay.js";

test("replay stops at a failure and retries in order without losing later writes", async () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  journal.append("w", "a", { operation: "put", key: "notes/a.md", body: "first" });
  journal.append("w", "b", { operation: "put", key: "notes/a.md", body: "second" });
  journal.append("w", "c", { operation: "delete", key: "notes/b.md" });
  const calls = [];
  let fail = true;
  const replay = backupReplay(journal, {
    async put(key, body) {
      calls.push(body);
      if (body === "second" && fail) throw new Error("unavailable");
    },
    async delete(key) { calls.push(`delete ${key}`); },
  });
  await assert.rejects(replay.replay("w"), /unavailable/);
  assert.deepEqual(journal.pending("w").map(x => x.mutationId), ["b", "c"]);
  fail = false;
  await replay.replay("w");
  assert.deepEqual(calls, ["first", "second", "second", "delete notes/b.md"]);
  assert.deepEqual(journal.pending("w"), []);
});

test("concurrent replay calls share one drain and malformed entries never advance", async () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  journal.append("w", "a", { operation: "put", key: "a", body: "text" });
  journal.append("w", "b", { operation: "unknown", key: "b" });
  let count = 0;
  const replay = backupReplay(journal, { async put() { count += 1; }, async delete() {} });
  await Promise.all([assert.rejects(replay.replay("w"), /invalid backup mutation/), assert.rejects(replay.replay("w"), /invalid backup mutation/)]);
  assert.equal(count, 1);
  assert.deepEqual(journal.pending("w").map(x => x.mutationId), ["b"]);
});
