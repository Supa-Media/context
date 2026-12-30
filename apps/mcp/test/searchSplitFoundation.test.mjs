// SUPA-461 PR 1: Thin WorkspaceStore search split foundation.
// Covers unified flags (off by default), ordered SQLite trigger outbox, gap/resync detection,
// snapshot swap unchanged text-etag skip, text etag vs ws_rows.etag (R2), read-back encryption/bounds,
// ws.search.rows pagination, ws.search.authorize access safety (B1/R1/marks/zero leak), and
// finalizeGrepRound busy semantics (Torvalds's build note).
import { test } from "node:test";
import assert from "node:assert/strict";

import { durableSqlite } from "./durableSqlite.mjs";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { HOMES } from "../src/workspaceStore/api.js";
import { SEARCH_BUSY_MESSAGE, SEARCH_SPLIT_OPS, dropSearchOutbox, searchOutboxMode } from "../src/workspaceStore/searchOutbox.js";
import { authorizeSearchCandidates, finalizeGrepRound } from "../src/workspaceStore/searchAuthorize.js";
import { judgeFor } from "../src/workspaceStore/serve.js";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";
import { OWNER_HEADER } from "../src/texStore/move.js";
import { TEX_TABLES, texObjects } from "../src/texStore/objects.js";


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
const GUEST_RULES = {
  etag: "g.1",
  accessVersion: 1,
  folders: [{ prefix: "shared", visibility: "team" }],
  notes: [],
};
const ENCRYPTED_BODY = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n{\"v\":1}\n```\n";

const outboxObjects = (sql) =>
  sql
    .exec("SELECT name, type FROM sqlite_master WHERE name LIKE 'ws\\_search\\_outbox%' ESCAPE '\\' ORDER BY type, name")
    .toArray();

function makeStore(t, { disk = durableSqlite(), outboxMode = "on", clock = { at: 1_000_000 }, withRules = true } = {}) {
  t.mock.method(Date, "now", () => clock.at);
  const alarms = [];
  const state = {
    id: { toString: () => "object-id-search-split" },
    storage: {
      sql: disk.sql,
      transactionSync: disk.transact,
      getAlarm: async () => alarms.at(-1) ?? null,
      setAlarm: async (at) => void alarms.push(at),
      deleteAlarm: async () => void alarms.push(null),
      sync: async () => {},
    },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
    waitUntil() {},
  };
  const env = { CONTEXT_SEARCH_OUTBOX: outboxMode, CONTEXT_GREP_INDEX: "off" };
  const held = new WorkspaceStore(state, env);
  const store = held.ready();
  store.rows.pinWorkspace("ws-1");
  store.rows.setHome(HOMES.OBJECT);
  if (withRules) {
    store.rows.putRules(MEMBER_RULES, "member");
    store.rows.putRules(GUEST_RULES, "guest");
  }

  let version = 10;
  const call = async (op, fields = {}) => {
    const response = await held.fetch(
      new Request("https://workspace-store.internal/", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
        body: JSON.stringify({ workspaceId: "ws-1", ...fields }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  const addNote = async (n, { path = `projects/note-${n}.md`, body = `# Note ${n}\nhello world ${n}\n`, etag = `row-etag-${n}`, gone = false } = {}) => {
    store.rows.put([{ id: `r${n}`, noteId: ID(n), path, kind: "file", etag, uploaded: 1, at: (version += 1) }]);
    if (gone) store.rows.remove([`r${n}`], (version += 1));
    const saved = await store.objects.put(`notes/${ID(n)}.md`, body);
    return { rowId: `r${n}`, path, key: `notes/${ID(n)}.md`, textEtag: saved.etag, rowEtag: etag };
  };
  return { disk, held, store, call, addNote, nextAt: () => (version += 1) };
}

test("CONTEXT_SEARCH_OUTBOX defaults off, creates no objects, and cleanly drops on rollback", (t) => {
  assert.equal(searchOutboxMode(undefined), "off");
  assert.equal(searchOutboxMode({}), "off");
  assert.equal(searchOutboxMode({ CONTEXT_SEARCH_OUTBOX: "shadow" }), "off");
  assert.equal(searchOutboxMode({ CONTEXT_SEARCH_OUTBOX: "on" }), "on");

  const disk = durableSqlite();
  const off = makeStore(t, { disk, outboxMode: "off" });
  assert.equal(off.store.searchOutbox, null);
  assert.deepEqual(outboxObjects(disk.sql), []);

  const on = makeStore(t, { disk, outboxMode: "on" });
  assert.ok(on.store.searchOutbox !== null);
  assert.ok(outboxObjects(disk.sql).length > 0);

  // Rolling back to "off" drops triggers and tables cleanly.
  const rolledBack = makeStore(t, { disk, outboxMode: "off" });
  assert.equal(rolledBack.store.searchOutbox, null);
  assert.deepEqual(outboxObjects(disk.sql), []);
  assert.equal(dropSearchOutbox(disk.sql), false);
});

test("outbox records ordered row/text/move/trash/erase changes with zero note text", async (t) => {
  const ws = makeStore(t, { outboxMode: "on" });
  const secretPhrase = "SUPER_SECRET_BODY_TEXT_NEVER_IN_OUTBOX";
  const note = await ws.addNote(1, { path: "projects/alpha.md", body: secretPhrase });

  // Move note
  ws.store.rows.put([{ id: note.rowId, noteId: ID(1), path: "projects/renamed.md", kind: "file", etag: note.rowEtag, uploaded: 1, at: ws.nextAt(), gone: false }]);
  // Trash note
  ws.store.rows.remove([note.rowId], ws.nextAt());
  // Hard delete row and object
  ws.disk.sql.exec("DELETE FROM ws_rows WHERE id = ?", note.rowId);
  ws.store.objects.delete(note.key);

  const rawRows = ws.disk.sql.exec("SELECT * FROM ws_search_outbox").toArray();
  assert.ok(!JSON.stringify(rawRows).includes(secretPhrase), "outbox must never hold note text");

  const pulled = (await ws.call("ws.search.outbox.pull", { after: 0, limit: 50 })).body;
  assert.equal(pulled.served, true);
  assert.equal(pulled.resync, false);
  assert.equal(pulled.more, false);
  assert.ok(pulled.entries.length >= 4);

  // Strictly non-decreasing seq order.
  for (let i = 1; i < pulled.entries.length; i += 1) {
    assert.ok(pulled.entries[i].seq >= pulled.entries[i - 1].seq);
  }
  const kinds = pulled.entries.map((entry) => entry.kind);
  assert.ok(kinds.includes("changed"));
  assert.ok(kinds.includes("moved"));
  assert.ok(kinds.includes("trashed"));
  assert.ok(kinds.includes("erased"));
});

test("outbox tracks person Tex table changes once tex_objects exists", async (t) => {
  const ws = makeStore(t, { outboxMode: "on" });
  ws.store.rows.put([
    {
      id: "tx1",
      noteId: null,
      path: "projects/from-tex.md",
      kind: "file",
      storageKey: "tex/person:u1/notes/hello.md",
      etag: "row-t1",
      uploaded: 1,
      at: ws.nextAt(),
      gone: false,
    },
  ]);
  // Create tex_objects table and ensure triggers attach lazily.
  texObjects(ws.disk.sql, { tables: TEX_TABLES });
  ws.store.searchOutbox.ensure();
  assert.equal(ws.store.searchOutbox.texReady, true);

  ws.disk.sql.exec(
    "INSERT INTO tex_objects (key, etag, size, uploaded, chunks) VALUES ('notes/hello.md', 'tex-e1', 5, 1, 1)",
  );
  ws.disk.sql.exec(
    "INSERT INTO tex_chunks (key, n, data) VALUES ('notes/hello.md', 0, ?)",
    new TextEncoder().encode("hello"),
  );

  const pulled = (await ws.call("ws.search.outbox.pull", { after: 0, limit: 50 })).body;
  assert.equal(pulled.entries.some((e) => e.rowId === "tx1" && e.kind === "changed"), true);

  const read = (await ws.call("ws.search.read", { items: [{ rowId: "tx1" }] })).body;
  assert.equal(read.items[0].live, true);
  assert.equal(read.items[0].tex, 1);
  assert.equal(read.items[0].etag, "tex-e1");
  assert.equal(read.items[0].text, "hello");
});

test("outbox ack trims safely, head stays monotonic, and gaps force resync", async (t) => {
  const ws = makeStore(t, { outboxMode: "on" });
  await ws.addNote(1);
  await ws.addNote(2);

  const h1 = (await ws.call("ws.search.outbox.head")).body;
  assert.equal(h1.served, true);
  assert.ok(h1.head >= 4);

  // Refuses ack beyond current head.
  const badAck = await ws.call("ws.search.outbox.ack", { upToSeq: h1.head + 10 });
  assert.equal(badAck.status, 422);

  // Ack up to head trims rows without moving head backward.
  const acked = (await ws.call("ws.search.outbox.ack", { upToSeq: h1.head })).body;
  assert.equal(acked.trimmedTo, h1.head);
  assert.equal(acked.head, h1.head);

  const h2 = (await ws.call("ws.search.outbox.head")).body;
  assert.equal(h2.head, h1.head);
  assert.equal(h2.trimmedTo, h1.head);

  // Consumer behind trimmedTo gets resync: true.
  const behind = (await ws.call("ws.search.outbox.pull", { after: 0 })).body;
  assert.equal(behind.resync, true);
  assert.deepEqual(behind.entries, []);

  // Consumer ahead of head (reset) also gets resync: true.
  const ahead = (await ws.call("ws.search.outbox.pull", { after: h1.head + 5 })).body;
  assert.equal(ahead.resync, true);

  // Caught-up consumer gets resync: false and empty entries.
  const current = (await ws.call("ws.search.outbox.pull", { after: h1.head })).body;
  assert.equal(current.resync, false);
  assert.deepEqual(current.entries, []);
});

test("snapshot swap triggers outbox, and read-back skips unchanged text etags (R2)", async (t) => {
  const ws = makeStore(t, { outboxMode: "on" });
  const n1 = await ws.addNote(1, { body: "unchanged body", etag: "row-v1" });
  const n2 = await ws.addNote(2, { body: "will change", etag: "row-v1" });
  const beforeHead = (await ws.call("ws.search.outbox.head")).body.head;

  // Snapshot swap rewrites all rows.
  const snap = await ws.call("ws.rows.snapshot", {
    epoch: "ep-1",
    mode: "replace",
    last: true,
    rows: [
      { id: n1.rowId, noteId: ID(1), path: n1.path, kind: "file", etag: "row-v2", uploaded: 1, at: ws.nextAt(), gone: false },
      { id: n2.rowId, noteId: ID(2), path: n2.path, kind: "file", etag: "row-v2", uploaded: 1, at: ws.nextAt(), gone: false },
    ],
  });
  assert.equal(snap.status, 200);
  const saved2 = await ws.store.objects.put(n2.key, "new body text");

  const afterPull = (await ws.call("ws.search.outbox.pull", { after: beforeHead })).body;
  assert.equal(afterPull.resync, false);
  assert.ok(afterPull.entries.some((e) => e.rowId === n1.rowId));
  assert.ok(afterPull.entries.some((e) => e.rowId === n2.rowId));

  // Read-back passing previous TEXT etags skips reading n1 even though ws_rows.etag changed!
  const read = (await ws.call("ws.search.read", {
    items: [
      { rowId: n1.rowId, etag: n1.textEtag },
      { rowId: n2.rowId, etag: n2.textEtag },
    ],
  })).body;
  assert.equal(read.items[0].live, true);
  assert.equal(read.items[0].unchanged, true);
  assert.equal("text" in read.items[0], false);
  assert.equal(read.items[1].live, true);
  assert.equal(read.items[1].unchanged, false);
  assert.equal(read.items[1].etag, saved2.etag);
  assert.equal(read.items[1].text, "new body text");
});

test("ws.search.read omits encrypted bodies and deleted rows, and ws.search.rows paginates for resync", async (t) => {
  const ws = makeStore(t, { outboxMode: "on" });
  const plain1 = await ws.addNote(1, { body: "first note" });
  const plain2 = await ws.addNote(2, { body: "second note" });
  const enc = await ws.addNote(3, { body: ENCRYPTED_BODY });
  const trashed = await ws.addNote(4, { body: "gone", gone: true });

  const read = (await ws.call("ws.search.read", {
    items: [
      { rowId: enc.rowId },
      { rowId: trashed.rowId },
      { rowId: "does-not-exist" },
      { rowId: plain1.rowId },
    ],
  })).body;
  assert.equal(read.items[0].encrypted, true);
  assert.equal("text" in read.items[0], false);
  assert.equal(read.items[1].live, false);
  assert.equal(read.items[2].live, false);
  assert.equal(read.items[3].text, "first note");

  const p1 = (await ws.call("ws.search.rows", { limit: 2 })).body;
  assert.equal(p1.rows.length, 2);
  assert.equal(p1.more, true);
  const p2 = (await ws.call("ws.search.rows", { after: p1.nextAfter, limit: 2 })).body;
  assert.equal(p2.rows.length, 1);
  assert.equal(p2.more, false);
  assert.deepEqual(
    [...p1.rows, ...p2.rows].map((r) => r.rowId).sort(),
    [plain1.rowId, plain2.rowId, enc.rowId].sort(),
  );
});

test("ws.search.authorize checks live path, text etag (not ws_rows.etag), access, encryption, and fails closed on marks", async (t) => {
  const ws = makeStore(t, { outboxMode: "on" });
  const visible1 = await ws.addNote(1, { path: "shared/a.md", body: "alpha", etag: "row-1" });
  const visible2 = await ws.addNote(2, { path: "shared/b.md", body: "beta", etag: "row-2" });
  const visible3 = await ws.addNote(3, { path: "shared/c.md", body: "gamma", etag: "row-3" });
  const moved = await ws.addNote(4, { path: "shared/d.md", body: "delta" });
  const textChanged = await ws.addNote(5, { path: "shared/e.md", body: "epsilon" });
  const nowEncrypted = await ws.addNote(6, { path: "shared/f.md", body: "zeta" });
  const hidden = await ws.addNote(7, { path: "private/secret.md", body: "secret" });
  const rowEtagOnlyChanged = await ws.addNote(8, { path: "shared/g.md", body: "eta", etag: "row-old" });

  // Mutate notes after candidate collection:
  ws.store.rows.put([{ id: moved.rowId, noteId: ID(4), path: "private/d.md", kind: "file", etag: moved.rowEtag, uploaded: 1, at: ws.nextAt(), gone: false }]);
  await ws.store.objects.put(textChanged.key, "epsilon edited");
  const encSaved = await ws.store.objects.put(nowEncrypted.key, ENCRYPTED_BODY);
  // Change ONLY ws_rows.etag (text etag stays identical): MUST still authorize!
  ws.store.rows.put([{ id: rowEtagOnlyChanged.rowId, noteId: ID(8), path: rowEtagOnlyChanged.path, kind: "file", etag: "row-new", uploaded: 1, at: ws.nextAt(), gone: false }]);

  const candidates = [
    { rowId: visible1.rowId, path: visible1.path, etag: visible1.textEtag },
    { rowId: hidden.rowId, path: hidden.path, etag: hidden.textEtag },
    { rowId: moved.rowId, path: moved.path, etag: moved.textEtag },
    { rowId: textChanged.rowId, path: textChanged.path, etag: textChanged.textEtag },
    { rowId: nowEncrypted.rowId, path: nowEncrypted.path, etag: encSaved.etag },
    { rowId: visible2.rowId, path: visible2.path, etag: visible2.textEtag },
    { rowId: rowEtagOnlyChanged.rowId, path: rowEtagOnlyChanged.path, etag: rowEtagOnlyChanged.textEtag },
    { rowId: visible3.rowId, path: visible3.path, etag: visible3.textEtag },
  ];

  // Guest gets only the 3 visible notes + rowEtagOnlyChanged, in order, with zero leak of hidden/moved/changed/encrypted.
  const guestAuth = (await ws.call("ws.search.authorize", { scope: "team", groups: [], audience: "guest", candidates })).body;
  assert.equal(guestAuth.served, true);
  assert.deepEqual(
    guestAuth.authorized.map((r) => r.rowId),
    [visible1.rowId, visible2.rowId, rowEtagOnlyChanged.rowId, visible3.rowId],
  );

  // Guest answer with NO hidden notes in candidates is identical in visible rows.
  const guestOnlyVisible = (await ws.call("ws.search.authorize", {
    scope: "team",
    groups: [],
    audience: "guest",
    candidates: [
      { rowId: visible1.rowId, path: visible1.path, etag: visible1.textEtag },
      { rowId: visible2.rowId, path: visible2.path, etag: visible2.textEtag },
      { rowId: rowEtagOnlyChanged.rowId, path: rowEtagOnlyChanged.path, etag: rowEtagOnlyChanged.textEtag },
      { rowId: visible3.rowId, path: visible3.path, etag: visible3.textEtag },
    ],
  })).body;
  assert.deepEqual(
    guestOnlyVisible.authorized.map((r) => r.rowId),
    guestAuth.authorized.map((r) => r.rowId),
  );

  // Passing ws_rows.etag instead of text etag MUST NOT authorize!
  const wrongEtag = (await ws.call("ws.search.authorize", {
    scope: "team",
    groups: [],
    audience: "guest",
    candidates: [{ rowId: visible1.rowId, path: visible1.path, etag: visible1.rowEtag }],
  })).body;
  assert.deepEqual(wrongEtag.authorized, []);

  // No rules held for an audience fails closed.
  const emptyWs = makeStore(t, { outboxMode: "on", withRules: false });
  const n = await emptyWs.addNote(1, { path: "shared/a.md" });
  const noRules = (await emptyWs.call("ws.search.authorize", {
    scope: "team",
    groups: [],
    audience: "guest",
    candidates: [{ rowId: n.rowId, path: n.path, etag: n.textEtag }],
  })).body;
  assert.equal(noRules.served, false);
  assert.equal(noRules.reason, "no_rules");

  // Open ws_marks fails closed with served: false, behind: true and NO authorized rows returned.
  ws.store.marks.open("mark-token-123456", 10_000);
  // Skip the 2s wait by mocking timers? No, just assert directly with a tiny mark helper via store.marks.
  const savedWait = ws.store.marks.wait;
  ws.store.marks.wait = async () => true;
  try {
    const behind = (await ws.call("ws.search.authorize", { scope: "team", groups: [], audience: "guest", candidates })).body;
    assert.equal(behind.served, false);
    assert.equal(behind.behind, true);
    assert.equal("authorized" in behind, false);
  } finally {
    ws.store.marks.wait = savedWait;
  }
});

test("ws.search.authorize final synchronous recheck catches mid-authorize revoke, delete, and mark (260 candidates)", async (t) => {
  const build260 = async () => {
    const ws = makeStore(t, { outboxMode: "on" });
    const candidates = [];
    for (let i = 0; i < 260; i += 1) {
      const n = await ws.addNote(i + 1, { path: `shared/n-${String(i).padStart(3, "0")}.md`, body: `body ${i}` });
      candidates.push({ rowId: n.rowId, path: n.path, etag: n.textEtag });
    }
    return { ws, candidates };
  };
  const guestFields = { scope: "team", groups: [], audience: "guest" };

  // (a) Rules changed to private mid-authorize (at yield): zero rows authorized.
  {
    const { ws, candidates } = await build260();
    const res = await authorizeSearchCandidates(
      ws.store,
      () => judgeFor(ws.store.rows, guestFields, ws.store.members ?? null, ws.store.access ?? null),
      candidates,
      {
        texReady: false,
        yieldTo: async () => {
          ws.store.rows.putRules({ etag: "g.2", accessVersion: 2, folders: [{ prefix: "shared", visibility: "private" }], notes: [] }, "guest");
        },
      },
    );
    assert.equal(res.served, true);
    assert.deepEqual(res.authorized, []);
  }

  // (b) First note removed mid-authorize (at yield): first note omitted from authorized.
  {
    const { ws, candidates } = await build260();
    const firstId = candidates[0].rowId;
    const res = await authorizeSearchCandidates(
      ws.store,
      () => judgeFor(ws.store.rows, guestFields, ws.store.members ?? null, ws.store.access ?? null),
      candidates,
      {
        texReady: false,
        yieldTo: async () => {
          ws.store.rows.remove([firstId], ws.nextAt());
        },
      },
    );
    assert.equal(res.served, true);
    assert.equal(res.authorized.some((r) => r.rowId === firstId), false);
    assert.equal(res.authorized.length, 259);
  }

  // (c) ws_marks opened mid-authorize (at yield): fails closed with behind: true and no authorized rows.
  {
    const { ws, candidates } = await build260();
    const res = await authorizeSearchCandidates(
      ws.store,
      () => judgeFor(ws.store.rows, guestFields, ws.store.members ?? null, ws.store.access ?? null),
      candidates,
      {
        texReady: false,
        yieldTo: async () => {
          ws.store.marks.open("mid-authorize-mark-12345", 10_000);
        },
      },
    );
    assert.equal(res.served, false);
    assert.equal(res.behind, true);
    assert.equal("authorized" in res, false);
  }
});

test("outbox generation id forces resync across off -> on rollback even when seq passes old cursor", async (t) => {
  const disk = durableSqlite();
  const ws1 = makeStore(t, { disk, outboxMode: "on" });
  await ws1.addNote(1, { body: "first" });
  const h1 = (await ws1.call("ws.search.outbox.head")).body;
  assert.equal(typeof h1.generation, "string");
  assert.ok(h1.generation.length > 0);
  const p1 = (await ws1.call("ws.search.outbox.pull", { after: 0, generation: h1.generation })).body;
  assert.equal(p1.resync, false);
  assert.equal(p1.generation, h1.generation);
  const oldCursor = 2;
  const oldGen = h1.generation;

  // Roll back to off (drops tables) and turn back on (new generation, seq restarts at 1).
  makeStore(t, { disk, outboxMode: "off" });
  const ws2 = makeStore(t, { disk, outboxMode: "on" });
  await ws2.addNote(2, { body: "new note a" });
  await ws2.addNote(3, { body: "new note b" });
  const h2 = (await ws2.call("ws.search.outbox.head")).body;
  assert.ok(h2.head > oldCursor, "new seq must pass oldCursor to prove generation check works");
  assert.notEqual(h2.generation, oldGen);

  // Pull with old cursor + old generation MUST resync instead of silently skipping changes.
  const stalePull = (await ws2.call("ws.search.outbox.pull", { after: oldCursor, generation: oldGen })).body;
  assert.equal(stalePull.resync, true);
  assert.equal(stalePull.generation, h2.generation);
  assert.deepEqual(stalePull.entries, []);

  // Ack with old generation MUST be refused.
  const staleAck = await ws2.call("ws.search.outbox.ack", { upToSeq: 1, generation: oldGen });
  assert.equal(staleAck.status, 422);

  // Pull and ack with current generation succeed.
  const freshPull = (await ws2.call("ws.search.outbox.pull", { after: 0, generation: h2.generation })).body;
  assert.equal(freshPull.resync, false);
  assert.ok(freshPull.entries.length > 0);
  const freshAck = await ws2.call("ws.search.outbox.ack", { upToSeq: h2.head, generation: h2.generation });
  assert.equal(freshAck.status, 200);
  assert.equal(freshAck.body.generation, h2.generation);
});

test("finalizeGrepRound answers busy when exhausted with zero rows and keeps safe cursor + incomplete on partial", () => {
  const exhausted = finalizeGrepRound({ authorized: [], roundsExhausted: true, nextCursor: "private/secret.md" });
  assert.equal(exhausted.busy, true);
  assert.equal(exhausted.error, SEARCH_BUSY_MESSAGE);
  assert.deepEqual(exhausted.notes, []);
  assert.equal(exhausted.cursor, null);
  assert.equal(exhausted.incomplete, true);

  const partialHiddenCursor = finalizeGrepRound({
    authorized: [
      { rowId: "r1", path: "shared/a.md", etag: "e1" },
      { rowId: "r2", path: "shared/b.md", etag: "e2" },
    ],
    roundsExhausted: true,
    nextCursor: "private/secret.md",
  });
  assert.equal(partialHiddenCursor.busy, false);
  assert.equal(partialHiddenCursor.notes.length, 2);
  assert.equal(partialHiddenCursor.cursor, "shared/b.md");
  assert.equal(partialHiddenCursor.incomplete, true);

  const partialNullCursor = finalizeGrepRound({
    authorized: [{ rowId: "r1", path: "shared/a.md", etag: "e1" }],
    roundsExhausted: true,
    nextCursor: null,
  });
  assert.equal(partialNullCursor.busy, false);
  assert.equal(partialNullCursor.cursor, "shared/a.md");
  assert.equal(partialNullCursor.incomplete, true);

  const partialSafeNext = finalizeGrepRound({
    authorized: [
      { rowId: "r1", path: "shared/a.md", etag: "e1" },
      { rowId: "r2", path: "shared/b.md", etag: "e2" },
    ],
    roundsExhausted: true,
    nextCursor: "shared/a.md",
  });
  assert.equal(partialSafeNext.cursor, "shared/a.md");
  assert.equal(partialSafeNext.incomplete, true);

  const complete = finalizeGrepRound({
    authorized: [{ rowId: "r1", path: "shared/a.md", etag: "e1" }],
    roundsExhausted: false,
    nextCursor: null,
  });
  assert.equal(complete.busy, false);
  assert.equal(complete.cursor, null);
  assert.equal(complete.incomplete, false);
});

test("fresh object first Tex write fires tex_objects trigger with no missed entry", async (t) => {
  const disk = durableSqlite();
  const owner = "person:ws-1";
  // Pre-seed tex_place with arrivedAt so texHost skips network mergeIn, without creating tex_objects or calling ready().
  disk.sql.exec("CREATE TABLE IF NOT EXISTS tex_place (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  disk.sql.exec("INSERT INTO tex_place (k, v) VALUES ('owner', ?), ('arrivedAt', '1000')", JSON.stringify(owner));

  const state = {
    id: { toString: () => "object-id-fresh-tex", name: `workspace:ws-1` },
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
    blockConcurrencyWhile: async (fn) => await fn(),
  };
  const held = new WorkspaceStore(state, { CONTEXT_SEARCH_OUTBOX: "on", CONTEXT_GREP_INDEX: "off" });

  // Send the very first Tex write on a completely fresh object (ready() has never run).
  const putRes = await held.fetch(
    new Request("https://workspace-store.internal/", {
      method: "POST",
      headers: {
        [OWNER_HEADER]: owner,
        "x-tex-call": encodeURIComponent(JSON.stringify({ op: "put", key: "notes/first.md" })),
      },
      body: "very first tex note",
    }),
  );
  assert.equal(putRes.ok, true);

  const raw = disk.sql.exec("SELECT row_id, kind, key, tex FROM ws_search_outbox WHERE tex = 1").toArray();
  assert.equal(raw.length, 1);
  assert.equal(raw[0].key, "notes/first.md");
  assert.equal(raw[0].kind, "changed");
  assert.equal(raw[0].tex, 1);
});

test("serve.js falls through to hasTable when searchOutbox.texReady is false", async (t) => {
  const ws = makeStore(t, { outboxMode: "on" });
  ws.store.rows.put([
    {
      id: "txf1",
      noteId: null,
      path: "shared/tex-falsy.md",
      kind: "file",
      storageKey: "tex/person:u1/notes/falsy.md",
      etag: "row-tf1",
      uploaded: 1,
      at: ws.nextAt(),
      gone: false,
    },
  ]);
  // Create tex_objects WITHOUT calling searchOutbox.ensure(), so texReady stays false.
  texObjects(ws.disk.sql, { tables: TEX_TABLES });
  assert.equal(ws.store.searchOutbox.texReady, false);
  ws.disk.sql.exec("INSERT INTO tex_objects (key, etag, size, uploaded, chunks) VALUES ('notes/falsy.md', 'tex-falsy-e1', 5, 1, 1)");
  ws.disk.sql.exec("INSERT INTO tex_chunks (key, n, data) VALUES ('notes/falsy.md', 0, ?)", new TextEncoder().encode("hello"));

  const rowsRes = (await ws.call("ws.search.rows", { limit: 10 })).body;
  assert.equal(rowsRes.rows.some((r) => r.rowId === "txf1" && r.tex === 1), true);

  const readRes = (await ws.call("ws.search.read", { items: [{ rowId: "txf1" }] })).body;
  assert.equal(readRes.items[0].live, true);
  assert.equal(readRes.items[0].text, "hello");

  const authRes = (await ws.call("ws.search.authorize", {
    scope: "team",
    groups: [],
    audience: "guest",
    candidates: [{ rowId: "txf1", path: "shared/tex-falsy.md", etag: "tex-falsy-e1" }],
  })).body;
  assert.equal(authRes.served, true);
  assert.deepEqual(authRes.authorized.map((r) => r.rowId), ["txf1"]);
});

test("door.js blocks all ws.search.* ops as GATEWAY_ONLY", async () => {
  const secret = "test-gateway-secret-123456";
  const env = { GATEWAY_SECRET: secret };
  const controlPlane = { openTexStoreTicket: async () => ({ workspaceId: "ws-1", owners: [] }) };
  for (const op of Object.values(SEARCH_SPLIT_OPS)) {
    const res = await handleWorkspaceStoreDoor(
      new Request("https://gateway.internal/internal/workspace-store", {
        method: "POST",
        headers: {
          authorization: `Bearer ${secret}`,
          "x-workspace-ticket": "ticket-12345678",
          "x-tex-call": encodeURIComponent(JSON.stringify({ op })),
        },
        body: "{}",
      }),
      env,
      { controlPlane },
    );
    assert.equal(res.status, 403, `expected 403 for ${op}`);
    assert.deepEqual(await res.json(), { error: "forbidden" });
  }
});

test("a dormant search store has a bounded outbox and a lagging consumer must rebuild", async (t) => {
  const ws = makeStore(t, { outboxMode: "on" });
  const sql = ws.disk.sql;
  sql.exec("INSERT INTO ws_search_outbox (seq, row_id, kind, tex) VALUES (1, 'old', 'changed', 0)");
  sql.exec("INSERT INTO ws_search_outbox (seq, row_id, kind, tex) VALUES (65792, 'new', 'changed', 0)");
  const { generation, trimmedTo } = ws.store.searchOutbox.head();
  assert.equal(trimmedTo, 256);
  assert.deepEqual(sql.exec("SELECT seq FROM ws_search_outbox").toArray().map(({ seq }) => seq), [65792]);
  assert.equal((await ws.call("ws.search.outbox.pull", { after: 0, generation })).body.resync, true);
});
