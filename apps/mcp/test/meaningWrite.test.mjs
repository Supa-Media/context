/**
 * Search by meaning, on the write path: a saved note's passages reach its
 * workspace's index behind the response, a removed note's leave it, and none
 * of it can fail the write or leak the token.
 *
 * Cloudflare and Workers AI are fakes that record what they were sent.
 *
 * Sabotage record (temporary local edits, reverted):
 *   `meaningWritable` accepting any state                   → "a provisioning index takes no writes" fails
 *   the upsert's failure rethrown out of `writeMeaningNote` → "a refused upsert does not fail the write" fails
 *   `indexWrittenNotesAfterResponse` not removing passages  → "a removed note's passages leave the index" fails
 *   `attachMeaningIndex` making the descriptor enumerable   → "the token never rides an enumerable key" fails
 *   the object's build dropped from `indexWrittenNotesAfterResponse` → "a removed note's catch-up is behind the response too" fails
 *   the object's build dropped from `projectWrittenNoteAfterResponse` → "a save catches the object's meaning index up behind the response, ..." fails
 *   the object's build dropped from `followChangeAfterResponse`  → "a move and a change followed in catch the object's meaning index up..." fails
 *   the live-editor `meaning: false` check dropped                  → "a write with no object to build, or a live save that does not embed, ..." fails
 *   `meaningBuildBehind` run without the once-per-request check     → "a save and a search in one request defer one build loop between them" fails
 *   `meaningPassages` dropping `indexableText`              → "an encrypted note is embedded as its title…" fails
 */

import test from "node:test";
import assert from "node:assert/strict";
import { MEANING_DIMENSIONS } from "../src/search/meaning/embed.js";
import { meaningIdsFor } from "../src/search/meaning/project.js";
import { MARKER_KEY } from "../src/encryption/primitives.js";
import {
  attachMeaningIndex,
  meaningWritable,
  removeMeaningNotes,
  writeMeaningNote,
} from "../src/search/meaning/store.js";
import { objectMeaningMatches } from "../src/search/meaning/objectMeaning.js";
import {
  followChangeAfterResponse,
  indexWrittenNotesAfterResponse,
  projectWrittenNoteAfterResponse,
} from "../src/search/writeProjection.js";

const TOKEN = "fake-meaning-token";
const DESCRIPTOR = { indexName: "context-meaning-ws1", accountId: "fake-account", apiToken: TOKEN, state: "ready" };

function fakeAi() {
  const calls = [];
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input });
      return {
        shape: [input.text.length, MEANING_DIMENSIONS],
        data: input.text.map(() => Array.from({ length: MEANING_DIMENSIONS }, () => 0.5)),
      };
    },
  };
}

function fakeFetch(answer = () => ({ status: 200, body: { success: true, result: {} } })) {
  const requests = [];
  const impl = async (url, init) => {
    requests.push({ url, init });
    const { status, body } = answer(url, init);
    const text = JSON.stringify(body);
    return { status, headers: { get: () => String(text.length) }, text: async () => text };
  };
  return { requests, impl };
}

function storeWith(descriptor = DESCRIPTOR, ai = fakeAi()) {
  const deferred = [];
  const store = { actor: { workspaceId: "ws1" }, defer: (promise) => deferred.push(promise) };
  attachMeaningIndex(store, descriptor, ai);
  return { store, ai, settle: () => Promise.all(deferred) };
}

/** Run `work` with `globalThis.fetch` swapped for a recorder, as the Worker's fetch. */
async function withFetch(fake, work) {
  const original = globalThis.fetch;
  globalThis.fetch = fake.impl;
  try {
    return await work();
  } finally {
    globalThis.fetch = original;
  }
}

test("a saved note's passages are upserted, and its stale ones deleted", async () => {
  const { store, ai } = storeWith();
  const ids = await meaningIdsFor("1-projects/hiring.md");
  // The index still holds a second passage from a longer earlier version.
  const fetch = fakeFetch((url, init) =>
    url.endsWith("/get_by_ids")
      ? { status: 200, body: { success: true, result: JSON.parse(init.body).ids.filter((id) => id === ids[1]).map((id) => ({ id })) } }
      : { status: 200, body: { success: true, result: {} } },
  );
  const ok = await writeMeaningNote(
    store,
    { path: "1-projects/hiring.md", content: "# Hiring\n\nWe are recruiting two engineers.", visibility: "team" },
    { fetchImpl: fetch.impl },
  );
  assert.equal(ok, true);
  assert.equal(ai.calls.length, 1);
  const [upsert, probe, ...removes] = fetch.requests;
  assert.ok(upsert.url.endsWith("/context-meaning-ws1/upsert"));
  const line = JSON.parse(upsert.init.body.split("\n")[0]);
  assert.deepEqual(line.metadata, { path: "1-projects/hiring.md", chunk: 0, tier: "team" });
  assert.ok(probe.url.endsWith("/get_by_ids"));
  assert.deepEqual(JSON.parse(probe.init.body).ids, [ids[1]]);
  assert.ok(removes.every((remove) => remove.url.endsWith("/delete_by_ids")));
  assert.deepEqual(removes.flatMap((remove) => JSON.parse(remove.init.body).ids), ids.slice(1));
  for (const request of fetch.requests) {
    assert.equal(request.init.headers.Authorization, `Bearer ${TOKEN}`);
    assert.ok(!request.url.includes(TOKEN));
  }
});

