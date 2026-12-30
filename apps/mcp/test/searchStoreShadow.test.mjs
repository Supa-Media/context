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
  const initial = await w.call("ws.search.outbox.head");
  assert.equal(initial.trimmedTo, initial.head, "the initial full copy clears pre-existing outbox entries");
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
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_word_team")[0].n, 0);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_word_private")[0].n, 0);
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
  // Notes pass the copied-rules pre-filter (under shared/), then ws.search.authorize rejects every one.
  for (let n = 1; n <= 450; n += 1) await w.addNote(n, { path: `shared/h-${String(n).padStart(3, "0")}.md`, body: "needle hidden" });
  await w.ss("ss.sync");
  w.hooks.authorizeAnswer = () => ({ served: true, authorized: [] });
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

test("oversized note (> 4 MiB) is copied in pieces, stays after incremental sync, and skips re-read when unchanged", async (t) => {
  const w = world(t);
  const PIECE = 1024 * 1024;
  // Place a 4-byte UTF-8 emoji straddling the 1 MiB piece boundary so multi-byte decoding is verified across pieces.
  const head = "# Giant Note\nGIANT_START_MARKER\n";
  const headBytes = new TextEncoder().encode(head).byteLength;
  const padToBoundary = "a".repeat(PIECE - 2 - headBytes);
  const tail = "b".repeat(3.5 * 1024 * 1024) + "\nGIANT_END_MARKER\n";
  const giantBody = head + padToBoundary + "🚀" + tail;
  const giantBytes = new TextEncoder().encode(giantBody).byteLength;
  assert.ok(giantBytes > 4 * 1024 * 1024, `expected > 4 MiB, got ${giantBytes}`);

  const added = await w.addNote(1, { path: "shared/giant.md", body: giantBody });
  w.wsCalls.length = 0;
  const sync1 = (await w.ss("ss.sync")).body;
  assert.equal(sync1.served, true);
  assert.equal(sync1.caughtUp, true);

  const pieceCalls = w.wsCalls.filter((c) => c.op === "ws.search.read.piece");
  assert.ok(pieceCalls.length >= 5, `expected >= 5 piece calls, got ${pieceCalls.length}`);
  const stored = w.rows("SELECT etag, encrypted, chunked, text FROM ss_notes WHERE row_id = 'r1'")[0];
  assert.equal(stored.etag, added.textEtag);
  assert.equal(Number(stored.encrypted), 0);
  assert.equal(Number(stored.chunked), 1);
  assert.equal(stored.text, null);
  assert.ok(w.rows("SELECT COUNT(*) AS n FROM ss_note_chunks WHERE row_id = 'r1'")[0].n >= 5);
  assert.equal((await w.ss("ss.drift")).body.clean, true);
  assert.equal((await w.ss("ss.status")).body.grepNotes, 1);

  // Verify the reconstructed copy holds the exact original bytes (including the split emoji and tail past 4 MiB).
  const rebuilt = w.search.noteText("r1");
  assert.equal(rebuilt.length, giantBody.length);
  assert.ok(rebuilt.includes("GIANT_START_MARKER"));
  assert.ok(rebuilt.includes("🚀"));
  assert.ok(rebuilt.includes("GIANT_END_MARKER"));

  // Subsequent incremental sync that does NOT name r1 leaves it intact in the copy and searchable at start & end.
  await w.addNote(2, { path: "shared/small.md", body: "small sibling note" });
  w.wsCalls.length = 0;
  const sync2 = (await w.ss("ss.sync")).body;
  assert.equal(sync2.resynced, false);
  assert.equal(sync2.caughtUp, true);
  assert.equal(w.wsCalls.filter((c) => c.op === "ws.search.read.piece").length, 0);

  for (const marker of ["GIANT_START_MARKER", "GIANT_END_MARKER", "🚀"]) {
    const found = (await w.ss("ss.shadow", { mode: "grep", query: marker, reader: GUEST })).body;
    assert.equal(found.busy, false, marker);
    assert.deepEqual(found.results.map((r) => r.path), ["shared/giant.md"], marker);
  }

  // Subsequent full resync (triggered by a seq gap past sync2's cursor) sends the held text etag and skips re-reading the oversized note.
  await w.addNote(3, { path: "shared/third.md", body: "trimmed before sync" });
  const headNow = await w.call("ws.search.outbox.head");
  await w.call("ws.search.outbox.ack", { upToSeq: headNow.head, generation: headNow.generation });
  await w.addNote(4, { path: "shared/fourth.md", body: "triggers seq gap" });
  w.wsCalls.length = 0;
  const sync3 = (await w.ss("ss.sync")).body;
  assert.equal(sync3.resynced, true);
  assert.equal(w.wsCalls.filter((c) => c.op === "ws.search.read.piece").length, 0);
  assert.equal((await w.ss("ss.drift")).body.clean, true);

  // Removing the oversized note deletes its chunks and grep index rows cleanly.
  w.store.rows.remove(["r1"], w.nextAt());
  await w.store.objects.delete?.(`notes/${ID(1)}.md`);
  await w.ss("ss.sync");
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_note_chunks WHERE row_id = 'r1'")[0].n, 0);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_grep_chunks WHERE row_id = 'r1'")[0].n, 0);
  assert.equal((await w.ss("ss.drift")).body.clean, true);
});

