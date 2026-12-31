/**
 * Search by meaning keyed by note id (`docs/decisions/search/meaning-search.md`,
 * plan section 3.6 of notes by id).
 *
 * A note's passages are filed under its note id, so a move or a rename keeps
 * them: only the path and tier riding as metadata change, rewritten from the
 * vectors the index already holds. Before this, every move deleted a note's
 * passages and embedded it again, and a moved folder's notes waited to
 * be embedded again, every one of them.
 *
 * Cloudflare and Workers AI are fakes that record what they were sent.
 *
 * Sabotage record (temporary local edits, reverted):
 *   `meaningKeyOf` returning the path              → "a note's passage ids…" and "a moved note with no passages…" fail
 *   the gateway move embedding instead of re-pathing → "a moved note keeps its passages…" fails
 *   `repathPassages` keeping the old path           → "a moved note keeps its passages…" fails
 *   the served listing dropping `noteId`            → "the tree's listing carries each row's note id" fails
 */

import test from "node:test";
import assert from "node:assert/strict";
import { MEANING_DIMENSIONS } from "../src/search/meaning/embed.js";
import { meaningIdsFor, meaningKeyOf, repathPassages } from "../src/search/meaning/project.js";
import { attachMeaningIndex, writeMeaningNote } from "../src/search/meaning/store.js";
import { followChangeAfterResponse } from "../src/search/writeProjection.js";
import { listNoteObjects } from "../src/search/shards/listing.js";
import { createSearchBudget } from "../src/search/maintain.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const ALPHA = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a51";
const BETA = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a52";
const DESCRIPTOR = { indexName: "context-meaning-ws1", accountId: "fake-account", apiToken: "fake-token", state: "ready" };
const vector = (fill = 0.5) => Array.from({ length: MEANING_DIMENSIONS }, () => fill);

/** A Vectorize that keeps what it was sent: upserts, deletes and `get_by_ids` answer from it. */
function fakeVectorize() {
  const held = new Map();
  const requests = [];
  const impl = async (url, init) => {
    const path = new URL(url).pathname.split("/").pop();
    requests.push({ path, body: init.body });
    let result = {};
    if (path === "upsert") {
      for (const line of String(init.body).split("\n")) {
        const parsed = JSON.parse(line);
        held.set(parsed.id, parsed);
      }
    } else if (path === "delete_by_ids") {
      for (const id of JSON.parse(init.body).ids) held.delete(id);
    } else if (path === "get_by_ids") {
      result = JSON.parse(init.body).ids.filter((id) => held.has(id)).map((id) => held.get(id));
    }
    const text = JSON.stringify({ success: true, result });
    return { status: 200, headers: { get: () => String(text.length) }, text: async () => text };
  };
  return { held, requests, impl };
}

function fakeAi() {
  const calls = [];
  return {
    calls,
    async run(_model, input) {
      calls.push(input.text);
      return { shape: [input.text.length, MEANING_DIMENSIONS], data: input.text.map(() => vector()) };
    },
  };
}

/**
 * A gateway store: notes by path, each row's id through `noteIdAt`, writes deferred. Its access rules come from the
 * control plane's rows (`withPrivacyAuthority`), as in a real session: without them every note is private.
 */
function gatewayStore(notes, ids, rules = { folders: [], notes: [{ path: "b/two.md", visibility: "team" }] }) {
  const deferred = [];
  const raw = {
    actor: { workspaceId: "ws1" },
    defer: (promise) => deferred.push(promise),
    async get(key) {
      return key in notes ? { etag: `e-${key}`, text: async () => notes[key] } : null;
    },
    async list() {
      return { objects: [], truncated: false };
    },
    async noteIdAt(path) {
      return ids[path] ?? null;
    },
  };
  const ai = fakeAi();
  attachMeaningIndex(raw, DESCRIPTOR, ai);
  const store = withPrivacyAuthority(raw, { rules: { etag: "rows-v1", accessVersion: 1, ...rules } });
  return { store, ai, settle: () => Promise.all(deferred) };
}