test("a saved note no longer than before deletes nothing", async () => {
  const { store } = storeWith();
  const fetch = fakeFetch((url) =>
    url.endsWith("/get_by_ids")
      ? { status: 200, body: { success: true, result: [] } }
      : { status: 200, body: { success: true, result: {} } },
  );
  const ok = await writeMeaningNote(
    store,
    { path: "1-projects/hiring.md", content: "# Hiring\n\nWe are recruiting three engineers.", visibility: "team" },
    { fetchImpl: fetch.impl },
  );
  assert.equal(ok, true);
  assert.deepEqual(fetch.requests.map((request) => request.url.split("/").pop()), ["upsert", "get_by_ids"]);
});

test("a provisioning index takes no writes", async () => {
  for (const state of ["provisioning", "failed", "releasing", null]) {
    const { store } = storeWith({ ...DESCRIPTOR, state });
    const fetch = fakeFetch();
    assert.equal(meaningWritable(store), false, String(state));
    assert.equal(await writeMeaningNote(store, { path: "a.md", content: "x", visibility: "team" }, { fetchImpl: fetch.impl }), false);
    assert.equal(await removeMeaningNotes(store, ["a.md"], { fetchImpl: fetch.impl }), false);
    assert.equal(fetch.requests.length, 0, String(state));
  }
  const { store } = storeWith(null);
  assert.equal(store.meaningIndex, null);
  assert.equal(meaningWritable(store), false);
});

test("a refused upsert does not fail the write, and logs no provider words", async () => {
  const { store } = storeWith();
  const fetch = fakeFetch(() => ({
    status: 403,
    body: { success: false, errors: [{ code: 1000, message: `token ${TOKEN} denied for 1-projects/secret.md` }] },
  }));
  const logged = [];
  const original = console.error;
  console.error = (line) => logged.push(String(line));
  try {
    const ok = await writeMeaningNote(store, { path: "1-projects/secret.md", content: "x", visibility: "team" }, { fetchImpl: fetch.impl });
    assert.equal(ok, false);
  } finally {
    console.error = original;
  }
  assert.equal(logged.length, 1);
  assert.deepEqual(JSON.parse(logged[0]), { event: "meaning-write-behind-failed", workspace: "ws1", code: "UNAUTHORIZED" });
});

test("a removed note's passages leave the index, by id, with no text read", async () => {
  const { store, settle } = storeWith();
  const fetch = fakeFetch();
  await withFetch(fetch, async () => {
    await indexWrittenNotesAfterResponse(store, [
      { path: "old/place.md", removed: true },
      { path: "new/place.md", version: "v1" },
    ]);
    await settle();
  });
  const removes = fetch.requests.filter((request) => request.url.endsWith("/delete_by_ids"));
  const ids = await meaningIdsFor("old/place.md");
  // The old cap's worth unasked; the index answered that there is nothing past it.
  assert.equal(removes.length, 1);
  assert.deepEqual(JSON.parse(removes[0].init.body).ids, ids.slice(0, 12));
  const probes = fetch.requests.filter((request) => request.url.endsWith("/get_by_ids"));
  assert.ok(probes.some((probe) => JSON.parse(probe.init.body).ids.includes(ids[12])));
});

test("a write with meaning on and fast search off is projected, behind the response", async () => {
  const { store, ai, settle } = storeWith();
  const fetch = fakeFetch();
  await withFetch(fetch, async () => {
    const how = await projectWrittenNoteAfterResponse(store, {
      path: "notes/a.md",
      content: "Some words",
      version: "v1",
      visibility: "private",
    });
    assert.equal(how, "deferred");
    await settle();
  });
  assert.equal(ai.calls.length, 1);
  const upsert = fetch.requests.find((request) => request.url.endsWith("/upsert"));
  assert.equal(JSON.parse(upsert.init.body.split("\n")[0]).metadata.tier, "private");
});

test("with neither derivative on, a write projects nothing", async () => {
  const { store } = storeWith(null);
  assert.equal(await projectWrittenNoteAfterResponse(store, { path: "a.md", content: "x", visibility: "team" }), "off");
});

