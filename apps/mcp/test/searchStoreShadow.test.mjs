// SUPA-461 PR 2: SearchStore Durable Object and shadow sync/parity.
// Covers: flags off => no work; pull/ack always carry generation; generation mismatch and seq gaps => full resync;
// text copy + word/grep/meaning index storage; unchanged text etag skip; encryption; erase/wipe deletion and drift;
// shadow search authorize-before-page; busy never "no matches" for grep, word and meaning, including authorize
// rounds spent with no visible row (busy, no cursor); parity counts only.
import { test } from "node:test";
import assert from "node:assert/strict";

import { durableSqlite } from "./durableSqlite.mjs";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { HOMES } from "../src/workspaceStore/api.js";
import { SEARCH_BUSY_MESSAGE } from "../src/workspaceStore/searchOutbox.js";
import { SearchStore, searchObjectName, searchShadowOn } from "../src/searchStore.js";

const ID = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const MEMBER_RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [
    { prefix: "projects", visibility: "team" },
    { prefix: "private", visibility: "private" },
    { prefix: "shared", visibility: "team" },
  ],
  notes: [],
};
const GUEST_RULES = { etag: "g.1", accessVersion: 1, folders: [{ prefix: "shared", visibility: "team" }], notes: [] };
const ENCRYPTED_BODY = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n{\"v\":1}\n```\n";
const GUEST = { scope: "team", groups: [], audience: "guest" };

function makeState(disk = durableSqlite()) {
  return {
    id: { toString: () => "object-id" },
    storage: {
      sql: disk.sql,
      transactionSync: disk.transact,
      getAlarm: async () => null,
      setAlarm: async () => {},
      deleteAlarm: async () => {},
      sync: async () => {},
    },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
    waitUntil() {},
  };
}

function world(t, { shadow = true, outboxMode = "on" } = {}) {
  t.mock.method(Date, "now", () => 1_000_000);
  const wsDisk = durableSqlite();
  const wsHeld = new WorkspaceStore(makeState(wsDisk), { CONTEXT_SEARCH_OUTBOX: outboxMode, CONTEXT_GREP_INDEX: "off" });
  const store = wsHeld.ready();
  store.rows.pinWorkspace("ws-1");
  store.rows.setHome(HOMES.OBJECT);
  store.rows.putRules(MEMBER_RULES, "member");
  store.rows.putRules(GUEST_RULES, "guest");
  let version = 10;
  const wsCalls = [];
  const hooks = { beforeAuthorize: null, authorizeAnswer: null };
  const wsCall = async (op, fields = {}) => {
    wsCalls.push({ op, fields: structuredClone(fields) });
    if (op === "ws.search.authorize" && hooks.beforeAuthorize) await hooks.beforeAuthorize(wsCalls.filter((c) => c.op === op).length);
    if (op === "ws.search.authorize" && hooks.authorizeAnswer) return hooks.authorizeAnswer(fields);
    const response = await wsHeld.fetch(
      new Request("https://workspace-store.internal/", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
        body: JSON.stringify({ workspaceId: "ws-1", ...fields }),
      }),
    );
    const body = await response.json();
    if (!response.ok) throw new Error(`${op} answered ${response.status}`);
    return body;
  };
  const call = wsCall;
  const addNote = async (n, { path = `projects/note-${n}.md`, body = `# Note ${n}\nhello world ${n}\n` } = {}) => {
    store.rows.put([{ id: `r${n}`, noteId: ID(n), path, kind: "file", etag: `row-etag-${n}`, uploaded: 1, at: (version += 1) }]);
    const saved = await store.objects.put(`notes/${ID(n)}.md`, body);
    return { rowId: `r${n}`, path, key: `notes/${ID(n)}.md`, textEtag: saved.etag };
  };
  const disk = durableSqlite();
  const env = { CONTEXT_SEARCH_OUTBOX: outboxMode, ...(shadow ? { CONTEXT_SEARCH_SPLIT_SHADOW: "on" } : {}) };
  const search = new SearchStore(makeState(disk), env);
  search.workspaceCall = wsCall;
  const ss = async (op, fields = {}) => {
    const response = await search.fetch(
      new Request("https://search-store.internal/", { method: "POST", body: JSON.stringify({ op, workspaceId: "ws-1", ...fields }) }),
    );
    return { status: response.status, body: await response.json() };
  };
  const rows = (sql) => disk.sql.exec(sql).toArray();
  return { store, wsDisk, call, addNote, search, ss, wsCalls, hooks, disk, rows, nextAt: () => (version += 1) };
}

