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

test("internal offer operations pin the person and use the object's clock", async () => {
  const { personRows } = await import("../src/workspaceStore/personRows.js");
  const { servePersonCall } = await import("../src/workspaceStore/personServe.js");
  const { CLAUDE_OFFER_OPS } = await import("../src/workspaceStore/personClaudeOffer.js");
  const person = personRows(durableSql());
  const rows = { pinWorkspace(id) { if (id !== "ws_one") { const e = new Error("wrong workspace"); e.name = "WorkspaceRowRefused"; throw e; } } };
  const call = (op, fields, now = 100) => servePersonCall({ person, rows }, op, fields, now);
  assert.deepEqual(await (await call(CLAUDE_OFFER_OPS.GET, { personalWorkspaceId: "ws_one" })).json(), { record: null });
  assert.deepEqual(await (await call(CLAUDE_OFFER_OPS.RECORD, { personalWorkspaceId: "ws_one", event: "offered", at: 1 }, 100)).json(), { record: { offeredAt: 100 } });
  assert.equal((await call(CLAUDE_OFFER_OPS.RECORD, { personalWorkspaceId: "ws_other", event: "yes" }, 101)).status, 422);
  assert.equal((await call(CLAUDE_OFFER_OPS.RECORD, { personalWorkspaceId: "ws_one", event: "bogus" }, 101)).status, 422);
  assert.deepEqual(await (await call(CLAUDE_OFFER_OPS.GET, { personalWorkspaceId: "ws_one" })).json(), { record: { offeredAt: 100 } });
});

test("the internal client always pins calls to its own workspace", async () => {
  const { personAccessClient } = await import("../src/workspaceStore/personClient.js");
  const calls = [];
  const client = personAccessClient(async (op, fields) => {
    calls.push({ op, fields });
    return { record: { offeredAt: 100 } };
  }, "ws_one");
  await client.claudeOffer.get();
  await client.claudeOffer.record("offered");
  assert.deepEqual(calls, [
    { op: "person.claudeOffer.get", fields: { personalWorkspaceId: "ws_one" } },
    { op: "person.claudeOffer.record", fields: { personalWorkspaceId: "ws_one", event: "offered" } },
  ]);
});
