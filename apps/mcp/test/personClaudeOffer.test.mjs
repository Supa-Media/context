import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { personClaudeOffer } from "../src/workspaceStore/personClaudeOffer.js";

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return { exec(query, ...binds) {
    const statement = db.prepare(query);
    if (/^\s*SELECT/i.test(query)) return { toArray: () => statement.all(...binds) };
    statement.run(...binds);
    return { toArray: () => [] };
  } };
}

test("each person's offer is persistent, one-time and ordered", () => {
  const sql = durableSql();
  const one = personClaudeOffer(sql);
  const other = personClaudeOffer(durableSql());
  assert.equal(one.get(), null);
  assert.equal(one.record("yes", 1), null);
  assert.deepEqual(one.record("offered", 100), { offeredAt: 100 });
  assert.deepEqual(personClaudeOffer(sql).record("offered", 200), { offeredAt: 100 });
  assert.deepEqual(one.record("connected", 99), { offeredAt: 100 });
  assert.deepEqual(one.record("yes", 101), { offeredAt: 100, yesAt: 101 });
  assert.deepEqual(one.record("connected", 102), { offeredAt: 100, yesAt: 101, connectedAt: 102 });
  assert.equal(other.get(), null);
  assert.throws(() => one.record("unknown", 103), TypeError);
});
