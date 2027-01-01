/**
 * A workspace whose object holds its notes is searched there and nowhere else (2027-01-01): a search the object cannot
 * answer reads nothing and says so, and a save writes no index outside the object.
 *
 * Sabotage, each measured: drop the `answersFromObject` refusal in `visibleNotes.js` and the first test reads the
 * bucket; drop the one in `writeProjection.js` and the second writes an index into it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { searchVisibleNotes } from "../src/search/visibleNotes.js";
import { toolOpenAiSearch } from "../src/tools/search.js";
import { indexWrittenNotesAfterResponse } from "../src/search/writeProjection.js";

/** A store that counts every call to its bucket. */
function countingStore(extra) {
  const calls = [];
  const call = (name, answer) => async (...args) => {
    calls.push([name, args[0]]);
    return answer;
  };
  const note = { body: "", etag: "e1", text: async () => "# Plan\n\nwillow harbor\n" };
  return {
    calls,
    get: call("get", note),
    put: call("put", { etag: "e2" }),
    delete: call("delete", undefined),
    head: call("head", null),
    list: call("list", { objects: [{ key: "1-projects/plan.md", etag: "e1", size: 20, uploaded: new Date(0) }], truncated: false }),
    ...extra,
  };
}

const behind = { search: async () => ({ served: false, waiting: 12 }), searchBuild: async () => ({ waiting: 0 }) };
const broken = { search: async () => { throw new Error("the object is overloaded"); } };
const search = (store) => searchVisibleNotes(store, "private", { rules: [], default: "private" }, {}, "willow harbor", "");

test("an object that is behind, or that fails, finds nothing, says so, and nothing else is read", async () => {
  for (const objectSearch of [behind, broken]) {
    const store = countingStore({ objectSearch });
    const found = await search(store);
    assert.deepEqual(found.hits, []);
    assert.equal(found.indexIncomplete, true, "never read as no notes");
    assert.deepEqual(store.calls, []);
  }
});

test("the search an app reads as JSON says it is busy instead of answering with no results", async () => {
  const answer = await toolOpenAiSearch(countingStore({ objectSearch: behind }), "private", { rules: [], default: "private" }, {}, "willow harbor");
  assert.equal(answer.isError, true);
});

test("a save in a workspace whose object answers writes no index outside it", async () => {
  const notes = [{ path: "1-projects/plan.md", version: "e1", size: 20 }];
  for (const answers of [{ objectSearch: behind }, { searchSplit: { word: async () => null } }]) {
    const store = countingStore(answers);
    await indexWrittenNotesAfterResponse(store, notes);
    assert.deepEqual(store.calls, []);
  }
  const bucket = countingStore({});
  await indexWrittenNotesAfterResponse(bucket, notes);
  assert.ok(bucket.calls.length > 0, "a store with no object still keeps its own index");
});