async function withFetch(fake, work) {
  const original = globalThis.fetch;
  globalThis.fetch = fake.impl;
  try {
    return await work();
  } finally {
    globalThis.fetch = original;
  }
}

test("a note's passage ids come from its id, whatever its path", async () => {
  assert.equal(meaningKeyOf("a/one.md", ALPHA), ALPHA);
  assert.equal(meaningKeyOf("a/one.md", null), "a/one.md");
  assert.equal(meaningKeyOf("a/one.md", "not-an-id"), "a/one.md");

  const { store } = gatewayStore({}, { "a/one.md": ALPHA });
  const index = fakeVectorize();
  await withFetch(index, () => writeMeaningNote(store, { path: "a/one.md", content: "# One\n\nwords", visibility: "team" }));
  const ids = await meaningIdsFor(ALPHA);
  assert.deepEqual([...index.held.keys()], [ids[0]]);
  assert.deepEqual(index.held.get(ids[0]).metadata, { path: "a/one.md", noteId: ALPHA, chunk: 0, tier: "team" });
});

test("a moved note keeps its passages: re-pathed, not embedded again", async () => {
  const notes = { "b/two.md": "# One\n\nwords" };
  const { store, ai, settle } = gatewayStore(notes, { "b/two.md": ALPHA });
  const index = fakeVectorize();
  const [id] = await meaningIdsFor(ALPHA);
  index.held.set(id, { id, values: vector(0.25), metadata: { path: "a/one.md", noteId: ALPHA, chunk: 0, tier: "team" } });

  await withFetch(index, async () => {
    await followChangeAfterResponse(store, { moved: [["a/one.md", "b/two.md"]] });
    await settle();
  });
  assert.equal(ai.calls.length, 0, "no model call for a move");
  assert.deepEqual([...index.held.keys()], [id]);
  assert.equal(index.held.get(id).metadata.path, "b/two.md");
  assert.deepEqual(index.held.get(id).values, vector(0.25), "the same fingerprint, copied");
});

test("a moved note with no passages under its id is embedded the ordinary way", async () => {
  const notes = { "b/two.md": "# Two\n\nwords" };
  const { store, ai, settle } = gatewayStore(notes, { "b/two.md": BETA });
  const index = fakeVectorize();
  await withFetch(index, async () => {
    await followChangeAfterResponse(store, { moved: [["a/two.md", "b/two.md"]] });
    await settle();
  });
  assert.equal(ai.calls.length, 1);
  const [id] = await meaningIdsFor(BETA);
  assert.equal(index.held.get(id).metadata.path, "b/two.md");
});

test("re-pathing reads past the first twenty passages only for a note that has them", async () => {
  const index = fakeVectorize();
  const ids = await meaningIdsFor(ALPHA);
  for (let chunk = 0; chunk < 22; chunk += 1) {
    index.held.set(ids[chunk], { id: ids[chunk], values: vector(), metadata: { path: "old.md", noteId: ALPHA, chunk, tier: "team" } });
  }
  const { createMeaningClient } = await import("../src/search/meaning/client.js");
  const missing = await withFetch(index, () =>
    repathPassages(createMeaningClient(DESCRIPTOR), [
      { noteId: ALPHA, path: "new.md", visibility: "private" },
      { noteId: BETA, path: "other.md", visibility: "team" },
    ]),
  );
  assert.deepEqual(missing, [BETA]);
  for (let chunk = 0; chunk < 22; chunk += 1) {
    assert.deepEqual(index.held.get(ids[chunk]).metadata, { path: "new.md", noteId: ALPHA, chunk, tier: "private" });
  }
});

test("the tree's listing carries each row's note id", async () => {
  const store = {
    async treeManifest() {
      return {
        served: true,
        entries: [
          { path: "a/one.md", etag: "e1", size: 5, noteId: ALPHA },
          { path: "a/two.md", etag: "e2", size: 5 },
        ],
        cursor: null,
      };
    },
  };
  const { entries } = await listNoteObjects(store, createSearchBudget(100), 0, (key) => key.endsWith(".md"));
  assert.equal(entries.get("a/one.md").noteId, ALPHA);
  assert.equal("noteId" in entries.get("a/two.md"), false);
});