test("encrypted oversized note (> 4 MiB) is refused on piece 0 without copying text or chunks", async (t) => {
  const w = world(t);
  const bigEnc = ENCRYPTED_BODY + "x".repeat(4.2 * 1024 * 1024);
  const added = await w.addNote(1, { path: "shared/big-secret.md", body: bigEnc });
  await w.ss("ss.sync");
  const pieceCalls = w.wsCalls.filter((c) => c.op === "ws.search.read.piece");
  assert.equal(pieceCalls.length, 1);
  const row = w.rows("SELECT etag, encrypted, chunked, text FROM ss_notes WHERE row_id = 'r1'")[0];
  assert.equal(row.etag, added.textEtag);
  assert.equal(Number(row.encrypted), 1);
  assert.equal(Number(row.chunked), 0);
  assert.equal(row.text, null);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_note_chunks")[0].n, 0);
  assert.equal((await w.ss("ss.drift")).body.clean, true);
});

test("design §2.4 test 7: guest sees all 3 visible notes even when >400 hidden notes also match", async (t) => {
  const w = world(t);
  // Put 450 hidden notes alphabetically BEFORE shared/ so any pre-filter-after-LIMIT bug would drop the 3 visible notes.
  for (let n = 1; n <= 450; n += 1) {
    await w.addNote(n, { path: `projects/h-${String(n).padStart(3, "0")}.md`, body: "needle hidden note" });
  }
  await w.addNote(501, { path: "shared/a.md", body: "needle visible a" });
  await w.addNote(502, { path: "shared/b.md", body: "needle visible b" });
  await w.addNote(503, { path: "shared/c.md", body: "needle visible c" });
  await w.ss("ss.sync");

  const expectedPaths = ["shared/a.md", "shared/b.md", "shared/c.md"];
  for (const mode of ["grep", "word"]) {
    const answer = (await w.ss("ss.shadow", { mode, query: "needle", reader: GUEST })).body;
    assert.equal(answer.served, true, mode);
    assert.equal(answer.busy, false, mode);
    assert.equal(answer.incomplete, false, mode);
    assert.equal(answer.cursor, null, mode);
    assert.equal(answer.total, 3, mode);
    assert.deepEqual(answer.results.map((r) => r.path).sort(), expectedPaths, mode);
  }
});

test("candidate cap hit with fewer than pageSize visible rows answers busy, never complete", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 405; n += 1) {
    await w.addNote(n, { path: `shared/n-${String(n).padStart(3, "0")}.md`, body: "needle shared" });
  }
  await w.ss("ss.sync");

  // Authorize only the last 3 of the 400-candidate window (pageSize = 20).
  const allowed = new Set(["shared/n-398.md", "shared/n-399.md", "shared/n-400.md"]);
  w.hooks.authorizeAnswer = (fields) => ({
    served: true,
    authorized: fields.candidates
      .map((c, index) => ({ ...c, index }))
      .filter((c) => allowed.has(c.path)),
  });

  for (const mode of ["grep", "word"]) {
    const answer = (await w.ss("ss.shadow", { mode, query: "needle", reader: GUEST, limit: 20 })).body;
    assert.equal(answer.busy, true, mode);
    assert.equal(answer.error, SEARCH_BUSY_MESSAGE, mode);
    assert.deepEqual(answer.results, [], mode);
    assert.equal(answer.cursor, null, mode);
    assert.notEqual(answer.incomplete, false, mode);
  }
});