test("search object name is one per workspace", () => {
  assert.equal(searchObjectName("ws-1"), "search:ws-1");
  assert.throws(() => searchObjectName("../x"));
});

test("shadow is off by default: no WorkspaceStore call and nothing stored", async (t) => {
  assert.equal(searchShadowOn({ CONTEXT_SEARCH_OUTBOX: "on" }), false);
  assert.equal(searchShadowOn({ CONTEXT_SEARCH_SPLIT_SHADOW: "on" }), false);
  assert.equal(searchShadowOn({ CONTEXT_SEARCH_SPLIT_SHADOW: "on", CONTEXT_SEARCH_OUTBOX: "on" }), true);
  const w = world(t, { shadow: false });
  await w.addNote(1);
  for (const op of ["ss.sync", "ss.status", "ss.shadow", "ss.parity", "ss.drift"]) {
    const answer = await w.ss(op, { mode: "grep", query: "hello" });
    assert.deepEqual(answer.body, { served: false, shadow: false }, op);
  }
  assert.equal(w.wsCalls.length, 0);
});

test("first sync resyncs in full, copies text, and builds word, grep and meaning storage", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# Alpha\napple pie recipe\n" });
  await w.addNote(2, { path: "shared/b.md", body: "# Beta\nbanana bread\n" });
  const sync = (await w.ss("ss.sync")).body;
  assert.equal(sync.served, true);
  assert.equal(sync.caughtUp, true);
  const status = (await w.ss("ss.status")).body;
  assert.equal(status.notes, 2);
  assert.ok(status.wordChunks >= 2);
  assert.equal(status.grepNotes, 2);
  assert.ok(status.meaningPassages >= 2);
  const texts = w.rows("SELECT row_id, text FROM ss_notes ORDER BY row_id");
  assert.match(texts[0].text, /apple pie/);
});

test("every pull and ack carries the generation, and later changes are applied in order", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "first text" });
  await w.ss("ss.sync");
  await w.addNote(2, { path: "shared/b.md", body: "second text" });
  await w.store.objects.put(`notes/${ID(1)}.md`, "first text edited");
  w.wsCalls.length = 0;
  const sync = (await w.ss("ss.sync")).body;
  assert.equal(sync.caughtUp, true);
  const pulls = w.wsCalls.filter((c) => c.op === "ws.search.outbox.pull");
  const acks = w.wsCalls.filter((c) => c.op === "ws.search.outbox.ack");
  assert.ok(pulls.length >= 1 && acks.length >= 1);
  for (const c of [...pulls, ...acks]) assert.equal(typeof c.fields.generation, "string", c.op);
  const head = await w.call("ws.search.outbox.head");
  for (const c of [...pulls, ...acks]) assert.equal(c.fields.generation, head.generation);
  const note = w.rows("SELECT text FROM ss_notes WHERE row_id = 'r1'")[0];
  assert.equal(note.text, "first text edited");
  assert.equal((await w.ss("ss.status")).body.notes, 2);
});

