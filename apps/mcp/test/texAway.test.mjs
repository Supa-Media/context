// A person's Tex handed over by their workspace's object to the Tex object that runs their chat (workspaceStore/texAway.js,
// texHost.js): every call is passed on, search goes on finding the notes with the text read from there, the copy kept here
// is never read or changed, and a wipe empties both.

import { test } from "node:test";
import assert from "node:assert/strict";
import { arrivedSql, oneAtATime } from "./texStoreFixture.mjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { TexStore } from "../src/texStore.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { SearchStore } from "../src/searchStore.js";
import { readOversizedNote } from "../src/searchStoreOps.js";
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

/** The older indexes of the object, built over everything it holds (a binding behind its notes falls back to them). */
async function indexed(w) {
  w.store.rows.putRules({ folders: [], notes: [], etag: "v1", accessVersion: 1 });
  while (w.store.search.catchUp() > 0);
}
const words = (w) => rows(w.sql, "SELECT path FROM notes ORDER BY path").map((row) => row.path);

test("the older word index lets go of notes whose text has left, and takes none of the copy kept here", async () => {
  const w = await world();
  await indexed(w);
  assert.ok(words(w).includes("tex/n1.md"), JSON.stringify(words(w)));
  await w.move();
  while (w.store.search.catchUp() > 0);
  assert.deepEqual(words(w), []);
  await w.notes.put(KEY(1), "likes coffee", {});
  w.sql.exec("UPDATE ws_rows SET path = 'tex/renamed.md' WHERE id = 'r1'");
  while (w.store.search.catchUp() > 0);
  assert.deepEqual(words(w), []);
});

test("a passage to rerank by is cut from the text where it lives now, and from none that is encrypted or gone", async () => {
  const w = await world();
  await w.move();
  await w.notes.put(KEY(1), "likes coffee", {});
  const { searchSnippets } = await import("../src/workspaceStore/searchAway.js");
  const { workspaceMeaning } = await import("../src/workspaceStore/meaningIndex.js");
  const meaning = workspaceMeaning(w.sql, { rows: w.store.rows, objects: w.store.objects, embed: async () => [] });
  const cut = async () => await searchSnippets(meaning, [1, 2, 3].map((n) => ({ path: `tex/n${n}.md`, chunk: 0 })), 200, w.store.texAway());
  const first = await cut();
  assert.match(JSON.stringify(first["tex/n1.md"]), /coffee/);
  assert.equal(first["tex/n2.md"], null);
  assert.match(JSON.stringify(first["tex/n3.md"]), /third/);
  w.after = async (op) => {
    if (op === "get") w.sql.exec("UPDATE ws_rows SET gone = 1 WHERE id = 'r3'"); // trashed while its text was on its way
  };
  assert.equal((await cut())["tex/n3.md"], null);
  w.after = async () => new Response(null, { status: 503 });
  assert.equal((await cut())["tex/n1.md"], null);
});

test("a wipe comes after every write before it, and nothing written before it is left", async () => {
  const w = await world();
  await w.move();
  let go;
  const slow = new Promise((resolve) => (go = resolve));
  w.after = async (op) => void (op === "put" && await slow);
  const first = w.notes.put(KEY(1), "one", {});
  const second = w.notes.put(KEY(1), "two", {});
  await new Promise((resolve) => setTimeout(resolve, 10));
  const wiped = w.call("wipe", {}, {});
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(!w.passed.some(({ op }) => op === "wipe"));
  go();
  await Promise.all([first, second]);
  assert.equal((await wiped).status, 200);
  assert.equal(w.there.objects.list({}).objects.length, 0);
  assert.equal(rows(w.sql, "SELECT COUNT(*) AS n FROM tex_away")[0].n, 0);
});

