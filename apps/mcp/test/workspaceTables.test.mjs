/**
 * A workspace's own derived tables (`src/workspaceTables.js`), through the real object class and the real door.
 *
 * Sabotage (2027-01-01), failing tests in brackets: the closed check dropped [1]; `eraseTexts` also dropping
 * `history_events` [2]; the `ss_notes` refusal dropped [3]; `transactionSync` dropped from the statements [4]; the
 * door's tables wipe dropped [5]; the ticket check of `handleTextsErase` dropped [6].
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEXTS_STATEMENTS, upsertStatements } from "../src/communications/textsIndex.js";
import { ensureStatements as historyStatements, insertStatements, readRow, setStateStatements } from "../src/history/table.js";
import { SEARCH_STORE_WIPE_PATH, TEXTS_ERASE_PATH, handleSearchStoreWipe, handleTextsErase } from "../src/searchStoreDoor.js";
import { tablesObjectName, workspaceTablesClient } from "../src/workspaceTables.js";
import { createTables } from "./tablesWorld.mjs";

const SECRET = "gateway-secret-for-tests";
const textsStatements = () => TEXTS_STATEMENTS.map((sql) => ({ sql, params: [] }));
const read = (id) => readRow(id, { at: 1, path: "a.md", tool: "read_note", by: null, via: null, teamVisible: true });

async function filled(workspaceId = "ws_a") {
  const tables = createTables();
  const env = { SEARCH_STORE: tables.namespace, GATEWAY_SECRET: SECRET };
  const client = workspaceTablesClient(env, workspaceId);
  await client.runAll([...historyStatements(), ...insertStatements([read("r1")]), ...setStateStatements({ history_reads_from: 5 })]);
  await client.runAll([...textsStatements(), ...upsertStatements([["m1", "message", "1", "c", 1, null, "flight", "{}"]]), ...setStateStatements({ texts_ready: 1 })]);
  return { tables, env, client };
}
const count = async (client, table) => (await client.query(`SELECT count(*) AS n FROM ${table}`))[0].n;

test("rows come back, and each workspace has an object of its own", async () => {
  const { tables, env, client } = await filled();
  assert.equal(await count(client, "history_events"), 1);
  await assert.rejects(workspaceTablesClient(env, "ws_b").query("SELECT * FROM history_events"), /no such table/);
  assert.deepEqual(tables.names(), ["tables:ws_a", "tables:ws_b"]);
  assert.throws(() => tablesObjectName("../ws_a"));
  assert.equal(workspaceTablesClient({}, "ws_a"), null, "no binding, no tables");
});

test("a batch lands whole or not at all", async () => {
  const { client } = await filled();
  await assert.rejects(client.runAll([...insertStatements([read("r2")]), { sql: "INSERT INTO nowhere VALUES (1)", params: [] }]));
  assert.equal(await count(client, "history_events"), 1);
});

test("deleting the Messages backup empties the texts and leaves the history", async () => {
  const { client } = await filled();
  assert.equal((await client.eraseTexts()).empty, true);
  await assert.rejects(client.query("SELECT * FROM texts_records"), /no such table/);
  await assert.rejects(client.query("SELECT * FROM texts_fts"), /no such table/);
  assert.equal(await count(client, "history_events"), 1);
  assert.deepEqual((await client.query("SELECT key FROM index_state")).map((row) => row.key), ["history_reads_from"]);
  assert.equal((await client.eraseTexts()).empty, true, "asked twice, answered the same");
});

test("a wiped object holds nothing and takes nothing more", async () => {
  const { client } = await filled();
  assert.equal((await client.wipe()).empty, true);
  await assert.rejects(client.runAll(historyStatements()), /closed/);
  await assert.rejects(client.query("SELECT 1"), /closed/);
  assert.equal((await client.wipe()).empty, true);
});

test("the object holding the search copy of the notes runs no statement", async () => {
  const { tables } = await filled();
  const send = (body) => tables.namespace.get("search:ws_a").fetch(new Request("https://x/", { method: "POST", body: JSON.stringify({ workspaceId: "ws_a", ...body }) }));
  await send({ op: "ss.wipe" });
  const answer = await send({ op: "ss.tables", statements: [{ sql: "SELECT * FROM ss_notes", params: [] }], rows: true });
  assert.equal(answer.status, 400);
  assert.deepEqual(await answer.json(), { ok: false, error: "not_a_tables_object" });
});

const controlPlane = { openTexStoreTicket: async (ticket) => ({ good: { workspaceId: "ws_a", owners: ["person:ws_a"] }, chat: { workspaceId: "ws_a", owners: ["chat:1"] } })[ticket] ?? null };
const knock = (handle, path, env, headers) => handle(new Request(`https://gateway.test${path}`, { method: "POST", headers, body: "{}" }), env, { controlPlane });
const proven = { Authorization: `Bearer ${SECRET}`, "x-search-ticket": "good" };

test("the control plane's wipe of a deleted workspace empties its tables too", async () => {
  const { env, client } = await filled();
  const answer = await knock(handleSearchStoreWipe, SEARCH_STORE_WIPE_PATH, env, proven);
  assert.deepEqual(await answer.json(), { ok: true, wiped: true, empty: true });
  await assert.rejects(client.query("SELECT 1"), /closed/);
});

test("the erase of the texts needs both proofs, and empties the ticket's workspace alone", async () => {
  const { tables, env, client } = await filled();
  const other = workspaceTablesClient(env, "ws_b");
  await other.runAll([...textsStatements(), ...upsertStatements([["m1", "message", "1", "c", 1, null, "other", "{}"]])]);
  for (const [headers, status] of [
    [{ "x-search-ticket": "good" }, 401],
    [{ ...proven, Authorization: "Bearer wrong" }, 401],
    [{ Authorization: proven.Authorization }, 400],
    [{ ...proven, "x-search-ticket": "forged" }, 403],
    [{ ...proven, "x-search-ticket": "chat" }, 403],
  ]) assert.equal((await knock(handleTextsErase, TEXTS_ERASE_PATH, env, headers)).status, status);
  assert.equal(await count(client, "texts_records"), 1, "refused, nothing erased");
  tables.state.fail = true;
  assert.equal((await knock(handleTextsErase, TEXTS_ERASE_PATH, env, proven)).status, 502, "an object that is down is never called done");
  tables.state.fail = false;
  assert.equal((await knock(handleTextsErase, TEXTS_ERASE_PATH, { GATEWAY_SECRET: SECRET }, proven)).status, 503);
  assert.deepEqual(await (await knock(handleTextsErase, TEXTS_ERASE_PATH, env, proven)).json(), { ok: true, wiped: true, empty: true });
  await assert.rejects(client.query("SELECT * FROM texts_records"), /no such table/);
  assert.equal(await count(other, "texts_records"), 1);
});

test("an object that does not answer is given up on, so a replay falls back to the bucket", async () => {
  const env = { SEARCH_STORE: { idFromName: (name) => name, get: () => ({ fetch: () => new Promise(() => {}) }) } };
  const client = workspaceTablesClient(env, "ws_a", { timeoutMs: 20 });
  await assert.rejects(client.query("SELECT 1"), /did not answer in time/);
  await assert.rejects(client.runAll(historyStatements()), /did not answer in time/);
});
