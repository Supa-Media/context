import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { claudeOfferConnection, personClaudeOffer } from "../src/workspaceStore/personClaudeOffer.js";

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

test("only the authoritative complete person table can prove no AI connection", () => {
  const person = (rows, home = "object", user = "user_one") => ({ home: () => home, person: () => user, live: () => rows });
  assert.equal(claudeOfferConnection(person([], "convex")), "unknown");
  assert.equal(claudeOfferConnection(person([], "object", null)), "unknown");
  for (const user of [undefined, "", "   ", 42]) {
    assert.equal(claudeOfferConnection({ home: () => "object", person: () => user, live: () => [] }), "unknown");
  }
  assert.equal(claudeOfferConnection(person(null)), "unknown");
  assert.equal(claudeOfferConnection(person([{ clientId: "context_texts", status: "active" }])), "none");
  assert.equal(claudeOfferConnection(person([{ clientId: "mcp_old", status: "revoked" }])), "none");
  assert.equal(claudeOfferConnection(person([{ clientId: "mcp_claude", status: "active" }])), "connected");
  assert.equal(claudeOfferConnection(person([{ status: "active" }])), "unknown");
  assert.equal(claudeOfferConnection(person([{ clientId: "mcp_x", status: "unexpected" }])), "unknown");
  const many = Array.from({ length: 250 }, (_, i) => ({ clientId: `context_${i}`, status: "active" }));
  many.push({ clientId: "mcp_last", status: "active" });
  assert.equal(claudeOfferConnection(person(many)), "connected");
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
  await client.claudeOffer.connection();
  await client.claudeOffer.record("offered");
  assert.deepEqual(calls, [
    { op: "person.claudeOffer.get", fields: { personalWorkspaceId: "ws_one" } },
    { op: "person.claudeOffer.connection", fields: { personalWorkspaceId: "ws_one" } },
    { op: "person.claudeOffer.record", fields: { personalWorkspaceId: "ws_one", event: "offered" } },
  ]);
});

test("corrupt persisted offer history cannot be treated as an absent offer", () => {
  for (const value of ["null", "{}", "[]", '{"offeredAt":-1}', '{"offeredAt":"100"}', '{"offeredAt":100,"yesAt":99}', '{"offeredAt":100,"connectedAt":-1}']) {
    const sql = durableSql();
    const offers = personClaudeOffer(sql);
    sql.exec("INSERT INTO claude_offer (id, record) VALUES (1, ?)", value);
    assert.throws(() => offers.get(), TypeError, value);
    assert.throws(() => offers.record("offered", 200), TypeError, value);
  }
});