test("a long or encrypted note whose write lost its answer is found out at the next read, not left as it was", async () => {
  const w = await world();
  await w.move();
  const lose = async (n, text) => {
    w.after = async (op) => {
      if (op !== "put") return;
      w.after = null;
      throw new Error("connection lost");
    };
    await assert.rejects(w.notes.put(KEY(n), text, {}));
  };
  const long = "a".repeat(4 * 1024 * 1024 + 1);
  await w.notes.put(KEY(1), long, {});
  await lose(1, `${long}b`);
  const now = await w.read(1);
  assert.deepEqual([now.oversized, now.etag === "", now.size, now.text], [true, false, long.length + 1, undefined]);
  // Several left so are read one a call, whatever they turn out to hold.
  await lose(1, long);
  await lose(3, long);
  const items = (await w.search("ws.search.read", { items: [{ rowId: "r1" }, { rowId: "r3" }] })).items;
  assert.deepEqual(items.map((item) => [item.oversized === true, item.deferred === true]), [[true, false], [false, true]]);
  // A long note's first piece answers "changed" when that was its first look, and the reader starts over.
  await lose(1, `${long}c`);
  const stored = await readOversizedNote({ workspace: (_id, op, fields) => w.search(op, fields), storeItem: (item) => item }, "w1", "r1");
  assert.equal(stored.text.length, long.length + 1);
  await lose(2, "open now");
  const piece = await w.search("ws.search.read.piece", { rowId: "r2", offset: 0, length: 100 });
  assert.deepEqual([piece.changed, piece.etag], [true, w.there.objects.head(KEY(2)).etag]);
  assert.equal((await w.read(2)).text, "open now");
});

test("the alarm waits for a hand-over to end, though a routine is due", async () => {
  const w = await world();
  const tex = w.held.tex();
  tex.engine.timers.schedule({ id: "r", at: 1, payload: {} });
  assert.equal((await w.call("hand_out")).status, 200);
  const until = JSON.parse(rows(w.sql, "SELECT v FROM tex_place WHERE k = 'handUntil'")[0].v);
  tex.arm();
  assert.ok(w.held.state.storage.alarm > Date.now(), String(w.held.state.storage.alarm));
  assert.ok(w.held.state.storage.alarm <= until);
});

test("a write made while the store is handed over lands in its new home, and in the list", async () => {
  const w = await world();
  const { hand } = await (await w.call("hand_out")).json();
  const written = w.notes.put(KEY(4), "written meanwhile", {});
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(rows(w.sql, "SELECT 1 FROM tex_objects WHERE key = ?", KEY(4)).length, 0);
  assert.ok(hand);
  assert.equal((await w.call("hand_done")).status, 200);
  await written;
  assert.equal(await (await w.there.objects.get(KEY(4))) !== null, true);
  assert.equal(rows(w.sql, "SELECT etag FROM tex_away WHERE key = ?", KEY(4))[0].etag, w.there.objects.head(KEY(4)).etag);
});

test("the search copy follows a person's Tex through the move, and keeps what it has while Tex can't be reached", async () => {
  const w = await world();
  const copy = stateNamed("search:w1");
  const search = new SearchStore(copy, { CONTEXT_SEARCH_OUTBOX: "on", CONTEXT_SEARCH_SPLIT_SHADOW: "on" });
  search.workspaceCall = (op, fields) => w.search(op, fields).then((body) => (body.error ? Promise.reject(new Error(op)) : body));
  const sync = async () => {
    const answer = await search.fetch(new Request("https://search-store.internal/", { method: "POST", body: JSON.stringify({ op: "ss.sync", workspaceId: "w1" }) }));
    return answer.ok ? await answer.json() : { failed: true };
  };
  const texts = () => Object.fromEntries(rows(copy.storage.sql, "SELECT row_id, text FROM ss_notes ORDER BY row_id").map((row) => [row.row_id, row.text]));
  assert.equal((await sync()).caughtUp, true);
  const before = texts();
  assert.equal(before.r1, "likes tea");
  await w.move();
  assert.equal((await sync()).caughtUp, true);
  assert.deepEqual(texts(), before);
  assert.equal(w.passed.length, 0, "the move alone reads nothing again");

  await w.notes.put(KEY(1), "likes coffee", {});
  w.after = async (op) => (op === "get" ? new Response(null, { status: 503 }) : undefined);
  const failed = await sync().catch(() => ({ failed: true }));
  assert.notEqual(failed.caughtUp, true, JSON.stringify(failed));
  assert.equal(texts().r3, "third");
  w.after = null;
  assert.equal((await sync()).caughtUp, true);
  assert.equal(texts().r1, "likes coffee");
  await w.notes.delete(KEY(3));
  assert.equal((await sync()).caughtUp, true);
  assert.equal(texts().r3, undefined);
});
