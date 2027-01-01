/**
 * What a write starts for search by meaning: the workspace's object is asked, once and behind the response, to catch
 * its own index up (`src/search/writeProjection.js`, `src/search/meaning/objectMeaning.js`).
 *
 * Sabotage record (temporary local edits, reverted):
 *   the build dropped from `indexWrittenNotesAfterResponse` → "a save catches the object's meaning index up…" fails
 *   the build asked only where a note is named              → "a move, a folder's move and a removal do too…" fails
 *   the one-loop-per-store guard dropped                    → "a save and a search in one request…" fails
 */

import test from "node:test";
import assert from "node:assert/strict";
import { recordChange } from "../src/activity/record.js";
import { meaningBuildBehind, objectMeaningMatches } from "../src/search/meaning/objectMeaning.js";

/**
 * A store whose notes live in its workspace object (`store.objectMeaning`). `answer(call)` is the object's answer to each build call.
 */
function objectHomed(answer = () => ({ served: true, waiting: 0 })) {
  const deferred = [];
  const object = {
    calls: 0,
    meaningBuild: async () => {
      object.calls += 1;
      return answer(object.calls);
    },
    meaningQuery: async () => ({ served: false, waiting: 1 }),
  };
  // The object answers word searches too, so nothing is indexed in a bucket; the audit record is all a save puts there.
  const store = {
    actor: { workspaceId: "ws1" },
    objectMeaning: object,
    objectSearch: object,
    defer: (work) => deferred.push(work),
    get: async () => null,
    put: async () => ({ etag: "e1" }),
  };
  return { store, object, deferred };
}

const save = (store) => recordChange(store, "update_note", "team", ["1-projects/hiring.md"], { etag: "v2" });

// One call, not a loop: a save's loop kept it alive in its isolate while the object embedded (gateway memory kills,
// 2026-12-05). The next save or search carries the catch-up on.
test("a save catches the object's meaning index up behind the response, one build call however much waits", async () => {
  const { store, object, deferred } = objectHomed(() => ({ served: true, waiting: 4 }));
  await save(store);
  assert.ok(deferred.length > 0, "the build is handed to store.defer, which is what keeps it behind the response");
  await Promise.all(deferred);
  assert.equal(object.calls, 1);
});

test("a move, a folder's move and a removal do too, and a change of access does not", async () => {
  for (const [action, paths, calls] of [
    ["move_note", ["0-inbox/a.md", "1-projects/a.md"], 1],
    ["move_folder", ["1-projects/a", "1-projects/b"], 1],
    ["archive_note", ["1-projects/a.md", "archive/1-projects/a.md"], 1],
    ["set_visibility", ["1-projects/a.md"], 0],
  ]) {
    const { store, object, deferred } = objectHomed();
    await recordChange(store, action, "team", paths, {});
    await Promise.all(deferred);
    assert.equal(object.calls, calls, action);
  }
});

test("a write with no object to build starts no build", () => {
  const deferred = [];
  void meaningBuildBehind({ actor: { workspaceId: "ws1" }, objectMeaning: null, defer: (work) => deferred.push(work) });
  assert.equal(deferred.length, 0);
});

test("a build that throws never fails the save", async () => {
  const { store, object, deferred } = objectHomed(() => {
    throw new Error("model down");
  });
  await save(store);
  await Promise.all(deferred);
  assert.equal(object.calls, 1);
});

test("a save and a search in one request start one build loop between them", async () => {
  const { store, object, deferred } = objectHomed();
  await save(store);
  await save(store);
  await objectMeaningMatches(store, [0.1]);
  await Promise.all(deferred);
  assert.equal(object.calls, 1, "one loop per request store, however many triggers name it");
});
