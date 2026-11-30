/**
 * Index passes wait for the turn (`src/search/heldPasses.js`).
 *
 * A search starts an index pass behind its response. In an assistant's turn
 * every call shares one Worker invocation and its six connections, so those
 * passes queued the rest of the turn behind them: on production, 2026-10-16,
 * one Tex turn issued about 2,000 subrequests, a search that answers in under
 * a second took over ten, and Dev2 saw it in the logs. These checks pin that a
 * turn's passes start only once the turn is over, that each workspace's pass
 * runs once, and that nothing is dropped.
 *
 * Sabotage record (temporary local edits, reverted):
 * (The end-to-end turn check and its sabotage lines went with the gateway's `/agent`, 2026-11-29.)
 *   `release` starting nothing                                → "a held pass starts on release, once per workspace" fail
 *   the per-workspace key dropped (every pass kept)           → "a held pass starts on release, once per workspace" fails
 *   `withMeaning` reading snippets one at a time again        → "the notes found only by meaning are read at once, in order" fails
 */

import test from "node:test";
import assert from "node:assert/strict";
import { deferSearchPass, holdSearchPasses } from "../src/search/heldPasses.js";
import { MEANING_DIMENSIONS } from "../src/search/meaning/embed.js";
import { attachMeaningIndex } from "../src/search/meaning/store.js";
import { meaningMatches, withMeaning } from "../src/search/meaning/serve.js";

/** A store whose `defer` records what it was handed. */
function deferringStore(workspaceId) {
  const deferred = [];
  return { deferred, store: { actor: { workspaceId }, defer: (work) => deferred.push(work) } };
}

test("a held pass starts on release, once per workspace", async () => {
  const { store, deferred } = deferringStore("ws_a");
  const other = { actor: { workspaceId: "ws_b" }, defer: store.defer };
  const started = [];
  const pass = (name) => () => {
    started.push(name);
    return Promise.resolve(name);
  };
  const passes = holdSearchPasses(store);
  other.holdSearchPass = store.holdSearchPass; // as `openContext` copies it
  deferSearchPass(store, pass("a1"));
  deferSearchPass(store, pass("a2"));
  deferSearchPass(other, pass("b1"));
  assert.deepEqual(started, [], "nothing starts while the hold lasts");
  assert.equal(deferred.length, 0);
  assert.equal(passes.release(), 2);
  assert.deepEqual(started, ["a1", "b1"], "each workspace's first pass, and no second one");
  assert.equal(deferred.length, 2, "both still behind the response");
  assert.equal(store.holdSearchPass, undefined, "the hold is gone");
  // A context opened during the hold still holds its function: past the release it no longer waits.
  deferSearchPass(other, pass("b2"));
  assert.deepEqual(started, ["a1", "b1", "b2"]);
});

test("no hold on a host that cannot defer, and an outer hold is left to its owner", () => {
  const bare = { actor: { workspaceId: "ws" } };
  assert.equal(holdSearchPasses(bare).release(), 0);
  assert.equal(bare.holdSearchPass, undefined, "a pass there runs inline, never held");
  const { store } = deferringStore("ws");
  const outer = holdSearchPasses(store);
  const inner = holdSearchPasses(store);
  deferSearchPass(store, () => Promise.resolve());
  assert.equal(inner.release(), 0, "the inner hold releases nothing");
  assert.equal(typeof store.holdSearchPass, "function", "and leaves the outer one in place");
  assert.equal(outer.release(), 1);
});

test("the notes found only by meaning are read at once, in order", async () => {
  const VECTOR = Array.from({ length: MEANING_DIMENSIONS }, () => 0.25);
  const matches = ["m0.md", "m1.md", "m2.md"].map((path, i) => ({ id: `id-${i}`, score: 0.9 - i / 100, metadata: { path, chunk: 0, tier: "team" } }));
  const fetchImpl = async () => {
    const text = JSON.stringify({ success: true, result: { matches } });
    return { status: 200, headers: { get: () => String(text.length) }, text: async () => text };
  };
  let open = 0;
  let most = 0;
  const store = {
    actor: { workspaceId: "ws1" },
    async get(path) {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 5));
      open -= 1;
      return { text: async () => `# ${path}\n\nbody of ${path}\n` };
    },
  };
  attachMeaningIndex(store, { indexName: "context-meaning-ws1", accountId: "fake-account", apiToken: "fake-token", state: "ready" }, null);
  const found = await withMeaning(
    store,
    { hits: [{ key: "w.md", title: "W", snippets: [] }], matchCount: 1 },
    await meaningMatches(store, { query: "q", scope: "private", isVisible: () => true, fetchImpl, embed: async (texts) => texts.map(() => VECTOR) }),
  );
  assert.equal(most, 3, "all three reads were out at once");
  assert.deepEqual(found.hits.map((hit) => hit.key), ["w.md", "m0.md", "m1.md", "m2.md"]);
});

// The end-to-end check that an MCP client's turn at the gateway's `/agent` held its searches' index passes went with that
// route (2026-11-29): that client has no turn on Tex's Worker, and there each door search is its own invocation.