test("the token never rides an enumerable key", () => {
  const { store } = storeWith();
  assert.equal(store.meaningIndex.apiToken, TOKEN);
  assert.ok(!JSON.stringify({ ...store }).includes(TOKEN));
  assert.ok(!Object.keys(store).includes("meaningIndex"));
  assert.ok(!Object.keys(store).includes("ai"));
});

test("the live editor's saves are left to the catch-up pass", async () => {
  const { store, ai } = storeWith(DESCRIPTOR);
  delete store.defer;
  assert.equal(
    await projectWrittenNoteAfterResponse(store, { path: "a.md", content: "x", visibility: "team", meaning: false }),
    "off",
  );
  assert.equal(ai.calls.length, 0);
});

test("an encrypted note is embedded as its title and nothing of its envelope", async () => {
  const { store, ai } = storeWith();
  const fetch = fakeFetch();
  const envelope = `---\n${MARKER_KEY}: v1\n---\n\nQmFzZTY0Q2lwaGVydGV4dEdvZXNIZXJl\n`;
  await writeMeaningNote(store, { path: "2-areas/salary.md", content: envelope, visibility: "private" }, { fetchImpl: fetch.impl });
  assert.equal(ai.calls.length, 1);
  assert.deepEqual(ai.calls[0].input.text, ["salary"]);
});

/**
 * A store whose notes live in its workspace object (`store.objectMeaning`) and whose search indexes are off, so the
 * only derivative a write can start is the object's build. `answer(call)` is the object's answer to each build call.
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
  const store = { actor: { workspaceId: "ws1" }, objectMeaning: object, defer: (work) => deferred.push(work) };
  return { store, object, deferred };
}

const SAVED = { path: "1-projects/hiring.md", content: "# Hiring\n\nWe are recruiting two engineers.", version: "v2", visibility: "team" };

// One call, not a loop: a save's loop kept it alive in its isolate while the object embedded (gateway memory kills,
// 2026-12-05). The next save or search carries the catch-up on.
test("a save catches the object's meaning index up behind the response, one build call however much waits", async () => {
  const { store, object, deferred } = objectHomed(() => ({ served: true, waiting: 4 }));
  const outcome = await projectWrittenNoteAfterResponse(store, SAVED);
  assert.equal(outcome, "off", "neither search derivative is on, so the save itself projects nothing");
  assert.equal(deferred.length, 1, "the build is handed to store.defer, which is what keeps it behind the response");
  await Promise.all(deferred);
  assert.equal(object.calls, 1);
});

test("a move and a change followed in catch the object's meaning index up behind the response", async () => {
  const moved = objectHomed();
  await followChangeAfterResponse(moved.store, { moved: [["0-inbox/a.md", "1-projects/a.md"]] });
  assert.equal(moved.deferred.length, 1);
  await Promise.all(moved.deferred);
  assert.equal(moved.object.calls, 1);

  const written = objectHomed();
  await followChangeAfterResponse(written.store, { written: ["1-projects/b.md"] });
  assert.equal(written.deferred.length, 1);
  await Promise.all(written.deferred);
  assert.equal(written.object.calls, 1);
});

test("a removed note's catch-up is behind the response too", async () => {
  const { store, object, deferred } = objectHomed();
  store.searchIndex = { state: "off" };
  await indexWrittenNotesAfterResponse(store, [{ path: "1-projects/gone.md", removed: true }]);
  await Promise.all(deferred);
  assert.equal(object.calls, 1);
});

test("a write with no object to build, or a live save that does not embed, starts no build", async () => {
  const plain = { actor: { workspaceId: "ws1" }, objectMeaning: null, defer: (work) => deferred.push(work) };
  const deferred = [];
  await projectWrittenNoteAfterResponse(plain, SAVED);
  await followChangeAfterResponse(plain, { written: ["1-projects/x.md"] });
  assert.equal(deferred.length, 0);

  const live = objectHomed();
  await projectWrittenNoteAfterResponse(live.store, { ...SAVED, meaning: false });
  assert.equal(live.deferred.length, 0, "the editor's saves leave embedding to the catch-up, as before");
  assert.equal(live.object.calls, 0);
});

test("a build that throws never fails the save", async () => {
  const { store, object, deferred } = objectHomed(() => {
    throw new Error("model down");
  });
  assert.equal(await projectWrittenNoteAfterResponse(store, SAVED), "off");
  await Promise.all(deferred);
  assert.equal(object.calls, 1);
});

test("a save and a search in one request defer one build loop between them", async () => {
  const { store, object, deferred } = objectHomed();
  await projectWrittenNoteAfterResponse(store, SAVED);
  await followChangeAfterResponse(store, { written: ["1-projects/y.md"] });
  await objectMeaningMatches(store, [0.1]);
  assert.equal(deferred.length, 1, "one loop per request store, however many triggers name it");
  await Promise.all(deferred);
  assert.equal(object.calls, 1);
});

