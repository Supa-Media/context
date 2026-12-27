/**
 * SUPA-484 cleanup pass: bytes at an id key that no row names, left by a process killed between the bytes and the
 * row, are removed after a grace period. Never a held note, never a fresh create, never a key that is not an id key.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newNoteId } from "../src/store/noteIdKeys.js";
import { ORPHAN_GRACE_MS, noteIdMillis, orphanKeysIn, sweepOrphanKeys } from "../src/store/orphanKeys.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const OLD = newNoteId(NOW - 2 * ORPHAN_GRACE_MS);
const FRESH = newNoteId(NOW - 1000);

function bucket(keys) {
  const objects = new Set(keys);
  return {
    objects,
    async list({ prefix = "", limit = 1000, cursor = "" } = {}) {
      // A key cursor, as the object store pages: resuming after a key survives deletes in between.
      const all = [...objects].filter((key) => key.startsWith(prefix) && key > cursor).sort();
      const page = all.slice(0, limit);
      const truncated = all.length > limit;
      return { objects: page.map((key) => ({ key })), truncated, ...(truncated ? { cursor: page[page.length - 1] } : {}) };
    },
    async delete(key) {
      if (!objects.delete(key)) throw new Error("no such key");
    },
  };
}

const holding = (...ids) => async (asked) => new Set(asked.filter((id) => ids.includes(id)));

test("an old id key no row names is an orphan; the id's time is read from the id", () => {
  assert.equal(noteIdMillis(OLD), NOW - 2 * ORPHAN_GRACE_MS);
  assert.equal(noteIdMillis("not-an-id"), null);
});

test("only old unheld id keys are returned; held, fresh, and foreign keys are kept", async () => {
  const HELD = newNoteId(NOW - 2 * ORPHAN_GRACE_MS);
  const listed = [`notes/${OLD}.md`, `notes/${HELD}.md`, `notes/${FRESH}.md`, `files/${OLD}.png`, "notes/readme.md", `notes/${OLD.toUpperCase()}.md`];
  const orphans = await orphanKeysIn(listed, { holds: holding(HELD), now: NOW });
  assert.deepEqual(orphans, [`notes/${OLD}.md`]);
});

test("nothing is asked about when nothing is old enough", async () => {
  let asked = false;
  const orphans = await orphanKeysIn([`notes/${FRESH}.md`], { holds: async () => { asked = true; return new Set(); }, now: NOW });
  assert.deepEqual(orphans, []);
  assert.equal(asked, false);
});

test("a holds answer that is not a Set, or that throws, deletes nothing", async () => {
  const store = bucket([`notes/${OLD}.md`]);
  await assert.rejects(sweepOrphanKeys(store, { holds: async () => ["x"], now: NOW }));
  await assert.rejects(sweepOrphanKeys(store, { holds: async () => { throw new Error("control plane down"); }, now: NOW }));
  assert.equal(store.objects.has(`notes/${OLD}.md`), true);
});

test("a sweep removes the orphans across pages and keeps the rest", async () => {
  const OLDER = [1, 2, 3, 4, 5].map((n) => newNoteId(NOW - 2 * ORPHAN_GRACE_MS - n * 1000));
  const HELD = newNoteId(NOW - 3 * ORPHAN_GRACE_MS);
  const store = bucket([...OLDER.map((id) => `notes/${id}.md`), `notes/${HELD}.md`, `notes/${FRESH}.md`]);
  const result = await sweepOrphanKeys(store, { holds: holding(HELD), now: NOW, page: 2 });
  assert.deepEqual(result, { deleted: 5, kept: 2, next: null });
  assert.deepEqual([...store.objects].sort(), [`notes/${FRESH}.md`, `notes/${HELD}.md`].sort());
});

test("a delete that fails is kept and counted, and the pass goes on", async () => {
  const store = bucket([`notes/${OLD}.md`]);
  store.delete = async () => { throw new Error("flaky"); };
  const result = await sweepOrphanKeys(store, { holds: holding(), now: NOW });
  assert.deepEqual(result, { deleted: 0, kept: 1, next: null });
});

test("a capped run stops with a cursor and the next run resumes after it", async () => {
  const ids = [1, 2, 3, 4].map((n) => newNoteId(NOW - 2 * ORPHAN_GRACE_MS - n * 1000));
  const store = bucket(ids.map((id) => `notes/${id}.md`));
  const first = await sweepOrphanKeys(store, { holds: holding(), now: NOW, page: 2, maxKeys: 2 });
  assert.equal(first.deleted, 2);
  assert.notEqual(first.next, null);
  const second = await sweepOrphanKeys(store, { holds: holding(), now: NOW, page: 2, after: first.next });
  assert.equal(second.deleted, 2);
  assert.equal(second.next, null);
  assert.equal(store.objects.size, 0);
});
