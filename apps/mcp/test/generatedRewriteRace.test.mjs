/**
 * A note the gateway rebuilds whole (an inbox capture replaced by a newer copy, a meeting note regenerated) is
 * written on the version it was built from: a write that landed between the read and the write is read again and
 * rebuilt from, never merged into it letter by letter. That merge spliced two rewrites of the same lines together in
 * `activity.md` (Dec 1 UI audit), and the same path ran for these writers (`rewriteGeneratedNote`, `notes/sealing.js`).
 *
 * ## Sabotage record
 *
 * Dropping `{ onlyCurrent: true }` from `rewriteGeneratedNote` fails both tests: the two rewrites of the capture's
 * status line come back merged, and the losing rewrite is never built again from what landed.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { readDocument } from "@context/collaboration";
import { writeInboxCapture } from "../src/ingestion/inboxRoute.js";
import { rewriteGeneratedNote } from "../src/notes/sealing.js";

function memoryStore() {
  const objects = new Map();
  let sequence = 0;
  return {
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    objects,
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text, body: object.text } : null;
    },
    async head(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, size: object.text.length } : null;
    },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
      if (options.onlyIf?.absent && current) return null;
      const etag = `e${++sequence}`;
      objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
      return { etag };
    },
    async delete(key) {
      for (const one of Array.isArray(key) ? key : [key]) objects.delete(one);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, etag: objects.get(key).etag })), truncated: false };
    },
  };
}

/** Run `other` once, at the first editing-history write `store` makes from here on: after its read, before its write. */
function raceAtFirstWrite(store, other) {
  const realPut = store.put.bind(store);
  const state = { raced: false };
  store.put = async (key, value, options) => {
    if (!state.raced && key.startsWith(".context/collaboration/")) {
      state.raced = true;
      store.put = realPut;
      await other();
    }
    return await realPut(key, value, options);
  };
  return state;
}

const capture = (status) => ({
  title: "Standup",
  source: "granola",
  externalId: "meeting-1",
  text: `Status: ${status}\n\nDecisions: ship the fix ${status}.`,
});

test("an inbox capture replaced while another replacement lands is one copy whole, not both spliced", async () => {
  const store = memoryStore();
  const first = await writeInboxCapture(store, capture("drafted"), { replaceExisting: true });
  // Its editing history started, so the next writes go through the collaboration engine, as they do in production.
  await readDocument(store, first.path);

  const race = raceAtFirstWrite(store, () => writeInboxCapture(store, capture("approved by legal"), { replaceExisting: true }));
  await writeInboxCapture(store, capture("rejected outright"), { replaceExisting: true });

  assert.ok(race.raced, "the race ran");
  const text = (await readDocument(store, first.path)).text;
  assert.match(text, /Status: rejected outright\n\nDecisions: ship the fix rejected outright\./, "the later copy, whole");
  assert.doesNotMatch(text, /legal/, "nothing of the copy it replaced is spliced in");
});

test("a rewrite that lost the race builds again from what landed", async () => {
  const store = memoryStore();
  await store.put("notes/n.md", "- one\n");
  await readDocument(store, "notes/n.md");
  const seen = [];
  const race = raceAtFirstWrite(store, () =>
    rewriteGeneratedNote(store, "notes/n.md", async (previous) => `${previous}- Codex added two\n`),
  );
  await rewriteGeneratedNote(store, "notes/n.md", async (previous) => {
    seen.push(previous);
    return `${previous}- Cursor added three\n`;
  });

  assert.ok(race.raced, "the race ran");
  assert.deepEqual(seen, ["- one\n", "- one\n- Codex added two\n"], "built once, then again from the version that landed");
  assert.equal((await readDocument(store, "notes/n.md")).text, "- one\n- Codex added two\n- Cursor added three\n");
});

test("a generated note on a store without absent-only creates is refused, and nothing is written", async () => {
  const store = memoryStore();
  store.capabilities = { conditionalWrite: true, conditionalDelete: true };
  await assert.rejects(
    rewriteGeneratedNote(store, "inbox/capture.md", async () => "# New\n"),
    (error) => error?.code === "no_conditional_create" && error?.name === "NoConditionalCreate",
  );
  assert.equal(store.objects.size, 0, "nothing was written; no unconditional fallback");
});
