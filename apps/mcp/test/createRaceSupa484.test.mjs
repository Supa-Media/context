/**
 * SUPA-484: two windows make a new note with the same name at about the same
 * time. Each create used to resolve ok, and the second one wrote its words over
 * the note that held the name, so the first window's words were stored nowhere
 * while its save said "Saved". Creating a note never writes over another note:
 * the second create is refused with NoteNameTaken (an absent-only create gives
 * up, `null`), and the app keeps the words and saves them under the next name.
 *
 * Two routes to the same name are covered: the control plane's row (the name is
 * taken there), and the workspace object's row, which the control plane hears
 * about only by a write-behind mirror (the name looks free there).
 *
 * Sabotage: restore the overwrite in `keyedCreate` (keyedPut to the taken note)
 * and the unconditional cases fail.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NoteNameTaken, withIdLayout } from "../src/store/idLayout.js";

function bucket() {
  const objects = new Map();
  let counter = 0;
  return {
    objects,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false },
    async get(key) {
      const value = objects.get(key);
      if (!value) return null;
      return { etag: value.etag, size: value.body.length, text: async () => value.body, arrayBuffer: async () => new TextEncoder().encode(value.body).buffer };
    },
    async head(key) {
      const value = objects.get(key);
      return value ? { etag: value.etag, size: value.body.length } : null;
    },
    async exists(key) {
      return objects.has(key);
    },
    async existsMetadata(key) {
      return objects.has(key);
    },
    async put(key, body, options = {}) {
      const existing = objects.get(key);
      if (options.onlyIf?.absent === true && existing) return null;
      if (options.onlyIf?.etagMatches !== undefined && existing?.etag !== options.onlyIf.etagMatches) return null;
      const etag = `e${++counter}`;
      objects.set(key, { body: typeof body === "string" ? body : await new Response(body).text(), etag });
      return { etag };
    },
    async copy() {
      return null;
    },
    async delete(key) {
      objects.delete(key);
    },
    async list() {
      return { objects: [], truncated: false };
    },
  };
}

/** The control plane: the first adopt for a name wins, as the real row does. Its adopt is slow, so two creates overlap. */
function controlPlane() {
  const rows = new Map();
  return {
    rows,
    hooks: {
      mode: "keys",
      lookup: async (paths) => ({ copies: {}, keyed: true, notes: Object.fromEntries(paths.filter((path) => rows.has(path)).map((path) => [path, rows.get(path)])) }),
      wrote: async (record) => {
        const row = rows.get(record.path);
        if (row?.state === "keyed") rows.set(record.path, { ...row, etag: record.etag });
        return { recorded: true };
      },
      adopt: async (note) => {
        const row = rows.get(note.path);
        if (row?.state === "keyed") return { adopted: false, taken: row };
        // Check and set in one step, as the control plane's mutation does; the delay is the answer's trip back.
        rows.set(note.path, { state: "keyed", key: note.key, etag: note.etag, noteId: note.noteId });
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { adopted: true, taken: null };
      },
      removed: async (note) => {
        rows.set(note.path, { state: "gone" });
        return { removed: true };
      },
      now: () => 1_700_000_000_000,
    },
  };
}

/** The workspace object: it adopts a name first, and answers "taken" (deferred) to a later create of it. */
function workspaceObject(store) {
  const rows = new Map();
  return {
    rows,
    async createInObject({ path, noteId, key, text }) {
      const written = await store.put(key, text, { onlyIf: { absent: true } });
      if (written === null) return null;
      const taken = rows.has(path);
      if (!taken) rows.set(path, { key, noteId, etag: written.etag });
      return { served: true, etag: written.etag, size: text.length, adopted: !taken, ...(taken ? { reason: "taken" } : {}) };
    },
  };
}

const WINDOW_A = "WINDOW A: title, marker A1, marker A2";
const WINDOW_B = "WINDOW B: title, marker B1, marker B2";
const PATH = "1-projects/untitled-race.md";

/** Exactly one window's words are stored, each marker once; the other window's are stored nowhere. */
function assertOneWindowKept(store, results) {
  const stored = [...store.objects.values()].map((value) => value.body);
  const winner = results[0].status === "fulfilled" ? "A" : "B";
  const loser = winner === "A" ? "B" : "A";
  for (const marker of [`${winner}1`, `${winner}2`]) assert.equal(stored.filter((body) => body.includes(marker)).length, 1, `marker ${marker} is stored exactly once`);
  for (const marker of [`${loser}1`, `${loser}2`]) assert.equal(stored.filter((body) => body.includes(marker)).length, 0, `refused marker ${marker} is not stored`);
}

test("two unconditional creates of one name: one ok, the other refused as NoteNameTaken, and no note is written over", async () => {
  const store = bucket();
  const cp = controlPlane();
  const layered = withIdLayout(store, cp.hooks);
  const results = await Promise.allSettled([layered.put(PATH, WINDOW_A, {}), layered.put(PATH, WINDOW_B, {})]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1, "exactly one create answers ok");
  const refused = results.find((result) => result.status === "rejected");
  assert.ok(refused?.reason instanceof NoteNameTaken, "the other create is refused as a taken name");
  assert.equal(store.objects.size, 1, "the refused create's bytes are removed");
  assertOneWindowKept(store, results);
  assert.ok(cp.rows.get(PATH)?.key, "the name has one live row");
});

test("two absent-only creates of one name: one ok, the other gives up with null and writes nothing over the holder", async () => {
  const store = bucket();
  const cp = controlPlane();
  const layered = withIdLayout(store, cp.hooks);
  const results = await Promise.allSettled([layered.put(PATH, WINDOW_A, { onlyIf: { absent: true } }), layered.put(PATH, WINDOW_B, { onlyIf: { absent: true } })]);
  const values = results.map((result) => (result.status === "fulfilled" ? result.value : result.reason));
  assert.equal(values.filter((value) => value !== null && !(value instanceof Error)).length, 1, "exactly one create answers ok");
  assert.equal(store.objects.size, 1, "the refused create's bytes are removed");
  assertOneWindowKept(store, values.map((value) => ({ status: value === null || value instanceof Error ? "rejected" : "fulfilled" })));
});

test("two creates of one name, the second deferred by the workspace object: one ok, one refused, one row for the name", async () => {
  const store = bucket();
  const object = workspaceObject(store);
  const cp = controlPlane();
  store.createInObject = (args) => object.createInObject(args);
  const layered = withIdLayout(store, cp.hooks);
  const results = await Promise.allSettled([layered.put(PATH, WINDOW_A, { tier: "team" }), layered.put(PATH, WINDOW_B, { tier: "team" })]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1, "exactly one create answers ok");
  assert.ok(results.find((result) => result.status === "rejected")?.reason instanceof NoteNameTaken, "the other create is refused as a taken name");
  assert.equal(object.rows.size, 1, "the object holds one row for the name");
  assert.equal(cp.rows.has(PATH), false, "the control plane did not adopt a second row for the name");
  assertOneWindowKept(store, results);
});
