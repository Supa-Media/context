// A person's Tex handed over by their workspace's object to the Tex object that runs their chat (workspaceStore/texAway.js,
// texHost.js): every call is passed on, search goes on finding the notes with the text read from there, the copy kept here
// is never read or changed, and a wipe empties both.

import { test } from "node:test";
import assert from "node:assert/strict";
import { arrivedSql, oneAtATime } from "./texStoreFixture.mjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { TexStore } from "../src/texStore.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { HOMES } from "../src/workspaceStore/api.js";
import { gatewayTexStore, texStoreStub } from "../src/texStore/wire.js";
import { HAND_HEADER } from "../src/texStore/handOut.js";
import { serveStoreHand } from "../src/http/texStoreHandDoor.js";
import { TEXTS_CLIENT_ID } from "../src/machines/reach.js";

const TO = "c".repeat(64);
const OWNER = "person:w1";
const ID = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const KEY = (n) => `notes/${ID(n)}.md`;
const SEALED = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n{\"v\":1}\n```\n";
const rows = (sql, query, ...binds) => sql.exec(query, ...binds).toArray();

function stateNamed(name) {
  const { sql, transact } = durableSqlite();
  const storage = { sql, transactionSync: transact, alarm: null, setAlarm: (at) => void (storage.alarm = at), deleteAlarm: () => void (storage.alarm = null), getAlarm: async () => storage.alarm, sync: async () => {} };
  return { id: { name, toString: () => `id-${name}` }, storage, blockConcurrencyWhile: oneAtATime(), acceptWebSocket() {}, getWebSockets: () => [], getTags: () => [], setWebSocketAutoResponse() {}, waitUntil() {} };
}

/** A person's workspace object with three Tex notes, and a stand-in for the `TexChat` it goes to: a Tex store behind `/store`. */
async function world({ split = "on" } = {}) {
  const env = { CONTEXT_SEARCH_SPLIT_SERVE: split, CONTEXT_GREP_INDEX: "off" };
  const passed = [];
  const w = { env, passed, after: null };
  const held = new WorkspaceStore(stateNamed("workspace:w1"), env);
  const there = new TexStore(stateNamed("there"), env, { dispatch: async () => ({ next: null }) });
  there.ready();
  arrivedSql(there.state.storage.sql);
  // The older Tex store, long merged: it answers only the wipe's call.
  const nothing = { idFromName: (name) => ({ name }), get: () => ({ fetch: async () => Response.json({ ok: true }) }) };
  env.TEX_STORE = nothing;
  env.WORKSPACE_STORE = { idFromName: (name) => ({ name }), get: () => held };
  env.TEX_CHAT = { idFromString: (id) => ({ id }), get: () => ({ fetch: async (request) => {
    const op = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call"))).op;
    passed.push({ op, path: new URL(request.url).pathname, owner: request.headers.get("x-tex-owner") });
    const answer = await there.fetch(request);
    return (await w.after?.(op, answer)) ?? answer;
  } }) };
  const store = held.ready();
  store.rows.pinWorkspace("w1");
  store.rows.setHome(HOMES.OBJECT);
  const sql = held.state.storage.sql;
  const tex = held.tex();
  // Already copied in from the older Tex store (`merge.js`), as everyone's is.
  tex.engine.ready();
  sql.exec("CREATE TABLE IF NOT EXISTS tex_place (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  for (const [k, v] of [["owner", OWNER], ["arrivedAt", 1]]) sql.exec("INSERT INTO tex_place (k, v) VALUES (?, ?)", k, JSON.stringify(v));
  const notes = gatewayTexStore(env)(OWNER);
  for (const [n, text] of [[1, "likes tea"], [2, SEALED], [3, "third"]]) {
    store.rows.put([{ id: `r${n}`, noteId: ID(n), path: `tex/n${n}.md`, kind: "file", storageKey: `tex/${OWNER}/${KEY(n)}`, etag: `row-${n}`, uploaded: 1, at: 10 + n }]);
    await notes.put(KEY(n), text, {});
  }
  await notes.put("state/agent/history/desk.json", "{}", {});
  await notes.ledger.append("texts", [{ id: "t1", at: 1, kind: "text", text: "hi" }]);
  let hand;
  const call = async (op, fields = {}, headers = { [HAND_HEADER]: "door" }) => {
    const answer = await texStoreStub(env, { person: "w1" }).fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op, to: TO, hand, ...fields })), ...headers } }));
    if (op === "hand_out" && answer.ok) hand = (await answer.clone().json()).hand;
    return answer;
  };
  const search = async (op, fields = {}) => await (await held.fetch(new Request("https://workspace-store.internal/", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "w1", ...fields }) }))).json();
  const read = async (n, etag) => (await search("ws.search.read", { items: [{ rowId: `r${n}`, ...(etag ? { etag } : {}) }] })).items[0];
  /** Taken as the `TexChat` takes it, then done. */
  const move = async () => {
    const manifest = await (await call("hand_out")).json();
    for (const table of ["objects", "chunks", "ledger", "ledger_chats"]) {
      for (const row of rows(sql, `SELECT * FROM ${table.startsWith("ledger") ? table : `tex_${table}`}`)) {
        const columns = Object.keys(row);
        there.state.storage.sql.exec(`INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, ...Object.values(row));
      }
    }
    assert.equal((await call("hand_done")).status, 200);
    passed.length = 0;
    return manifest;
  };
  return Object.assign(w, { held, store, there, sql, notes, call, search, read, move, kept: () => JSON.stringify([rows(sql, "SELECT * FROM tex_objects ORDER BY key"), rows(sql, "SELECT key, n, HEX(data) AS data FROM tex_chunks ORDER BY key, n"), rows(sql, "SELECT * FROM ledger")]) });
}

test("a person's Tex is handed over, and every call after that is passed on with the old copy left as it was", async () => {
  const w = await world();
  const manifest = await w.move();
  assert.equal(manifest.objects.length, 4);
  const before = w.kept();
  assert.equal(await (await w.notes.get(KEY(1))).text(), "likes tea");
  await w.notes.put(KEY(1), "likes coffee", {});
  await w.notes.put(KEY(4), "new", {});
  await w.notes.delete(KEY(3));
  await w.notes.ledger.append("texts", [{ id: "t2", at: 2, kind: "text", text: "again" }]);
  assert.equal((await w.notes.ledger.read("texts", {})).entries.length, 2);
  assert.equal(w.kept(), before);
  assert.ok(w.passed.length >= 5 && w.passed.every(({ path, owner }) => path.startsWith("/store/") && owner === OWNER), JSON.stringify(w.passed));
  // The object's list is right without a second look, and holds notes alone.
  const held = rows(w.sql, "SELECT key, etag, sealed FROM tex_away ORDER BY key");
  assert.deepEqual(held.map(({ key, sealed }) => [key, sealed]), [[KEY(1), 0], [KEY(2), 1], [KEY(4), 0]]);
  for (const { key, etag } of held) assert.equal(etag, w.there.objects.head(key).etag);
});

test("search finds the notes after the move: the newest text, no encrypted text, and nothing of a deleted note", async () => {
  const w = await world();
  const old = await w.read(1);
  const mark = (await w.search("ws.search.outbox.head")).head;
  await w.move();
  // The move changes no note, so search has nothing to read again.
  assert.equal((await w.search("ws.search.outbox.pull", { after: mark, limit: 100 })).entries.length, 0);
  assert.deepEqual(await w.read(1), old);
  assert.equal((await w.read(1, old.etag)).unchanged, true);
  assert.equal(w.passed.length, 1, "an unchanged note is not fetched");
  const sealed = await w.read(2);
  assert.deepEqual([sealed.encrypted, "text" in sealed], [true, false]);

  await w.notes.put(KEY(1), "likes coffee", {});
  const pulled = (await w.search("ws.search.outbox.pull", { after: mark, limit: 100 })).entries;
  assert.ok(pulled.some((row) => (row.rowId ?? row.row_id) === "r1"), "the change is told to search");
  const now = await w.read(1, old.etag);
  assert.deepEqual([now.text, now.unchanged], ["likes coffee", false]);
  const piece = await w.search("ws.search.read.piece", { rowId: "r1", offset: 6, length: 100, expectedEtag: now.etag });
  assert.deepEqual([atob(piece.dataBase64), piece.done], ["coffee", true]);
  assert.equal((await w.search("ws.search.read.piece", { rowId: "r2", offset: 0, length: 100 })).dataBase64, undefined);
  await w.notes.delete(KEY(3));
  assert.deepEqual(await w.read(3), { rowId: "r3", live: false });
});

test("a write whose answer was lost is in no result under its old text, and is right once it is read again", async () => {
  const w = await world();
  await w.move();
  const old = await w.read(1);
  w.after = async (op) => {
    if (op !== "put") return;
    w.after = null;
    throw new Error("connection lost");
  };
  await assert.rejects(w.notes.put(KEY(1), "likes coffee", {}));
  assert.equal(rows(w.sql, "SELECT etag FROM tex_away WHERE key = ?", KEY(1))[0].etag, "");
  const now = await w.read(1, old.etag);
  assert.equal(now.live === false || now.text === "likes coffee", true, JSON.stringify(now));
  assert.equal((await w.read(1)).text, "likes coffee");
  assert.equal(rows(w.sql, "SELECT etag FROM tex_away WHERE key = ?", KEY(1))[0].etag, w.there.objects.head(KEY(1)).etag);
});

test("a write refused by its condition leaves the list as it was", async () => {
  const w = await world();
  await w.move();
  const before = rows(w.sql, "SELECT * FROM tex_away ORDER BY key");
  assert.equal(await w.notes.put(KEY(1), "mine", { onlyIf: { etagMatches: "not-it" } }), null);
  assert.deepEqual(rows(w.sql, "SELECT * FROM tex_away ORDER BY key"), before);
});

test("two writes to one note settle on the last one", async () => {
  const w = await world();
  await w.move();
  await Promise.all([w.notes.put(KEY(1), "one", {}), w.notes.put(KEY(1), "two", {})]);
  assert.equal(rows(w.sql, "SELECT etag FROM tex_away WHERE key = ?", KEY(1))[0].etag, w.there.objects.head(KEY(1)).etag);
});

test("wiping the person's Tex empties it where it lives, the copy kept here and the list", async () => {
  const w = await world();
  await w.move();
  assert.equal((await w.call("wipe", {}, {})).status, 200);
  assert.equal(w.there.objects.list({}).objects.length, 0);
  for (const table of ["tex_objects", "tex_chunks", "ledger", "tex_away"]) assert.equal(rows(w.sql, `SELECT COUNT(*) AS n FROM ${table}`)[0].n, 0, table);
  assert.deepEqual(await w.read(1), { rowId: "r1", live: false });
});

test("it stays where the older search is served, which reads the text beside it", async () => {
  const w = await world({ split: "off" });
  const answer = await w.call("hand_out");
  assert.deepEqual([answer.status, (await answer.json()).error], [409, "search_not_split"]);
});

test("the door hands over the person's own Tex only: their texting grant, their personal workspace, as its owner", async () => {
  const w = await world();
  const session = { actorClientId: TEXTS_CLIENT_ID, workspaceId: "w1", workspaceKind: "personal", role: "owner", scopes: ["context:read", "context:write"] };
  const ask = (as) => serveStoreHand(new Request("https://gateway/tex-mcp/store-hand", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "hand_out", to: TO })) } }), as, w.env);
  for (const bad of [{ actorClientId: "someone-else" }, { workspaceKind: "shared" }, { role: "editor" }, { scopes: ["context:read"] }, { texChatId: "a".repeat(64) }, { workspaceId: undefined }]) assert.equal((await ask({ ...session, ...bad })).status, 403, JSON.stringify(bad));
  assert.equal((await ask(session)).status, 200);
});
