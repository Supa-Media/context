/**
 * SUPA-484 report pass: bytes at an id key that no row names are reported after a grace period, never deleted. Unnamed
 * bytes may be a person's only copy of their words, so the pass only reads. Never a held note, never a fresh create,
 * never a key that is not an id key.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newNoteId } from "../src/store/noteIdKeys.js";
import { ORPHAN_GRACE_MS, noteIdMillis, orphanKeysIn, reportOrphanKeys } from "../src/store/orphanKeys.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const OLD = newNoteId(NOW - 2 * ORPHAN_GRACE_MS);
const FRESH = newNoteId(NOW - 1000);

/** A listing store with key cursors, as the object store pages. Counts every call a pass makes: delete must stay at 0. */
function bucket(keys) {
  const objects = new Set(keys);
  const calls = { list: 0, delete: 0, put: 0 };
  return {
    objects,
    calls,
    async list({ prefix = "", limit = 1000, cursor = "" } = {}) {
      calls.list += 1;
      const all = [...objects].filter((key) => key.startsWith(prefix) && key > cursor).sort();
      const page = all.slice(0, limit);
      const truncated = all.length > limit;
      return { objects: page.map((key) => ({ key })), truncated, ...(truncated ? { cursor: page[page.length - 1] } : {}) };
    },
    async delete() {
      calls.delete += 1;
      throw new Error("the report pass must never delete");
    },
  };
}

const holding = (...ids) => async (asked) => new Set(asked.filter((id) => ids.includes(id)));

test("an old id key no row names is reported; the id's time is read from the id", () => {
  assert.equal(noteIdMillis(OLD), NOW - 2 * ORPHAN_GRACE_MS);
  assert.equal(noteIdMillis("not-an-id"), null);
});

test("only old unheld id keys are reported; held, fresh, and foreign keys are not", async () => {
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

test("a holds answer that is not a Set, or that throws, reports nothing", async () => {
  const store = bucket([`notes/${OLD}.md`]);
  await assert.rejects(reportOrphanKeys(store, { holds: async () => ["x"], now: NOW }));
  await assert.rejects(reportOrphanKeys(store, { holds: async () => { throw new Error("control plane down"); }, now: NOW }));
  assert.equal(store.objects.has(`notes/${OLD}.md`), true);
  assert.equal(store.calls.delete, 0);
});

test("a report across pages lists the orphans and deletes nothing", async () => {
  const OLDER = [1, 2, 3, 4, 5].map((n) => newNoteId(NOW - 2 * ORPHAN_GRACE_MS - n * 1000));
  const HELD = newNoteId(NOW - 3 * ORPHAN_GRACE_MS);
  const store = bucket([...OLDER.map((id) => `notes/${id}.md`), `notes/${HELD}.md`, `notes/${FRESH}.md`]);
  const result = await reportOrphanKeys(store, { holds: holding(HELD), now: NOW, page: 2 });
  assert.equal(result.orphans.length, 5);
  assert.equal(result.listed, 7);
  assert.equal(result.next, null);
  assert.equal(store.objects.size, 7, "every key is still there");
  assert.equal(store.calls.delete, 0);
});

test("a capped run stops with a cursor and the next run resumes after it", async () => {
  const ids = [1, 2, 3, 4].map((n) => newNoteId(NOW - 2 * ORPHAN_GRACE_MS - n * 1000));
  const store = bucket(ids.map((id) => `notes/${id}.md`));
  const first = await reportOrphanKeys(store, { holds: holding(), now: NOW, page: 2, maxKeys: 2 });
  assert.equal(first.listed, 2);
  assert.notEqual(first.next, null);
  const second = await reportOrphanKeys(store, { holds: holding(), now: NOW, page: 2, after: first.next });
  assert.equal(second.listed, 2);
  assert.equal(second.next, null);
  assert.equal(first.orphans.length + second.orphans.length, 4);
  assert.equal(store.calls.delete, 0);
});

test("onPage reports the cursor after each page, and null once the listing is done", async () => {
  const ids = [1, 2, 3, 4].map((n) => newNoteId(NOW - 2 * ORPHAN_GRACE_MS - n * 1000));
  const store = bucket(ids.map((id) => `notes/${id}.md`));
  const seen = [];
  const result = await reportOrphanKeys(store, { holds: holding(), now: NOW, page: 2, onPage: (page) => seen.push(page) });
  assert.equal(result.listed, 4);
  assert.equal(result.next, null);
  assert.equal(seen.length, 2, "one call per page");
  assert.equal(typeof seen[0].next, "string", "the first page leaves a cursor to resume from");
  assert.equal(seen[1].next, null, "the last page clears it");
  assert.equal(seen[1].orphans, 4);
  assert.equal(store.calls.delete, 0);
});