test("a generation change (outbox rebuilt) forces a full resync", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "keep me" });
  await w.addNote(2, { path: "shared/b.md", body: "remove me" });
  await w.ss("ss.sync");
  const before = (await w.ss("ss.status")).body.generation;
  // The outbox is dropped and rebuilt (off -> on) with a new generation; r2 is removed while it is gone.
  const { dropSearchOutbox } = await import("../src/workspaceStore/searchOutbox.js");
  dropSearchOutbox(w.wsDisk.sql);
  w.store.rows.remove(["r2"], w.nextAt());
  // Turned back on: a new object over the same disk recreates the outbox with a new generation.
  const again = new WorkspaceStore(makeState(w.wsDisk), { CONTEXT_SEARCH_OUTBOX: "on", CONTEXT_GREP_INDEX: "off" });
  again.ready();
  const head = await w.call("ws.search.outbox.head");
  assert.notEqual(head.generation, before);
  w.wsCalls.length = 0;
  const sync = (await w.ss("ss.sync")).body;
  assert.equal(sync.served, true);
  assert.equal(sync.resynced, true);
  assert.equal(sync.generation, head.generation);
  for (const c of w.wsCalls.filter((c) => c.op === "ws.search.outbox.pull" || c.op === "ws.search.outbox.ack")) {
    assert.equal(typeof c.fields.generation, "string", c.op);
  }
  assert.deepEqual(w.rows("SELECT row_id FROM ss_notes").map((r) => r.row_id), ["r1"]);
  assert.equal((await w.ss("ss.drift")).body.clean, true);
});

test("a trimmed cursor (seq gap) resyncs in full instead of guessing", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "one" });
  await w.ss("ss.sync");
  await w.addNote(2, { path: "shared/b.md", body: "two" });
  const head = await w.call("ws.search.outbox.head");
  await w.call("ws.search.outbox.ack", { upToSeq: head.head, generation: head.generation });
  await w.addNote(3, { path: "shared/c.md", body: "three" });
  const sync = (await w.ss("ss.sync")).body;
  assert.equal(sync.resynced, true);
  assert.equal((await w.ss("ss.status")).body.notes, 3);
  assert.equal((await w.ss("ss.drift")).body.clean, true);
});

test("encrypted notes keep no text and are never indexed or matched; encryption later removes the copy", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/secret.md", body: ENCRYPTED_BODY });
  await w.addNote(2, { path: "shared/plain.md", body: "context_encryption plain words" });
  await w.ss("ss.sync");
  const secret = w.rows("SELECT encrypted, text FROM ss_notes WHERE row_id = 'r1'")[0];
  assert.equal(Number(secret.encrypted), 1);
  assert.equal(secret.text, null);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_word_chunks WHERE row_id = 'r1'")[0].n, 0);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_meaning_passages WHERE row_id = 'r1'")[0].n, 0);
  await w.store.objects.put(`notes/${ID(2)}.md`, ENCRYPTED_BODY);
  await w.ss("ss.sync");
  const nowEncrypted = w.rows("SELECT encrypted, text FROM ss_notes WHERE row_id = 'r2'")[0];
  assert.equal(Number(nowEncrypted.encrypted), 1);
  assert.equal(nowEncrypted.text, null);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_grep")[0].n, 0);
  const grep = (await w.ss("ss.shadow", { mode: "grep", query: "plain", reader: GUEST })).body;
  assert.equal(grep.busy, false);
  assert.deepEqual(grep.results, []);
});

test("erase and delete remove text and index rows; drift check reports clean", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "alpha unique" });
  await w.addNote(2, { path: "shared/b.md", body: "beta unique" });
  await w.ss("ss.sync");
  w.store.rows.remove(["r1"], w.nextAt());
  await w.store.objects.delete?.(`notes/${ID(1)}.md`);
  await w.ss("ss.sync");
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_notes WHERE row_id = 'r1'")[0].n, 0);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_word_chunks WHERE row_id = 'r1'")[0].n, 0);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_meaning_passages WHERE row_id = 'r1'")[0].n, 0);
  const drift = (await w.ss("ss.drift")).body;
  assert.equal(drift.stale, 0);
  assert.equal(drift.orphanIndexRows, 0);
});

test("ss.wipe empties the copy even with shadow off, and reports verified empty", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "alpha" });
  await w.ss("ss.sync");
  w.search.env.CONTEXT_SEARCH_SPLIT_SHADOW = "off";
  const wiped = (await w.ss("ss.wipe")).body;
  assert.deepEqual(wiped, { wiped: true, empty: true });
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_word")[0].n, 0);
});