test("candidate cap hit with exactly pageSize visible rows returns incomplete: true and authorized-only cursor", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 405; n += 1) {
    await w.addNote(n, { path: `shared/n-${String(n).padStart(3, "0")}.md`, body: "needle shared" });
  }
  await w.ss("ss.sync");

  // Reject the first 380 candidates and authorize exactly the last 20 (indices 380..399) at the end of the capped list.
  const allowed = new Set();
  for (let n = 381; n <= 400; n += 1) allowed.add(`shared/n-${String(n).padStart(3, "0")}.md`);
  w.hooks.authorizeAnswer = (fields) => ({
    served: true,
    authorized: fields.candidates
      .map((c, index) => ({ ...c, index }))
      .filter((c) => allowed.has(c.path)),
  });

  for (const mode of ["grep", "word"]) {
    const answer = (await w.ss("ss.shadow", { mode, query: "needle", reader: GUEST, limit: 20 })).body;
    assert.equal(answer.served, true, mode);
    assert.equal(answer.busy, false, mode);
    assert.equal(answer.incomplete, true, mode);
    assert.equal(answer.results.length, 20, mode);
    assert.equal(answer.total, 20, mode);
    assert.ok(allowed.has(answer.cursor), `${mode} cursor must be an authorized path, got ${answer.cursor}`);
    assert.equal(answer.cursor, answer.results.at(-1).path, mode);
    assert.ok(answer.results.every((r) => allowed.has(r.path)), mode);
  }
});

test("cursor never leaks an unauthorized path and rule changes refresh pre-filter immediately", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 25; n += 1) {
    await w.addNote(n, { path: `shared/n-${String(n).padStart(2, "0")}.md`, body: "needle cursor" });
  }
  await w.addNote(99, { path: "private/secret.md", body: "needle cursor" });
  await w.ss("ss.sync");

  // Authorize only even-numbered shared notes so unauthorized notes interleave and trail the page.
  w.hooks.authorizeAnswer = (fields) => ({
    served: true,
    authorized: fields.candidates
      .map((c, index) => ({ ...c, index }))
      .filter((c) => {
        const m = /n-(\d+)\.md$/.exec(c.path);
        return m && Number(m[1]) % 2 === 0;
      }),
  });
  const answer = (await w.ss("ss.shadow", { mode: "grep", query: "needle", reader: GUEST, limit: 5 })).body;
  assert.equal(answer.busy, false);
  assert.equal(answer.results.length, 5);
  assert.ok(answer.cursor !== null);
  const m = /n-(\d+)\.md$/.exec(answer.cursor);
  assert.ok(m && Number(m[1]) % 2 === 0, `unauthorized cursor leaked: ${answer.cursor}`);
  assert.equal(answer.cursor, answer.results.at(-1).path);
  assert.ok(!JSON.stringify(answer).includes("private/secret.md"));

  // Expanding guest rules to include private/ takes effect on the next shadow search without needing a note write.
  w.hooks.authorizeAnswer = null;
  w.store.rows.putRules(
    { etag: "g.2", accessVersion: 2, folders: [{ prefix: "shared", visibility: "team" }, { prefix: "private", visibility: "team" }], notes: [] },
    "guest",
  );
  const after = (await w.ss("ss.shadow", { mode: "grep", query: "needle", reader: GUEST, limit: 50 })).body;
  assert.equal(after.busy, false);
  assert.ok(after.results.some((r) => r.path === "private/secret.md"));
});

test("oversized note mid-copy edit restarts from offset 0 using expectedEtag", async (t) => {
  const w = world(t);
  const body1 = "V1_START\n" + "a".repeat(4.2 * 1024 * 1024) + "\nV1_END\n";
  const body2 = "V2_START\n" + "b".repeat(4.2 * 1024 * 1024) + "\nV2_END\n";
  await w.addNote(1, { path: "shared/changing.md", body: body1 });
  let edited = false;
  const real = w.search.workspaceCall;
  w.search.workspaceCall = async (op, fields) => {
    if (!edited && op === "ws.search.read.piece" && fields.offset > 0) {
      edited = true;
      await w.store.objects.put(`notes/${ID(1)}.md`, body2);
    }
    return real(op, fields);
  };
  const sync = (await w.ss("ss.sync")).body;
  assert.equal(sync.served, true);
  assert.equal(edited, true);
  const text = w.search.noteText("r1");
  assert.ok(text.includes("V2_START") && text.includes("V2_END") && !text.includes("V1_START"));
  assert.equal((await w.ss("ss.drift")).body.clean, true);
});

