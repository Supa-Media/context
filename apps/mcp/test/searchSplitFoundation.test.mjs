// SUPA-461 PR 1: Thin WorkspaceStore search split foundation.
// Covers unified flags (off by default), ordered SQLite trigger outbox, gap/resync detection,
// snapshot swap unchanged text-etag skip, text etag vs ws_rows.etag (R2), read-back encryption/bounds,
// ws.search.rows pagination, ws.search.authorize access safety (B1/R1/marks/zero leak), and
// finalizeGrepRound busy semantics (Torvalds's build note).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { durableSqlite } from "./durableSqlite.mjs";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { HOMES } from "../src/workspaceStore/api.js";
import { SEARCH_BUSY_MESSAGE, dropSearchOutbox, searchOutboxMode } from "../src/workspaceStore/searchOutbox.js";
import { finalizeGrepRound } from "../src/workspaceStore/searchAuthorize.js";
import { TEX_TABLES, texObjects } from "../src/texStore/objects.js";

const require = createRequire(import.meta.url);
const { FLAGS, flagProblems, todayOf } = require("../../../packages/shared/src/flags.cjs");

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

test("unified flags for search split exist, are guarded, default off, and pass validation", () => {
  assert.equal(FLAGS["search.split-shadow"]?.defaultOn, false);
  assert.equal(FLAGS["search.split-shadow"]?.guarded, true);
  assert.equal(FLAGS["search.split-serve"]?.defaultOn, false);
  assert.equal(FLAGS["search.split-serve"]?.guarded, true);
  assert.deepEqual(flagProblems(FLAGS, todayOf()), []);
});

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

test("finalizeGrepRound answers busy when rounds exhaust with zero visible rows and never leaks hidden cursor", () => {
  const exhausted = finalizeGrepRound({ authorized: [], roundsExhausted: true, nextCursor: "private/secret.md" });
  assert.equal(exhausted.busy, true);
  assert.equal(exhausted.error, SEARCH_BUSY_MESSAGE);
  assert.deepEqual(exhausted.notes, []);
  assert.equal(exhausted.cursor, null);

  const partial = finalizeGrepRound({
    authorized: [{ rowId: "r1", path: "shared/a.md", etag: "e1" }],
    roundsExhausted: true,
    nextCursor: "private/secret.md",
  });
  assert.equal(partial.busy, false);
  assert.equal(partial.notes.length, 1);
  assert.equal(partial.cursor, null);
});