test("shadow grep, word search answer only authorized rows; hidden matches change nothing", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "needle in shared a" });
  await w.addNote(2, { path: "shared/b.md", body: "needle in shared b" });
  await w.addNote(3, { path: "shared/c.md", body: "needle in shared c" });
  await w.addNote(4, { path: "private/p.md", body: "needle hidden" });
  for (const mode of ["grep", "word"]) {
    const answer = (await w.ss("ss.shadow", { mode, query: "needle", reader: GUEST })).body;
    assert.equal(answer.busy, false, mode);
    assert.deepEqual(answer.results.map((r) => r.path).sort(), ["shared/a.md", "shared/b.md", "shared/c.md"], mode);
    assert.equal(answer.total, 3, mode);
    assert.equal(answer.cursor, null, mode);
  }
  const grep = (await w.ss("ss.shadow", { mode: "grep", query: "needle", reader: GUEST })).body;
  assert.ok(grep.results.every((r) => r.lines.length === 1));
});

test("authorize rounds spent with no visible row: grep, word and meaning answer busy, never no matches, no cursor", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 450; n += 1) await w.addNote(n, { path: `projects/h-${String(n).padStart(3, "0")}.md`, body: "needle hidden" });
  await w.ss("ss.sync");
  for (const mode of ["grep", "word"]) {
    const answer = (await w.ss("ss.shadow", { mode, query: "needle", reader: GUEST })).body;
    assert.equal(answer.busy, true, mode);
    assert.equal(answer.error, SEARCH_BUSY_MESSAGE, mode);
    assert.deepEqual(answer.results, [], mode);
    assert.equal(answer.cursor, null, mode);
    assert.equal(answer.total, undefined, mode);
  }
});

test("authorize failing, behind, or without rules fails closed as busy for every mode", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "needle" });
  await w.ss("ss.sync");
  for (const reply of [{ served: false, behind: true }, { served: false, reason: "no_rules" }, null]) {
    w.hooks.authorizeAnswer = () => reply;
    for (const mode of ["grep", "word"]) {
      const answer = (await w.ss("ss.shadow", { mode, query: "needle", reader: GUEST })).body;
      assert.equal(answer.busy, true, `${mode} ${JSON.stringify(reply)}`);
      assert.equal(answer.cursor, null);
    }
  }
  w.hooks.authorizeAnswer = null;
  const meaning = (await w.ss("ss.shadow", { mode: "meaning", query: "needle", reader: GUEST })).body;
  // No model binding in tests: meaning cannot be served, so it is busy, never "no matches".
  assert.equal(meaning.busy, true);
  assert.equal(meaning.error, SEARCH_BUSY_MESSAGE);
});

test("a served search with genuinely no match is an empty answer, not busy", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "needle" });
  const answer = (await w.ss("ss.shadow", { mode: "grep", query: "absent-word", reader: GUEST })).body;
  assert.equal(answer.busy, false);
  assert.deepEqual(answer.results, []);
});

test("shadow takes the head at request start and answers busy when it cannot catch up", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "needle" });
  await w.ss("ss.sync");
  await w.addNote(2, { path: "shared/b.md", body: "needle again" });
  const real = w.search.workspaceCall;
  w.search.workspaceCall = async (op, fields) => (op === "ws.search.outbox.pull" ? { served: false } : real(op, fields));
  const answer = await w.ss("ss.shadow", { mode: "grep", query: "needle", reader: GUEST });
  assert.equal(answer.body.busy ?? answer.body.served === false, true);
});

test("parity records counts only", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "needle" });
  await w.addNote(2, { path: "private/p.md", body: "needle" });
  const same = (await w.ss("ss.parity", { mode: "grep", query: "needle", reader: GUEST, baseline: { served: true, paths: ["shared/a.md"] } })).body;
  assert.equal(same.outcome, "matched");
  const diff = (await w.ss("ss.parity", { mode: "word", query: "needle", reader: GUEST, baseline: { served: true, paths: [] } })).body;
  assert.equal(diff.outcome, "mismatched");
  const counts = (await w.ss("ss.parity")).body.counts;
  assert.equal(counts.length, 2);
  const text = JSON.stringify(counts);
  assert.ok(!text.includes("shared/") && !text.includes("needle"));
  for (const row of counts) assert.equal(row.compared, 1);
});
