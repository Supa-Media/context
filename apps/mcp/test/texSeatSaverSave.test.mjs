// A seat wake uses the account that saved the line, recorded when the note's bytes land. Made-up people only.
import assert from "node:assert/strict";
import test from "node:test";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { texBucket } from "../src/texStore/wire.js";
import { seedSeats } from "./orgSeats.mjs";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { line, note } from "./mailRowsFixture.mjs";

const MAIL = "inbox/mail/direct/pos-12--pos-20.md";
const NOTE = "0199a000-0000-7000-8000-000000000099";
const seat = (id, kind, actor, parent) => ({ id, kind, actor, parent, title: id, areas: [], path: "organization/positions/" + id + ".md" });

async function world() {
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "ws_supa" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { GATEWAY_SECRET: "fixture-only-secret-not-for-deployment" });
  const store = object.ready();
  store.rows.pinWorkspace("ws_supa");
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  seedSeats(store.sql, [
    seat("pos-1", "human", "acct-jon", null),
    seat("pos-20", "bot", "steve-jobs", "pos-1"),
    seat("pos-11", "human", "acct-mira", "pos-1"),
    seat("pos-12", "bot", "tex", "pos-11"),
  ]);
  const people = commentPings(store.sql);
  people.learn("@jon", "acct-jon");
  people.learn("@mira", "acct-mira");
  const key = "notes/" + NOTE + ".md";
  await store.objects.put(key, note([]));
  store.rows.put([{ id: "row-mail", noteId: NOTE, path: MAIL, kind: "file", storageKey: key, at: 1 }]);
  const bucket = texBucket({ fetch: (request) => object.fetch(request) });
  return { object, store, bucket, key };
}

const askLine = (from, words = "[topic: Approval] Can you approve?") => line(new Date().toISOString(), from, "role:pos-12", words, { kind: "ask" });

test("a member saving an ask through texBucket.put records that member and wakes the seat", async () => {
  const w = await world();
  const text = note([askLine("steve-jobs")]);
  await w.bucket.put(w.key, text, { saver: "acct-jon" });
  const found = w.store.texSeatWake.drain();
  assert.equal(found.length, 1);
  assert.equal(found[0].asks[0].writer, "acct-jon");
});

test("a non-member saving an ask through texBucket.put records that account and wakes nobody", async () => {
  const w = await world();
  const text = note([askLine("@mira")]);
  await w.bucket.put(w.key, text, { saver: "acct-casey" });
  assert.deepEqual(w.store.texSeatWake.drain(), []);
});

test("a line with no recorded saver wakes nobody", async () => {
  const w = await world();
  const text = note([askLine("@jon")]);
  await w.bucket.put(w.key, text);
  assert.deepEqual(w.store.texSeatWake.drain(), []);
});

test("a new ask reusing an earlier line's time and sender does not inherit the earlier saver", async () => {
  const w = await world();
  const at = new Date().toISOString();
  const first = line(at, "steve-jobs", "role:pos-12", "[topic: Approval] First ask.", { kind: "ask" });
  await w.bucket.put(w.key, note([first]), { saver: "acct-jon" });
  assert.equal(w.store.texSeatWake.drain().length, 1);
  const second = line(at, "steve-jobs", "role:pos-12", "[topic: Approval] Second ask.", { kind: "ask" });
  await w.bucket.put(w.key, note([second]));
  assert.deepEqual(w.store.texSeatWake.drain(), []);
});

test("stored line marks are hashes, and removed lines and deleted notes leave no saver rows", async () => {
  const w = await world();
  const phrase = "distinctive-line-phrase-zq9";
  const kept = askLine("steve-jobs", "[topic: Approval] Keep this line.");
  const removed = askLine("@jon", "[topic: Approval] " + phrase);
  await w.bucket.put(w.key, note([kept, removed]), { saver: "acct-jon" });
  const dump = () => {
    const savers = w.store.sql.exec("SELECT note_id, mark, account FROM ws_tex_seat_line_savers WHERE note_id = ?", NOTE).toArray();
    const marks = w.store.sql.exec("SELECT note_id, marks FROM ws_tex_seat_marks WHERE note_id = ?", NOTE).toArray();
    return { savers, marks, text: JSON.stringify({ savers, marks }) };
  };
  const saved = dump();
  assert.equal(saved.savers.length, 2);
  assert.equal(saved.text.includes(phrase), false);
  for (const row of saved.savers) assert.match(row.mark, /^[0-9a-f]{64}$/);
  const snapshot = JSON.parse(saved.marks[0].marks);
  assert.equal(snapshot.length, 2);
  for (const mark of snapshot) assert.match(mark, /^[0-9a-f]{64}$/);

  await w.bucket.put(w.key, note([kept]), { saver: "acct-jon" });
  const afterRemove = dump();
  assert.equal(afterRemove.savers.length, 1);
  assert.equal(afterRemove.text.includes(phrase), false);
  assert.equal(JSON.parse(afterRemove.marks[0].marks).length, 1);
  assert.equal(afterRemove.savers[0].mark, JSON.parse(afterRemove.marks[0].marks)[0]);

  await w.bucket.delete(w.key);
  const afterDelete = dump();
  assert.equal(afterDelete.savers.length, 0);
  assert.equal(afterDelete.marks.length, 0);
});
