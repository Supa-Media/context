/**
 * `withOneTreeListing` (SUPA-274): one whole-tree listing per orient answer, shared by its parts.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { withOneTreeListing } from "../src/orient/treeOnce.js";

function fakeStore(rows, { fail = false } = {}) {
  let lists = 0;
  const store = {
    get lists() {
      return lists;
    },
    marker: "kept",
    async get() {
      return null;
    },
    async treeEntries() {
      lists += 1;
      if (fail) throw new Error("tree unavailable");
      return rows;
    },
  };
  return store;
}

test("three callers share one listing and each gets the same rows", async () => {
  const store = fakeStore([{ key: "areas/a.md" }, { key: "policies/p.md" }]);
  const once = withOneTreeListing(store);
  const [a, b, c] = await Promise.all([once.treeEntries(), once.treeEntries(), once.treeEntries()]);
  assert.equal(store.lists, 1);
  assert.deepEqual(a, [{ key: "areas/a.md" }, { key: "policies/p.md" }]);
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
});

test("a caller that changes its rows does not change another caller's", async () => {
  const once = withOneTreeListing(fakeStore([{ key: "x.md" }, { key: "y.md" }]));
  const first = await once.treeEntries();
  first.length = 0;
  first.push({ key: "gone.md" });
  const second = await once.treeEntries();
  assert.deepEqual(second, [{ key: "x.md" }, { key: "y.md" }]);
});

test("a failed listing fails each caller, as it does alone", async () => {
  const store = fakeStore([], { fail: true });
  const once = withOneTreeListing(store);
  await assert.rejects(once.treeEntries(), /tree unavailable/);
  await assert.rejects(once.treeEntries(), /tree unavailable/);
  assert.equal(store.lists, 1);
});

test("other properties and methods read through to the store", async () => {
  const store = fakeStore([]);
  const once = withOneTreeListing(store);
  assert.equal(once.marker, "kept");
  assert.equal(await once.get("a.md"), null);
});

test("a store with no tree listing is returned as it is", () => {
  const plain = { get: async () => null };
  assert.equal(withOneTreeListing(plain), plain);
  assert.equal(withOneTreeListing(null), null);
});