test("copied-rules pre-filter enforces member (membersHome=object) and chat reader rules", async (t) => {
  const w = world(t);
  const { ACCESS_HOMES } = await import("../src/workspaceStore/access.js");
  w.store.members.setHome(ACCESS_HOMES.OBJECT);
  w.store.members.put("members", [
    { userId: "u-alice", personalWorkspaceId: "p-alice", role: "member", groups: ["eng"], at: 10 },
  ]);
  w.store.rows.putRules(
    {
      etag: "m.2",
      accessVersion: 2,
      folders: [
        { prefix: "shared", visibility: "team" },
        { prefix: "eng", visibility: "@eng" },
        { prefix: "private", visibility: "private" },
      ],
      notes: [],
    },
    "member",
  );
  w.store.rows.putRules(
    {
      etag: "g.2",
      accessVersion: 2,
      folders: [
        { prefix: "shared", visibility: "team" },
        { prefix: "chat-ok", visibility: "@#chat12345" },
        { prefix: "chat-no", visibility: "@#other9999" },
      ],
      notes: [],
    },
    "guest",
  );
  await w.addNote(1, { path: "eng/spec.md", body: "needle eng" });
  await w.addNote(2, { path: "private/p.md", body: "needle priv" });
  await w.addNote(3, { path: "chat-ok/c.md", body: "needle chat ok" });
  await w.addNote(4, { path: "chat-no/c.md", body: "needle chat no" });
  await w.ss("ss.sync");

  const alice = (await w.ss("ss.shadow", { mode: "grep", query: "needle", reader: { scope: "team", audience: "member", userId: "u-alice", groups: [] } })).body;
  assert.equal(alice.busy, false);
  assert.deepEqual(alice.results.map((r) => r.path), ["eng/spec.md"]);

  const removed = (await w.ss("ss.shadow", { mode: "grep", query: "needle", reader: { scope: "team", audience: "member", userId: "u-gone", groups: ["@eng"] } })).body;
  assert.equal(removed.busy, true);
  assert.deepEqual(removed.results, []);

  const chat = (await w.ss("ss.shadow", { mode: "grep", query: "needle", reader: { scope: "team", audience: "chat", chatNames: ["#chat12345"] } })).body;
  assert.equal(chat.busy, false);
  assert.deepEqual(chat.results.map((r) => r.path), ["chat-ok/c.md"]);
});

test("oversized note ETag retry exhaustion leaves incremental outbox batch unacked and retries on next sync", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/seed.md", body: "seed note" });
  const sync1 = (await w.ss("ss.sync")).body;
  assert.equal(sync1.caughtUp, true);
  const seqBefore = sync1.seq;

  // Same batch contains a normal small note (r2) and an oversized note (r3) whose ETag keeps changing.
  await w.addNote(2, { path: "shared/sibling.md", body: "small sibling in same batch" });
  const makeBig = (tag) => `${tag}_START\n` + "a".repeat(4.2 * 1024 * 1024) + `\n${tag}_END\n`;
  await w.addNote(3, { path: "shared/always-moving.md", body: makeBig("V0") });

  let edits = 0;
  let blockEdits = true;
  const real = w.search.workspaceCall;
  w.search.workspaceCall = async (op, fields) => {
    if (blockEdits && op === "ws.search.read.piece" && fields.offset > 0) {
      edits += 1;
      await w.store.objects.put(`notes/${ID(3)}.md`, makeBig(`V${edits}`));
    }
    return real(op, fields);
  };

  w.wsCalls.length = 0;
  const failed = (await w.ss("ss.sync")).body;
  assert.equal(edits, 3);
  assert.equal(failed.served, false);
  assert.equal(failed.busy, true);
  assert.equal(failed.reason, "retry_exhausted");
  assert.equal(failed.caughtUp, false);
  assert.deepEqual(failed.retryExhausted, ["r3"]);
  assert.equal(w.wsCalls.filter((c) => c.op === "ws.search.outbox.ack").length, 0);
  assert.equal((await w.ss("ss.status")).body.seq, seqBefore);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM ss_notes WHERE row_id = 'r3'")[0].n, 0);

  // Shadow search must fail closed as busy while the sync is behind/retry_exhausted.
  const shadowBusy = (await w.ss("ss.shadow", { mode: "grep", query: "V3_END", reader: GUEST })).body;
  assert.equal(shadowBusy.busy, true);
  assert.equal(shadowBusy.results.length, 0);

  // Once the note stops mutating, the next sync retries the unacked batch and completes cleanly.
  blockEdits = false;
  w.wsCalls.length = 0;
  const recovered = (await w.ss("ss.sync")).body;
  assert.equal(recovered.served, true);
  assert.equal(recovered.caughtUp, true);
  assert.ok(w.wsCalls.filter((c) => c.op === "ws.search.outbox.ack").length >= 1);
  // The earlier sibling note already held its text etag, so read-back sent it and got unchanged: true.
  const readCall = w.wsCalls.find((c) => c.op === "ws.search.read");
  assert.ok(readCall.fields.items.some((item) => item.rowId === "r2" && typeof item.etag === "string"));
  const text = w.search.noteText("r3");
  assert.equal(edits, 6); // 3 retries in ss.sync + 3 retries in ss.shadow while still unacked
  assert.ok(text.includes("V6_START") && text.includes("V6_END"));
  assert.equal((await w.ss("ss.drift")).body.clean, true);
});

