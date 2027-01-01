/**
 * Carrying the replay's mirrored lines out of the old search database (`src/history/fromOldDatabase.js`), with both
 * databases real SQL. The replay that asks for it, end to end, is in `historyRoute.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyOldHistory } from "../src/history/fromOldDatabase.js";
import { ensureStatements, insertStatements, mirrorStatements, readHistoryState, readRow, setStateStatements } from "../src/history/table.js";
import { workspaceTablesClient } from "../src/workspaceTables.js";
import { DESCRIPTOR, createD1Backend } from "./searchProjection/fixtures.mjs";
import { HISTORY_COPY_PATH, handleHistoryCopy } from "../src/searchStoreDoor.js";
import { createTables } from "./tablesWorld.mjs";

const row = (id, at, by = "@kemi") => [id, at, "activity", "added", JSON.stringify([`n${at}.md`]), null, 1, null, by, "Claude", 0, 1];
const lines = (client) => client.query("SELECT id, at, by, via FROM history_events ORDER BY id");

async function world(count, { began = 1 } = {}) {
  const old = createD1Backend();
  const restore = old.install();
  const run = (statements) => statements.forEach(({ sql, params }) => old.db.prepare(sql).run(...params));
  if (count > 0) {
    run([
      ...ensureStatements(),
      ...insertStatements(Array.from({ length: count }, (_, n) => row(`activity:${String(n + 1).padStart(6, "0")}:000`, n + 1))),
      ...insertStatements([readRow(".context/reads/x.json", { at: 2, path: "a.md", tool: "read_note", by: null, via: null, teamVisible: true })]),
      ...setStateStatements({ history_activity_from: began }),
    ]);
  }
  const client = workspaceTablesClient({ SEARCH_STORE: createTables().namespace }, "ws_a");
  return { old, client, store: { searchIndex: DESCRIPTOR }, done: () => (restore(), old.close()) };
}
const budget = (left) => ({ take: (n = 1) => left >= n && ((left -= n), true) });

test("every mirrored line comes over as it was, a page at a time, and the old database keeps its own", async () => {
  const w = await world(950);
  try {
    await w.client.runAll([...ensureStatements(), ...mirrorStatements([{ at: new Date(900).toISOString(), kind: "added", paths: ["now.md"], n: 1, vis: "team", by: null, via: null }], { etag: "e" })]);
    assert.equal(await copyOldHistory(w.store, w.client, { budget: budget(6) }), false, "one page of it");
    assert.equal((await readHistoryState(w.client)).activityFrom, 900, "nothing is claimed before it is all here");
    assert.equal(await copyOldHistory(w.store, w.client), true);
    const kept = await lines(w.client);
    assert.equal(kept.length, 900, "899 from before the file's oldest line, and that line, never the old copy of its span");
    assert.deepEqual({ ...kept[0] }, { id: "activity:000001:000", at: 1, by: "@kemi", via: "Claude" });
    const state = await readHistoryState(w.client);
    assert.deepEqual([state.copied, state.activityFrom, state.copyAfter], [true, 1, null]);
    assert.equal(w.old.rows("SELECT count(*) AS n FROM history_events")[0].n, 951);
    const asked = w.old.requests.length;
    assert.equal(await copyOldHistory(w.store, w.client), true);
    assert.equal(w.old.requests.length, asked);
  } finally {
    w.done();
  }
});

test("a line the file merged forward since the old database last read it is not said at both times", async () => {
  const w = await world(3);
  try {
    w.old.db.prepare("INSERT INTO index_state VALUES ('history_mirror_from', '2')").run();
    // The old database's file held 2 and 3; line 2 has since been merged forward to 20, so the file now begins at 3.
    const line = (at, path) => ({ at: new Date(at).toISOString(), kind: "added", paths: [path], n: 1, vis: "team", by: null, via: null });
    await w.client.runAll([...ensureStatements(), ...mirrorStatements([line(20, "n2.md"), line(3, "n3.md")], { etag: "e" })]);
    await copyOldHistory(w.store, w.client);
    assert.deepEqual((await w.client.query("SELECT at, paths FROM history_events ORDER BY at")).map((r) => `${r.at} ${r.paths}`), ['1 ["n1.md"]', '3 ["n3.md"]', '20 ["n2.md"]']);
  } finally {
    w.done();
  }
});

test("audit records read before the lines came are not said twice, and that walk starts again from before them", async () => {
  const w = await world(3, { began: Date.parse("2026-10-01T00:00:00Z") });
  try {
    const audit = (id, day) => [id, Date.parse(day), "audit", "added", '["a.md"]', null, 1, null, null, null, 1, 1];
    await w.client.runAll([...ensureStatements(), ...insertStatements([audit("x", "2026-10-05"), audit("y", "2026-09-05")]), ...setStateStatements({ history_activity_from: Date.parse("2026-11-01"), history_audit_below: ".context/audit/2026-10-04T00-00-00-000Z" })]);
    await copyOldHistory(w.store, w.client);
    assert.deepEqual((await w.client.query("SELECT id FROM history_events WHERE source = 'audit'")).map((r) => r.id), ["y"]);
    assert.match((await readHistoryState(w.client)).auditBelow, /2026-10-01T00-00-00/);
  } finally {
    w.done();
  }
});

test("an old database that never kept history, or is gone, ends it; one that fails is asked again", async () => {
  const w = await world(0);
  try {
    w.old.state.fail = 503;
    await assert.rejects(copyOldHistory(w.store, w.client));
    assert.equal((await readHistoryState(w.client)).copied, false);
    w.old.state.fail = null;
    assert.equal(await copyOldHistory(w.store, w.client), true);
    assert.equal((await readHistoryState(w.client)).copied, true);
    const gone = workspaceTablesClient({ SEARCH_STORE: createTables().namespace }, "ws_b");
    w.old.state.fail = 404;
    assert.equal(await copyOldHistory(w.store, gone), true);
    assert.equal(await copyOldHistory({}, gone), true, "a workspace without one");
  } finally {
    w.done();
  }
});

test("the control plane has it done for a workspace nobody opened, and the first mirror after puts its own span right", async () => {
  const w = await world(950);
  try {
    w.old.db.prepare("INSERT INTO index_state VALUES ('history_mirror_from', '948')").run();
    const env = { GATEWAY_SECRET: "secret", SEARCH_STORE: createTables().namespace };
    const client = workspaceTablesClient(env, "ws_a");
    const controlPlane = { openTexStoreTicket: async (ticket) => (ticket === "good" ? { workspaceId: "ws_a", owners: ["person:ws_a"] } : null) };
    const knock = (body, { secret = "secret", ticket = "good", now } = {}) =>
      handleHistoryCopy(new Request(`https://gateway.test${HISTORY_COPY_PATH}`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "x-search-ticket": ticket }, body: JSON.stringify(body) }), env, { controlPlane, now });
    const asks = { searchIndex: DESCRIPTOR };
    assert.equal((await knock(asks, { secret: "wrong" })).status, 401);
    assert.equal((await knock(asks, { ticket: "forged" })).status, 403);
    assert.equal((await knock({})).status, 400);
    assert.equal(w.old.requests.length, 0, "refused before the old database is asked");

    // Time runs out after the first page: it answers that there are more, and the next call carries on.
    let ticks = 0;
    assert.deepEqual(await (await knock(asks, { now: () => (ticks += 4_000) })).json(), { ok: true, done: false });
    w.old.state.fail = 503;
    assert.equal((await knock(asks)).status, 502);
    w.old.state.fail = null;
    assert.deepEqual(await (await knock(asks)).json(), { ok: true, done: true });
    assert.equal((await lines(client)).length, 950);
    assert.equal((await readHistoryState(client)).activityFrom, 1);

    // The file held 948 on; 948 was since merged forward to 960, so it begins at 949.
    const line = (at) => ({ at: new Date(at).toISOString(), kind: "added", paths: [`n${at}.md`], n: 1, vis: "team", by: null, via: null });
    await client.runAll(mirrorStatements([line(960), line(950), line(949)], { etag: "e" }));
    assert.deepEqual((await client.query("SELECT at FROM history_events WHERE at > 945 ORDER BY at")).map((r) => r.at), [946, 947, 949, 950, 960]);
  } finally {
    w.done();
  }
});