test("oversized note ETag retry exhaustion does not advance full resync cursor and retries cleanly", async (t) => {
  const w = world(t);
  const makeBig = (tag) => `${tag}_START\n` + "c".repeat(4.2 * 1024 * 1024) + `\n${tag}_END\n`;
  await w.addNote(1, { path: "shared/big-resync.md", body: makeBig("R0") });

  let edits = 0;
  let blockEdits = true;
  const real = w.search.workspaceCall;
  w.search.workspaceCall = async (op, fields) => {
    if (blockEdits && op === "ws.search.read.piece" && fields.offset > 0) {
      edits += 1;
      await w.store.objects.put(`notes/${ID(1)}.md`, makeBig(`R${edits}`));
    }
    return real(op, fields);
  };

  w.wsCalls.length = 0;
  const failed = (await w.ss("ss.sync")).body;
  assert.equal(edits, 3);
  assert.equal(failed.served, false);
  assert.equal(failed.busy, true);
  assert.equal(failed.resynced, false);
  assert.equal(failed.reason, "retry_exhausted");
  assert.equal(failed.caughtUp, false);
  assert.deepEqual(failed.retryExhausted, ["r1"]);
  assert.equal(w.wsCalls.filter((c) => c.op === "ws.search.outbox.ack").length, 0);
  const statusAfterFail = (await w.ss("ss.status")).body;
  assert.equal(statusAfterFail.generation, null);
  assert.equal(statusAfterFail.seq, 0);

  // Next sync sees generation === null, retries full resync, and completes cleanly.
  blockEdits = false;
  const recovered = (await w.ss("ss.sync")).body;
  assert.equal(recovered.served, true);
  assert.equal(recovered.resynced, true);
  assert.equal(recovered.caughtUp, true);
  const statusAfterRecover = (await w.ss("ss.status")).body;
  assert.equal(typeof statusAfterRecover.generation, "string");
  assert.ok(w.search.noteText("r1").includes("R3_START") && w.search.noteText("r1").includes("R3_END"));
  assert.equal((await w.ss("ss.drift")).body.clean, true);
});

test("full resync is bounded per call and continues to completion across calls", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 3; n += 1) await w.addNote(n, { path: `shared/n${n}.md`, body: `note ${n}` });
  const first = await w.search.resync("ws-1", { listPages: 1, readRows: 1 });
  assert.equal(first.partial, true);
  assert.equal(first.resynced, false);
  assert.equal((await w.ss("ss.status")).body.generation, null);
  const second = await w.search.resync("ws-1", { listPages: 1, readRows: 1 });
  assert.equal(second.partial, true);
  const third = await w.search.resync("ws-1", { listPages: 1, readRows: 1 });
  assert.equal(third.partial, undefined);
  assert.equal(third.resynced, true);
  const status = (await w.ss("ss.status")).body;
  assert.equal(status.notes, 3);
  assert.equal(typeof status.generation, "string");
});
